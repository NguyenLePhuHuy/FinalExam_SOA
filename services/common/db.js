import pg from 'pg';
import { logger } from './logger.js';

// Trả kiểu DATE dưới dạng chuỗi 'YYYY-MM-DD' (tránh lệch múi giờ), NUMERIC -> number
pg.types.setTypeParser(1082, (v) => v);
pg.types.setTypeParser(1700, (v) => (v === null ? null : Number(v)));
pg.types.setTypeParser(20, (v) => Number(v));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Tạo pool tới DATABASE riêng của service, chờ DB sẵn sàng rồi chạy migration. */
export async function initDb(migrationSql) {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 10 });
  pool.on('error', (err) => logger.error('pg pool error', err));
  for (let attempt = 1; ; attempt++) {
    try {
      await pool.query('SELECT 1');
      break;
    } catch (err) {
      if (attempt >= 30) throw err;
      logger.warn(`DB chưa sẵn sàng (lần ${attempt}): ${err.message}`);
      await sleep(2000);
    }
  }
  if (migrationSql) {
    // advisory lock để nhiều replica không migrate cùng lúc
    const client = await pool.connect();
    try {
      await client.query('SELECT pg_advisory_lock(424242)');
      await client.query(migrationSql);
    } finally {
      await client.query('SELECT pg_advisory_unlock(424242)').catch(() => {});
      client.release();
    }
  }
  logger.info('database ready');
  return pool;
}

/** Chạy hàm trong 1 transaction. */
export async function withTx(pool, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export function paginate(query) {
  const page = Math.max(1, parseInt(query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(query.limit, 10) || 10));
  return { page, limit, offset: (page - 1) * limit };
}

export const pageResult = (items, total, { page, limit }) => ({
  items, total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)),
});
