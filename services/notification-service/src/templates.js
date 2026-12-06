const COMPANY = process.env.COMPANY_NAME || 'NT Tech JSC';
const esc = (s = '') => String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const money = (amount, currency = 'VND') => {
  const n = new Intl.NumberFormat('vi-VN').format(Number(amount || 0));
  return currency === 'VND' ? `${n} ₫` : `${n} ${currency}`;
};

function wrap(title, bodyHtml) {
  return `<!DOCTYPE html><html lang="vi"><body style="margin:0;padding:24px;background:#f1f5f9;font-family:Arial,sans-serif;color:#1e293b">
    <div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0">
      <div style="background:#1d4ed8;color:#ffffff;padding:18px 24px">
        <div style="font-size:18px;font-weight:700">${esc(COMPANY)} – Tuyển dụng</div>
        <div style="font-size:13px;opacity:0.9;margin-top:2px">${esc(title)}</div>
      </div>
      <div style="padding:24px;line-height:1.65;font-size:14px">${bodyHtml}</div>
      <div style="padding:14px 24px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b">
        Email tự động từ hệ thống ATS – ${esc(COMPANY)}.
      </div>
    </div>
  </body></html>`;
}

export function applicationReceivedEmail(d) {
  return {
    subject: `[${COMPANY}] Xác nhận đã nhận hồ sơ ứng tuyển – ${d.jobTitle}`,
    html: wrap('Xác nhận tiếp nhận hồ sơ ứng tuyển', `
      <p>Xin chào <b>${esc(d.candidateName)}</b>,</p>
      <p>Cảm ơn bạn đã quan tâm và nộp hồ sơ ứng tuyển vị trí <b>${esc(d.jobTitle)}</b> tại <b>${esc(COMPANY)}</b>.</p>
      <p>Hồ sơ của bạn đã được hệ thống tiếp nhận và chuyển sang bộ phận Tuyển dụng để sàng lọc. Chúng tôi sẽ phản hồi kết quả sớm nhất qua email này.</p>
      <p>Trân trọng,<br/><b>Bộ phận Tuyển dụng – ${esc(COMPANY)}</b></p>
    `),
  };
}

export function interviewInviteEmail(d, recipientRole) {
  const isCandidate = recipientRole === 'CANDIDATE';
  const actionTitle = d.type === 'interview.rescheduled' ? 'Cập nhật lịch phỏng vấn'
    : d.type === 'interview.cancelled' ? 'Huỷ lịch phỏng vấn' : 'Thư mời phỏng vấn';
  const greeting = isCandidate ? d.candidate.name : d.interviewer.name;
  const locLine = d.mode === 'ONLINE'
    ? `Hình thức: <b>Trực tuyến (Online)</b><br/>Link phòng họp: <a href="${esc(d.meetingLink || '#')}">${esc(d.meetingLink || 'Đính kèm trong lịch')}</a>`
    : `Hình thức: <b>Trực tiếp (Onsite)</b><br/>Địa điểm: <b>${esc(d.location || '')}</b>`;

  return {
    subject: `[${COMPANY}] ${actionTitle} – ${d.jobTitle} (${d.candidate.name})`,
    html: wrap(actionTitle, `
      <p>Xin chào <b>${esc(greeting)}</b>,</p>
      <p>${d.type === 'interview.cancelled'
        ? `Buổi phỏng vấn vị trí <b>${esc(d.jobTitle)}</b> đã bị <b>huỷ</b>.`
        : d.type === 'interview.rescheduled'
          ? `Lịch phỏng vấn vị trí <b>${esc(d.jobTitle)}</b> đã được <b>cập nhật sang khung giờ mới</b>.`
          : `Mời bạn tham dự buổi phỏng vấn vòng ${d.round} cho vị trí <b>${esc(d.jobTitle)}</b>.`}</p>
      <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:14px 16px;margin:14px 0">
        <div>Ứng viên: <b>${esc(d.candidate.name)}</b> (${esc(d.candidate.email)})</div>
        <div>Người phỏng vấn: <b>${esc(d.interviewer.name)}</b> (${esc(d.interviewer.email)})</div>
        <div>Thời gian: <b>${esc(d.startAtText)}</b></div>
        <div>${locLine}</div>
        ${d.note ? `<div>Ghi chú: ${esc(d.note)}</div>` : ''}
        ${d.reason ? `<div>Lý do thay đổi: ${esc(d.reason)}</div>` : ''}
      </div>
      <p>File lịch chuẩn <b>iCalendar (.ics)</b> đã được đính kèm – bạn có thể bấm <b>Accept / Yes</b> ngay trong Gmail hoặc Outlook để tự động đồng bộ vào lịch cá nhân.</p>
    `),
  };
}

