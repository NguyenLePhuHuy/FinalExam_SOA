import cron from 'node-cron';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  createApp, startServer, initDb, withTx, gatewayContext, requireAuth, asyncHandler, ok, validate,
  AppError, notFound, forbidden, rabbit, logger, callService,
  ensureBucket, putObject, removeObject, streamObject, OUTBOX_SQL, enqueueEvent, flushOutbox, startOutboxRelay,
} from '../common/index.js';
import { generateOfferPdf } from './pdf.js';

const MIGRATION = `
CREATE TABLE IF NOT EXISTS evaluations (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id      UUID NOT NULL,
  interview_id        UUID,
  interviewer_id      UUID NOT NULL,
  interviewer_name    VARCHAR(255) NOT NULL,
  technical_score     NUMERIC(4,1) NOT NULL CHECK (technical_score >= 0 AND technical_score <= 10),
  communication_score NUMERIC(4,1) NOT NULL CHECK (communication_score >= 0 AND communication_score <= 10),
  culture_score       NUMERIC(4,1) NOT NULL CHECK (culture_score >= 0 AND culture_score <= 10),
  overall_score       NUMERIC(4,2) NOT NULL,
  recommendation      VARCHAR(15) NOT NULL CHECK (recommendation IN ('STRONG_HIRE','HIRE','MAYBE','NO_HIRE')),
  strengths           TEXT,
  weaknesses          TEXT,
  notes               TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (application_id, interviewer_id)
);
CREATE INDEX IF NOT EXISTS idx_eval_app ON evaluations(application_id);

CREATE TABLE IF NOT EXISTS offers (
  id               UUID PRIMARY KEY,
  application_id   UUID NOT NULL UNIQUE,
  job_id           UUID NOT NULL,
  job_title        VARCHAR(255) NOT NULL,
  candidate_id     UUID NOT NULL,
  candidate_email  VARCHAR(255) NOT NULL,
  candidate_name   VARCHAR(255) NOT NULL,
  salary           BIGINT NOT NULL CHECK (salary > 0),
  currency         VARCHAR(5) NOT NULL DEFAULT 'VND',
  start_date       DATE NOT NULL,
  benefits         TEXT,
  notes            TEXT,
  pdf_file_key     VARCHAR(500) NOT NULL,
  token_hash       CHAR(64) NOT NULL UNIQUE,
  token_expires_at TIMESTAMPTZ NOT NULL,
  token_used_at    TIMESTAMPTZ,
  status           VARCHAR(12) NOT NULL DEFAULT 'SENT' CHECK (status IN ('SENT','ACCEPTED','DECLINED','EXPIRED')),
  decline_reason   TEXT,
  created_by       UUID,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  responded_at     TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_offers_candidate ON offers(candidate_id);
CREATE INDEX IF NOT EXISTS idx_offers_status_exp ON offers(status, token_expires_at);
${OUTBOX_SQL}
`;

const COMPANY = process.env.COMPANY_NAME || 'NT Tech JSC';
const TOKEN_TTL_DAYS = Number(process.env.OFFER_TOKEN_TTL_DAYS || 7);
const FRONTEND_URL = (process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/$/, '');
const CANDIDATE_URL = process.env.CANDIDATE_SERVICE_URL;
const INTERVIEW_URL = process.env.INTERVIEW_SERVICE_URL;

const sha256 = (s) => createHash('sha256').update(s).digest('hex');

const toEval = (r) => r && ({
  id: r.id, applicationId: r.application_id, interviewId: r.interview_id,
  interviewerId: r.interviewer_id, interviewerName: r.interviewer_name,
  technicalScore: Number(r.technical_score), communicationScore: Number(r.communication_score),
  cultureScore: Number(r.culture_score), overallScore: Number(r.overall_score),
  recommendation: r.recommendation, strengths: r.strengths, weaknesses: r.weaknesses, notes: r.notes,
  createdAt: r.created_at, updatedAt: r.updated_at,
});

const toOffer = (r) => r && ({
  id: r.id, applicationId: r.application_id, jobId: r.job_id, jobTitle: r.job_title,
  candidateId: r.candidate_id, candidateEmail: r.candidate_email, candidateName: r.candidate_name,
  salary: Number(r.salary), currency: r.currency, startDate: r.start_date,
  benefits: r.benefits, notes: r.notes, pdfFileKey: r.pdf_file_key,
  tokenExpiresAt: r.token_expires_at, tokenUsedAt: r.token_used_at,
  status: r.status, declineReason: r.decline_reason, createdAt: r.created_at, respondedAt: r.responded_at,
});

const pool = await initDb(MIGRATION);
await ensureBucket();
await rabbit.connect();
startOutboxRelay(pool);

