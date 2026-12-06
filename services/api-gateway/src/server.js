import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';
import yaml from 'js-yaml';
import fs from 'node:fs';
import swaggerUi from 'swagger-ui-express';
import { createProxyMiddleware } from 'http-proxy-middleware';
import { logger } from '../common/logger.js';

/**
 * API GATEWAY – điểm vào duy nhất của hệ thống.
 *  1. Định tuyến /api/<resource> -> service tương ứng
 *  2. Xác thực JWT (Access Token) & phân quyền thô theo vai trò
 *  3. Gắn danh tính người dùng vào header x-user-* (+ x-internal-key) cho service phía sau
 */
const ROUTES = [
  { prefix: '/api/auth', target: process.env.AUTH_SERVICE_URL },
  { prefix: '/api/jobs', target: process.env.JOB_SERVICE_URL },
  { prefix: '/api/candidates', target: process.env.CANDIDATE_SERVICE_URL },
  { prefix: '/api/applications', target: process.env.CANDIDATE_SERVICE_URL },
  { prefix: '/api/availability', target: process.env.INTERVIEW_SERVICE_URL },
  { prefix: '/api/interviewers', target: process.env.INTERVIEW_SERVICE_URL },
  { prefix: '/api/interviews', target: process.env.INTERVIEW_SERVICE_URL },
  { prefix: '/api/evaluations', target: process.env.OFFER_SERVICE_URL },
  { prefix: '/api/offers', target: process.env.OFFER_SERVICE_URL },
  { prefix: '/api/notifications', target: process.env.NOTIFICATION_SERVICE_URL },
];

// Các endpoint không cần đăng nhập
const PUBLIC_RULES = [
  { method: 'POST', re: /^\/api\/auth\/(register|login|refresh|logout)$/ },
  { method: 'GET', re: /^\/api\/jobs(\/.*)?$/ },
  { method: '*', re: /^\/api\/offers\/respond\/[^/]+(\/pdf)?$/ },
];

// Phân quyền thô ở Gateway (service vẫn kiểm tra chi tiết lần nữa – defense in depth)
const ROLE_RULES = [
  { re: /^\/api\/auth\/users/, roles: ['HR'] },
  { re: /^\/api\/notifications/, roles: ['HR'] },
  { re: /^\/api\/interviewers/, roles: ['HR'] },
  { re: /^\/api\/availability/, roles: ['HR', 'INTERVIEWER'] },
  { re: /^\/api\/evaluations/, roles: ['HR', 'INTERVIEWER'] },
  { re: /^\/api\/candidates/, roles: ['CANDIDATE'] },
];

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: false }));
app.use(cors({ origin: true, credentials: true }));

app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => logger.info(`${req.method} ${req.originalUrl} ${res.statusCode} ${Date.now() - start}ms`));
  next();
});

app.get('/health', (req, res) => res.json({ status: 'ok', service: 'api-gateway' }));

// Swagger UI
const openapi = yaml.load(fs.readFileSync(new URL('../openapi.yaml', import.meta.url), 'utf8'));
app.get('/api/docs/openapi.json', (req, res) => res.json(openapi));
app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openapi, { customSiteTitle: 'ATS API Docs' }));

// Chống brute-force đăng nhập
app.use('/api/auth/login', rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false,
  message: { success: false, error: { code: 'TOO_MANY_REQUESTS', message: 'Bạn đăng nhập quá nhiều lần, thử lại sau.' } } }));

const deny = (res, status, code, message) => res.status(status).json({ success: false, error: { code, message } });

// Xác thực JWT + gắn header danh tính
app.use('/api', (req, res, next) => {
  for (const h of Object.keys(req.headers)) if (h.startsWith('x-user-') || h === 'x-internal-key') delete req.headers[h];

  const path = req.originalUrl.split('?')[0];
  const isPublic = PUBLIC_RULES.some((r) => (r.method === '*' || r.method === req.method) && r.re.test(path));
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');

  if (token) {
    try {
      const payload = jwt.verify(token, process.env.JWT_SECRET, { issuer: 'ats-auth' });
      req.headers['x-user-id'] = payload.sub;
      req.headers['x-user-role'] = payload.role;
      req.headers['x-user-email'] = payload.email;
      req.headers['x-user-name'] = encodeURIComponent(payload.name || '');
      req.user = payload;
    } catch (err) {
      if (!isPublic) {
        return deny(res, 401, err.name === 'TokenExpiredError' ? 'TOKEN_EXPIRED' : 'INVALID_TOKEN',
          err.name === 'TokenExpiredError' ? 'Access token đã hết hạn.' : 'Token không hợp lệ.');
      }
    }
  }
  if (!isPublic && !req.user) return deny(res, 401, 'UNAUTHORIZED', 'Vui lòng đăng nhập.');
  if (!isPublic) {
    const rule = ROLE_RULES.find((r) => r.re.test(path));
    if (rule && !rule.roles.includes(req.user.role)) return deny(res, 403, 'FORBIDDEN', 'Vai trò của bạn không được phép truy cập.');
  }
  req.headers['x-internal-key'] = process.env.INTERNAL_API_KEY;
  next();
});

for (const { prefix, target } of ROUTES) {
  app.use(createProxyMiddleware({
    target,
    changeOrigin: true,
    pathFilter: (path) => path === prefix || path.startsWith(`${prefix}/`) || path.startsWith(`${prefix}?`),
    pathRewrite: { '^/api': '' },
    proxyTimeout: 30000,
    on: {
      error: (err, req, res) => {
        logger.error(`proxy ${prefix} error: ${err.message}`);
        if (!res.headersSent) deny(res, 503, 'SERVICE_UNAVAILABLE', 'Dịch vụ tạm thời không khả dụng.');
      },
    },
  }));
}

app.use((req, res) => deny(res, 404, 'NOT_FOUND', 'Endpoint không tồn tại.'));

const port = process.env.PORT || 8080;
app.listen(port, () => logger.info(`api-gateway listening on :${port}`));
