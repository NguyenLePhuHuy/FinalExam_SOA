import cron from 'node-cron';
import { z } from 'zod';
import {
  createApp, startServer, initDb, gatewayContext, requireAuth, asyncHandler, ok, validate,
  notFound, AppError, paginate, pageResult, rabbit, logger,
} from '../common/index.js';

const MIGRATION = `
CREATE TABLE IF NOT EXISTS jobs (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title           VARCHAR(255) NOT NULL,
  department      VARCHAR(120),
  location        VARCHAR(120) NOT NULL,
  employment_type VARCHAR(30)  NOT NULL DEFAULT 'FULL_TIME' CHECK (employment_type IN ('FULL_TIME','PART_TIME','INTERNSHIP','CONTRACT','REMOTE')),
  description     TEXT NOT NULL,
  requirements    TEXT,
  benefits        TEXT,
  skills          TEXT[] NOT NULL DEFAULT '{}',
  min_experience_years INT NOT NULL DEFAULT 0,
  salary_min      BIGINT,
  salary_max      BIGINT,
  currency        VARCHAR(5) NOT NULL DEFAULT 'VND',
  headcount       INT NOT NULL DEFAULT 1,
  deadline        DATE NOT NULL,
  status          VARCHAR(10) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','OPEN','CLOSED')),
  created_by      UUID,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at       TIMESTAMPTZ,
  CONSTRAINT salary_range CHECK (salary_min IS NULL OR salary_max IS NULL OR salary_min <= salary_max)
);
CREATE INDEX IF NOT EXISTS idx_jobs_status_deadline ON jobs(status, deadline);
CREATE INDEX IF NOT EXISTS idx_jobs_skills ON jobs USING GIN (skills);
`;

const TODAY = `(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date`;

const toJob = (r) => ({
  id: r.id, title: r.title, department: r.department, location: r.location, employmentType: r.employment_type,
  description: r.description, requirements: r.requirements, benefits: r.benefits, skills: r.skills,
  minExperienceYears: r.min_experience_years, salaryMin: r.salary_min, salaryMax: r.salary_max, currency: r.currency,
  headcount: r.headcount, deadline: r.deadline, status: r.status, createdBy: r.created_by,
  createdAt: r.created_at, updatedAt: r.updated_at, closedAt: r.closed_at,
});

const jobSchema = z.object({
  title: z.string().trim().min(3).max(255),
  department: z.string().trim().max(120).optional().nullable(),
  location: z.string().trim().min(2).max(120),
  employmentType: z.enum(['FULL_TIME', 'PART_TIME', 'INTERNSHIP', 'CONTRACT', 'REMOTE']).default('FULL_TIME'),
  description: z.string().trim().min(10),
  requirements: z.string().optional().nullable(),
  benefits: z.string().optional().nullable(),
  skills: z.array(z.string().trim().min(1).max(50)).max(30).default([]),
  minExperienceYears: z.number().int().min(0).max(40).default(0),
  salaryMin: z.number().int().nonnegative().optional().nullable(),
  salaryMax: z.number().int().nonnegative().optional().nullable(),
  currency: z.string().length(3).default('VND'),
  headcount: z.number().int().min(1).max(1000).default(1),
  deadline: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Định dạng YYYY-MM-DD'),
  status: z.enum(['DRAFT', 'OPEN']).default('DRAFT'),
}).refine((j) => j.salaryMin == null || j.salaryMax == null || j.salaryMin <= j.salaryMax, { message: 'salaryMin phải ≤ salaryMax', path: ['salaryMin'] });

const pool = await initDb(MIGRATION);
await rabbit.connect();
await seedJobs();

/** Tự động đóng tin khi quá hạn nộp (chạy mỗi phút). */
async function closeExpiredJobs() {
  const { rows } = await pool.query(
    `UPDATE jobs SET status = 'CLOSED', closed_at = now(), updated_at = now()
      WHERE status = 'OPEN' AND deadline < ${TODAY} RETURNING id, title`,
  );
  for (const job of rows) {
    logger.info(`auto-closed job ${job.id} (${job.title})`);
    await rabbit.publish('job.closed', { jobId: job.id, title: job.title, reason: 'DEADLINE_PASSED' }).catch((e) => logger.error('publish job.closed', e));
  }
}
cron.schedule('* * * * *', () => closeExpiredJobs().catch((e) => logger.error('cron closeExpiredJobs', e)));
await closeExpiredJobs();