// Tự động hết hạn Offer quá 7 ngày chưa phản hồi
async function expireOffers() {
  const expired = await withTx(pool, async (client) => {
    const { rows } = await client.query(
      `UPDATE offers SET status = 'EXPIRED', responded_at = now()
        WHERE status = 'SENT' AND token_expires_at < now() RETURNING *`,
    );
    for (const o of rows) {
      await enqueueEvent(client, 'offer.expired', {
        offerId: o.id, applicationId: o.application_id, jobTitle: o.job_title,
        candidateEmail: o.candidate_email, candidateName: o.candidate_name,
      });
    }
    return rows;
  });
  if (expired.length) {
    logger.info(`auto-expired ${expired.length} offer(s)`);
    flushOutbox(pool);
  }
}
cron.schedule('*/5 * * * *', () => expireOffers().catch((e) => logger.error('cron expireOffers', e)));
await expireOffers();

const evalSchema = z.object({
  applicationId: z.string().uuid(),
  interviewId: z.string().uuid().optional().nullable(),
  technicalScore: z.number().min(0).max(10),
  communicationScore: z.number().min(0).max(10),
  cultureScore: z.number().min(0).max(10),
  recommendation: z.enum(['STRONG_HIRE', 'HIRE', 'MAYBE', 'NO_HIRE']),
  strengths: z.string().max(2000).optional().nullable(),
  weaknesses: z.string().max(2000).optional().nullable(),
  notes: z.string().max(3000).optional().nullable(),
});

const createOfferSchema = z.object({
  applicationId: z.string().uuid(),
  salary: z.number().int().positive(),
  currency: z.string().length(3).default('VND'),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Định dạng YYYY-MM-DD'),
  benefits: z.string().max(4000).optional().nullable(),
  notes: z.string().max(3000).optional().nullable(),
});

