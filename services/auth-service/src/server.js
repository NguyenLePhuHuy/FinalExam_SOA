import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import {
  createApp, startServer, initDb, withTx, gatewayContext, requireAuth, asyncHandler, ok, validate,
  AppError, notFound, unauthorized, conflict, logger,
} from '../common/index.js';

const MIGRATION = `
CREATE TABLE IF NOT EXISTS users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email         VARCHAR(255) NOT NULL UNIQUE,
  password_hash VARCHAR(100) NOT NULL,
  full_name     VARCHAR(255) NOT NULL,
  phone         VARCHAR(30),
  role          VARCHAR(20)  NOT NULL CHECK (role IN ('CANDIDATE','HR','INTERVIEWER')),
  is_active     BOOLEAN      NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS refresh_tokens (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  CHAR(64) NOT NULL UNIQUE,
  expires_at  TIMESTAMPTZ NOT NULL,
  revoked_at  TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_refresh_user ON refresh_tokens(user_id);
`;

const ACCESS_TTL = process.env.ACCESS_TOKEN_TTL || '15m';
const REFRESH_DAYS = Number(process.env.REFRESH_TOKEN_TTL_DAYS || 7);
const sha256 = (s) => createHash('sha256').update(s).digest('hex');

const publicUser = (u) => ({
  id: u.id, email: u.email, fullName: u.full_name, phone: u.phone, role: u.role, isActive: u.is_active, createdAt: u.created_at,
});

const pool = await initDb(MIGRATION);
await seed();

async function issueTokens(user, client = pool) {
  const accessToken = jwt.sign(
    { sub: user.id, role: user.role, email: user.email, name: user.full_name },
    process.env.JWT_SECRET,
    { expiresIn: ACCESS_TTL, issuer: 'ats-auth' },
  );
  const refreshToken = randomBytes(48).toString('base64url');
  await client.query(
    `INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, now() + make_interval(days => $3))`,
    [user.id, sha256(refreshToken), REFRESH_DAYS],
  );
  return { accessToken, refreshToken, tokenType: 'Bearer', expiresIn: ACCESS_TTL, user: publicUser(user) };
}

async function createUser({ email, password, fullName, phone, role }) {
  const hash = await bcrypt.hash(password, 10);
  try {
    const { rows } = await pool.query(
      `INSERT INTO users (email, password_hash, full_name, phone, role) VALUES (lower($1), $2, $3, $4, $5) RETURNING *`,
      [email, hash, fullName, phone || null, role],
    );
    return rows[0];
  } catch (err) {
    if (err.code === '23505') throw conflict('Email đã được sử dụng.', 'EMAIL_EXISTS');
    throw err;
  }
}

async function seed() {
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM users');
  if (rows[0].n > 0) return;
  const accounts = [
    { email: process.env.SEED_HR_EMAIL || 'hr@ats.local', password: 'Hr@123456', fullName: 'Nguyễn Thị HR', role: 'HR' },
    { email: process.env.SEED_INTERVIEWER_EMAIL || 'interviewer@ats.local', password: 'Interviewer@123', fullName: 'Trần Văn Phỏng Vấn', role: 'INTERVIEWER' },
    { email: 'interviewer2@ats.local', password: 'Interviewer@123', fullName: 'Lê Minh Tech Lead', role: 'INTERVIEWER' },
    { email: process.env.SEED_CANDIDATE_EMAIL || 'candidate@ats.local', password: 'Candidate@123', fullName: 'Phạm Ứng Viên', role: 'CANDIDATE' },
  ];
  for (const a of accounts) await createUser(a);
  logger.info('seeded default accounts');
}

const passwordSchema = z.string().min(8, 'Mật khẩu tối thiểu 8 ký tự').max(72);
const registerSchema = z.object({
  email: z.string().email(),
  password: passwordSchema,
  fullName: z.string().trim().min(2).max(255),
  phone: z.string().trim().max(30).optional(),
});
const loginSchema = z.object({ email: z.string().email(), password: z.string().min(1) });
const refreshSchema = z.object({ refreshToken: z.string().min(10) });
const createStaffSchema = registerSchema.extend({ role: z.enum(['HR', 'INTERVIEWER']) });

