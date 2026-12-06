import amqp from 'amqplib';
import { randomUUID } from 'node:crypto';
import { logger } from './logger.js';

/**
 * Quy ước topology RabbitMQ của hệ thống ATS:
 *  - Exchange topic `ats.events` (durable): mọi service publish event vào đây với routing key = tên event.
 *  - Mỗi consumer có queue riêng `<service>.<event>` (durable) bind vào exchange.
 *  - Retry: queue chính dead-letter sang `<queue>.retry` (TTL) -> hết TTL dead-letter quay lại queue chính.
 *  - Sau MAX_RETRIES lần thất bại (hoặc lỗi không thể retry) -> message bị đẩy vào `<queue>.dlq` (Dead Letter Queue)
 *    để giữ lại kiểm tra / replay thủ công trên RabbitMQ Management UI.
 */
export const EXCHANGE = 'ats.events';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class NonRetryableError extends Error {
  constructor(message) { super(message); this.retryable = false; }
}

class RabbitClient {
  constructor() { this.channel = null; this.conn = null; }

  async connect(url = process.env.RABBITMQ_URL) {
    for (let attempt = 1; ; attempt++) {
      try {
        this.conn = await amqp.connect(url);
        break;
      } catch (err) {
        if (attempt >= 30) throw err;
        logger.warn(`RabbitMQ chưa sẵn sàng (lần ${attempt}): ${err.message}`);
        await sleep(2000);
      }
    }
    // Mất kết nối -> thoát process để Docker restart (đơn giản & an toàn hơn tự reconnect)
    this.conn.on('close', () => { logger.error('RabbitMQ connection closed, exiting'); process.exit(1); });
    this.conn.on('error', (err) => logger.error('RabbitMQ connection error', err));
    this.channel = await this.conn.createConfirmChannel();
    await this.channel.assertExchange(EXCHANGE, 'topic', { durable: true });
    await this.channel.prefetch(5);
    logger.info('rabbitmq connected');
    return this;
  }

  /** Publish event (persistent + publisher confirm). */
  async publish(type, data, { correlationId } = {}) {
    const event = { eventId: randomUUID(), type, occurredAt: new Date().toISOString(), source: process.env.SERVICE_NAME, data };
    this.channel.publish(EXCHANGE, type, Buffer.from(JSON.stringify(event)), {
      persistent: true, contentType: 'application/json', messageId: event.eventId, type, correlationId,
    });
    await this.channel.waitForConfirms();
    logger.info(`published ${type}`, { eventId: event.eventId });
    return event;
  }

  /** Khai báo queue + retry queue + DLQ rồi consume. handler(event) ném lỗi => retry. */
  async subscribe(queue, routingKeys, handler, { maxRetries = 3, retryDelayMs = 5000 } = {}) {
    const ch = this.channel;
    await ch.assertQueue(queue, { durable: true, deadLetterExchange: '', deadLetterRoutingKey: `${queue}.retry` });
    await ch.assertQueue(`${queue}.retry`, { durable: true, messageTtl: retryDelayMs, deadLetterExchange: '', deadLetterRoutingKey: queue });
    await ch.assertQueue(`${queue}.dlq`, { durable: true });
    for (const key of routingKeys) await ch.bindQueue(queue, EXCHANGE, key);

    await ch.consume(queue, async (msg) => {
      if (!msg) return;
      let event;
      try {
        event = JSON.parse(msg.content.toString());
      } catch {
        return this.#toDlq(queue, msg, new Error('invalid JSON'));
      }
      try {
        await handler(event, msg);
        ch.ack(msg);
      } catch (err) {
        const attempts = retryCount(msg, queue);
        if (err.retryable === false || attempts >= maxRetries) {
          logger.error(`event ${event.type} -> DLQ sau ${attempts} lần retry: ${err.message}`);
          this.#toDlq(queue, msg, err);
        } else {
          logger.warn(`event ${event.type} lỗi, retry lần ${attempts + 1}: ${err.message}`);
          ch.nack(msg, false, false); // -> dead-letter sang <queue>.retry
        }
      }
    });
    logger.info(`subscribed ${queue} <- [${routingKeys.join(', ')}]`);
  }

  #toDlq(queue, msg, err) {
    this.channel.sendToQueue(`${queue}.dlq`, msg.content, {
      persistent: true,
      contentType: 'application/json',
      headers: { ...(msg.properties.headers || {}), 'x-error': String(err.message).slice(0, 500), 'x-failed-at': new Date().toISOString() },
    });
    this.channel.ack(msg);
  }
}

function retryCount(msg, queue) {
  const deaths = msg.properties.headers?.['x-death'] || [];
  const entry = deaths.find((d) => d.queue === queue && d.reason === 'rejected');
  return entry ? Number(entry.count) : 0;
}

export const rabbit = new RabbitClient();