const app = createApp((app) => {
  app.use(gatewayContext);

  // ---------- Chấm điểm phỏng vấn (Evaluation) ----------
  app.post('/evaluations', requireAuth('INTERVIEWER', 'HR'), asyncHandler(async (req, res) => {
    const b = validate(evalSchema, req.body);
    await callService(CANDIDATE_URL, `/internal/applications/${b.applicationId}`);
    if (b.interviewId) {
      const iv = await callService(INTERVIEW_URL, `/internal/interviews/${b.interviewId}`);
      if (iv.applicationId !== b.applicationId) throw new AppError(400, 'INTERVIEW_MISMATCH', 'Buổi phỏng vấn không thuộc đơn ứng tuyển này.');
      if (req.user.role === 'INTERVIEWER' && iv.interviewerId !== req.user.id) {
        throw forbidden('Bạn không phải người phỏng vấn của buổi này.');
      }
    }
    const overall = Math.round(((b.technicalScore * 0.5) + (b.communicationScore * 0.25) + (b.cultureScore * 0.25)) * 100) / 100;

    const saved = await withTx(pool, async (client) => {
      const { rows } = await client.query(
        `INSERT INTO evaluations (application_id, interview_id, interviewer_id, interviewer_name,
                                  technical_score, communication_score, culture_score, overall_score,
                                  recommendation, strengths, weaknesses, notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
         ON CONFLICT (application_id, interviewer_id) DO UPDATE SET
           interview_id = EXCLUDED.interview_id,
           technical_score = EXCLUDED.technical_score,
           communication_score = EXCLUDED.communication_score,
           culture_score = EXCLUDED.culture_score,
           overall_score = EXCLUDED.overall_score,
           recommendation = EXCLUDED.recommendation,
           strengths = EXCLUDED.strengths,
           weaknesses = EXCLUDED.weaknesses,
           notes = EXCLUDED.notes,
           updated_at = now()
         RETURNING *`,
        [b.applicationId, b.interviewId || null, req.user.id, req.user.name || req.user.email,
          b.technicalScore, b.communicationScore, b.cultureScore, overall, b.recommendation,
          b.strengths || null, b.weaknesses || null, b.notes || null],
      );
      await enqueueEvent(client, 'evaluation.submitted', {
        evaluationId: rows[0].id, applicationId: b.applicationId, interviewId: b.interviewId || null,
        interviewerId: req.user.id, overallScore: overall, recommendation: b.recommendation,
      });
      return rows[0];
    });
    flushOutbox(pool);
    ok(res, toEval(saved), 201);
  }));

  app.get('/evaluations', requireAuth('HR', 'INTERVIEWER'), asyncHandler(async (req, res) => {
    const appId = req.query.applicationId;
    if (!appId) {
      // Interviewer xem lại danh sách phiếu chấm của mình
      const { rows } = await pool.query(
        `SELECT * FROM evaluations WHERE ($1::uuid IS NULL OR interviewer_id = $1) ORDER BY updated_at DESC LIMIT 100`,
        [req.user.role === 'INTERVIEWER' ? req.user.id : null],
      );
      return ok(res, { items: rows.map(toEval) });
    }
    const { rows } = await pool.query('SELECT * FROM evaluations WHERE application_id::text = $1 ORDER BY created_at', [appId]);
    const items = rows.map(toEval);
    const count = items.length;
    const avg = (fn) => (count ? Math.round((items.reduce((s, x) => s + fn(x), 0) / count) * 100) / 100 : null);
    ok(res, {
      items,
      summary: {
        count,
        avgTechnical: avg((x) => x.technicalScore),
        avgCommunication: avg((x) => x.communicationScore),
        avgCulture: avg((x) => x.cultureScore),
        avgOverall: avg((x) => x.overallScore),
      },
    });
  }));

  // ---------- Phát hành Offer Letter (sinh PDF thật + lưu MinIO + token 1 lần 7 ngày) ----------
  app.post('/offers', requireAuth('HR'), asyncHandler(async (req, res) => {
    const b = validate(createOfferSchema, req.body);
    const application = await callService(CANDIDATE_URL, `/internal/applications/${b.applicationId}`);
    if (!['INTERVIEW', 'SCREENING'].includes(application.status)) {
      throw new AppError(409, 'INVALID_APPLICATION_STATUS', `Đơn ứng tuyển đang ở trạng thái ${application.status}, không thể tạo Offer.`);
    }
    const { rows: dup } = await pool.query('SELECT id FROM offers WHERE application_id = $1', [application.id]);
    if (dup[0]) throw new AppError(409, 'OFFER_EXISTS', 'Đơn ứng tuyển này đã được phát hành Offer.');

    const offerId = randomUUID();
    const rawToken = randomBytes(32).toString('base64url');
    const tokenHash = sha256(rawToken);
    const expiresAt = new Date(Date.now() + TOKEN_TTL_DAYS * 86400000);
    const defaultBenefits = b.benefits || '- Lương tháng 13 và thưởng hiệu suất cuối năm\n- Bảo hiểm xã hội, y tế đầy đủ & gói bảo hiểm sức khoẻ cao cấp\n- 15 ngày nghỉ phép có lương/năm';

    const pdfBuffer = await generateOfferPdf({
      companyName: COMPANY,
      offerId,
      issuedDate: new Date().toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }),
      candidateName: application.candidateName,
      candidateEmail: application.candidateEmail,
      jobTitle: application.jobTitle,
      salary: b.salary,
      currency: b.currency,
      startDate: b.startDate,
      expiresAt,
      benefits: defaultBenefits,
      notes: b.notes || null,
    });

    const pdfFileKey = `offers/${application.candidateId}/${offerId}.pdf`;
    await putObject(pdfFileKey, pdfBuffer, 'application/pdf');
    const respondUrl = `${FRONTEND_URL}/offer-response/${rawToken}`;

    let created;
    try {
      created = await withTx(pool, async (client) => {
        const { rows } = await client.query(
          `INSERT INTO offers (id, application_id, job_id, job_title, candidate_id, candidate_email, candidate_name,
                               salary, currency, start_date, benefits, notes, pdf_file_key, token_hash, token_expires_at, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *`,
          [offerId, application.id, application.jobId, application.jobTitle, application.candidateId,
            application.candidateEmail, application.candidateName, b.salary, b.currency, b.startDate,
            defaultBenefits, b.notes || null, pdfFileKey, tokenHash, expiresAt, req.user.id],
        );
        await enqueueEvent(client, 'offer.sent', {
          offerId, applicationId: application.id, jobId: application.jobId, jobTitle: application.jobTitle,
          candidateId: application.candidateId, candidateEmail: application.candidateEmail, candidateName: application.candidateName,
          salary: b.salary, currency: b.currency, startDate: b.startDate, expiresAt: expiresAt.toISOString(),
          pdfFileKey, respondUrl,
          acceptUrl: `${respondUrl}?decision=ACCEPT`,
          declineUrl: `${respondUrl}?decision=DECLINE`,
        });
        return rows[0];
      });
    } catch (err) {
      await removeObject(pdfFileKey);
      throw err;
    }
    flushOutbox(pool);
    ok(res, { ...toOffer(created), respondUrl }, 201);
  }));

  app.get('/offers', requireAuth('HR', 'CANDIDATE'), asyncHandler(async (req, res) => {
    const params = [];
    const where = [];
    if (req.user.role === 'CANDIDATE') { params.push(req.user.id); where.push(`candidate_id = $${params.length}`); }
    if (req.query.applicationId) { params.push(req.query.applicationId); where.push(`application_id::text = $${params.length}`); }
    if (req.query.status) { params.push(req.query.status); where.push(`status = $${params.length}`); }
    const { rows } = await pool.query(
      `SELECT * FROM offers ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC`, params,
    );
    ok(res, rows.map(toOffer));
  }));

  app.get('/offers/:id', requireAuth('HR', 'CANDIDATE'), asyncHandler(async (req, res) => {
    const { rows } = await pool.query('SELECT * FROM offers WHERE id::text = $1', [req.params.id]);
    if (!rows[0]) throw notFound('Không tìm thấy Offer.');
    if (req.user.role === 'CANDIDATE' && rows[0].candidate_id !== req.user.id) throw forbidden();
    ok(res, toOffer(rows[0]));
  }));

  app.get('/offers/:id/pdf', requireAuth('HR', 'CANDIDATE'), asyncHandler(async (req, res) => {
    const { rows } = await pool.query('SELECT * FROM offers WHERE id::text = $1', [req.params.id]);
    if (!rows[0]) throw notFound('Không tìm thấy Offer.');
    if (req.user.role === 'CANDIDATE' && rows[0].candidate_id !== req.user.id) throw forbidden();
    await streamObject(res, rows[0].pdf_file_key, `Offer-${rows[0].candidate_name}.pdf`);
  }));

  // ---------- PUBLIC: Ứng viên mở link bảo mật 1 lần từ email để xem & bấm Chấp nhận / Từ chối ----------
  app.get('/offers/respond/:token', asyncHandler(async (req, res) => {
    const { rows } = await pool.query('SELECT * FROM offers WHERE token_hash = $1', [sha256(req.params.token)]);
    const offer = rows[0];
    if (!offer) throw notFound('Đường dẫn phản hồi Offer không hợp lệ.');
    const isExpired = offer.status === 'EXPIRED' || (offer.status === 'SENT' && new Date(offer.token_expires_at) < new Date());
    ok(res, {
      id: offer.id,
      companyName: COMPANY,
      jobTitle: offer.job_title,
      candidateName: offer.candidate_name,
      candidateEmail: offer.candidate_email,
      salary: Number(offer.salary),
      currency: offer.currency,
      startDate: offer.start_date,
      benefits: offer.benefits,
      notes: offer.notes,
      status: isExpired && offer.status === 'SENT' ? 'EXPIRED' : offer.status,
      tokenExpiresAt: offer.token_expires_at,
      respondedAt: offer.responded_at,
      canRespond: offer.status === 'SENT' && !offer.token_used_at && !isExpired,
    });
  }));

  app.get('/offers/respond/:token/pdf', asyncHandler(async (req, res) => {
    const { rows } = await pool.query('SELECT * FROM offers WHERE token_hash = $1', [sha256(req.params.token)]);
    if (!rows[0]) throw notFound('Đường dẫn phản hồi Offer không hợp lệ.');
    await streamObject(res, rows[0].pdf_file_key, `Offer-${rows[0].candidate_name}.pdf`);
  }));

  app.post('/offers/respond/:token', asyncHandler(async (req, res) => {
    const { decision, reason } = validate(z.object({
      decision: z.enum(['ACCEPT', 'DECLINE']),
      reason: z.string().max(1000).optional().nullable(),
    }), req.body);

    const updated = await withTx(pool, async (client) => {
      const { rows } = await client.query('SELECT * FROM offers WHERE token_hash = $1 FOR UPDATE', [sha256(req.params.token)]);
      const offer = rows[0];
      if (!offer) throw notFound('Đường dẫn phản hồi Offer không hợp lệ.');
      if (offer.token_used_at || offer.status !== 'SENT') {
        throw new AppError(409, 'OFFER_ALREADY_RESPONDED', `Offer này đã được xử lý (${offer.status}).`);
      }
      if (new Date(offer.token_expires_at) < new Date()) {
        await client.query(`UPDATE offers SET status = 'EXPIRED', responded_at = now() WHERE id = $1`, [offer.id]);
        throw new AppError(410, 'OFFER_EXPIRED', 'Đường dẫn phản hồi Offer đã hết hạn.');
      }
      const nextStatus = decision === 'ACCEPT' ? 'ACCEPTED' : 'DECLINED';
      const { rows: up } = await client.query(
        `UPDATE offers SET status = $2, decline_reason = $3, token_used_at = now(), responded_at = now() WHERE id = $1 RETURNING *`,
        [offer.id, nextStatus, decision === 'DECLINE' ? (reason || null) : null],
      );
      await enqueueEvent(client, decision === 'ACCEPT' ? 'offer.accepted' : 'offer.declined', {
        offerId: offer.id, applicationId: offer.application_id, jobId: offer.job_id, jobTitle: offer.job_title,
        candidateId: offer.candidate_id, candidateEmail: offer.candidate_email, candidateName: offer.candidate_name,
        salary: Number(offer.salary), currency: offer.currency, startDate: offer.start_date,
        reason: reason || null,
      });
      return up[0];
    });
    flushOutbox(pool);
    ok(res, toOffer(updated));
  }));
});

await startServer(app);
