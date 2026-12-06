import puppeteer from 'puppeteer-core';

const esc = (s = '') => String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const money = (amount, currency = 'VND') => {
  const n = new Intl.NumberFormat('vi-VN').format(Number(amount || 0));
  return currency === 'VND' ? `${n} ₫` : `${n} ${currency}`;
};

export function renderOfferHtml({ companyName, offerId, issuedDate, candidateName, candidateEmail, jobTitle, salary, currency, startDate, expiresAt, benefits, notes }) {
  const expText = new Date(expiresAt).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
  const startText = new Date(startDate).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
  return `<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="UTF-8" />
<style>
  @page { size: A4; margin: 22mm 20mm; }
  body { font-family: 'Noto Sans', 'DejaVu Sans', Arial, sans-serif; color: #1e293b; line-height: 1.6; font-size: 13px; margin: 0; }
  .header { border-bottom: 3px solid #2563eb; padding-bottom: 14px; margin-bottom: 24px; display: flex; justify-content: space-between; align-items: flex-end; }
  .brand { font-size: 22px; font-weight: 800; color: #1d4ed8; letter-spacing: 0.5px; }
  .sub { font-size: 11px; color: #64748b; }
  h1 { font-size: 20px; text-align: center; color: #0f172a; margin: 18px 0 22px; text-transform: uppercase; letter-spacing: 1px; }
  .box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px 18px; margin: 16px 0; }
  table { width: 100%; border-collapse: collapse; }
  td { padding: 7px 4px; vertical-align: top; }
  td.label { width: 38%; color: #475569; font-weight: 600; }
  td.val { color: #0f172a; font-weight: 600; }
  .section-title { font-weight: 700; color: #1d4ed8; margin-top: 16px; margin-bottom: 6px; font-size: 14px; }
  .pre { white-space: pre-line; background: #fff; border-left: 3px solid #2563eb; padding: 8px 12px; color: #334155; }
  .sig { margin-top: 36px; display: flex; justify-content: space-between; }
  .sig-col { width: 45%; text-align: center; }
  .sig-line { margin-top: 56px; border-top: 1px dashed #94a3b8; padding-top: 6px; font-weight: 600; }
  .footer { margin-top: 32px; font-size: 11px; color: #64748b; text-align: center; border-top: 1px solid #e2e8f0; padding-top: 10px; }
</style>
</head>
<body>
  <div class="header">
    <div>
      <div class="brand">${esc(companyName)}</div>
      <div class="sub">Human Resources &amp; Talent Acquisition Department</div>
    </div>
    <div class="sub" style="text-align:right">
      Mã thư mời: <b>#${esc(String(offerId).slice(0, 8).toUpperCase())}</b><br/>
      Ngày phát hành: ${esc(issuedDate)}
    </div>
  </div>

  <h1>THƯ MỜI NHẬN VIỆC (OFFER LETTER)</h1>

  <p>Kính gửi <b>${esc(candidateName)}</b> (${esc(candidateEmail)}),</p>
  <p>
    Thay mặt <b>${esc(companyName)}</b>, chúng tôi trân trọng chúc mừng bạn đã vượt qua các vòng đánh giá phỏng vấn
    và chính thức mời bạn gia nhập đội ngũ của chúng tôi với các điều khoản chính như sau:
  </p>

  <div class="box">
    <table>
      <tr><td class="label">Vị trí công việc:</td><td class="val">${esc(jobTitle)}</td></tr>
      <tr><td class="label">Mức lương Gross hàng tháng:</td><td class="val">${esc(money(salary, currency))}</td></tr>
      <tr><td class="label">Ngày bắt đầu dự kiến:</td><td class="val">${esc(startText)}</td></tr>
      <tr><td class="label">Thời hạn phản hồi Offer:</td><td class="val">${esc(expText)}</td></tr>
    </table>
  </div>

  ${benefits ? `<div class="section-title">Chế độ phúc lợi &amp; Đãi ngộ</div><div class="pre">${esc(benefits)}</div>` : ''}
  ${notes ? `<div class="section-title">Ghi chú bổ sung</div><div class="pre">${esc(notes)}</div>` : ''}

  <p style="margin-top:18px">
    Vui lòng xác nhận <b>Chấp nhận</b> hoặc <b>Từ chối</b> thư mời nhận việc thông qua đường dẫn bảo mật được gửi kèm trong email trước ngày <b>${esc(expText)}</b>.
    Chúng tôi rất mong được chào đón và đồng hành cùng bạn tại <b>${esc(companyName)}</b>!
  </p>

  <div class="sig">
    <div class="sig-col">
      <div>ĐẠI DIỆN CÔNG TY</div>
      <div class="sig-line">Phòng Nhân sự – ${esc(companyName)}</div>
    </div>
    <div class="sig-col">
      <div>ỨNG VIÊN XÁC NHẬN</div>
      <div class="sig-line">${esc(candidateName)}</div>
    </div>
  </div>

  <div class="footer">
    Tài liệu này được tạo tự động bởi hệ thống ATS của ${esc(companyName)} và có giá trị bảo mật đối với người nhận.
  </div>
</body>
</html>`;
}

export async function generateOfferPdf(data) {
  const executablePath = process.env.PUPPETEER_EXECUTABLE_PATH || '/usr/bin/chromium-browser';
  const browser = await puppeteer.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  });
  try {
    const page = await browser.newPage();
    await page.setContent(renderOfferHtml(data), { waitUntil: 'networkidle0' });
    const pdf = await page.pdf({ format: 'A4', printBackground: true });
    return Buffer.from(pdf);
  } finally {
    await browser.close().catch(() => {});
  }
}
