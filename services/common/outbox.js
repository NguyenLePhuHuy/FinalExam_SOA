import { rabbit } from './rabbit.js';
import { logger } from './logger.js';

/**
 * Transactional Outbox: ghi event vào bảng `outbox` CÙNG transaction với dữ liệu nghiệp vụ,
 * sau đó relay đẩy sang RabbitMQ. Đảm bảo không mất event nếu RabbitMQ tạm chết
 * hoặc service crash ngay sau khi commit DB.
 */
export const OUTBOX_SQL = `
CREATE TABLE IF NOT EXISTS outbox (
  id           BIGSERIAL PRIMARY KEY,
  event_type   VARCHAR(100) NOT NULL,
  payload      JSONB NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  published_at TIMESTAMPTZ,
  attempts     INT NOT NULL DEFAULT 0,
  last_error   TEXT
);
CREATE INDEX IF NOT EXISTS idx_outbox_pending ON outbox(id) WHERE published_at IS NULL;
`;

export async function enqueueEvent(client, type, data) {
  await client.query('INSERT INTO outbox (event_type, payload) VALUES ($1, $2)', [type, JSON.stringify(data)]);
}

let relayRunning = false;
export async function flushOutbox(pool) {
  if (relayRunning) return;
  relayRunning = true;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT * FROM outbox WHERE published_at IS NULL ORDER BY id LIMIT 50 FOR UPDATE SKIP LOCKED`,
    );
    for (const row of rows) {
      try {
        await rabbit.publish(row.event_type, row.payload);
        await client.query('UPDATE outbox SET published_at = now(), attempts = attempts + 1 WHERE id = $1', [row.id]);
      } catch (err) {
        await client.query('UPDATE outbox SET attempts = attempts + 1, last_error = $2 WHERE id = $1', [row.id, err.message]);
        logger.error(`outbox publish failed #${row.id}`, err);
        break;
      }
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    logger.error('outbox relay error', err);
  } finally {
    client.release();
    relayRunning = false;
  }
}

export function startOutboxRelay(pool, intervalMs = 1000) {
  setInterval(() => flushOutbox(pool), intervalMs);
}
