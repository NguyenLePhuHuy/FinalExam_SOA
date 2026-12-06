import multer from 'multer';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  createApp, startServer, initDb, withTx, gatewayContext, requireAuth, asyncHandler, ok, validate,
  AppError, notFound, forbidden, conflict, paginate, pageResult, rabbit, logger, callService,
  ensureBucket, putObject, removeObject, streamObject, OUTBOX_SQL, enqueueEvent, flushOutbox, startOutboxRelay,
  NonRetryableError,
} from '../common/index.js';
import { STATUSES, canTransition, computeMatching } from './domain.js';

const MIGRATION = `
CREATE TABLE IF NOT EXISTS candidates (
  id          UUID PRIMARY KEY,            -- = user id bên Auth Service (không FK chéo DB)
  email       VARCHAR(255) NOT NULL,
  full_name   VARCHAR(255) NOT NULL,
  phone       VARCHAR(30),
  headline    VARCHAR(255),
  location    VARCHAR(120),
  linkedin    VARCHAR(255),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS applications (
  id                 UUID PRIMARY KEY,
  job_id             UUID NOT NULL,
  job_title          VARCHAR(255) NOT NULL,          -- snapshot từ Job Service
  job_skills         TEXT[] NOT NULL DEFAULT '{}',
  job_min_experience INT NOT NULL DEFAULT 0,
  candidate_id       UUID NOT NULL REFERENCES candidates(id),
  candidate_email    VARCHAR(255) NOT NULL,
  candidate_name     VARCHAR(255) NOT NULL,
  cover_letter       TEXT,
  cv_file_key        VARCHAR(500) NOT NULL,          -- key object trong MinIO
  cv_original_name   VARCHAR(255) NOT NULL,
  cv_size_bytes      INT NOT NULL,
  status             VARCHAR(20) NOT NULL CHECK (status IN ('APPLIED','PARSING','SCREENING','INTERVIEW','OFFERED','HIRED','REJECTED')),
  parse_status       VARCHAR(10) NOT NULL DEFAULT 'PENDING' CHECK (parse_status IN ('PENDING','DONE','FAILED')),
  parse_error        TEXT,
  parsed_data        JSONB,
  matching_score     NUMERIC(5,1),
  matched_skills     TEXT[] NOT NULL DEFAULT '{}',
  missing_skills     TEXT[] NOT NULL DEFAULT '{}',
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (job_id, candidate_id)
);
CREATE INDEX IF NOT EXISTS idx_app_job_status ON applications(job_id, status);
CREATE INDEX IF NOT EXISTS idx_app_candidate ON applications(candidate_id);
CREATE TABLE IF NOT EXISTS application_status_history (
  id             BIGSERIAL PRIMARY KEY,
  application_id UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  from_status    VARCHAR(20),
  to_status      VARCHAR(20) NOT NULL,
  note           TEXT,
  changed_by     VARCHAR(100) NOT NULL,
  changed_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_hist_app ON application_status_history(application_id);
${OUTBOX_SQL}
`;

const MAX_MB = Number(process.env.MAX_CV_SIZE_MB || 5);
const JOB_URL = process.env.JOB_SERVICE_URL;

const toApp = (r) => r && ({
  id: r.id, jobId: r.job_id, jobTitle: r.job_title, jobSkills: r.job_skills, jobMinExperience: r.job_min_experience,
  candidateId: r.candidate_id, candidateEmail: r.candidate_email, candidateName: r.candidate_name, coverLetter: r.cover_letter,
  cvOriginalName: r.cv_original_name, cvSizeBytes: r.cv_size_bytes, cvFileKey: r.cv_file_key,
  status: r.status, parseStatus: r.parse_status, parseError: r.parse_error, parsedData: r.parsed_data,
  matchingScore: r.matching_score, matchedSkills: r.matched_skills, missingSkills: r.missing_skills,
  createdAt: r.created_at, updatedAt: r.updated_at,
});