async function seedJobs() {
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM jobs');
  if (rows[0].n > 0) return;
  const samples = [
    ['Senior Backend Developer (Node.js)', 'Engineering', 'Hồ Chí Minh', 'FULL_TIME', ['Node.js', 'PostgreSQL', 'Docker', 'RabbitMQ', 'Microservices'], 3, 30000000, 50000000],
    ['Frontend Developer (ReactJS)', 'Engineering', 'Hà Nội', 'FULL_TIME', ['React', 'JavaScript', 'TypeScript', 'HTML', 'CSS'], 2, 20000000, 35000000],
    ['Python Data Engineer', 'Data', 'Đà Nẵng', 'FULL_TIME', ['Python', 'SQL', 'Spark', 'Airflow', 'Docker'], 2, 25000000, 40000000],
    ['DevOps Engineer', 'Infrastructure', 'Hồ Chí Minh', 'REMOTE', ['Docker', 'Kubernetes', 'AWS', 'Linux', 'CI/CD'], 3, 35000000, 55000000],
    ['Thực tập sinh Java Spring Boot', 'Engineering', 'Hồ Chí Minh', 'INTERNSHIP', ['Java', 'Spring Boot', 'MySQL', 'Git'], 0, 4000000, 6000000],
  ];
  for (const [title, dept, loc, type, skills, exp, smin, smax] of samples) {
    await pool.query(
      `INSERT INTO jobs (title, department, location, employment_type, description, requirements, benefits, skills,
                         min_experience_years, salary_min, salary_max, deadline, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, ${TODAY} + 30, 'OPEN')`,
      [title, dept, loc, type,
        `Chúng tôi đang tìm kiếm ${title} tham gia phát triển các hệ thống quy mô lớn theo kiến trúc hướng dịch vụ (SOA).`,
        `- Tối thiểu ${exp} năm kinh nghiệm\n- Thành thạo: ${skills.join(', ')}\n- Kỹ năng làm việc nhóm, giao tiếp tốt`,
        '- Lương tháng 13, thưởng hiệu suất\n- Bảo hiểm sức khoẻ cao cấp\n- 15 ngày phép/năm, làm việc hybrid',
        skills, exp, smin, smax],
    );
  }
  logger.info('seeded sample jobs');
}

const isHR = (req) => req.user?.role === 'HR';

