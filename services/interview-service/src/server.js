import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import {
  createApp, startServer, initDb, withTx, gatewayContext, requireAuth, asyncHandler, ok, validate,
  AppError, notFound, forbidden, rabbit, logger, callService, OUTBOX_SQL, enqueueEvent, flushOutbox, startOutboxRelay,
} from '../common/index.js';
import { buildIcs } from './ics.js';

const MIGRATION = `
CREATE TABLE IF NOT EXISTS interviewer_availability (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  interviewer_id UUID NOT NULL,
  start_at       TIMESTAMPTZ NOT NULL,
  end_at         TIMESTAMPTZ NOT NULL,
  note           VARCHAR(255),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (end_at > start_at),
  -- không cho 2 khung giờ rảnh của cùng 1 interviewer chồng nhau
  CONSTRAINT availability_no_overlap EXCLUDE USING gist (interviewer_id WITH =, tstzrange(start_at, end_at) WITH &&)
);
CREATE TABLE IF NOT EXISTS interviews (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id    UUID NOT NULL,
  job_id            UUID NOT NULL,
  job_title         VARCHAR(255) NOT NULL,
  round             INT NOT NULL DEFAULT 1,
  candidate_id      UUID NOT NULL,
  candidate_email   VARCHAR(255) NOT NULL,
  candidate_name    VARCHAR(255) NOT NULL,
  interviewer_id    UUID NOT NULL,
  interviewer_email VARCHAR(255) NOT NULL,
  interviewer_name  VARCHAR(255) NOT NULL,
  start_at          TIMESTAMPTZ NOT NULL,
  end_at            TIMESTAMPTZ NOT NULL,
  mode              VARCHAR(10) NOT NULL DEFAULT 'ONLINE' CHECK (mode IN ('ONLINE','ONSITE')),
  location          VARCHAR(255),
  meeting_link      VARCHAR(500),
  note              TEXT,
  status            VARCHAR(12) NOT NULL DEFAULT 'SCHEDULED' CHECK (status IN ('SCHEDULED','COMPLETED','CANCELLED')),
  sequence          INT NOT NULL DEFAULT 0,
  created_by        UUID,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (end_at > start_at),
  -- CONFLICT DETECTION Ở MỨC DB: 1 interviewer / 1 ứng viên không thể có 2 buổi phỏng vấn trùng giờ
  CONSTRAINT interviewer_no_double_booking EXCLUDE USING gist
    (interviewer_id WITH =, tstzrange(start_at, end_at) WITH &&) WHERE (status = 'SCHEDULED'),
  CONSTRAINT candidate_no_double_booking EXCLUDE USING gist
    (candidate_id WITH =, tstzrange(start_at, end_at) WITH &&) WHERE (status = 'SCHEDULED')
);
CREATE INDEX IF NOT EXISTS idx_interviews_app ON interviews(application_id);
CREATE INDEX IF NOT EXISTS idx_interviews_interviewer ON interviews(interviewer_id, start_at);
${OUTBOX_SQL}
`;

const COMPANY = process.env.COMPANY_NAME || 'NT Tech';
const ORGANIZER = { name: `${COMPANY} Recruitment`, email: process.env.MAIL_FROM_ADDRESS || 'no-reply@ats.local' };
const AUTH_URL = process.env.AUTH_SERVICE_URL;
const CANDIDATE_URL = process.env.CANDIDATE_SERVICE_URL;

const toInterview = (r) => r && ({
  id: r.id, applicationId: r.application_id, jobId: r.job_id, jobTitle: r.job_title, round: r.round,
  candidateId: r.candidate_id, candidateEmail: r.candidate_email, candidateName: r.candidate_name,
  interviewerId: r.interviewer_id, interviewerEmail: r.interviewer_email, interviewerName: r.interviewer_name,
  startAt: r.start_at, endAt: r.end_at, mode: r.mode, location: r.location, meetingLink: r.meeting_link, note: r.note,
  status: r.status, sequence: r.sequence, createdAt: r.created_at, updatedAt: r.updated_at,
});
const toSlot = (r) => ({ id: r.id, interviewerId: r.interviewer_id, startAt: r.start_at, endAt: r.end_at, note: r.note });