const pool = await initDb(MIGRATION);
await ensureBucket();
await rabbit.connect();
startOutboxRelay(pool);

/** Chuyển trạng thái có kiểm tra state machine + ghi lịch sử + phát event (trong transaction). */
async function transition(client, appId, to, { note, by, strict = true } = {}) {
  const { rows } = await client.query('SELECT * FROM applications WHERE id = $1 FOR UPDATE', [appId]);
  const app = rows[0];
  if (!app) throw notFound('Không tìm thấy đơn ứng tuyển.');
  if (app.status === to) return { app, changed: false }; // idempotent
  if (!canTransition(app.status, to)) {
    if (!strict) return { app, changed: false };
    throw new AppError(409, 'INVALID_TRANSITION', `Không thể chuyển ${app.status} → ${to}.`);
  }
  const { rows: updated } = await client.query(
    'UPDATE applications SET status = $2, updated_at = now() WHERE id = $1 RETURNING *', [appId, to],
  );
  await client.query(
    'INSERT INTO application_status_history (application_id, from_status, to_status, note, changed_by) VALUES ($1,$2,$3,$4,$5)',
    [appId, app.status, to, note || null, by],
  );
  await enqueueEvent(client, 'application.status_changed', {
    applicationId: appId, from: app.status, to, note: note || null, jobId: app.job_id, jobTitle: app.job_title,
    candidateId: app.candidate_id, candidateEmail: app.candidate_email, candidateName: app.candidate_name,
  });
  return { app: updated[0], changed: true };
}

async function ensureCandidate(client, user) {
  await client.query(
    `INSERT INTO candidates (id, email, full_name) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING`,
    [user.id, user.email, user.name || user.email],
  );
  const { rows } = await client.query('SELECT * FROM candidates WHERE id = $1', [user.id]);
  return rows[0];
}

function canView(user, app) {
  if (user.role === 'HR' || user.role === 'INTERVIEWER') return true;
  return user.role === 'CANDIDATE' && app.candidate_id === user.id;
}

// ===================== CONSUMERS (RabbitMQ) =====================

// CV Parser Worker trả kết quả bóc tách
await rabbit.subscribe('candidate.cv.parsed', ['cv.parsed'], async ({ data }) => {
  await withTx(pool, async (client) => {
    const { rows } = await client.query('SELECT * FROM applications WHERE id = $1 FOR UPDATE', [data.applicationId]);
    const app = rows[0];
    if (!app) throw new NonRetryableError(`application ${data.applicationId} not found`);
    if (app.parse_status === 'DONE') return; // idempotent (message trùng)
    const m = computeMatching(data.parsed || {}, app.job_skills, app.job_min_experience);
    await client.query(
      `UPDATE applications SET parse_status = 'DONE', parse_error = NULL, parsed_data = $2, matching_score = $3,
              matched_skills = $4, missing_skills = $5, updated_at = now() WHERE id = $1`,
      [app.id, JSON.stringify({ ...data.parsed, meta: data.meta }), m.score, m.matched, m.missing],
    );
    await transition(client, app.id, 'SCREENING', { note: `CV đã được phân tích. Điểm khớp JD: ${m.score}`, by: 'cv-parser-worker', strict: false });
    await enqueueEvent(client, 'application.received', {
      applicationId: app.id, jobId: app.job_id, jobTitle: app.job_title, candidateEmail: app.candidate_email,
      candidateName: app.candidate_name, matchingScore: m.score, parseStatus: 'DONE', appliedAt: app.created_at,
    });
  });
  flushOutbox(pool);
});

