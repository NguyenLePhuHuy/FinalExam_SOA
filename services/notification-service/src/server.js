import nodemailer from 'nodemailer';
import {
  createApp, startServer, initDb, gatewayContext, requireAuth, asyncHandler, ok,
  paginate, pageResult, rabbit, logger, ensureBucket, getObjectBuffer,
} from '../common/index.js';
import {
  applicationReceivedEmail, interviewInviteEmail, offerSentEmail, offerDecisionEmail, applicationRejectedEmail,
} from './templates.js';

const MIGRATION = `
CREATE TABLE IF NOT EXISTS email_logs (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id       UUID,
  event_type     VARCHAR(80) NOT NULL,
  recipient      VARCHAR(255) NOT NULL,
  subject        VARCHAR(500) NOT NULL,
  status         VARCHAR(10) NOT NULL CHECK (status IN ('SENT','FAILED')),
  message_id     VARCHAR(255),
  error          TEXT,
  payload        JSONB,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_email_logs_created ON email_logs(created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_email_logs_dedup ON email_logs(event_id, recipient) WHERE status = 'SENT';
`;

const smtpConfig = {
  host: process.env.SMTP_HOST || 'mailhog',
  port: Number(process.env.SMTP_PORT || 1025),
  secure: String(process.env.SMTP_SECURE || 'false') === 'true',
};
if (process.env.SMTP_USER) {
  smtpConfig.auth = { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS || '' };
}
const transporter = nodemailer.createTransport(smtpConfig);
const FROM = `"${process.env.MAIL_FROM_NAME || 'NT Tech Recruitment'}" <${process.env.MAIL_FROM_ADDRESS || 'no-reply@ats.local'}>`;

const pool = await initDb(MIGRATION);
await ensureBucket();
await rabbit.connect();

async function sendAndLog({ eventId, eventType, to, subject, html, attachments = [], icalEvent, payload }) {
  // Idempotent: nếu eventId + recipient đã SENT rồi thì bỏ qua (tránh gửi lặp khi retry)
  if (eventId) {
    const { rows } = await pool.query(
      `SELECT 1 FROM email_logs WHERE event_id = $1 AND recipient = $2 AND status = 'SENT' LIMIT 1`, [eventId, to],
    );
    if (rows[0]) return;
  }
  try {
    const info = await transporter.sendMail({ from: FROM, to, subject, html, attachments, ...(icalEvent ? { icalEvent } : {}) });
    await pool.query(
      `INSERT INTO email_logs (event_id, event_type, recipient, subject, status, message_id, payload)
       VALUES ($1,$2,$3,$4,'SENT',$5,$6)`,
      [eventId || null, eventType, to, subject, info.messageId || null, payload ? JSON.stringify(payload) : null],
    );
    logger.info(`email SENT -> ${to} [${eventType}]`);
  } catch (err) {
    await pool.query(
      `INSERT INTO email_logs (event_id, event_type, recipient, subject, status, error, payload)
       VALUES ($1,$2,$3,$4,'FAILED',$5,$6)`,
      [eventId || null, eventType, to, subject, err.message, payload ? JSON.stringify(payload) : null],
    );
    logger.error(`email FAILED -> ${to} [${eventType}]: ${err.message}`);
    throw err; // ném lỗi để RabbitMQ đưa sang retry queue / DLQ
  }
}

// 1) Ứng viên nộp hồ sơ & đã qua bước phân tích CV -> gửi mail xác nhận đã nhận hồ sơ
await rabbit.subscribe('notification.application_received', ['application.received'], async ({ eventId, type, data }) => {
  const { subject, html } = applicationReceivedEmail(data);
  await sendAndLog({ eventId, eventType: type, to: data.candidateEmail, subject, html, payload: { applicationId: data.applicationId } });
});

// 2) Đặt lịch / đổi lịch / huỷ lịch phỏng vấn -> gửi mail kèm file .ics cho cả Ứng viên và Interviewer
await rabbit.subscribe(
  'notification.interviews',
  ['interview.scheduled', 'interview.rescheduled', 'interview.cancelled'],
  async ({ eventId, type, data }) => {
    const method = type === 'interview.cancelled' ? 'CANCEL' : 'REQUEST';
    const icalEvent = data.ics ? { filename: `interview-${data.interviewId}.ics`, method, content: data.ics } : undefined;

    for (const [role, person] of [['CANDIDATE', data.candidate], ['INTERVIEWER', data.interviewer]]) {
      const { subject, html } = interviewInviteEmail({ ...data, type }, role);
      await sendAndLog({ eventId, eventType: type, to: person.email, subject, html, icalEvent, payload: { interviewId: data.interviewId, role } });
    }
  },
);

// 3) Gửi Offer Letter -> tải PDF thật từ MinIO đính kèm vào email + nút Chấp nhận / Từ chối
await rabbit.subscribe('notification.offer_sent', ['offer.sent'], async ({ eventId, type, data }) => {
  const pdfBuffer = await getObjectBuffer(data.pdfFileKey);
  const { subject, html } = offerSentEmail(data);
  await sendAndLog({
    eventId, eventType: type, to: data.candidateEmail, subject, html,
    attachments: [{ filename: `Offer-Letter-${data.candidateName}.pdf`, content: pdfBuffer, contentType: 'application/pdf' }],
    payload: { offerId: data.offerId, applicationId: data.applicationId },
  });
});

// 4) Ứng viên phản hồi Offer -> gửi mail xác nhận
await rabbit.subscribe('notification.offer_decision', ['offer.accepted', 'offer.declined'], async ({ eventId, type, data }) => {
  const { subject, html } = offerDecisionEmail(data, type === 'offer.accepted');
  await sendAndLog({ eventId, eventType: type, to: data.candidateEmail, subject, html, payload: { offerId: data.offerId } });
});

// 5) HR từ chối hồ sơ thủ công -> gửi mail thông báo kết quả lịch sự
await rabbit.subscribe('notification.app_rejected', ['application.status_changed'], async ({ eventId, type, data }) => {
  if (data.to !== 'REJECTED' || data.from === 'OFFERED') return; // từ chối offer đã có mail riêng ở trên
  const { subject, html } = applicationRejectedEmail(data);
  await sendAndLog({ eventId, eventType: type, to: data.candidateEmail, subject, html, payload: { applicationId: data.applicationId } });
});

const toLog = (r) => ({
  id: r.id, eventId: r.event_id, eventType: r.event_type, recipient: r.recipient,
  subject: r.subject, status: r.status, messageId: r.message_id, error: r.error,
  payload: r.payload, createdAt: r.created_at,
});

const app = createApp((app) => {
  app.use(gatewayContext);

  app.get('/notifications/logs', requireAuth('HR'), asyncHandler(async (req, res) => {
    const { page, limit, offset } = paginate(req.query);
    const where = []; const params = [];
    if (req.query.status) { params.push(req.query.status); where.push(`status = $${params.length}`); }
    if (req.query.recipient) { params.push(`%${req.query.recipient}%`); where.push(`recipient ILIKE $${params.length}`); }
    if (req.query.eventType) { params.push(req.query.eventType); where.push(`event_type = $${params.length}`); }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const [{ rows }, { rows: c }] = await Promise.all([
      pool.query(`SELECT * FROM email_logs ${whereSql} ORDER BY created_at DESC LIMIT ${limit} OFFSET ${offset}`, params),
      pool.query(`SELECT count(*)::int AS total FROM email_logs ${whereSql}`, params),
    ]);
    ok(res, pageResult(rows.map(toLog), c[0].total, { page, limit }));
  }));
});

await startServer(app);
