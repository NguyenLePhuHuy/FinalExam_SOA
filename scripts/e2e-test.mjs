/**
 * Kiểm thử tự động 3 luồng chạy thật End-to-End của hệ thống ATS (SOA):
 *  Luồng 1: Nộp hồ sơ PDF bất đồng bộ -> MinIO -> RabbitMQ cv.uploaded -> 202 Accepted
 *           -> CV Parser Worker (PyMuPDF) -> cv.parsed -> tính matchingScore -> gửi email xác nhận.
 *  Luồng 2: HR đặt lịch phỏng vấn -> REST sang Candidate Service + chống trùng giờ DB (409)
 *           -> sinh .ics -> interview.scheduled -> Notification gửi mail kèm .ics cho Ứng viên & Interviewer.
 *  Luồng 3: Interviewer chấm điểm -> HR phát hành Offer -> render PDF thật (Puppeteer) lưu MinIO
 *           -> offer.sent -> gửi mail đính kèm PDF + link token 1 lần -> Ứng viên bấm ACCEPT -> HIRED.
 */

const GATEWAY = process.env.GATEWAY_URL || 'http://localhost:8080';
const MAILHOG = process.env.MAILHOG_URL || 'http://localhost:8025';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (cond, msg) => { if (!cond) throw new Error(`ASSERT FAILED: ${msg}`); };

/** Sinh 1 file PDF 1.4 hợp lệ (có lớp text thật để PyMuPDF trích xuất) không cần thư viện ngoài. */
function buildSampleCvPdf({ fullName, email, phone, skills, expYears }) {
  const lines = [
    `Full Name: ${fullName}`,
    `Email: ${email}`,
    `Phone: ${phone}`,
    `Experience: ${expYears} years of experience`,
    `Skills: ${skills.join(', ')}`,
    'Education: University of Information Technology - Bachelor of Software Engineering',
    'GitHub: https://github.com/candidate-soa',
  ];
  const escPdf = (s) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const streamBody = [
    'BT', '/F1 12 Tf', '50 760 Td', '18 TL',
    ...lines.map((l, i) => `${i === 0 ? '' : 'T* '}(${escPdf(l)}) Tj`),
    'ET',
  ].join('\n');

  const objs = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    `5 0 obj\n<< /Length ${Buffer.byteLength(streamBody, 'latin1')} >>\nstream\n${streamBody}\nendstream\nendobj\n`,
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const o of objs) {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += o;
  }
  const xrefPos = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

async function req(path, { method = 'GET', token, body, formData, expectStatus } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`${GATEWAY}${path}`, {
    method,
    headers,
    body: formData || (body !== undefined ? JSON.stringify(body) : undefined),
  });
  const json = await res.json().catch(() => ({}));
  if (expectStatus && res.status !== expectStatus) {
    throw new Error(`${method} ${path} expected ${expectStatus}, got ${res.status}: ${JSON.stringify(json)}`);
  }
  if (!expectStatus && !res.ok) {
    throw new Error(`${method} ${path} failed (${res.status}): ${JSON.stringify(json)}`);
  }
  return { status: res.status, data: json.data, raw: json };
}

function nextWeekdayIso(hourVn = 10) {
  const d = new Date(Date.now() + 2 * 86400000);
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() + 1);
  const ymd = d.toISOString().slice(0, 10);
  return `${ymd}T${String(hourVn).padStart(2, '0')}:00:00+07:00`;
}

async function waitFor(label, fn, timeoutMs = 25000) {
  const deadline = Date.now() + timeoutMs;
  let lastErr;
  while (Date.now() < deadline) {
    try {
      const val = await fn();
      if (val) return val;
    } catch (e) { lastErr = e; }
    await sleep(1000);
  }
  throw new Error(`Timeout waiting for ${label}${lastErr ? `: ${lastErr.message}` : ''}`);
}