const pool = await initDb(MIGRATION);
await rabbit.connect();
startOutboxRelay(pool);

const vnTime = (d) => new Date(d).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'full', timeStyle: 'short' });

function icsFor(iv, { method = 'REQUEST', status = 'CONFIRMED' } = {}) {
  return buildIcs({
    uid: `interview-${iv.id}@ats.local`,
    sequence: iv.sequence,
    method, status,
    start: iv.start_at, end: iv.end_at,
    summary: `[${COMPANY}] Phỏng vấn ${iv.job_title} – ${iv.candidate_name}`,
    description: `Phỏng vấn vòng ${iv.round} vị trí ${iv.job_title}.\nỨng viên: ${iv.candidate_name} (${iv.candidate_email})\n`
      + `Người phỏng vấn: ${iv.interviewer_name} (${iv.interviewer_email})\n`
      + (iv.meeting_link ? `Link họp trực tuyến: ${iv.meeting_link}\n` : '') + (iv.location ? `Địa điểm: ${iv.location}\n` : '')
      + (iv.note ? `Ghi chú: ${iv.note}` : ''),
    location: iv.mode === 'ONSITE' ? iv.location : iv.meeting_link,
    url: iv.meeting_link || undefined,
    organizer: ORGANIZER,
    attendees: [{ name: iv.candidate_name, email: iv.candidate_email }, { name: iv.interviewer_name, email: iv.interviewer_email }],
  });
}

function eventPayload(iv, extra = {}) {
  return {
    interviewId: iv.id, applicationId: iv.application_id, jobId: iv.job_id, jobTitle: iv.job_title, round: iv.round,
    candidate: { id: iv.candidate_id, email: iv.candidate_email, name: iv.candidate_name },
    interviewer: { id: iv.interviewer_id, email: iv.interviewer_email, name: iv.interviewer_name },
    startAt: iv.start_at, endAt: iv.end_at, startAtText: vnTime(iv.start_at),
    mode: iv.mode, location: iv.location, meetingLink: iv.meeting_link, note: iv.note, sequence: iv.sequence,
    ...extra,
  };
}

const genMeetingLink = () => `https://meet.jit.si/NTTech-Interview-${randomBytes(6).toString('hex')}`;

function mapConflict(err) {
  if (err.code === '23P01') {
    if (err.constraint === 'candidate_no_double_booking') return new AppError(409, 'CANDIDATE_CONFLICT', 'Ứng viên đã có lịch phỏng vấn khác trùng khung giờ này.');
    if (err.constraint === 'interviewer_no_double_booking') return new AppError(409, 'INTERVIEWER_CONFLICT', 'Người phỏng vấn đã có lịch khác trùng khung giờ này.');
    if (err.constraint === 'availability_no_overlap') return new AppError(409, 'AVAILABILITY_OVERLAP', 'Khung giờ rảnh bị chồng lên khung giờ đã khai báo.');
  }
  return err;
}

async function assertWithinAvailability(client, interviewerId, start, end) {
  const { rows } = await client.query(
    `SELECT 1 FROM interviewer_availability WHERE interviewer_id = $1 AND start_at <= $2 AND end_at >= $3 LIMIT 1`,
    [interviewerId, start, end],
  );
  if (!rows[0]) throw new AppError(409, 'OUTSIDE_AVAILABILITY', 'Khung giờ nằm ngoài lịch rảnh của người phỏng vấn.');
}

async function getInterviewer(id) {
  const u = await callService(AUTH_URL, `/internal/users/${id}`);
  if (u.role !== 'INTERVIEWER' && u.role !== 'HR') throw new AppError(400, 'NOT_INTERVIEWER', 'Người được chọn không phải Interviewer.');
  if (!u.isActive) throw new AppError(400, 'INTERVIEWER_INACTIVE', 'Tài khoản Interviewer đã bị khoá.');
  return u;
}

