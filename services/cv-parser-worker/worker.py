"""
CV PARSER WORKER
- Lắng nghe queue `cv-parser.cv.uploaded` (bind routing key `cv.uploaded` trên exchange `ats.events`)
- Tải file PDF thật từ MinIO, bóc tách bằng PyMuPDF + Regex (có timeout)
- Thành công  -> publish `cv.parsed`
- File hỏng / quá thời gian -> publish `cv.parse_failed` (được lưu ở queue DLQ `cv.parse_failed` để kiểm tra)
- Lỗi tạm thời (MinIO/mạng) -> retry qua `<queue>.retry` (TTL 5s), quá 3 lần -> `cv.parse_failed`
"""
import json
import logging
import os
import time
import uuid
from concurrent.futures import ProcessPoolExecutor, TimeoutError as FutureTimeout
from datetime import datetime, timezone

import pika
from minio import Minio

from cv_parser import CorruptPdfError, parse_cv

logging.basicConfig(level=logging.INFO, format='{"ts":"%(asctime)s","level":"%(levelname)s","service":"cv-parser-worker","msg":"%(message)s"}')
log = logging.getLogger("cv-parser")

EXCHANGE = "ats.events"
QUEUE = "cv-parser.cv.uploaded"
MAX_RETRIES = 3
RETRY_DELAY_MS = 5000
TIMEOUT = int(os.getenv("PARSE_TIMEOUT_SECONDS", "30"))
BUCKET = os.getenv("MINIO_BUCKET", "ats-files")

minio = Minio(
    os.getenv("MINIO_ENDPOINT", "minio:9000"),
    access_key=os.getenv("MINIO_ACCESS_KEY"),
    secret_key=os.getenv("MINIO_SECRET_KEY"),
    secure=False,
)
executor = ProcessPoolExecutor(max_workers=1)


def connect():
    params = pika.URLParameters(os.getenv("RABBITMQ_URL", "amqp://guest:guest@rabbitmq:5672"))
    params.heartbeat = 600
    params.blocked_connection_timeout = 300
    for attempt in range(1, 31):
        try:
            return pika.BlockingConnection(params)
        except Exception as e:  # noqa: BLE001
            log.warning(f"RabbitMQ chưa sẵn sàng (lần {attempt}): {e}")
            time.sleep(2)
    raise SystemExit("Không kết nối được RabbitMQ")


def publish(ch, event_type, data):
    event = {
        "eventId": str(uuid.uuid4()),
        "type": event_type,
        "occurredAt": datetime.now(timezone.utc).isoformat(),
        "source": "cv-parser-worker",
        "data": data,
    }
    ch.basic_publish(
        exchange=EXCHANGE,
        routing_key=event_type,
        body=json.dumps(event, ensure_ascii=False).encode("utf-8"),
        properties=pika.BasicProperties(content_type="application/json", delivery_mode=2, message_id=event["eventId"], type=event_type),
    )
    log.info(f"published {event_type} application={data.get('applicationId')}")


def retry_count(props):
    for d in (props.headers or {}).get("x-death", []) or []:
        if d.get("queue") == QUEUE and d.get("reason") == "rejected":
            return int(d.get("count", 0))
    return 0


def run_parse(pdf_bytes, job_skills):
    """Chạy parse ở process riêng để có thể cắt khi quá thời gian."""
    global executor
    future = executor.submit(parse_cv, pdf_bytes, job_skills)
    try:
        return future.result(timeout=TIMEOUT)
    except FutureTimeout:
        for p in list(getattr(executor, "_processes", {}).values()):
            p.kill()
        executor.shutdown(wait=False, cancel_futures=True)
        executor = ProcessPoolExecutor(max_workers=1)
        raise


def on_message(ch, method, props, body):
    try:
        event = json.loads(body)
        data = event["data"]
    except Exception as e:  # noqa: BLE001
        log.error(f"message không hợp lệ -> DLQ: {e}")
        ch.basic_publish("", f"{QUEUE}.dlq", body, pika.BasicProperties(delivery_mode=2, headers={"x-error": str(e)}))
        ch.basic_ack(method.delivery_tag)
        return

    app_id = data.get("applicationId")
    file_key = data.get("fileKey")
    log.info(f"processing application={app_id} file={file_key}")
    try:
        try:
            obj = minio.get_object(BUCKET, file_key)
            pdf_bytes = obj.read()
            obj.close()
            obj.release_conn()
        except Exception as e:  # noqa: BLE001  -> lỗi tạm thời, cho retry
            if getattr(e, "code", None) == "NoSuchKey":
                raise CorruptPdfError("File CV không tồn tại trên MinIO") from e
            raise

        parsed, meta = run_parse(pdf_bytes, data.get("jobSkills") or [])
        publish(ch, "cv.parsed", {"applicationId": app_id, "parsed": parsed, "meta": meta})
        ch.basic_ack(method.delivery_tag)
        log.info(f"parsed application={app_id} skills={parsed['skills']} exp={parsed['experience_years']} in {meta['duration_ms']}ms")
    except CorruptPdfError as e:
        publish(ch, "cv.parse_failed", {"applicationId": app_id, "fileKey": file_key, "reason": str(e)})
        ch.basic_ack(method.delivery_tag)
    except FutureTimeout:
        publish(ch, "cv.parse_failed", {"applicationId": app_id, "fileKey": file_key, "reason": f"Quá thời gian xử lý ({TIMEOUT}s)"})
        ch.basic_ack(method.delivery_tag)
    except Exception as e:  # noqa: BLE001
        attempts = retry_count(props)
        if attempts >= MAX_RETRIES:
            log.error(f"application={app_id} thất bại sau {attempts} lần retry: {e}")
            publish(ch, "cv.parse_failed", {"applicationId": app_id, "fileKey": file_key, "reason": f"Lỗi hệ thống: {e}"})
            ch.basic_ack(method.delivery_tag)
        else:
            log.warning(f"application={app_id} lỗi tạm thời, retry lần {attempts + 1}: {e}")
            ch.basic_nack(method.delivery_tag, requeue=False)  # -> QUEUE.retry


def main():
    conn = connect()
    ch = conn.channel()
    ch.exchange_declare(EXCHANGE, exchange_type="topic", durable=True)
    ch.queue_declare(QUEUE, durable=True, arguments={"x-dead-letter-exchange": "", "x-dead-letter-routing-key": f"{QUEUE}.retry"})
    ch.queue_declare(f"{QUEUE}.retry", durable=True, arguments={"x-message-ttl": RETRY_DELAY_MS, "x-dead-letter-exchange": "", "x-dead-letter-routing-key": QUEUE})
    ch.queue_declare(f"{QUEUE}.dlq", durable=True)
    ch.queue_bind(QUEUE, EXCHANGE, routing_key="cv.uploaded")
    # DLQ lưu lại toàn bộ CV phân tích thất bại để đội vận hành kiểm tra / replay
    ch.queue_declare("cv.parse_failed", durable=True)
    ch.queue_bind("cv.parse_failed", EXCHANGE, routing_key="cv.parse_failed")
    ch.basic_qos(prefetch_count=1)
    ch.basic_consume(QUEUE, on_message)
    log.info(f"CV Parser Worker đang lắng nghe {QUEUE} (timeout {TIMEOUT}s)")
    try:
        ch.start_consuming()
    finally:
        executor.shutdown(wait=False, cancel_futures=True)


if __name__ == "__main__":
    main()
