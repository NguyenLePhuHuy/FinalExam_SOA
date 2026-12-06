import express from 'express';
import { errorMiddleware, AppError } from './errors.js';
import { logger } from './logger.js';

/** Tạo express app chuẩn cho mọi service. `routes(app)` để gắn router. */
export function createApp(routes, { jsonLimit = '1mb' } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: jsonLimit }));
  app.use((req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
      if (req.path !== '/health') logger.info(`${req.method} ${req.originalUrl} ${res.statusCode} ${Date.now() - start}ms`);
    });
    next();
  });
  app.get('/health', (req, res) => res.json({ status: 'ok', service: process.env.SERVICE_NAME }));
  routes(app);
  app.use((req, res) => res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Endpoint không tồn tại.' } }));
  app.use(errorMiddleware);
  return app;
}

export function startServer(app, port = process.env.PORT) {
  return new Promise((resolve) => {
    const server = app.listen(port, () => {
      logger.info(`listening on :${port}`);
      resolve(server);
    });
  });
}

/**
 * Gọi REST nội bộ sang service khác (service-to-service), kèm INTERNAL_API_KEY.
 * Ném AppError giữ nguyên status/code của service đích.
 */
export async function callService(baseUrl, path, { method = 'GET', body, timeoutMs = 5000 } = {}) {
  let response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { 'content-type': 'application/json', 'x-internal-key': process.env.INTERNAL_API_KEY },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new AppError(503, 'SERVICE_UNAVAILABLE', `Không kết nối được service ${baseUrl}: ${err.message}`);
  }
  const json = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new AppError(response.status, json.error?.code || 'UPSTREAM_ERROR', json.error?.message || `Upstream ${response.status}`);
  }
  return json.data;
}