const app = createApp((app) => {
  app.use(gatewayContext);

  // Tìm kiếm / lọc / phân trang thật ở DB
  app.get('/jobs', asyncHandler(async (req, res) => {
    const { page, limit, offset } = paginate(req.query);
    const where = [];
    const params = [];
    const add = (sql, value) => { params.push(value); where.push(sql.replaceAll('$?', `$${params.length}`)); };

    if (isHR(req)) {
      if (req.query.status) add('status = $?', String(req.query.status).toUpperCase());
    } else {
      where.push(`status = 'OPEN'`);
    }
    if (req.query.q) add('(title ILIKE $? OR description ILIKE $? OR department ILIKE $?)', `%${req.query.q}%`);
    if (req.query.location) add('location ILIKE $?', `%${req.query.location}%`);
    if (req.query.employmentType) add('employment_type = $?', req.query.employmentType);
    if (req.query.skills) {
      const skills = String(req.query.skills).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
      if (skills.length) add('EXISTS (SELECT 1 FROM unnest(skills) s WHERE lower(s) = ANY($?::text[]))', skills);
    }
    if (req.query.minSalary) add('COALESCE(salary_max, salary_min) >= $?', Number(req.query.minSalary));
    if (req.query.maxSalary) add('COALESCE(salary_min, salary_max) <= $?', Number(req.query.maxSalary));

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const sortMap = { newest: 'created_at DESC', deadline: 'deadline ASC', salary: 'salary_max DESC NULLS LAST' };
    const orderBy = sortMap[req.query.sort] || sortMap.newest;

    const [{ rows }, { rows: countRows }] = await Promise.all([
      pool.query(`SELECT * FROM jobs ${whereSql} ORDER BY ${orderBy} LIMIT ${limit} OFFSET ${offset}`, params),
      pool.query(`SELECT count(*)::int AS total FROM jobs ${whereSql}`, params),
    ]);
    ok(res, pageResult(rows.map(toJob), countRows[0].total, { page, limit }));
  }));

  app.get('/jobs/meta/skills', asyncHandler(async (req, res) => {
    const { rows } = await pool.query(`SELECT DISTINCT unnest(skills) AS skill FROM jobs WHERE status = 'OPEN' ORDER BY 1`);
    ok(res, rows.map((r) => r.skill));
  }));

  app.get('/jobs/:id', asyncHandler(async (req, res) => {
    const { rows } = await pool.query('SELECT * FROM jobs WHERE id::text = $1', [req.params.id]);
    const job = rows[0];
    if (!job || (job.status === 'DRAFT' && !isHR(req))) throw notFound('Không tìm thấy tin tuyển dụng.');
    ok(res, toJob(job));
  }));

  app.post('/jobs', requireAuth('HR'), asyncHandler(async (req, res) => {
    const j = validate(jobSchema, req.body);
    const { rows } = await pool.query(
      `INSERT INTO jobs (title, department, location, employment_type, description, requirements, benefits, skills,
                         min_experience_years, salary_min, salary_max, currency, headcount, deadline, status, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *`,
      [j.title, j.department, j.location, j.employmentType, j.description, j.requirements, j.benefits, j.skills,
        j.minExperienceYears, j.salaryMin, j.salaryMax, j.currency, j.headcount, j.deadline, j.status, req.user.id],
    );
    if (j.status === 'OPEN') await rabbit.publish('job.opened', { jobId: rows[0].id, title: rows[0].title });
    ok(res, toJob(rows[0]), 201);
  }));

  app.put('/jobs/:id', requireAuth('HR'), asyncHandler(async (req, res) => {
    const j = validate(jobSchema, req.body);
    const { rows } = await pool.query(
      `UPDATE jobs SET title=$2, department=$3, location=$4, employment_type=$5, description=$6, requirements=$7, benefits=$8,
              skills=$9, min_experience_years=$10, salary_min=$11, salary_max=$12, currency=$13, headcount=$14, deadline=$15,
              updated_at = now()
        WHERE id::text = $1 RETURNING *`,
      [req.params.id, j.title, j.department, j.location, j.employmentType, j.description, j.requirements, j.benefits, j.skills,
        j.minExperienceYears, j.salaryMin, j.salaryMax, j.currency, j.headcount, j.deadline],
    );
    if (!rows[0]) throw notFound('Không tìm thấy tin tuyển dụng.');
    ok(res, toJob(rows[0]));
  }));

  // Vòng đời: DRAFT -> OPEN -> CLOSED (có thể mở lại CLOSED -> OPEN nếu gia hạn deadline)
  app.patch('/jobs/:id/status', requireAuth('HR'), asyncHandler(async (req, res) => {
    const { status } = validate(z.object({ status: z.enum(['DRAFT', 'OPEN', 'CLOSED']) }), req.body);
    const { rows: cur } = await pool.query('SELECT * FROM jobs WHERE id::text = $1', [req.params.id]);
    const job = cur[0];
    if (!job) throw notFound('Không tìm thấy tin tuyển dụng.');
    const allowed = { DRAFT: ['OPEN'], OPEN: ['CLOSED'], CLOSED: ['OPEN'] };
    if (!allowed[job.status].includes(status)) {
      throw new AppError(409, 'INVALID_TRANSITION', `Không thể chuyển trạng thái ${job.status} -> ${status}.`);
    }
    if (status === 'OPEN') {
      const { rows: d } = await pool.query(`SELECT $1::date < ${TODAY} AS expired`, [job.deadline]);
      if (d[0].expired) throw new AppError(409, 'DEADLINE_PASSED', 'Hạn nộp đã qua, hãy cập nhật hạn nộp trước khi mở tin.');
    }
    const { rows } = await pool.query(
      `UPDATE jobs SET status = $2, updated_at = now(), closed_at = CASE WHEN $2 = 'CLOSED' THEN now() ELSE NULL END
        WHERE id = $1 RETURNING *`,
      [job.id, status],
    );
    await rabbit.publish(status === 'OPEN' ? 'job.opened' : status === 'CLOSED' ? 'job.closed' : 'job.drafted',
      { jobId: job.id, title: job.title, reason: 'MANUAL' });
    ok(res, toJob(rows[0]));
  }));

  app.delete('/jobs/:id', requireAuth('HR'), asyncHandler(async (req, res) => {
    const { rows } = await pool.query(`DELETE FROM jobs WHERE id::text = $1 AND status = 'DRAFT' RETURNING id`, [req.params.id]);
    if (!rows[0]) throw new AppError(409, 'CANNOT_DELETE', 'Chỉ xoá được tin ở trạng thái DRAFT.');
    ok(res, { deleted: true });
  }));

  // ---------- Internal ----------
  app.get('/internal/jobs/:id', asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT *, (status = 'OPEN' AND deadline >= ${TODAY}) AS accepting FROM jobs WHERE id::text = $1`, [req.params.id],
    );
    if (!rows[0]) throw notFound('Không tìm thấy tin tuyển dụng.');
    ok(res, { ...toJob(rows[0]), acceptingApplications: rows[0].accepting });
  }));
});

await startServer(app);