async function main() {
  console.log('=== [0] Kiểm tra Gateway & Đăng nhập 3 vai trò ===');
  const hrLogin = await req('/api/auth/login', { method: 'POST', body: { email: 'hr@ats.local', password: 'Hr@123456' } });
  const ivLogin = await req('/api/auth/login', { method: 'POST', body: { email: 'interviewer@ats.local', password: 'Interviewer@123' } });

  const uniqueEmail = `cand.${Date.now()}@ats.local`;
  const candReg = await req('/api/auth/register', {
    method: 'POST',
    body: { email: uniqueEmail, password: 'Candidate@123', fullName: 'Nguyen Van Ung Vien', phone: '0909123456' },
    expectStatus: 201,
  });
  const hrToken = hrLogin.data.accessToken;
  const ivToken = ivLogin.data.accessToken;
  const ivUser = ivLogin.data.user;
  const candToken = candReg.data.accessToken;
  console.log(`  ✓ Logged in HR, Interviewer (${ivUser.email}), registered Candidate (${uniqueEmail})`);

  // ================= LUỒNG 1: NỘP HỒ SƠ BẤT ĐỒNG BỘ =================
  console.log('\n=== [LUỒNG 1] Ứng viên nộp CV PDF bất đồng bộ -> MinIO -> RabbitMQ -> PyMuPDF ===');
  const jobsRes = await req('/api/jobs?skills=Node.js');
  assert(jobsRes.data.items.length > 0, 'Cần có ít nhất 1 job OPEN với kỹ năng Node.js');
  const job = jobsRes.data.items[0];
  console.log(`  • Chọn Job: "${job.title}" (skills: ${job.skills.join(', ')})`);

  const pdfBytes = buildSampleCvPdf({
    fullName: 'Nguyen Van Ung Vien',
    email: uniqueEmail,
    phone: '0909123456',
    skills: ['Node.js', 'PostgreSQL', 'Docker', 'RabbitMQ', 'Microservices'],
    expYears: 4,
  });
  const fd = new FormData();
  fd.append('jobId', job.id);
  fd.append('coverLetter', 'Ung tuyen vi tri Backend SOA');
  fd.append('cv', new Blob([pdfBytes], { type: 'application/pdf' }), 'CV-NguyenVanUngVien.pdf');

  const applyRes = await req('/api/applications', { method: 'POST', token: candToken, formData: fd, expectStatus: 202 });
  const applicationId = applyRes.data.applicationId;
  console.log(`  ✓ API trả ngay HTTP 202 Accepted – applicationId=${applicationId}, status=${applyRes.data.status}`);

  const parsedApp = await waitFor('CV Parser Worker xử lý xong (SCREENING)', async () => {
    const r = await req(`/api/applications/${applicationId}`, { token: candToken });
    return r.data.parseStatus === 'DONE' && r.data.status === 'SCREENING' ? r.data : null;
  });
  console.log(`  ✓ CV đã được bóc tách: skills=[${parsedApp.parsedData.skills.join(', ')}], exp=${parsedApp.parsedData.experience_years}y, matchingScore=${parsedApp.matchingScore}/100`);
  assert(parsedApp.matchingScore >= 80, 'Điểm khớp JD phải >= 80');

  // ================= LUỒNG 2: ĐẶT LỊCH PHỎNG VẤN & CHỐNG TRÙNG GIỜ =================
  console.log('\n=== [LUỒNG 2] HR đặt lịch phỏng vấn + kiểm tra chống trùng giờ DB + sinh .ics ===');
  // Đảm bảo interviewer có lịch rảnh (chờ seedAvailability hoàn tất)
  await waitFor('Interviewer availability seeded', async () => {
    const av = await req(`/api/availability?interviewerId=${ivUser.id}`, { token: hrToken });
    return av.data.slots.length > 0 ? av.data : null;
  });

  const startAt = nextWeekdayIso(10);
  const schedRes = await req('/api/interviews', {
    method: 'POST',
    token: hrToken,
    expectStatus: 201,
    body: { applicationId, interviewerId: ivUser.id, startAt, durationMinutes: 60, mode: 'ONLINE', note: 'Phỏng vấn kỹ thuật SOA' },
  });
  const interviewId = schedRes.data.id;
  console.log(`  ✓ Đã tạo buổi phỏng vấn ${interviewId} lúc ${startAt}`);

  // Kiểm tra chống trùng lịch ở mức DB (EXCLUDE USING gist -> 409)
  const conflictRes = await req('/api/interviews', {
    method: 'POST',
    token: hrToken,
    expectStatus: 409,
    body: { applicationId, interviewerId: ivUser.id, startAt, durationMinutes: 30, mode: 'ONLINE' },
  });
  console.log(`  ✓ Kiểm tra trùng lịch DB hoạt động đúng (HTTP 409: ${conflictRes.raw.error.code})`);

  // Tải file .ics
  const icsRes = await fetch(`${GATEWAY}/api/interviews/${interviewId}/ics`, { headers: { authorization: `Bearer ${candToken}` } });
  const icsText = await icsRes.text();
  assert(icsText.includes('BEGIN:VCALENDAR') && icsText.includes('METHOD:REQUEST'), 'File .ics phải hợp lệ chuẩn iCalendar');
  console.log('  ✓ Tải file .ics thành công (BEGIN:VCALENDAR / METHOD:REQUEST)');

  await waitFor('Application chuyển sang INTERVIEW', async () => {
    const r = await req(`/api/applications/${applicationId}`, { token: hrToken });
    return r.data.status === 'INTERVIEW' ? r.data : null;
  });
  console.log('  ✓ Candidate Service đã đồng bộ trạng thái sang INTERVIEW');

  // ================= LUỒNG 3: CHẤM ĐIỂM & GỬI OFFER PDF -> HIRED =================
  console.log('\n=== [LUỒNG 3] Interviewer chấm điểm -> HR phát hành Offer PDF -> Ứng viên bấm ACCEPT -> HIRED ===');
  const evalRes = await req('/api/evaluations', {
    method: 'POST',
    token: ivToken,
    expectStatus: 201,
    body: {
      applicationId, interviewId,
      technicalScore: 9, communicationScore: 8.5, cultureScore: 9,
      recommendation: 'STRONG_HIRE', strengths: 'Nắm vững SOA, RabbitMQ, PostgreSQL', notes: 'Đề xuất mức lương 40M',
    },
  });
  console.log(`  ✓ Interviewer đã nộp phiếu chấm điểm: overallScore=${evalRes.data.overallScore}/10 (${evalRes.data.recommendation})`);

  const startDate = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
  const offerRes = await req('/api/offers', {
    method: 'POST',
    token: hrToken,
    expectStatus: 201,
    body: { applicationId, salary: 40000000, currency: 'VND', startDate, notes: 'Chào mừng gia nhập đội ngũ Backend!' },
  });
  const offerId = offerRes.data.id;
  const respondToken = offerRes.data.respondUrl.split('/offer-response/')[1];
  console.log(`  ✓ Đã render PDF Offer lên MinIO (${offerRes.data.pdfFileKey}) & phát hành link 1 lần`);

  // Kiểm tra file PDF Offer tải về có magic bytes %PDF-
  const pdfDownload = await fetch(`${GATEWAY}/api/offers/respond/${respondToken}/pdf`);
  const pdfBuf = Buffer.from(await pdfDownload.arrayBuffer());
  assert(pdfBuf.subarray(0, 5).toString('latin1') === '%PDF-', 'Offer PDF tải từ MinIO phải là file PDF thật');
  console.log(`  ✓ Xác thực PDF Offer thật từ MinIO (${pdfBuf.length} bytes, header %PDF-)`);

  await waitFor('Application chuyển sang OFFERED', async () => {
    const r = await req(`/api/applications/${applicationId}`, { token: hrToken });
    return r.data.status === 'OFFERED' ? r.data : null;
  });

  // Ứng viên bấm Chấp nhận Offer từ link trong mail (không cần đăng nhập)
  const acceptRes = await req(`/api/offers/respond/${respondToken}`, {
    method: 'POST',
    expectStatus: 200,
    body: { decision: 'ACCEPT' },
  });
  assert(acceptRes.data.status === 'ACCEPTED', 'Offer status phải là ACCEPTED');
  console.log('  ✓ Ứng viên đã bấm ACCEPT trên link bảo mật 1 lần');

  // Dùng lại token lần 2 phải bị từ chối 409
  await req(`/api/offers/respond/${respondToken}`, { method: 'POST', expectStatus: 409, body: { decision: 'DECLINE' } });
  console.log('  ✓ Token 1 lần bị chặn khi dùng lại (HTTP 409 OFFER_ALREADY_RESPONDED)');

  const hiredApp = await waitFor('Application chuyển sang HIRED', async () => {
    const r = await req(`/api/applications/${applicationId}`, { token: candToken });
    return r.data.status === 'HIRED' ? r.data : null;
  });
  console.log(`  ✓ Vòng đời đơn ứng tuyển hoàn tất: ${hiredApp.history.map((h) => h.to).join(' → ')}`);

  // Kiểm tra Notification Service đã gửi đủ email thật & lưu email_logs
  const logs = await waitFor('Email logs ghi nhận SENT', async () => {
    const r = await req(`/api/notifications/logs?recipient=${encodeURIComponent(uniqueEmail)}`, { token: hrToken });
    return r.data.items.length >= 4 && r.data.items.every((x) => x.status === 'SENT') ? r.data.items : null;
  });
  console.log(`  ✓ Notification Service đã gửi ${logs.length} email (status=SENT) tới ${uniqueEmail}: [${logs.map((l) => l.eventType).join(', ')}]`);

  // Kiểm tra MailHog thực sự nhận được mail (nếu đang chạy MailHog mặc định)
  const mh = await fetch(`${MAILHOG}/api/v2/messages`).then((r) => r.json()).catch(() => null);
  if (mh?.total != null) {
    console.log(`  ✓ MailHog đang lưu ${mh.total} email thật (kèm file đính kèm .ics và Offer PDF).`);
  }

  console.log('\n🎉 TẤT CẢ 3 LUỒNG END-TO-END SOA ĐỀU CHẠY THẬT & PASS 100%!');
}

main().catch((err) => {
  console.error('\n❌ E2E FAILED:', err);
  process.exit(1);
});