// Worker không đọc được file (hỏng / quá thời gian) -> vẫn chuyển SCREENING để HR xem tay
await rabbit.subscribe('candidate.cv.parse_failed', ['cv.parse_failed'], async ({ data }) => {
  await withTx(pool, async (client) => {
    const { rows } = await client.query('SELECT * FROM applications WHERE id = $1 FOR UPDATE', [data.applicationId]);
    const app = rows[0];
    if (!app) throw new NonRetryableError(`application ${data.applicationId} not found`);
    if (app.parse_status !== 'PENDING') return;
    await client.query(`UPDATE applications SET parse_status = 'FAILED', parse_error = $2, updated_at = now() WHERE id = $1`, [app.id, data.reason]);
    await transition(client, app.id, 'SCREENING', { note: `Không phân tích được CV (${data.reason}). Cần HR xem thủ công.`, by: 'cv-parser-worker', strict: false });
    await enqueueEvent(client, 'application.received', {
      applicationId: app.id, jobId: app.job_id, jobTitle: app.job_title, candidateEmail: app.candidate_email,
      candidateName: app.candidate_name, matchingScore: null, parseStatus: 'FAILED', appliedAt: app.created_at,
    });
  });
  flushOutbox(pool);
});

// Đồng bộ trạng thái từ Interview Service & Offer Service (event-driven)
const WORKFLOW_MAP = {
  'interview.scheduled': { to: 'INTERVIEW', note: (d) => `Đã đặt lịch phỏng vấn lúc ${d.startAt}` },
  'offer.sent': { to: 'OFFERED', note: () => 'Đã gửi thư mời nhận việc' },
  'offer.accepted': { to: 'HIRED', note: () => 'Ứng viên đã chấp nhận offer' },
  'offer.declined': { to: 'REJECTED', note: (d) => `Ứng viên từ chối offer${d.reason ? `: ${d.reason}` : ''}` },
  'offer.expired': { to: 'REJECTED', note: () => 'Offer hết hạn mà ứng viên không phản hồi' },
};
await rabbit.subscribe('candidate.workflow', Object.keys(WORKFLOW_MAP), async ({ type, data, source }) => {
  const rule = WORKFLOW_MAP[type];
  await withTx(pool, (client) => transition(client, data.applicationId, rule.to, { note: rule.note(data), by: source || type, strict: false }));
  flushOutbox(pool);
});

// ===================== HTTP =====================
const upload = multer({ storage: multer.memoryStorage(), defParamCharset: 'utf8', limits: { fileSize: MAX_MB * 1024 * 1024, files: 1 } });

