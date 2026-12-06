import { unauthorized, forbidden } from './errors.js';

/**
 * Các service phía sau Gateway KHÔNG tự verify JWT.
 * Gateway verify JWT rồi gắn header x-user-* + x-internal-key.
 * Service chỉ tin header khi x-internal-key hợp lệ (chặn gọi trực tiếp giả mạo).
 */
export function gatewayContext(req, res, next) {
  if (req.path === '/health') return next();
  if (req.headers['x-internal-key'] !== process.env.INTERNAL_API_KEY) {
    return next(forbidden('Chỉ chấp nhận request đi qua API Gateway / service nội bộ.'));
  }
  const id = req.headers['x-user-id'];
  req.user = id
    ? {
        id,
        role: req.headers['x-user-role'],
        email: req.headers['x-user-email'],
        name: decodeURIComponent(req.headers['x-user-name'] || ''),
      }
    : null;
  next();
}

export const requireAuth = (...roles) => (req, res, next) => {
  if (!req.user) return next(unauthorized());
  if (roles.length && !roles.includes(req.user.role)) return next(forbidden());
  next();
};