// Seed lịch rảnh mặc định (T2–T6, 09:00–17:00 giờ VN, 14 ngày tới) cho interviewer chưa khai báo – để demo nhanh
async function seedAvailability() {
  for (let attempt = 1; attempt <= 30; attempt++) {
    try {
      const users = await callService(AUTH_URL, '/internal/users?role=INTERVIEWER');
      for (const u of users) {
        const { rows } = await pool.query('SELECT 1 FROM interviewer_availability WHERE interviewer_id = $1 AND end_at > now() LIMIT 1', [u.id]);
        if (rows[0]) continue;
        await pool.query(
          `INSERT INTO interviewer_availability (interviewer_id, start_at, end_at, note)
           SELECT $1, (d::date + time '09:00') AT TIME ZONE 'Asia/Ho_Chi_Minh', (d::date + time '17:00') AT TIME ZONE 'Asia/Ho_Chi_Minh', 'Lịch rảnh mặc định'
             FROM generate_series((now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date + 1, (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date + 14, interval '1 day') AS d
            WHERE extract(isodow FROM d) < 6
           ON CONFLICT DO NOTHING`,
          [u.id],
        );
        logger.info(`seeded availability for ${u.email}`);
      }
      return;
    } catch (err) {
      logger.warn(`seedAvailability retry ${attempt}: ${err.message}`);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}
seedAvailability();

// Interviewer nộp phiếu đánh giá -> đánh dấu buổi phỏng vấn COMPLETED
await rabbit.subscribe('interview.evaluation_submitted', ['evaluation.submitted'], async ({ data }) => {
  if (!data.interviewId) return;
  await pool.query(`UPDATE interviews SET status = 'COMPLETED', updated_at = now() WHERE id = $1 AND status = 'SCHEDULED'`, [data.interviewId]);
});

const isoDate = z.string().datetime({ offset: true });
const scheduleSchema = z.object({
  applicationId: z.string().uuid(),
  interviewerId: z.string().uuid(),
  startAt: isoDate,
  durationMinutes: z.number().int().min(15).max(480).default(60),
  mode: z.enum(['ONLINE', 'ONSITE']).default('ONLINE'),
  location: z.string().max(255).optional().nullable(),
  meetingLink: z.string().url().max(500).optional().nullable().or(z.literal('')),
  note: z.string().max(2000).optional().nullable(),
  skipAvailabilityCheck: z.boolean().optional(),
});

const app = createApp((app) => {
  app.use(gatewayContext);

  // ---------- Lịch rảnh của Interviewer ----------
  app.get('/availability', requireAuth('HR', 'INTERVIEWER'), asyncHandler(async (req, res) => {
    const interviewerId = req.user.role === 'INTERVIEWER' ? req.user.id : req.query.interviewerId;
    if (!interviewerId) throw new AppError(400, 'BAD_REQUEST', 'Thiếu interviewerId.');
    const from = req.query.from || new Date().toISOString();
    const to = req.query.to || new Date(Date.now() + 30 * 86400000).toISOString();
    const [{ rows: slots }, { rows: booked }] = await Promise.all([
      pool.query('SELECT * FROM interviewer_availability WHERE interviewer_id = $1 AND end_at >= $2 AND start_at <= $3 ORDER BY start_at', [interviewerId, from, to]),
      pool.query(`SELECT * FROM interviews WHERE interviewer_id = $1 AND status = 'SCHEDULED' AND end_at >= $2 AND start_at <= $3 ORDER BY start_at`, [interviewerId, from, to]),
    ]);
    ok(res, { interviewerId, slots: slots.map(toSlot), booked: booked.map((b) => ({ id: b.id, startAt: b.start_at, endAt: b.end_at, candidateName: b.candidate_name, jobTitle: b.job_title })) });
  }));

  app.post('/availability', requireAuth('HR', 'INTERVIEWER'), asyncHandler(async (req, res) => {
    const b = validate(z.object({ startAt: isoDate, endAt: isoDate, note: z.string().max(255).optional(), interviewerId: z.string().uuid().optional() }), req.body);
    const interviewerId = req.user.role === 'INTERVIEWER' ? req.user.id : b.interviewerId;
    if (!interviewerId) throw new AppError(400, 'BAD_REQUEST', 'Thiếu interviewerId.');
    if (new Date(b.endAt) <= new Date(b.startAt)) throw new AppError(400, 'BAD_RANGE', 'Giờ kết thúc phải sau giờ bắt đầu.');
    if (new Date(b.endAt) < new Date()) throw new AppError(400, 'PAST_SLOT', 'Không thể khai báo lịch rảnh trong quá khứ.');
    try {
      const { rows } = await pool.query(
        'INSERT INTO interviewer_availability (interviewer_id, start_at, end_at, note) VALUES ($1,$2,$3,$4) RETURNING *',
        [interviewerId, b.startAt, b.endAt, b.note || null],
      );
      ok(res, toSlot(rows[0]), 201);
    } catch (err) { throw mapConflict(err); }
  }));

  app.delete('/availability/:id', requireAuth('HR', 'INTERVIEWER'), asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `DELETE FROM interviewer_availability WHERE id::text = $1 AND ($2::uuid IS NULL OR interviewer_id = $2) RETURNING id`,
      [req.params.id, req.user.role === 'INTERVIEWER' ? req.user.id : null],
    );
    if (!rows[0]) throw notFound('Không tìm thấy khung giờ.');
    ok(res, { deleted: true });
  }));

  // HR xem danh sách interviewer kèm số giờ rảnh / số buổi đã nhận
  app.get('/interviewers', requireAuth('HR'), asyncHandler(async (req, res) => {
    const users = await callService(AUTH_URL, '/internal/users?role=INTERVIEWER');
    const { rows } = await pool.query(
      `SELECT u.id,
              (SELECT count(*)::int FROM interviewer_availability a WHERE a.interviewer_id = u.id AND a.end_at > now()) AS upcoming_slots,
              (SELECT count(*)::int FROM interviews i WHERE i.interviewer_id = u.id AND i.status = 'SCHEDULED' AND i.start_at > now()) AS upcoming_interviews
         FROM unnest($1::uuid[]) AS u(id)`,
      [users.map((u) => u.id)],
    );
    const stats = Object.fromEntries(rows.map((r) => [r.id, r]));
    ok(res, users.map((u) => ({ ...u, upcomingSlots: stats[u.id]?.upcoming_slots || 0, upcomingInterviews: stats[u.id]?.upcoming_interviews || 0 })));
  }));

  // ---------- Đặt lịch phỏng vấn ----------
  app.post('/interviews', requireAuth('HR'), asyncHandler(async (req, res) => {
    const b = validate(scheduleSchema, req.body);
    const start = new Date(b.startAt);
    const end = new Date(start.getTime() + b.durationMinutes * 60000);
    if (start < new Date()) throw new AppError(400, 'PAST_TIME', 'Không thể đặt lịch trong quá khứ.');
    if (b.mode === 'ONSITE' && !b.location) throw new AppError(400, 'LOCATION_REQUIRED', 'Phỏng vấn trực tiếp cần địa điểm.');

    // REST sang Candidate Service kiểm tra đơn ứng tuyển hợp lệ
    const application = await callService(CANDIDATE_URL, `/internal/applications/${b.applicationId}`);
    if (!['SCREENING', 'INTERVIEW'].includes(application.status)) {
      throw new AppError(409, 'INVALID_APPLICATION_STATUS', `Đơn ứng tuyển đang ở trạng thái ${application.status}, không thể đặt lịch phỏng vấn.`);
    }
    const interviewer = await getInterviewer(b.interviewerId);

    const iv = await withTx(pool, async (client) => {
      if (!b.skipAvailabilityCheck) await assertWithinAvailability(client, interviewer.id, start, end);
      const { rows: r } = await client.query(`SELECT count(*)::int AS n FROM interviews WHERE application_id = $1 AND status <> 'CANCELLED'`, [application.id]);
      let rows;
      try {
        ({ rows } = await client.query(
          `INSERT INTO interviews (application_id, job_id, job_title, round, candidate_id, candidate_email, candidate_name,
                                   interviewer_id, interviewer_email, interviewer_name, start_at, end_at, mode, location, meeting_link, note, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING *`,
          [application.id, application.jobId, application.jobTitle, r[0].n + 1, application.candidateId, application.candidateEmail,
            application.candidateName, interviewer.id, interviewer.email, interviewer.fullName, start, end, b.mode,
            b.location || null, b.mode === 'ONLINE' ? (b.meetingLink || genMeetingLink()) : (b.meetingLink || null), b.note || null, req.user.id],
        ));
      } catch (err) { throw mapConflict(err); }
      const created = rows[0];
      await enqueueEvent(client, 'interview.scheduled', eventPayload(created, { ics: icsFor(created) }));
      return created;
    });
    flushOutbox(pool);
    ok(res, toInterview(iv), 201);
  }));

  app.get('/interviews', requireAuth(), asyncHandler(async (req, res) => {
    const where = []; const params = [];
    const add = (sql, v) => { params.push(v); where.push(sql.replaceAll('$?', `$${params.length}`)); };
    if (req.user.role === 'INTERVIEWER') add('interviewer_id = $?', req.user.id);
    if (req.user.role === 'CANDIDATE') add('candidate_id = $?', req.user.id);
    if (req.query.applicationId) add('application_id = $?::uuid', req.query.applicationId);
    if (req.query.interviewerId && req.user.role === 'HR') add('interviewer_id = $?::uuid', req.query.interviewerId);
    if (req.query.status) add('status = ANY($?::text[])', String(req.query.status).split(','));
    if (req.query.from) add('end_at >= $?', req.query.from);
    if (req.query.to) add('start_at <= $?', req.query.to);
    const { rows } = await pool.query(
      `SELECT * FROM interviews ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY start_at DESC LIMIT 200`, params,
    );
    ok(res, rows.map(toInterview));
  }));

  async function loadForUser(req) {
    const { rows } = await pool.query('SELECT * FROM interviews WHERE id::text = $1', [req.params.id]);
    const iv = rows[0];
    if (!iv) throw notFound('Không tìm thấy lịch phỏng vấn.');
    const u = req.user;
    if (u.role === 'INTERVIEWER' && iv.interviewer_id !== u.id) throw forbidden();
    if (u.role === 'CANDIDATE' && iv.candidate_id !== u.id) throw forbidden();
    return iv;
  }

  app.get('/interviews/:id', requireAuth(), asyncHandler(async (req, res) => ok(res, toInterview(await loadForUser(req)))));

  app.get('/interviews/:id/ics', requireAuth(), asyncHandler(async (req, res) => {
    const iv = await loadForUser(req);
    const ics = iv.status === 'CANCELLED' ? icsFor(iv, { method: 'CANCEL', status: 'CANCELLED' }) : icsFor(iv);
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="interview-${iv.id}.ics"`);
    res.send(ics);
  }));

  // Đổi lịch: giữ UID, tăng SEQUENCE -> lịch của người nhận tự cập nhật
  app.put('/interviews/:id/reschedule', requireAuth('HR'), asyncHandler(async (req, res) => {
    const b = validate(z.object({
      startAt: isoDate, durationMinutes: z.number().int().min(15).max(480).optional(), interviewerId: z.string().uuid().optional(),
      mode: z.enum(['ONLINE', 'ONSITE']).optional(), location: z.string().max(255).optional().nullable(),
      meetingLink: z.string().url().optional().nullable().or(z.literal('')), reason: z.string().max(500).optional(),
      skipAvailabilityCheck: z.boolean().optional(),
    }), req.body);
    const interviewer = b.interviewerId ? await getInterviewer(b.interviewerId) : null;
    const { updated, previous } = await withTx(pool, async (client) => {
      const { rows } = await client.query('SELECT * FROM interviews WHERE id::text = $1 FOR UPDATE', [req.params.id]);
      const cur = rows[0];
      if (!cur) throw notFound('Không tìm thấy lịch phỏng vấn.');
      if (cur.status !== 'SCHEDULED') throw new AppError(409, 'NOT_SCHEDULED', 'Chỉ đổi được lịch đang ở trạng thái SCHEDULED.');
      const start = new Date(b.startAt);
      if (start < new Date()) throw new AppError(400, 'PAST_TIME', 'Không thể đặt lịch trong quá khứ.');
      const duration = b.durationMinutes || (new Date(cur.end_at) - new Date(cur.start_at)) / 60000;
      const end = new Date(start.getTime() + duration * 60000);
      const ivId = interviewer?.id || cur.interviewer_id;
      if (!b.skipAvailabilityCheck) await assertWithinAvailability(client, ivId, start, end);
      const mode = b.mode || cur.mode;
      let up;
      try {
        ({ rows: up } = await client.query(
          `UPDATE interviews SET start_at = $2, end_at = $3, interviewer_id = $4, interviewer_email = $5, interviewer_name = $6,
                  mode = $7, location = $8, meeting_link = $9, sequence = sequence + 1, updated_at = now()
            WHERE id = $1 RETURNING *`,
          [cur.id, start, end, ivId, interviewer?.email || cur.interviewer_email, interviewer?.fullName || cur.interviewer_name,
            mode, b.location !== undefined ? b.location : cur.location,
            b.meetingLink ? b.meetingLink : (mode === 'ONLINE' ? (cur.meeting_link || genMeetingLink()) : null)],
        ));
      } catch (err) { throw mapConflict(err); }
      await enqueueEvent(client, 'interview.rescheduled', eventPayload(up[0], {
        ics: icsFor(up[0]), reason: b.reason || null, previousStartAt: cur.start_at, previousStartAtText: vnTime(cur.start_at),
        previousInterviewer: cur.interviewer_id !== up[0].interviewer_id ? { email: cur.interviewer_email, name: cur.interviewer_name } : null,
      }));
      return { updated: up[0], previous: cur };
    });
    flushOutbox(pool);
    ok(res, { ...toInterview(updated), previousStartAt: previous.start_at });
  }));

  app.post('/interviews/:id/cancel', requireAuth('HR'), asyncHandler(async (req, res) => {
    const { reason } = validate(z.object({ reason: z.string().max(500).optional() }), req.body || {});
    const iv = await withTx(pool, async (client) => {
      const { rows } = await client.query(
        `UPDATE interviews SET status = 'CANCELLED', sequence = sequence + 1, updated_at = now()
          WHERE id::text = $1 AND status = 'SCHEDULED' RETURNING *`, [req.params.id],
      );
      if (!rows[0]) throw new AppError(409, 'NOT_SCHEDULED', 'Không tìm thấy lịch đang SCHEDULED để huỷ.');
      await enqueueEvent(client, 'interview.cancelled', eventPayload(rows[0], { ics: icsFor(rows[0], { method: 'CANCEL', status: 'CANCELLED' }), reason: reason || null }));
      return rows[0];
    });
    flushOutbox(pool);
    ok(res, toInterview(iv));
  }));

  // ---------- Internal ----------
  app.get('/internal/interviews/:id', asyncHandler(async (req, res) => {
    const { rows } = await pool.query('SELECT * FROM interviews WHERE id::text = $1', [req.params.id]);
    if (!rows[0]) throw notFound('Không tìm thấy lịch phỏng vấn.');
    ok(res, toInterview(rows[0]));
  }));
  app.get('/internal/interviews', asyncHandler(async (req, res) => {
    const { rows } = await pool.query('SELECT * FROM interviews WHERE application_id::text = $1 ORDER BY start_at', [req.query.applicationId || '']);
    ok(res, rows.map(toInterview));
  }));
});

await startServer(app);
