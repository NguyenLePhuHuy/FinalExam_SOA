import * as Minio from 'minio';
import { logger } from './logger.js';

/** Object Storage (MinIO, chuẩn S3). Không bao giờ lưu file binary vào DB / ổ cứng container. */
export const minio = new Minio.Client({
  endPoint: process.env.MINIO_ENDPOINT || 'minio',
  port: Number(process.env.MINIO_PORT || 9000),
  useSSL: false,
  accessKey: process.env.MINIO_ACCESS_KEY,
  secretKey: process.env.MINIO_SECRET_KEY,
});
export const BUCKET = process.env.MINIO_BUCKET || 'ats-files';

export async function ensureBucket() {
  for (let attempt = 1; ; attempt++) {
    try {
      if (!(await minio.bucketExists(BUCKET))) await minio.makeBucket(BUCKET);
      logger.info(`minio bucket "${BUCKET}" ready`);
      return;
    } catch (err) {
      // 2 service tạo bucket cùng lúc
      if (err.code === 'BucketAlreadyOwnedByYou' || err.code === 'BucketAlreadyExists') return;
      if (attempt >= 30) throw err;
      logger.warn(`MinIO chưa sẵn sàng (lần ${attempt}): ${err.message}`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

export async function putObject(key, buffer, contentType) {
  await minio.putObject(BUCKET, key, buffer, buffer.length, { 'Content-Type': contentType });
  return key;
}

export async function getObjectBuffer(key) {
  const stream = await minio.getObject(BUCKET, key);
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}

/** Stream file từ MinIO về HTTP response (không lộ MinIO ra ngoài). */
export async function streamObject(res, key, filename, contentType = 'application/pdf', inline = true) {
  const stat = await minio.statObject(BUCKET, key);
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Length', stat.size);
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(filename)}`);
  const stream = await minio.getObject(BUCKET, key);
  stream.pipe(res);
}

export async function removeObject(key) {
  await minio.removeObject(BUCKET, key).catch(() => {});
}
