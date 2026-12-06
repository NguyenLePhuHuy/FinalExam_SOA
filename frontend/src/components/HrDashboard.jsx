import React, { useEffect, useState } from 'react';
import { api, downloadBlob, fmtMoney, fmtDateTime } from '../api.js';
import { Icons, StatusBadge, StageStepper, ScoreGauge } from './Icons.jsx';
import { RecruitmentFunnelChart, DepartmentMark } from './Illustrations.jsx';

function nextBusinessMorning() {
  const d = new Date(Date.now() + 86400000);
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
  return `${d.toISOString().slice(0, 10)}T10:00`;
}

const STAGES = ['APPLIED', 'PARSING', 'SCREENING', 'INTERVIEW', 'OFFERED', 'HIRED', 'REJECTED'];

export default function HrDashboard({ user, notify }) {
  const [tab, setTab] = useState('apps');
  const [stats, setStats] = useState(null);
  const [jobs, setJobs] = useState([]);
  const [apps, setApps] = useState([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [jobFilter, setJobFilter] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [interviewers, setInterviewers] = useState([]);
  const [interviews, setInterviews] = useState([]);
  const [offers, setOffers] = useState([]);
  const [emailLogs, setEmailLogs] = useState([]);
  const [users, setUsers] = useState([]);

  // Modals
  const [appModal, setAppModal] = useState(null);
  const [appEvals, setAppEvals] = useState({ items: [], summary: null });
  const [scheduleApp, setScheduleApp] = useState(null);
  const [offerApp, setOfferApp] = useState(null);
  const [showJobForm, setShowJobForm] = useState(false);

  const [jobForm, setJobForm] = useState({
    title: '', department: 'Engineering', location: 'Hồ Chí Minh', employmentType: 'FULL_TIME',
    description: '', requirements: '', benefits: '', skillsText: 'Node.js, PostgreSQL, Docker',
    minExperienceYears: 2, salaryMin: 25000000, salaryMax: 40000000,
    deadline: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
    status: 'OPEN',
  });

  const [schedForm, setSchedForm] = useState({
    interviewerId: '', startLocal: nextBusinessMorning(), durationMinutes: 60,
    mode: 'ONLINE', location: '', meetingLink: '', note: '', skipAvailabilityCheck: false,
  });

  const [offerForm, setOfferForm] = useState({
    salary: 35000000, currency: 'VND',
    startDate: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
    benefits: '', notes: '',
  });

  const [staffForm, setStaffForm] = useState({ email: '', password: 'Staff@123456', fullName: '', role: 'INTERVIEWER' });

  async function loadCore() {
    const q = new URLSearchParams({ limit: '50' });
    if (statusFilter) q.set('status', statusFilter);
    if (jobFilter) q.set('jobId', jobFilter);
    const [st, jb, ap] = await Promise.all([
      api('/applications/stats'),
      api('/jobs?limit=50'),
      api(`/applications?${q}`),
    ]);
    setStats(st);
    setJobs(jb.items);
    setApps(ap.items);
  }

  useEffect(() => { loadCore().catch((e) => notify(e.message, true)); }, [statusFilter, jobFilter]);

  useEffect(() => {
    if (tab === 'interviews') {
      Promise.all([api('/interviews'), api('/interviewers')])
        .then(([ivs, ivrs]) => { setInterviews(ivs); setInterviewers(ivrs); })
        .catch((e) => notify(e.message, true));
    } else if (tab === 'offers') {
      api('/offers').then(setOffers).catch((e) => notify(e.message, true));
    } else if (tab === 'emails') {
      api('/notifications/logs?limit=50').then((d) => setEmailLogs(d.items)).catch((e) => notify(e.message, true));
    } else if (tab === 'users') {
      api('/auth/users').then(setUsers).catch((e) => notify(e.message, true));
    }
  }, [tab]);

  async function inspectApp(id) {
    try {
      const [detail, evs] = await Promise.all([api(`/applications/${id}`), api(`/evaluations?applicationId=${id}`)]);
      setAppModal(detail);
      setAppEvals(evs);
    } catch (e) {
      notify(e.message, true);
    }
  }

  async function openScheduleModal(app) {
    try {
      const ivrs = interviewers.length ? interviewers : await api('/interviewers');
      setInterviewers(ivrs);
      setSchedForm((f) => ({ ...f, interviewerId: ivrs[0]?.id || '', startLocal: nextBusinessMorning() }));
      setScheduleApp(app);
    } catch (e) {
      notify(e.message, true);
    }
  }

  async function submitSchedule(e) {
    e.preventDefault();
    try {
      const startAt = new Date(`${schedForm.startLocal}:00+07:00`).toISOString();
      await api('/interviews', {
        method: 'POST',
        body: {
          applicationId: scheduleApp.id,
          interviewerId: schedForm.interviewerId,
          startAt,
          durationMinutes: Number(schedForm.durationMinutes),
          mode: schedForm.mode,
          location: schedForm.location || undefined,
          meetingLink: schedForm.meetingLink || undefined,
          note: schedForm.note || undefined,
          skipAvailabilityCheck: schedForm.skipAvailabilityCheck,
        },
      });
      notify('Đã đặt lịch phỏng vấn & phát sự kiện gửi email kèm file .ics!');
      setScheduleApp(null);
      loadCore();
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function submitOffer(e) {
    e.preventDefault();
    try {
      const res = await api('/offers', {
        method: 'POST',
        body: {
          applicationId: offerApp.id,
          salary: Number(offerForm.salary),
          currency: offerForm.currency,
          startDate: offerForm.startDate,
          benefits: offerForm.benefits || undefined,
          notes: offerForm.notes || undefined,
        },
      });
      notify(`Đã sinh PDF Offer lên MinIO & gửi mail! Link token 1 lần: ${res.respondUrl}`);
      setOfferApp(null);
      loadCore();
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function rejectApp(app) {
    if (!window.confirm(`Xác nhận chuyển hồ sơ "${app.candidateName}" sang trạng thái REJECTED?`)) return;
    try {
      await api(`/applications/${app.id}/status`, { method: 'PATCH', body: { status: 'REJECTED', note: 'HR từ chối hồ sơ' } });
      notify('Đã chuyển hồ sơ sang REJECTED & gửi mail thông báo.');
      loadCore();
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function createJob(e) {
    e.preventDefault();
    try {
      await api('/jobs', {
        method: 'POST',
        body: {
          title: jobForm.title,
          department: jobForm.department,
          location: jobForm.location,
          employmentType: jobForm.employmentType,
          description: jobForm.description,
          requirements: jobForm.requirements || undefined,
          benefits: jobForm.benefits || undefined,
          skills: jobForm.skillsText.split(',').map((s) => s.trim()).filter(Boolean),
          minExperienceYears: Number(jobForm.minExperienceYears),
          salaryMin: Number(jobForm.salaryMin) || null,
          salaryMax: Number(jobForm.salaryMax) || null,
          deadline: jobForm.deadline,
          status: jobForm.status,
        },
      });
      notify('Đã tạo tin tuyển dụng mới trên Job Posting Service!');
      setShowJobForm(false);
      loadCore();
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function changeJobStatus(job, status) {
    try {
      await api(`/jobs/${job.id}/status`, { method: 'PATCH', body: { status } });
      notify(`Đã cập nhật trạng thái tin "${job.title}" → ${status}`);
      loadCore();
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function createStaff(e) {
    e.preventDefault();
    try {
      await api('/auth/users', { method: 'POST', body: staffForm });
      notify('Đã khởi tạo tài khoản nhân sự mới!');
      setStaffForm({ email: '', password: 'Staff@123456', fullName: '', role: 'INTERVIEWER' });
      api('/auth/users').then(setUsers);
    } catch (err) {
      notify(err.message, true);
    }
  }

  // Lọc trên dữ liệu dẫn xuất ngay trong render (tránh useEffect dư thừa theo guideline React Pro Max)
  const visibleApps = searchTerm.trim()
    ? apps.filter((a) =>
        `${a.candidateName} ${a.candidateEmail} ${a.jobTitle}`.toLowerCase().includes(searchTerm.trim().toLowerCase()),
      )
    : apps;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Quản lý Tuyển dụng</h1>
          <p>Theo dõi tiến độ hồ sơ, sắp xếp lịch phỏng vấn và phát hành thư mời nhận việc</p>
        </div>
        <div className="row">
          <button className="btn btn-outline btn-sm" onClick={loadCore}>
            <Icons.Refresh size={14} />
            <span>Làm mới</span>
          </button>
          <button className="btn btn-sm" onClick={() => setShowJobForm(true)}>
            <Icons.Plus size={14} />
            <span>Đăng tin mới</span>
          </button>
        </div>
      </div>

      {/* KPI SUMMARY */}
      {stats && (
        <div className="kpi-grid">
          <div className="kpi-card">
            <div className="kpi-label">Tổng hồ sơ</div>
            <div className="stat-num">{stats.total}</div>
            <div className="kpi-foot">Đang đọc CV: {stats.byStatus.PARSING}</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Sàng lọc &amp; Phỏng vấn</div>
            <div className="stat-num">{stats.byStatus.SCREENING + stats.byStatus.INTERVIEW}</div>
            <div className="kpi-foot">Sàng lọc {stats.byStatus.SCREENING} · Phỏng vấn {stats.byStatus.INTERVIEW}</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Đang chờ phản hồi Offer</div>
            <div className="stat-num">{stats.byStatus.OFFERED}</div>
            <div className="kpi-foot">Hiệu lực xác nhận 7 ngày</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Đã tuyển dụng</div>
            <div className="stat-num" style={{ color: '#15803d' }}>{stats.byStatus.HIRED}</div>
            <div className="kpi-foot">Từ chối / Đóng: {stats.byStatus.REJECTED}</div>
          </div>
        </div>
      )}

      {/* BIỂU ĐỒ PHỄU & HIỆU SUẤT TUYỂN DỤNG */}
      {stats && tab === 'apps' && <RecruitmentFunnelChart stats={stats} />}

      {/* NAVIGATION TABS */}
      <div className="tabs">
        <button className={`tab ${tab === 'apps' ? 'active' : ''}`} onClick={() => setTab('apps')}>
          <Icons.Layers size={15} />
          <span>Pipeline Ứng viên</span>
          <span className="tab-count">{apps.length}</span>
        </button>
        <button className={`tab ${tab === 'jobs' ? 'active' : ''}`} onClick={() => setTab('jobs')}>
          <Icons.Briefcase size={15} />
          <span>Tin tuyển dụng</span>
          <span className="tab-count">{jobs.length}</span>
        </button>
        <button className={`tab ${tab === 'interviews' ? 'active' : ''}`} onClick={() => setTab('interviews')}>
          <Icons.Calendar size={15} />
          <span>Lịch phỏng vấn</span>
        </button>
        <button className={`tab ${tab === 'offers' ? 'active' : ''}`} onClick={() => setTab('offers')}>
          <Icons.Award size={15} />
          <span>Offer Letter</span>
        </button>
        <button className={`tab ${tab === 'emails' ? 'active' : ''}`} onClick={() => setTab('emails')}>
          <Icons.Mail size={15} />
          <span>Nhật ký Email (SMTP)</span>
        </button>
        <button className={`tab ${tab === 'users' ? 'active' : ''}`} onClick={() => setTab('users')}>
          <Icons.Users size={15} />
          <span>Nhân sự</span>
        </button>
      </div>

      {/* 1. PIPELINE ỨNG VIÊN */}
      {tab === 'apps' && (
        <>
          <div className="card" style={{ padding: '14px 18px' }}>
            <div className="grid grid-3" style={{ marginBottom: 12 }}>
              <div>
                <label htmlFor="hr-search">Tìm nhanh theo tên / email ứng viên</label>
                <div className="input-icon-wrap">
                  <Icons.Search size={15} />
                  <input id="hr-search" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} placeholder="Nhập tên hoặc email..." />
                </div>
              </div>
              <div>
                <label htmlFor="hr-job-filter">Lọc theo vị trí tuyển dụng</label>
                <select id="hr-job-filter" value={jobFilter} onChange={(e) => setJobFilter(e.target.value)}>
                  <option value="">Tất cả vị trí ({jobs.length})</option>
                  {jobs.map((j) => <option key={j.id} value={j.id}>{j.title}</option>)}
                </select>
              </div>
              <div>
                <label>Lọc nhanh theo bước Funnel</label>
                <div className="row" style={{ gap: 6 }}>
                  <button
                    type="button"
                    className={`btn btn-sm ${statusFilter === '' ? '' : 'btn-outline'}`}
                    onClick={() => setStatusFilter('')}
                  >
                    Tất cả
                  </button>
                  {STAGES.map((s) => (
                    <button
                      key={s}
                      type="button"
                      className={`btn btn-sm ${statusFilter === s ? '' : 'btn-outline'}`}
                      onClick={() => setStatusFilter(statusFilter === s ? '' : s)}
                    >
                      {s} {stats?.byStatus?.[s] != null ? `(${stats.byStatus[s]})` : ''}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <div className="table-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Ứng viên</th>
                  <th>Vị trí ứng tuyển</th>
                  <th>Điểm khớp JD (Parser)</th>
                  <th>Trạng thái vòng đời</th>
                  <th>Thao tác điều phối</th>
                </tr>
              </thead>
              <tbody>
                {visibleApps.length === 0 && (
                  <tr>
                    <td colSpan={5} className="empty-state">Không có đơn ứng tuyển nào khớp bộ lọc hiện tại.</td>
                  </tr>
                )}
                {visibleApps.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <div style={{ fontWeight: 700, color: '#0f172a' }}>{a.candidateName}</div>
                      <div className="muted">{a.candidateEmail}</div>
                    </td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{a.jobTitle}</div>
                      <div className="muted">{fmtDateTime(a.createdAt)}</div>
                    </td>
                    <td>
                      <ScoreGauge score={a.matchingScore} />
                      <div style={{ marginTop: 4 }}><StatusBadge value={a.parseStatus} prefix="CV" /></div>
                    </td>
                    <td><StatusBadge value={a.status} /></td>
                    <td>
                      <div className="row" style={{ gap: 6 }}>
                        <button className="btn btn-outline btn-sm" onClick={() => inspectApp(a.id)}>
                          <Icons.ClipboardCheck size={14} />
                          <span>Hồ sơ &amp; Điểm</span>
                        </button>
                        <button className="btn btn-outline btn-sm" onClick={() => downloadBlob(`/applications/${a.id}/cv`, a.cvOriginalName)} title="Tải CV gốc từ MinIO">
                          <Icons.Download size={14} />
                          <span>CV</span>
                        </button>
                        {['SCREENING', 'INTERVIEW'].includes(a.status) && (
                          <button className="btn btn-sm" onClick={() => openScheduleModal(a)}>
                            <Icons.Calendar size={14} />
                            <span>Đặt lịch PV</span>
                          </button>
                        )}
                        {['INTERVIEW', 'SCREENING'].includes(a.status) && (
                          <button className="btn btn-green btn-sm" onClick={() => setOfferApp(a)}>
                            <Icons.Award size={14} />
                            <span>Gửi Offer</span>
                          </button>
                        )}
                        {!['HIRED', 'REJECTED'].includes(a.status) && (
                          <button className="btn btn-ghost-red btn-sm" onClick={() => rejectApp(a)}>
                            <span>Loại</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* 2. QUẢN LÝ TIN TUYỂN DỤNG */}
      {tab === 'jobs' && (
        <>
          {jobs.map((j) => (
            <div key={j.id} className="card card-interactive between">
              <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start' }}>
                <DepartmentMark department={j.department} title={j.title} />
                <div>
                  <div className="row" style={{ gap: 8, marginBottom: 4 }}>
                    <h3 style={{ margin: 0, fontSize: 17 }}>{j.title}</h3>
                    <StatusBadge value={j.status} />
                  </div>
                  <div className="meta-list">
                    <span className="meta-item"><Icons.MapPin size={14} /> {j.location}</span>
                    <span className="meta-item"><Icons.Dollar size={14} /> {fmtMoney(j.salaryMin)} – {fmtMoney(j.salaryMax)}</span>
                    <span className="meta-item"><Icons.Clock size={14} /> Hạn nộp: <b>{j.deadline}</b></span>
                  </div>
                  <div style={{ marginTop: 8 }}>{j.skills?.map((s) => <span key={s} className="chip">{s}</span>)}</div>
                </div>
              </div>
              <div className="row">
                {j.status !== 'OPEN' && (
                  <button className="btn btn-green btn-sm" onClick={() => changeJobStatus(j, 'OPEN')}>Mở nhận hồ sơ (OPEN)</button>
                )}
                {j.status === 'OPEN' && (
                  <button className="btn btn-ghost-red btn-sm" onClick={() => changeJobStatus(j, 'CLOSED')}>Đóng tin (CLOSED)</button>
                )}
              </div>
            </div>
          ))}
        </>
      )}

      {/* 3. LỊCH PHỎNG VẤN */}
      {tab === 'interviews' && (
        <div>
          {interviews.length === 0 && <div className="card empty-state">Chưa có lịch phỏng vấn nào được tạo.</div>}
          {interviews.map((iv) => (
            <div key={iv.id} className="card between">
              <div>
                <h3 style={{ margin: '0 0 5px', fontSize: 17 }}>{iv.jobTitle} · Vòng {iv.round}: {iv.candidateName}</h3>
                <div className="meta-list">
                  <span className="meta-item"><Icons.Calendar size={14} /> <b>{fmtDateTime(iv.startAt)}</b> → {fmtDateTime(iv.endAt)}</span>
                  <span className="meta-item"><Icons.UserCheck size={14} /> Interviewer: <b>{iv.interviewerName}</b> ({iv.interviewerEmail})</span>
                </div>
                {iv.meetingLink && (
                  <div style={{ marginTop: 6 }}>
                    <a className="btn btn-outline btn-sm" href={iv.meetingLink} target="_blank" rel="noreferrer">
                      <Icons.Video size={14} />
                      <span>Phòng họp trực tuyến</span>
                      <Icons.ExternalLink size={13} />
                    </a>
                  </div>
                )}
              </div>
              <div className="row">
                <StatusBadge value={iv.status} />
                <button className="btn btn-outline btn-sm" onClick={() => downloadBlob(`/interviews/${iv.id}/ics`, `interview-${iv.id}.ics`)}>
                  <Icons.Download size={14} />
                  <span>File .ics</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* 4. QUẢN LÝ OFFER */}
      {tab === 'offers' && (
        <div>
          {offers.length === 0 && <div className="card empty-state">Chưa phát hành Thư mời nhận việc nào.</div>}
          {offers.map((o) => (
            <div key={o.id} className="card between">
              <div>
                <h3 style={{ margin: '0 0 5px', fontSize: 17 }}>{o.candidateName} ({o.candidateEmail}) — {o.jobTitle}</h3>
                <div className="meta-list">
                  <span className="meta-item" style={{ color: '#15803d', fontWeight: 700 }}>
                    <Icons.Dollar size={14} /> Lương Gross: {fmtMoney(o.salary, o.currency)}
                  </span>
                  <span className="meta-item"><Icons.Calendar size={14} /> Bắt đầu: <b>{o.startDate}</b></span>
                  <span className="meta-item"><Icons.Clock size={14} /> Hạn token: {fmtDateTime(o.tokenExpiresAt)}</span>
                </div>
                {o.respondedAt && <div className="muted" style={{ marginTop: 4 }}>Phản hồi lúc: {fmtDateTime(o.respondedAt)} {o.declineReason ? `— Lý do: ${o.declineReason}` : ''}</div>}
              </div>
              <div className="row">
                <StatusBadge value={o.status} />
                <button className="btn btn-outline btn-sm" onClick={() => downloadBlob(`/offers/${o.id}/pdf`, `Offer-${o.candidateName}.pdf`)}>
                  <Icons.Download size={14} />
                  <span>Bản PDF Offer</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* 5. NHẬT KÝ GỬI EMAIL */}
      {tab === 'emails' && (
        <div>
          <div className="card card-subtle between" style={{ alignItems: 'center', padding: '12px 18px' }}>
            <span className="muted">
              Toàn bộ email sự kiện từ RabbitMQ được ghi nhận tại <code>notification_db.email_logs</code>. Mở hộp thư trực quan để kiểm tra file đính kèm <code>.ics</code> và <code>Offer.pdf</code>:
            </span>
            <div className="row">
              <a className="btn btn-outline btn-sm" href="http://localhost:8025" target="_blank" rel="noreferrer">
                <Icons.Mail size={14} />
                <span>Mở MailHog (:8025)</span>
                <Icons.ExternalLink size={13} />
              </a>
              <button className="btn btn-outline btn-sm" onClick={() => api('/notifications/logs?limit=50').then((d) => setEmailLogs(d.items))}>
                <Icons.Refresh size={14} />
                <span>Làm mới</span>
              </button>
            </div>
          </div>

          <div className="table-wrap">
            <table className="tbl">
              <thead>
                <tr><th>Thời gian gửi</th><th>Routing Key (RabbitMQ)</th><th>Người nhận</th><th>Tiêu đề Email</th><th>Trạng thái</th></tr>
              </thead>
              <tbody>
                {emailLogs.length === 0 && <tr><td colSpan={5} className="empty-state">Chưa có bản ghi gửi email nào.</td></tr>}
                {emailLogs.map((l) => (
                  <tr key={l.id}>
                    <td>{fmtDateTime(l.createdAt)}</td>
                    <td><code>{l.eventType}</code></td>
                    <td style={{ fontWeight: 600 }}>{l.recipient}</td>
                    <td>{l.subject}</td>
                    <td>
                      <StatusBadge value={l.status} />
                      {l.error && <div className="muted" style={{ color: '#b91c1c' }}>{l.error}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 6. QUẢN LÝ TÀI KHOẢN NHÂN SỰ */}
      {tab === 'users' && (
        <div className="grid grid-2">
          <form className="card" onSubmit={createStaff}>
            <h3 style={{ marginTop: 0 }}>Cấp tài khoản HR / Interviewer mới</h3>
            <div className="field"><label>Họ và tên *</label><input required value={staffForm.fullName} onChange={(e) => setStaffForm({ ...staffForm, fullName: e.target.value })} /></div>
            <div className="field"><label>Địa chỉ Email *</label><input type="email" required value={staffForm.email} onChange={(e) => setStaffForm({ ...staffForm, email: e.target.value })} /></div>
            <div className="field"><label>Mật khẩu khởi tạo *</label><input required minLength={8} value={staffForm.password} onChange={(e) => setStaffForm({ ...staffForm, password: e.target.value })} /></div>
            <div className="field">
              <label>Vai trò phân quyền (RBAC)</label>
              <select value={staffForm.role} onChange={(e) => setStaffForm({ ...staffForm, role: e.target.value })}>
                <option value="INTERVIEWER">INTERVIEWER — Người phỏng vấn chuyên môn</option>
                <option value="HR">HR — Chuyên viên Tuyển dụng</option>
              </select>
            </div>
            <button className="btn" type="submit">
              <Icons.Plus size={15} />
              <span>Tạo tài khoản nhân sự</span>
            </button>
          </form>

          <div className="card">
            <h3 style={{ marginTop: 0 }}>Danh bạ tài khoản hệ thống ({users.length})</h3>
            <div style={{ maxHeight: 400, overflowY: 'auto' }}>
              {users.map((u) => (
                <div key={u.id} className="between" style={{ padding: '9px 0', borderBottom: '1px solid #eef2f6', alignItems: 'center' }}>
                  <div>
                    <div style={{ fontWeight: 700 }}>{u.fullName}</div>
                    <div className="muted">{u.email}</div>
                  </div>
                  <StatusBadge value={u.role} />
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* MODAL CHI TIẾT ĐƠN & BẢNG ĐIỂM */}
      {appModal && (
        <div className="modal-backdrop" onClick={() => setAppModal(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className="between" style={{ marginBottom: 10 }}>
              <div>
                <h3 style={{ margin: '0 0 3px' }}>{appModal.candidateName} — {appModal.jobTitle}</h3>
                <div className="muted">{appModal.candidateEmail}</div>
              </div>
              <button className="btn btn-outline btn-sm" onClick={() => setAppModal(null)} aria-label="Đóng">
                <Icons.X size={16} />
              </button>
            </div>

            <StageStepper status={appModal.status} />

            <div className="card card-subtle" style={{ marginTop: 14 }}>
              <div className="between" style={{ alignItems: 'center', marginBottom: 8 }}>
                <span style={{ fontWeight: 700 }}>Dữ liệu trích xuất CV (PyMuPDF + Regex Worker)</span>
                <ScoreGauge score={appModal.matchingScore} />
              </div>
              {appModal.parsedData && (
                <div>
                  <div className="muted">
                    Họ tên CV: <b>{appModal.parsedData.full_name || '—'}</b> · Email: {appModal.parsedData.email || '—'} · SĐT: {appModal.parsedData.phone || '—'}
                  </div>
                  <div className="muted" style={{ marginTop: 4 }}>
                    Kinh nghiệm: <b>{appModal.parsedData.experience_years} năm</b> · Học vấn: {appModal.parsedData.education?.join(' | ') || '—'}
                  </div>
                  <div style={{ marginTop: 8 }}>
                    {appModal.matchedSkills?.map((s) => <span key={s} className="chip chip-match">✓ {s}</span>)}
                    {appModal.missingSkills?.map((s) => <span key={s} className="chip chip-miss">Thiếu: {s}</span>)}
                  </div>
                </div>
              )}
              {appModal.parseError && <div style={{ color: '#b91c1c', marginTop: 6 }}>Lỗi phân tích CV: {appModal.parseError}</div>}
            </div>

            <h4 style={{ marginBottom: 8 }}>
              Phiếu chấm điểm phỏng vấn ({appEvals.items.length})
              {appEvals.summary?.avgOverall != null && ` — Điểm trung bình: ${appEvals.summary.avgOverall}/10`}
            </h4>
            {appEvals.items.length === 0 ? (
              <p className="muted">Chưa có phiếu đánh giá nào từ Interviewer.</p>
            ) : (
              appEvals.items.map((ev) => (
                <div key={ev.id} className="card" style={{ padding: '12px 16px' }}>
                  <div className="between" style={{ alignItems: 'center' }}>
                    <b>{ev.interviewerName}</b>
                    <div className="row">
                      <StatusBadge value={ev.recommendation} />
                      <span style={{ fontWeight: 800, color: '#0369a1' }}>{ev.overallScore}/10</span>
                    </div>
                  </div>
                  <div className="muted" style={{ marginTop: 4 }}>
                    Kỹ thuật: <b>{ev.technicalScore}</b> · Giao tiếp: <b>{ev.communicationScore}</b> · Văn hoá: <b>{ev.cultureScore}</b>
                  </div>
                  {ev.strengths && <div style={{ marginTop: 4 }}><b>Điểm mạnh:</b> {ev.strengths}</div>}
                  {ev.notes && <div><b>Nhận xét:</b> {ev.notes}</div>}
                </div>
              ))
            )}

            <h4 style={{ marginBottom: 8 }}>Nhật ký chuyển trạng thái (Audit Trail)</h4>
            {appModal.history?.map((h, i) => (
              <div key={i} className="muted" style={{ padding: '5px 0', borderBottom: '1px dashed #e2e8f0' }}>
                {fmtDateTime(h.changedAt)} · <b>{h.from || 'START'} → {h.to}</b> ({h.changedBy}) {h.note ? `— ${h.note}` : ''}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* MODAL ĐẶT LỊCH PHỎNG VẤN */}
      {scheduleApp && (
        <div className="modal-backdrop" onClick={() => setScheduleApp(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className="between" style={{ marginBottom: 12 }}>
              <div>
                <h3 style={{ margin: '0 0 3px' }}>Đặt lịch phỏng vấn: {scheduleApp.candidateName}</h3>
                <div className="muted">{scheduleApp.jobTitle}</div>
              </div>
              <button className="btn btn-outline btn-sm" onClick={() => setScheduleApp(null)} aria-label="Đóng">
                <Icons.X size={16} />
              </button>
            </div>
            <form onSubmit={submitSchedule}>
              <div className="field">
                <label>Chọn Người phỏng vấn (Interviewer) *</label>
                <select required value={schedForm.interviewerId} onChange={(e) => setSchedForm({ ...schedForm, interviewerId: e.target.value })}>
                  {interviewers.map((u) => (
                    <option key={u.id} value={u.id}>{u.fullName} ({u.email}) — {u.upcomingSlots} ca rảnh</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-2">
                <div className="field">
                  <label>Thời điểm bắt đầu (GMT+7, T2–T6 09:00–17:00) *</label>
                  <input type="datetime-local" required value={schedForm.startLocal} onChange={(e) => setSchedForm({ ...schedForm, startLocal: e.target.value })} />
                </div>
                <div className="field">
                  <label>Thời lượng (phút)</label>
                  <input type="number" min="15" max="240" value={schedForm.durationMinutes} onChange={(e) => setSchedForm({ ...schedForm, durationMinutes: e.target.value })} />
                </div>
              </div>
              <div className="grid grid-2">
                <div className="field">
                  <label>Hình thức phỏng vấn</label>
                  <select value={schedForm.mode} onChange={(e) => setSchedForm({ ...schedForm, mode: e.target.value })}>
                    <option value="ONLINE">ONLINE (Tự sinh phòng họp trực tuyến)</option>
                    <option value="ONSITE">ONSITE (Phỏng vấn tại văn phòng)</option>
                  </select>
                </div>
                {schedForm.mode === 'ONSITE' ? (
                  <div className="field"><label>Địa chỉ phòng họp *</label><input required value={schedForm.location} onChange={(e) => setSchedForm({ ...schedForm, location: e.target.value })} /></div>
                ) : (
                  <div className="field"><label>Link phòng họp (để trống tự tạo)</label><input value={schedForm.meetingLink} onChange={(e) => setSchedForm({ ...schedForm, meetingLink: e.target.value })} /></div>
                )}
              </div>
              <div className="field">
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input type="checkbox" style={{ width: 'auto', minHeight: 'auto' }} checked={schedForm.skipAvailabilityCheck}
                    onChange={(e) => setSchedForm({ ...schedForm, skipAvailabilityCheck: e.target.checked })} />
                  <span>Đặt ngoài khung giờ rảnh đã đăng ký (vẫn kiểm tra chống trùng lịch GiST ở DB)</span>
                </label>
              </div>
              <div className="field"><label>Ghi chú gửi kèm thư mời (.ics)</label><textarea rows={2} value={schedForm.note} onChange={(e) => setSchedForm({ ...schedForm, note: e.target.value })} /></div>
              <div className="row">
                <button className="btn" type="submit">
                  <Icons.Calendar size={15} />
                  <span>Xác nhận lịch &amp; Gửi file .ics</span>
                </button>
                <button className="btn btn-outline" type="button" onClick={() => setScheduleApp(null)}>Huỷ</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL PHÁT HÀNH OFFER */}
      {offerApp && (
        <div className="modal-backdrop" onClick={() => setOfferApp(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className="between" style={{ marginBottom: 12 }}>
              <div>
                <h3 style={{ margin: '0 0 3px' }}>Phát hành Offer Letter: {offerApp.candidateName}</h3>
                <div className="muted">{offerApp.jobTitle}</div>
              </div>
              <button className="btn btn-outline btn-sm" onClick={() => setOfferApp(null)} aria-label="Đóng">
                <Icons.X size={16} />
              </button>
            </div>
            <div className="card card-subtle" style={{ padding: '10px 14px', fontSize: 13 }}>
              Offer Service sẽ render <b>PDF Offer Letter thật</b> bằng Chromium/Puppeteer, lưu vào <b>MinIO</b>, sinh liên kết token bảo mật 1 lần (7 ngày) và phát sự kiện <code>offer.sent</code> gửi email đính kèm PDF.
            </div>
            <form onSubmit={submitOffer}>
              <div className="grid grid-2">
                <div className="field"><label>Mức lương Gross / tháng (VND) *</label><input type="number" required value={offerForm.salary} onChange={(e) => setOfferForm({ ...offerForm, salary: e.target.value })} /></div>
                <div className="field"><label>Ngày bắt đầu dự kiến *</label><input type="date" required value={offerForm.startDate} onChange={(e) => setOfferForm({ ...offerForm, startDate: e.target.value })} /></div>
              </div>
              <div className="field"><label>Chế độ phúc lợi (để trống dùng gói chuẩn của công ty)</label><textarea rows={3} value={offerForm.benefits} onChange={(e) => setOfferForm({ ...offerForm, benefits: e.target.value })} /></div>
              <div className="field"><label>Ghi chú bổ sung</label><textarea rows={2} value={offerForm.notes} onChange={(e) => setOfferForm({ ...offerForm, notes: e.target.value })} /></div>
              <div className="row">
                <button className="btn btn-green" type="submit">
                  <Icons.Award size={15} />
                  <span>Render PDF &amp; Gửi Offer Letter</span>
                </button>
                <button className="btn btn-outline" type="button" onClick={() => setOfferApp(null)}>Huỷ</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL TẠO TIN TUYỂN DỤNG */}
      {showJobForm && (
        <div className="modal-backdrop" onClick={() => setShowJobForm(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className="between" style={{ marginBottom: 12 }}>
              <h3 style={{ margin: 0 }}>Đăng tin tuyển dụng mới</h3>
              <button className="btn btn-outline btn-sm" onClick={() => setShowJobForm(false)} aria-label="Đóng">
                <Icons.X size={16} />
              </button>
            </div>
            <form onSubmit={createJob}>
              <div className="grid grid-2">
                <div className="field"><label>Chức danh tuyển dụng *</label><input required value={jobForm.title} onChange={(e) => setJobForm({ ...jobForm, title: e.target.value })} placeholder="VD: Senior Backend Engineer" /></div>
                <div className="field"><label>Địa điểm làm việc *</label><input required value={jobForm.location} onChange={(e) => setJobForm({ ...jobForm, location: e.target.value })} /></div>
              </div>
              <div className="grid grid-3">
                <div className="field"><label>Lương tối thiểu (VND)</label><input type="number" value={jobForm.salaryMin} onChange={(e) => setJobForm({ ...jobForm, salaryMin: e.target.value })} /></div>
                <div className="field"><label>Lương tối đa (VND)</label><input type="number" value={jobForm.salaryMax} onChange={(e) => setJobForm({ ...jobForm, salaryMax: e.target.value })} /></div>
                <div className="field"><label>Hạn nộp hồ sơ *</label><input type="date" required value={jobForm.deadline} onChange={(e) => setJobForm({ ...jobForm, deadline: e.target.value })} /></div>
              </div>
              <div className="grid grid-2">
                <div className="field"><label>Kỹ năng yêu cầu (cách nhau dấu phẩy)</label><input value={jobForm.skillsText} onChange={(e) => setJobForm({ ...jobForm, skillsText: e.target.value })} /></div>
                <div className="field"><label>Số năm KN tối thiểu</label><input type="number" min="0" value={jobForm.minExperienceYears} onChange={(e) => setJobForm({ ...jobForm, minExperienceYears: e.target.value })} /></div>
              </div>
              <div className="field"><label>Mô tả công việc *</label><textarea rows={3} required value={jobForm.description} onChange={(e) => setJobForm({ ...jobForm, description: e.target.value })} /></div>
              <div className="row">
                <button className="btn" type="submit">
                  <Icons.Plus size={15} />
                  <span>Xuất bản tin tuyển dụng</span>
                </button>
                <button className="btn btn-outline" type="button" onClick={() => setShowJobForm(false)}>Huỷ</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
