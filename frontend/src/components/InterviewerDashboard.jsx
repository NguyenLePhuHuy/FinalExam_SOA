import React, { useEffect, useState } from 'react';
import { api, downloadBlob, fmtDateTime } from '../api.js';
import { Icons, StatusBadge, ScoreGauge } from './Icons.jsx';

export default function InterviewerDashboard({ user, notify }) {
  const [tab, setTab] = useState('interviews');
  const [interviews, setInterviews] = useState([]);
  const [slots, setSlots] = useState([]);
  const [evalTarget, setEvalTarget] = useState(null);
  const [appDetail, setAppDetail] = useState(null);

  const [slotDate, setSlotDate] = useState(() => new Date(Date.now() + 86400000).toISOString().slice(0, 10));
  const [slotStart, setSlotStart] = useState('09:00');
  const [slotEnd, setSlotEnd] = useState('17:00');
  const [slotNote, setSlotNote] = useState('');

  const [form, setForm] = useState({
    technicalScore: 8, communicationScore: 8, cultureScore: 8,
    recommendation: 'HIRE', strengths: '', weaknesses: '', notes: '',
  });

  async function loadAll() {
    const [ivs, av] = await Promise.all([api('/interviews'), api('/availability')]);
    setInterviews(ivs);
    setSlots(av.slots || []);
  }

  useEffect(() => { loadAll().catch((e) => notify(e.message, true)); }, []);

  async function openEvaluate(iv) {
    setEvalTarget(iv);
    try {
      const [detail, evals] = await Promise.all([
        api(`/applications/${iv.applicationId}`),
        api(`/evaluations?applicationId=${iv.applicationId}`),
      ]);
      setAppDetail(detail);
      const mine = evals.items?.find((x) => x.interviewerId === iv.interviewerId);
      if (mine) {
        setForm({
          technicalScore: mine.technicalScore, communicationScore: mine.communicationScore, cultureScore: mine.cultureScore,
          recommendation: mine.recommendation, strengths: mine.strengths || '', weaknesses: mine.weaknesses || '', notes: mine.notes || '',
        });
      } else {
        setForm({ technicalScore: 8, communicationScore: 8, cultureScore: 8, recommendation: 'HIRE', strengths: '', weaknesses: '', notes: '' });
      }
    } catch (e) {
      notify(e.message, true);
    }
  }

  async function submitEvaluation(e) {
    e.preventDefault();
    try {
      await api('/evaluations', {
        method: 'POST',
        body: {
          applicationId: evalTarget.applicationId,
          interviewId: evalTarget.id,
          technicalScore: Number(form.technicalScore),
          communicationScore: Number(form.communicationScore),
          cultureScore: Number(form.cultureScore),
          recommendation: form.recommendation,
          strengths: form.strengths || undefined,
          weaknesses: form.weaknesses || undefined,
          notes: form.notes || undefined,
        },
      });
      notify('Đã lưu phiếu chấm điểm phỏng vấn lên Evaluation Service!');
      setEvalTarget(null);
      loadAll();
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function addSlot(e) {
    e.preventDefault();
    try {
      const startAt = new Date(`${slotDate}T${slotStart}:00+07:00`).toISOString();
      const endAt = new Date(`${slotDate}T${slotEnd}:00+07:00`).toISOString();
      await api('/availability', { method: 'POST', body: { startAt, endAt, note: slotNote || undefined } });
      notify('Đã đăng ký khung giờ rảnh mới!');
      setSlotNote('');
      loadAll();
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function deleteSlot(id) {
    try {
      await api(`/availability/${id}`, { method: 'DELETE' });
      notify('Đã xoá khung giờ rảnh.');
      loadAll();
    } catch (err) {
      notify(err.message, true);
    }
  }

  const liveWeighted = Math.round(((Number(form.technicalScore) * 0.5) + (Number(form.communicationScore) * 0.25) + (Number(form.cultureScore) * 0.25)) * 100) / 100;
  const scheduledCount = interviews.filter((x) => x.status === 'SCHEDULED').length;
  const completedCount = interviews.filter((x) => x.status === 'COMPLETED').length;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Lịch phỏng vấn &amp; Đánh giá — {user?.fullName}</h1>
          <p>Quản lý khung giờ rảnh trong tuần và gửi phiếu nhận xét ứng viên</p>
        </div>
        <button className="btn btn-outline btn-sm" onClick={loadAll}>
          <Icons.Refresh size={14} />
          <span>Làm mới</span>
        </button>
      </div>

      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">Buổi phỏng vấn sắp tới</div>
          <div className="stat-num">{scheduledCount}</div>
          <div className="kpi-foot">Đã xác nhận lịch</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Đã gửi đánh giá</div>
          <div className="stat-num">{completedCount}</div>
          <div className="kpi-foot">Hoàn tất phỏng vấn</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Khung giờ rảnh đã đăng ký</div>
          <div className="stat-num">{slots.length}</div>
          <div className="kpi-foot">14 ngày tiếp theo</div>
        </div>
      </div>

      <div className="tabs">
        <button className={`tab ${tab === 'interviews' ? 'active' : ''}`} onClick={() => setTab('interviews')}>
          <Icons.Video size={16} />
          <span>Buổi phỏng vấn được phân công</span>
          <span className="tab-count">{interviews.length}</span>
        </button>
        <button className={`tab ${tab === 'availability' ? 'active' : ''}`} onClick={() => setTab('availability')}>
          <Icons.Calendar size={16} />
          <span>Lịch rảnh cá nhân</span>
          <span className="tab-count">{slots.length}</span>
        </button>
      </div>

      {tab === 'interviews' && (
        <div>
          {interviews.length === 0 && (
            <div className="card empty-state">
              <div className="empty-icon"><Icons.Video size={22} /></div>
              <div style={{ fontWeight: 700, color: '#0f172a' }}>Chưa có buổi phỏng vấn nào được phân công</div>
              <div className="muted">Hãy kiểm tra mục Lịch rảnh cá nhân để đảm bảo HR có thể đặt lịch cho bạn.</div>
            </div>
          )}
          {interviews.map((iv) => (
            <div key={iv.id} className="card card-interactive">
              <div className="between">
                <div>
                  <h3 style={{ margin: '0 0 5px', fontSize: 17 }}>{iv.jobTitle} · Ứng viên: {iv.candidateName}</h3>
                  <div className="meta-list">
                    <span className="meta-item"><Icons.Calendar size={15} /> <b>{fmtDateTime(iv.startAt)}</b> → {fmtDateTime(iv.endAt)}</span>
                    <span className="meta-item"><Icons.Video size={15} /> Vòng {iv.round} ({iv.mode})</span>
                    <span className="meta-item"><Icons.Mail size={15} /> {iv.candidateEmail}</span>
                  </div>
                  {iv.meetingLink && (
                    <div style={{ marginTop: 8 }}>
                      <a className="btn btn-outline btn-sm" href={iv.meetingLink} target="_blank" rel="noreferrer">
                        <Icons.Video size={14} />
                        <span>Tham gia phòng họp Online</span>
                        <Icons.ExternalLink size={13} />
                      </a>
                    </div>
                  )}
                </div>
                <div className="row">
                  <StatusBadge value={iv.status} />
                  <button className="btn btn-outline btn-sm" onClick={() => downloadBlob(`/applications/${iv.applicationId}/cv`, `CV-${iv.candidateName}.pdf`)}>
                    <Icons.FileText size={14} />
                    <span>Xem CV</span>
                  </button>
                  <button className="btn btn-outline btn-sm" onClick={() => downloadBlob(`/interviews/${iv.id}/ics`, `interview-${iv.id}.ics`)}>
                    <Icons.Download size={14} />
                    <span>.ics</span>
                  </button>
                  {iv.status !== 'CANCELLED' && (
                    <button className="btn btn-sm" onClick={() => openEvaluate(iv)}>
                      <Icons.ClipboardCheck size={14} />
                      <span>Chấm điểm PV</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === 'availability' && (
        <div className="grid grid-2">
          <form className="card" onSubmit={addSlot}>
            <h3 style={{ marginTop: 0 }}>Đăng ký khung giờ rảnh mới (GMT+7)</h3>
            <p className="muted" style={{ marginTop: -6, marginBottom: 14 }}>
              PostgreSQL <code>EXCLUDE USING gist</code> tự động chặn đăng ký chồng giờ ở mức CSDL.
            </p>
            <div className="field">
              <label htmlFor="slot-date">Ngày làm việc</label>
              <input id="slot-date" type="date" required value={slotDate} onChange={(e) => setSlotDate(e.target.value)} />
            </div>
            <div className="grid grid-2">
              <div className="field">
                <label htmlFor="slot-start">Từ giờ</label>
                <input id="slot-start" type="time" required value={slotStart} onChange={(e) => setSlotStart(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="slot-end">Đến giờ</label>
                <input id="slot-end" type="time" required value={slotEnd} onChange={(e) => setSlotEnd(e.target.value)} />
              </div>
            </div>
            <div className="field">
              <label htmlFor="slot-note">Ghi chú chuyên môn</label>
              <input id="slot-note" value={slotNote} onChange={(e) => setSlotNote(e.target.value)} placeholder="VD: Phỏng vấn System Design / Node.js" />
            </div>
            <button className="btn" type="submit">
              <Icons.Plus size={15} />
              <span>Thêm khung giờ rảnh</span>
            </button>
          </form>

          <div className="card">
            <h3 style={{ marginTop: 0 }}>Khung giờ rảnh sắp tới ({slots.length})</h3>
            {slots.length === 0 && <p className="muted">Chưa có khung giờ nào được đăng ký.</p>}
            <div style={{ maxHeight: 380, overflowY: 'auto' }}>
              {slots.map((s) => (
                <div key={s.id} className="between" style={{ padding: '10px 0', borderBottom: '1px solid #eef2f6', alignItems: 'center' }}>
                  <div>
                    <div style={{ fontWeight: 700 }}>{fmtDateTime(s.startAt)} → {fmtDateTime(s.endAt)}</div>
                    {s.note && <div className="muted">{s.note}</div>}
                  </div>
                  <button className="btn btn-ghost-red btn-sm" onClick={() => deleteSlot(s.id)} aria-label="Xoá khung giờ">
                    <Icons.Trash size={14} />
                    <span>Xoá</span>
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* MODAL CHẤM ĐIỂM */}
      {evalTarget && (
        <div className="modal-backdrop" onClick={() => setEvalTarget(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className="between" style={{ marginBottom: 12 }}>
              <div>
                <h3 style={{ margin: '0 0 3px' }}>Phiếu đánh giá phỏng vấn: {evalTarget.candidateName}</h3>
                <div className="muted">{evalTarget.jobTitle} · Vòng {evalTarget.round}</div>
              </div>
              <button className="btn btn-outline btn-sm" onClick={() => setEvalTarget(null)} aria-label="Đóng">
                <Icons.X size={16} />
              </button>
            </div>

            {appDetail?.parsedData && (
              <div className="card card-subtle" style={{ padding: '12px 14px' }}>
                <div className="between" style={{ alignItems: 'center', marginBottom: 4 }}>
                  <span style={{ fontWeight: 700, fontSize: 13 }}>Hồ sơ bóc tách tự động (CV Parser Worker)</span>
                  <ScoreGauge score={appDetail.matchingScore} />
                </div>
                <div className="muted">
                  Kinh nghiệm: <b>{appDetail.parsedData.experience_years} năm</b> · Kỹ năng: {appDetail.parsedData.skills?.join(', ') || '—'}
                </div>
              </div>
            )}

            <form onSubmit={submitEvaluation}>
              <div className="grid grid-3">
                <div className="field">
                  <label>Kỹ thuật (0–10 · 50%)</label>
                  <input type="number" step="0.5" min="0" max="10" required value={form.technicalScore}
                    onChange={(e) => setForm({ ...form, technicalScore: e.target.value })} />
                </div>
                <div className="field">
                  <label>Giao tiếp (0–10 · 25%)</label>
                  <input type="number" step="0.5" min="0" max="10" required value={form.communicationScore}
                    onChange={(e) => setForm({ ...form, communicationScore: e.target.value })} />
                </div>
                <div className="field">
                  <label>Văn hoá (0–10 · 25%)</label>
                  <input type="number" step="0.5" min="0" max="10" required value={form.cultureScore}
                    onChange={(e) => setForm({ ...form, cultureScore: e.target.value })} />
                </div>
              </div>

              <div className="card card-subtle between" style={{ padding: '10px 14px', alignItems: 'center' }}>
                <span style={{ fontWeight: 600, fontSize: 13 }}>Điểm tổng hợp có trọng số dự kiến:</span>
                <span style={{ fontWeight: 800, fontSize: 18, color: '#0369a1' }}>{liveWeighted} / 10</span>
              </div>

              <div className="field">
                <label>Khuyến nghị tuyển dụng</label>
                <select value={form.recommendation} onChange={(e) => setForm({ ...form, recommendation: e.target.value })}>
                  <option value="STRONG_HIRE">STRONG_HIRE — Xuất sắc, đề xuất gửi Offer ngay</option>
                  <option value="HIRE">HIRE — Đạt yêu cầu chuyên môn</option>
                  <option value="MAYBE">MAYBE — Cần cân nhắc thêm</option>
                  <option value="NO_HIRE">NO_HIRE — Chưa phù hợp</option>
                </select>
              </div>
              <div className="grid grid-2">
                <div className="field">
                  <label>Điểm mạnh nổi bật</label>
                  <textarea rows={2} value={form.strengths} onChange={(e) => setForm({ ...form, strengths: e.target.value })} />
                </div>
                <div className="field">
                  <label>Điểm cần cải thiện</label>
                  <textarea rows={2} value={form.weaknesses} onChange={(e) => setForm({ ...form, weaknesses: e.target.value })} />
                </div>
              </div>
              <div className="field">
                <label>Nhận xét &amp; Đề xuất mức lương</label>
                <textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
              </div>
              <div className="row">
                <button className="btn btn-green" type="submit">
                  <Icons.CheckCircle size={15} />
                  <span>Gửi phiếu đánh giá</span>
                </button>
                <button className="btn btn-outline" type="button" onClick={() => setEvalTarget(null)}>Đóng</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