const app = createApp((app) => {
  app.use(gatewayContext);

  // ---------- Hồ sơ ứng viên ----------
  app.get('/candidates/me', requireAuth('CANDIDATE'), asyncHandler(async (req, res) => {
    const c = await ensureCandidate(pool, req.user);
    ok(res, { id: c.id, email: c.email, fullName: c.full_name, phone: c.phone, headline: c.headline, location: c.location, linkedin: c.linkedin });
  }));

  app.put('/candidates/me', requireAuth('CANDIDATE'), asyncHandler(async (req, res) => {
    const b = validate(z.object({
      fullName: z.string().trim().min(2).max(255), phone: z.string().max(30).optional().nullable(),
      headline: z.string().max(255).optional().nullable(), location: z.string().max(120).optional().nullable(),
      linkedin: z.string().max(255).optional().nullable(),
    }), req.body);
    await ensureCandidate(pool, req.user);
    const { rows } = await pool.query(
      `UPDATE candidates SET full_name=$2, phone=$3, headline=$4, location=$5, linkedin=$6, updated_at=now() WHERE id=$1 RETURNING *`,
      [req.user.id, b.fullName, b.phone, b.headline, b.location, b.linkedin],
    );
    const c = rows[0];
    ok(res, { id: c.id, email: c.email, fullName: c.full_name, phone: c.phone, headline: c.headline, location: c.location, linkedin: c.linkedin });
  }));

  // ---------- Nộp hồ sơ (bất đồng bộ, trả 202) ----------
  app.post('/applications', requireAuth('CANDIDATE'), upload.single('cv'), asyncHandler(async (req, res) => {
    const { jobId, coverLetter } = validate(z.object({ jobId: z.string().uuid(), coverLetter: z.string().max(5000).optional() }), req.body);
    const file = req.file;
    if (!file) throw new AppError(400, 'CV_REQUIRED', 'Vui lòng đính kèm CV định dạng PDF (field "cv").');
    // Kiểm tra MIME type THẬT bằng magic bytes, không tin Content-Type/đuôi file do client gửi
    if (file.buffer.length < 5 || file.buffer.subarray(0, 5).toString('latin1') !== '%PDF-') {
      throw new AppError(415, 'INVALID_FILE_TYPE', 'File không phải PDF hợp lệ.');
    }

    const job = await callService(JOB_URL, `/internal/jobs/${jobId}`);
    if (!job.acceptingApplications) throw new AppError(409, 'JOB_CLOSED', 'Tin tuyển dụng đã đóng hoặc hết hạn nộp hồ sơ.');

    const { rows: dup } = await pool.query('SELECT id FROM applications WHERE job_id = $1 AND candidate_id = $2', [jobId, req.user.id]);
    if (dup[0]) throw conflict('Bạn đã nộp hồ sơ cho vị trí này rồi.', 'ALREADY_APPLIED');

    const applicationId = randomUUID();
    const fileKey = `cvs/${req.user.id}/${applicationId}.pdf`;
    await putObject(fileKey, file.buffer, 'application/pdf');

    let created;
    try {
      created = await withTx(pool, async (client) => {
        const c = await ensureCandidate(client, req.user);
        const originalName = file.originalname || 'cv.pdf';
        const { rows } = await client.query(
          `INSERT INTO applications (id, job_id, job_title, job_skills, job_min_experience, candidate_id, candidate_email, candidate_name,
                                     cover_letter, cv_file_key, cv_original_name, cv_size_bytes, status)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'APPLIED') RETURNING *`,
          [applicationId, jobId, job.title, job.skills, job.minExperienceYears, c.id, c.email, c.full_name,
            coverLetter || null, fileKey, originalName, file.size],
        );
        await client.query(
          `INSERT INTO application_status_history (application_id, from_status, to_status, note, changed_by) VALUES ($1, NULL, 'APPLIED', 'Ứng viên nộp hồ sơ', $2)`,
          [applicationId, req.user.id],
        );
        await transition(client, applicationId, 'PARSING', { note: 'Đã đưa CV vào hàng đợi phân tích', by: 'candidate-service' });
        await enqueueEvent(client, 'cv.uploaded', {
          applicationId, jobId, candidateId: c.id, fileKey, originalName,
          jobSkills: job.skills, minExperienceYears: job.minExperienceYears,
        });
        return rows[0];
      });
    } catch (err) {
      await removeObject(fileKey); // bù trừ: xoá file nếu ghi DB thất bại
      if (err.code === '23505') throw conflict('Bạn đã nộp hồ sơ cho vị trí này rồi.', 'ALREADY_APPLIED');
      throw err;
    }
    flushOutbox(pool);
    ok(res, {
      applicationId: created.id, status: 'PARSING',
      message: 'Hồ sơ đã được tiếp nhận và đang được xử lý. Bạn sẽ nhận email xác nhận trong ít phút.',
    }, 202);
  }));

  app.get('/applications/me', requireAuth('CANDIDATE'), asyncHandler(async (req, res) => {
    const { rows } = await pool.query('SELECT * FROM applications WHERE candidate_id = $1 ORDER BY created_at DESC', [req.user.id]);
    ok(res, rows.map(toApp));
  }));

  app.get('/applications/stats', requireAuth('HR'), asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT status, count(*)::int AS count FROM applications WHERE ($1::uuid IS NULL OR job_id = $1) GROUP BY status`,
      [req.query.jobId || null],
    );
    const byStatus = Object.fromEntries(STATUSES.map((s) => [s, 0]));
    for (const r of rows) byStatus[r.status] = r.count;
    const { rows: perJob } = await pool.query(
      `SELECT job_id, job_title, count(*)::int AS total, round(avg(matching_score), 1) AS avg_score FROM applications GROUP BY job_id, job_title`,
    );
    ok(res, { byStatus, total: rows.reduce((s, r) => s + r.count, 0), perJob: perJob.map((r) => ({ jobId: r.job_id, jobTitle: r.job_title, total: r.total, avgScore: r.avg_score })) });
  }));

  app.get('/applications', requireAuth('HR', 'INTERVIEWER'), asyncHandler(async (req, res) => {
    const { page, limit, offset } = paginate(req.query);
    const where = []; const params = [];
    const add = (sql, v) => { params.push(v); where.push(sql.replaceAll('$?', `$${params.length}`)); };
    if (req.query.jobId) add('job_id = $?::uuid', req.query.jobId);
    if (req.query.status) add('status = ANY($?::text[])', String(req.query.status).split(','));
    if (req.query.q) add('(candidate_name ILIKE $? OR candidate_email ILIKE $?)', `%${req.query.q}%`);
    if (req.query.minScore) add('matching_score >= $?', Number(req.query.minScore));
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const order = req.query.sort === 'newest' ? 'created_at DESC' : 'matching_score DESC NULLS LAST, created_at DESC';
    const [{ rows }, { rows: c }] = await Promise.all([
      pool.query(`SELECT * FROM applications ${whereSql} ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}`, params),
      pool.query(`SELECT count(*)::int AS total FROM applications ${whereSql}`, params),
    ]);
    ok(res, pageResult(rows.map(toApp), c[0].total, { page, limit }));
  }));

  app.get('/applications/:id', requireAuth(), asyncHandler(async (req, res) => {
    const { rows } = await pool.query('SELECT * FROM applications WHERE id::text = $1', [req.params.id]);
    if (!rows[0]) throw notFound('Không tìm thấy đơn ứng tuyển.');
    if (!canView(req.user, rows[0])) throw forbidden();
    const { rows: history } = await pool.query(
      'SELECT from_status, to_status, note, changed_by, changed_at FROM application_status_history WHERE application_id = $1 ORDER BY id',
      [rows[0].id],
    );
    ok(res, { ...toApp(rows[0]), history: history.map((h) => ({ from: h.from_status, to: h.to_status, note: h.note, changedBy: h.changed_by, changedAt: h.changed_at })) });
  }));

  // Tải CV: stream từ MinIO qua service (không lộ MinIO, kiểm tra quyền)
  app.get('/applications/:id/cv', requireAuth(), asyncHandler(async (req, res) => {
    const { rows } = await pool.query('SELECT * FROM applications WHERE id::text = $1', [req.params.id]);
    if (!rows[0]) throw notFound('Không tìm thấy đơn ứng tuyển.');
    if (!canView(req.user, rows[0])) throw forbidden();
    await streamObject(res, rows[0].cv_file_key, rows[0].cv_original_name);
  }));

  // HR chuyển trạng thái thủ công (loại hồ sơ / đưa vào sàng lọc khi parser kẹt)
  app.patch('/applications/:id/status', requireAuth('HR'), asyncHandler(async (req, res) => {
    const { status, note } = validate(z.object({ status: z.enum(['SCREENING', 'REJECTED']), note: z.string().max(1000).optional() }), req.body);
    const { app: updated } = await withTx(pool, (client) => transition(client, req.params.id, status, { note: note || `HR chuyển sang ${status}`, by: req.user.email }));
    flushOutbox(pool);
    ok(res, toApp(updated));
  }));

  // ---------- Internal (Interview / Offer Service gọi REST kiểm tra hợp lệ) ----------
  app.get('/internal/applications/:id', asyncHandler(async (req, res) => {
    const { rows } = await pool.query('SELECT * FROM applications WHERE id::text = $1', [req.params.id]);
    if (!rows[0]) throw notFound('Không tìm thấy đơn ứng tuyển.');
    ok(res, toApp(rows[0]));
  }));
});

await startServer(app);
logger.info(`max CV size ${MAX_MB}MB`);
