/**
 * Sinh file iCalendar (.ics, RFC 5545) chuẩn METHOD:REQUEST / CANCEL.
 * Gmail / Outlook / Apple Calendar hiển thị nút "Yes / Maybe / No" (Accept) và tự thêm vào lịch.
 * Dùng chung UID + tăng SEQUENCE khi đổi lịch để lịch của người nhận tự cập nhật.
 */
const esc = (s = '') => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const fmt = (d) => new Date(d).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/** Gấp dòng tối đa 75 octet (UTF-8 an toàn, không cắt giữa ký tự). */
function fold(line) {
  const out = [];
  let cur = '';
  let curBytes = 0;
  for (const ch of line) {
    const b = Buffer.byteLength(ch);
    const limit = out.length === 0 ? 75 : 74;
    if (curBytes + b > limit) { out.push(cur); cur = ''; curBytes = 0; }
    cur += ch; curBytes += b;
  }
  out.push(cur);
  return out.join('\r\n ');
}

export function buildIcs({ uid, sequence = 0, method = 'REQUEST', status = 'CONFIRMED', start, end, summary, description, location, url, organizer, attendees }) {
  const lines = [
    'BEGIN:VCALENDAR',
    'PRODID:-//NT Tech//ATS Interview Scheduling//VI',
    'VERSION:2.0',
    'CALSCALE:GREGORIAN',
    `METHOD:${method}`,
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `SEQUENCE:${sequence}`,
    `DTSTAMP:${fmt(new Date())}`,
    `DTSTART:${fmt(start)}`,
    `DTEND:${fmt(end)}`,
    `SUMMARY:${esc(summary)}`,
    `DESCRIPTION:${esc(description)}`,
    `LOCATION:${esc(location || url || '')}`,
    ...(url ? [`URL:${url}`] : []),
    `ORGANIZER;CN=${esc(organizer.name)}:mailto:${organizer.email}`,
    ...attendees.map((a) => `ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE;CN=${esc(a.name)}:mailto:${a.email}`),
    `STATUS:${status}`,
    'TRANSP:OPAQUE',
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'DESCRIPTION:Nhắc lịch phỏng vấn',
    'TRIGGER:-PT30M',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return lines.map(fold).join('\r\n') + '\r\n';
}