export function offerSentEmail(d) {
  const expText = new Date(d.expiresAt).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
  const startText = new Date(d.startDate).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
  return {
    subject: `[${COMPANY}] Thư mời nhận việc (Offer Letter) – ${d.jobTitle}`,
    html: wrap('Thư mời nhận việc chính thức', `
      <p>Xin chào <b>${esc(d.candidateName)}</b>,</p>
      <p>Chúc mừng bạn đã xuất sắc vượt qua kỳ phỏng vấn cho vị trí <b>${esc(d.jobTitle)}</b> tại <b>${esc(COMPANY)}</b>! Chúng tôi trân trọng gửi tới bạn Thư mời nhận việc (file PDF đính kèm):</p>
      <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:14px 16px;margin:14px 0">
        <div>Vị trí: <b>${esc(d.jobTitle)}</b></div>
        <div>Mức lương Gross: <b>${esc(money(d.salary, d.currency))} / tháng</b></div>
        <div>Ngày bắt đầu dự kiến: <b>${esc(startText)}</b></div>
        <div>Hạn phản hồi: <b>${esc(expText)}</b></div>
      </div>
      <p>Vui lòng xem chi tiết trong file PDF đính kèm và xác nhận quyết định của bạn bằng nút bên dưới (liên kết bảo mật dùng 1 lần):</p>
      <div style="margin:22px 0;text-align:center">
        <a href="${esc(d.acceptUrl)}" style="display:inline-block;background:#16a34a;color:#fff;text-decoration:none;padding:11px 22px;border-radius:8px;font-weight:700;margin-right:10px">✓ Chấp nhận Offer</a>
        <a href="${esc(d.declineUrl)}" style="display:inline-block;background:#dc2626;color:#fff;text-decoration:none;padding:11px 22px;border-radius:8px;font-weight:700">✕ Từ chối Offer</a>
      </div>
      <p style="font-size:12px;color:#64748b">Hoặc mở trực tiếp liên kết: <a href="${esc(d.respondUrl)}">${esc(d.respondUrl)}</a></p>
    `),
  };
}

export function offerDecisionEmail(d, accepted) {
  return {
    subject: `[${COMPANY}] ${accepted ? 'Chào mừng gia nhập' : 'Xác nhận phản hồi Offer'} – ${d.jobTitle}`,
    html: wrap(accepted ? 'Chào mừng bạn gia nhập đội ngũ!' : 'Xác nhận từ chối Offer', accepted
      ? `<p>Xin chào <b>${esc(d.candidateName)}</b>,</p>
         <p>Hệ thống đã ghi nhận bạn <b>CHẤP NHẬN</b> thư mời nhận việc cho vị trí <b>${esc(d.jobTitle)}</b>. Bộ phận Nhân sự sẽ liên hệ hướng dẫn thủ tục Onboarding trước ngày bắt đầu làm việc.</p>
         <p>Hẹn gặp bạn tại <b>${esc(COMPANY)}</b>!</p>`
      : `<p>Xin chào <b>${esc(d.candidateName)}</b>,</p>
         <p>Hệ thống đã ghi nhận phản hồi <b>TỪ CHỐI</b> Offer vị trí <b>${esc(d.jobTitle)}</b> của bạn. Cảm ơn bạn đã dành thời gian tham gia ứng tuyển và hy vọng được hợp tác trong tương lai.</p>`),
  };
}

export function applicationRejectedEmail(d) {
  return {
    subject: `[${COMPANY}] Thông báo kết quả ứng tuyển – ${d.jobTitle}`,
    html: wrap('Thông báo kết quả ứng tuyển', `
      <p>Xin chào <b>${esc(d.candidateName)}</b>,</p>
      <p>Cảm ơn bạn đã ứng tuyển vị trí <b>${esc(d.jobTitle)}</b> tại <b>${esc(COMPANY)}</b>. Sau khi cân nhắc kỹ lưỡng, rất tiếc chúng tôi chưa thể đồng hành cùng bạn ở đợt tuyển dụng này.</p>
      <p>Hồ sơ của bạn đã được lưu vào nguồn ứng viên tiềm năng cho các cơ hội phù hợp sắp tới. Chúc bạn nhiều sức khoẻ và thành công!</p>
    `),
  };
}
