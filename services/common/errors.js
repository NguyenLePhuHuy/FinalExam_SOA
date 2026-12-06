import { ZodError } from 'zod';
import { logger } from './logger.js';

export class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (message, details) => new AppError(400, 'BAD_REQUEST', message, details);
export const unauthorized = (message = 'Vui lòng đăng nhập.') => new AppError(401, 'UNAUTHORIZED', message);
export const forbidden = (message = 'Bạn không có quyền thực hiện thao tác này.') => new AppError(403, 'FORBIDDEN', message);
export const notFound = (message = 'Không tìm thấy tài nguyên.') => new AppError(404, 'NOT_FOUND', message);
export const conflict = (message, code = 'CONFLICT') => new AppError(409, code, message);

export const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export const ok = (res, data, status = 200) => res.status(status).json({ success: true, data });

/** Parse body/query bằng zod schema; ném 400 nếu sai. */
export function validate(schema, value) {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Dữ liệu không hợp lệ.', result.error.flatten());
  }
  return result.data;
}

// eslint-disable-next-line no-unused-vars
export function errorMiddleware(err, req, res, next) {
  let status = err.status || 500;
  let code = err.code && typeof err.code === 'string' && status !== 500 ? err.code : 'INTERNAL_ERROR';
  let message = err.message;
  let details = err.details;

  if (err instanceof ZodError) {
    status = 400; code = 'VALIDATION_ERROR'; message = 'Dữ liệu không hợp lệ.'; details = err.flatten();
  } else if (err.name === 'MulterError') {
    status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    code = err.code;
    message = err.code === 'LIMIT_FILE_SIZE' ? 'File vượt quá dung lượng cho phép.' : err.message;
  } else if (err.code === '23505') { // unique_violation (Postgres)
    status = 409; code = 'DUPLICATE'; message = 'Dữ liệu đã tồn tại.'; details = err.detail;
  } else if (err.code === '23P01') { // exclusion_violation (Postgres)
    status = 409; code = 'SCHEDULE_CONFLICT'; message = 'Khung giờ bị trùng lịch.'; details = err.detail;
  } else if (err.type === 'entity.parse.failed') {
    status = 400; code = 'INVALID_JSON'; message = 'JSON không hợp lệ.';
  }

  if (status >= 500) {
    logger.error(`${req.method} ${req.originalUrl} failed`, err);
    message = 'Hệ thống đang gặp sự cố. Vui lòng thử lại.';
  }
  res.status(status).json({ success: false, error: { code, message, details } });
}