const app = createApp((app) => {
  app.use(gatewayContext);

  // ---------- Public ----------
  app.post('/auth/register', asyncHandler(async (req, res) => {
    const body = validate(registerSchema, req.body);
    const user = await createUser({ ...body, role: 'CANDIDATE' });
    ok(res, await issueTokens(user), 201);
  }));

  app.post('/auth/login', asyncHandler(async (req, res) => {
    const { email, password } = validate(loginSchema, req.body);
    const { rows } = await pool.query('SELECT * FROM users WHERE email = lower($1)', [email]);
    const user = rows[0];
    if (!user || !(await bcrypt.compare(password, user.password_hash))) throw unauthorized('Email hoặc mật khẩu không đúng.');
    if (!user.is_active) throw new AppError(403, 'ACCOUNT_DISABLED', 'Tài khoản đã bị khoá.');
    ok(res, await issueTokens(user));
  }));

  // Refresh token rotation + phát hiện token bị dùng lại (reuse detection)
  app.post('/auth/refresh', asyncHandler(async (req, res) => {
    const { refreshToken } = validate(refreshSchema, req.body);
    const result = await withTx(pool, async (client) => {
      const { rows } = await client.query(
        `SELECT rt.*, u.email, u.full_name, u.role, u.phone, u.is_active, u.created_at AS u_created
           FROM refresh_tokens rt JOIN users u ON u.id = rt.user_id
          WHERE rt.token_hash = $1 FOR UPDATE OF rt`,
        [sha256(refreshToken)],
      );
      const rt = rows[0];
      if (!rt) throw unauthorized('Refresh token không hợp lệ.');
      if (rt.revoked_at) {
        await client.query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [rt.user_id]);
        throw unauthorized('Refresh token đã bị sử dụng. Vui lòng đăng nhập lại.');
      }
      if (new Date(rt.expires_at) < new Date()) throw unauthorized('Refresh token đã hết hạn.');
      if (!rt.is_active) throw new AppError(403, 'ACCOUNT_DISABLED', 'Tài khoản đã bị khoá.');
      await client.query('UPDATE refresh_tokens SET revoked_at = now() WHERE id = $1', [rt.id]);
      const user = { id: rt.user_id, email: rt.email, full_name: rt.full_name, role: rt.role, phone: rt.phone, is_active: rt.is_active, created_at: rt.u_created };
      return issueTokens(user, client);
    });
    ok(res, result);
  }));

  app.post('/auth/logout', asyncHandler(async (req, res) => {
    const { refreshToken } = validate(refreshSchema, req.body);
    await pool.query('UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL', [sha256(refreshToken)]);
    ok(res, { loggedOut: true });
  }));

  // ---------- Authenticated ----------
  app.get('/auth/me', requireAuth(), asyncHandler(async (req, res) => {
    const { rows } = await pool.query('SELECT * FROM users WHERE id = $1', [req.user.id]);
    if (!rows[0]) throw notFound();
    ok(res, publicUser(rows[0]));
  }));

  app.put('/auth/me', requireAuth(), asyncHandler(async (req, res) => {
    const body = validate(z.object({ fullName: z.string().trim().min(2).max(255), phone: z.string().trim().max(30).optional() }), req.body);
    const { rows } = await pool.query(
      'UPDATE users SET full_name = $2, phone = $3, updated_at = now() WHERE id = $1 RETURNING *',
      [req.user.id, body.fullName, body.phone || null],
    );
    ok(res, publicUser(rows[0]));
  }));

  app.post('/auth/change-password', requireAuth(), asyncHandler(async (req, res) => {
    const body = validate(z.object({ currentPassword: z.string(), newPassword: passwordSchema }), req.body);
    const { rows } = await pool.query('SELECT * FROM users WHERE id = $1', [req.user.id]);
    if (!(await bcrypt.compare(body.currentPassword, rows[0].password_hash))) throw new AppError(400, 'WRONG_PASSWORD', 'Mật khẩu hiện tại không đúng.');
    await pool.query('UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1', [req.user.id, await bcrypt.hash(body.newPassword, 10)]);
    await pool.query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [req.user.id]);
    ok(res, { changed: true });
  }));

  // ---------- HR quản lý tài khoản nhân sự ----------
  app.get('/auth/users', requireAuth('HR'), asyncHandler(async (req, res) => {
    const role = req.query.role;
    const { rows } = await pool.query(
      `SELECT * FROM users WHERE ($1::text IS NULL OR role = $1) ORDER BY created_at DESC`, [role || null],
    );
    ok(res, rows.map(publicUser));
  }));

  app.post('/auth/users', requireAuth('HR'), asyncHandler(async (req, res) => {
    const body = validate(createStaffSchema, req.body);
    ok(res, publicUser(await createUser(body)), 201);
  }));

  app.patch('/auth/users/:id/active', requireAuth('HR'), asyncHandler(async (req, res) => {
    const { isActive } = validate(z.object({ isActive: z.boolean() }), req.body);
    if (req.params.id === req.user.id) throw new AppError(400, 'BAD_REQUEST', 'Không thể tự khoá tài khoản của mình.');
    const { rows } = await pool.query('UPDATE users SET is_active = $2, updated_at = now() WHERE id = $1 RETURNING *', [req.params.id, isActive]);
    if (!rows[0]) throw notFound('Không tìm thấy người dùng.');
    if (!isActive) await pool.query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [req.params.id]);
    ok(res, publicUser(rows[0]));
  }));

  // ---------- Internal (service-to-service) ----------
  app.get('/internal/users/:id', asyncHandler(async (req, res) => {
    const { rows } = await pool.query('SELECT * FROM users WHERE id = $1', [req.params.id]);
    if (!rows[0]) throw notFound('Không tìm thấy người dùng.');
    ok(res, publicUser(rows[0]));
  }));

  app.get('/internal/users', asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT * FROM users WHERE is_active AND ($1::text IS NULL OR role = $1) ORDER BY full_name`, [req.query.role || null],
    );
    ok(res, rows.map(publicUser));
  }));
});

await startServer(app);
