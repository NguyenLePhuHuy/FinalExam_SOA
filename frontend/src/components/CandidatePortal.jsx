import React, { useEffect, useRef, useState } from 'react';
import { api, downloadBlob, fmtMoney, fmtDateTime } from '../api.js';
import { Icons, StatusBadge, StageStepper, ScoreGauge } from './Icons.jsx';
import { DepartmentMark, EmptyState } from './Illustrations.jsx';

export default function CandidatePortal({ user, onNeedAuth, notify }) {
  const [tab, setTab] = useState('jobs');
  const [jobs, setJobs] = useState([]);
  const [total, setTotal] = useState(0);
  const [q, setQ] = useState('');
  const [location, setLocation] = useState('');
  const [skills, setSkills] = useState('');
  const [selectedJob, setSelectedJob] = useState(null);
  const [coverLetter, setCoverLetter] = useState('');
  const [cvFile, setCvFile] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const fileInputRef = useRef(null);

  const [myApps, setMyApps] = useState([]);
  const [myInterviews, setMyInterviews] = useState([]);
  const [myOffers, setMyOffers] = useState([]);

  async function loadJobs(overrides = {}) {
    const params = new URLSearchParams({ limit: '20' });
    const qVal = overrides.q !== undefined ? overrides.q : q;
    const locVal = overrides.location !== undefined ? overrides.location : location;
    const skVal = overrides.skills !== undefined ? overrides.skills : skills;
    if (qVal) params.set('q', qVal);
    if (locVal) params.set('location', locVal);
    if (skVal) params.set('skills', skVal);
    const data = await api(`/jobs?${params}`, { auth: false });
    setJobs(data.items);
    setTotal(data.total);
  }

  async function loadMine() {
    if (!user || user.role !== 'CANDIDATE') return;
    const [apps, ivs, ofs] = await Promise.all([
      api('/applications/me'),
      api('/interviews'),
      api('/offers'),
    ]);
    setMyApps(apps);
    setMyInterviews(ivs);
    setMyOffers(ofs);
  }

  useEffect(() => { loadJobs().catch((e) => notify(e.message, true)); }, []);
  useEffect(() => { if (user?.role === 'CANDIDATE') loadMine().catch(() => {}); }, [user, tab]);

  useEffect(() => {
    if (tab !== 'apps' || !myApps.some((a) => a.status === 'PARSING' || a.parseStatus === 'PENDING')) return undefined;
    const t = setInterval(() => loadMine().catch(() => {}), 2500);
    return () => clearInterval(t);
  }, [tab, myApps]);

  async function submitApplication(e) {
    e.preventDefault();
    if (!cvFile) return notify('Vui lòng chọn file CV định dạng PDF.', true);
    setSubmitting(true);
    try {
      const fd = new FormData();
      fd.append('jobId', selectedJob.id);
      if (coverLetter) fd.append('coverLetter', coverLetter);
      fd.append('cv', cvFile);
      const res = await api('/applications', { method: 'POST', formData: fd });
      notify(res.message);
      setSelectedJob(null);
      setCvFile(null);
      setCoverLetter('');
      setTab('apps');
      loadMine();
    } catch (err) {
      notify(err.message, true);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      {/* EDITORIAL COVER — sạch, sáng, ảnh thực tế */}
      <section className="editorial-hero">
        <div className="editorial-hero-body">
          <div>
            <div className="editorial-kicker">NT Tech · Tuyển dụng Kỹ thuật 2026</div>
            <h1>Xây dựng những sản phẩm phần mềm bền vững cùng đội ngũ kỹ sư thực chiến.</h1>
            <p>
              Chúng tôi tìm kiếm các kỹ sư Backend, Frontend, Data và Hạ tầng yêu thích giải quyết các bài toán hệ thống phân tán ở quy mô lớn tại TP. Hồ Chí Minh và Hà Nội.
            </p>
          </div>
          <div className="editorial-stats">
            <div className="editorial-stat">
              <strong>{total}</strong>
              <span>Vị trí đang mở</span>
            </div>
            <div className="editorial-stat">
              <strong>TP.HCM · Hà Nội · Đà Nẵng</strong>
              <span>Văn phòng &amp; Hybrid</span>
            </div>
            <div className="editorial-stat">
              <strong>Phản hồi trong 48h</strong>
              <span>Quy trình minh bạch</span>
            </div>
          </div>
        </div>
        <div className="editorial-hero-media">
          <img
            src="/images/culture-collab.jpg"
            alt="Đội ngũ kỹ sư NT Tech thảo luận thiết kế hệ thống tại văn phòng"
          />
          <span className="media-caption">Văn phòng Kỹ thuật NT Tech — Quận 1, TP.HCM</span>
        </div>
      </section>

      {user?.role === 'CANDIDATE' && (
        <div className="tabs" role="tablist">
          <button className={`tab ${tab === 'jobs' ? 'active' : ''}`} onClick={() => setTab('jobs')}>
            <span>Vị trí đang tuyển</span>
            <span className="tab-count">{total}</span>
          </button>
          <button className={`tab ${tab === 'apps' ? 'active' : ''}`} onClick={() => setTab('apps')}>
            <span>Hồ sơ đã nộp</span>
            <span className="tab-count">{myApps.length}</span>
          </button>
          <button className={`tab ${tab === 'interviews' ? 'active' : ''}`} onClick={() => setTab('interviews')}>
            <span>Lịch phỏng vấn</span>
            <span className="tab-count">{myInterviews.length}</span>
          </button>
          <button className={`tab ${tab === 'offers' ? 'active' : ''}`} onClick={() => setTab('offers')}>
            <span>Thư mời nhận việc</span>
            <span className="tab-count">{myOffers.length}</span>
          </button>
        </div>
      )}

      {/* DANH SÁCH VIỆC LÀM */}
      {tab === 'jobs' && (
        <>
          <form className="card" style={{ padding: '14px 16px', marginBottom: 16 }} onSubmit={(e) => { e.preventDefault(); loadJobs(); }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1.3fr 1fr 1fr auto', gap: 10, alignItems: 'end' }}>
              <div>
                <label htmlFor="search-q">Vị trí hoặc từ khoá</label>
                <div className="input-icon-wrap">
                  <Icons.Search size={15} />
                  <input id="search-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Backend, React, Data..." />
                </div>
              </div>
              <div>
                <label htmlFor="search-loc">Địa điểm</label>
                <div className="input-icon-wrap">
                  <Icons.MapPin size={15} />
                  <input id="search-loc" value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Hồ Chí Minh, Hà Nội..." />
                </div>
              </div>
              <div>
                <label htmlFor="search-skill">Kỹ năng</label>
                <input id="search-skill" value={skills} onChange={(e) => setSkills(e.target.value)} placeholder="Node.js, Docker, Python" />
              </div>
              <div className="row" style={{ gap: 6 }}>
                <button className="btn" type="submit">Tìm kiếm</button>
                {(q || location || skills) && (
                  <button
                    className="btn btn-outline"
                    type="button"
                    onClick={() => { setQ(''); setLocation(''); setSkills(''); loadJobs({ q: '', location: '', skills: '' }); }}
                  >
                    Đặt lại
                  </button>
                )}
              </div>
            </div>
          </form>

          {jobs.length === 0 && (
            <div className="card">
              <EmptyState
                title="Không có vị trí nào khớp với tiêu chí lọc"
                subtitle="Thử bỏ bớt điều kiện lọc hoặc tìm với từ khoá ngắn hơn."
              />
            </div>
          )}

          {jobs.map((j) => (
            <article key={j.id} className="card card-interactive">
              <div className="between">
                <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start' }}>
                  <DepartmentMark department={j.department} title={j.title} />
                  <div>
                    <div className="row" style={{ gap: 8, marginBottom: 3 }}>
                      <h3 style={{ margin: 0, fontSize: 16.5, fontWeight: 700 }}>{j.title}</h3>
                      {j.department && <span className="badge">{j.department}</span>}
                    </div>
                    <div className="meta-list">
                      <span className="meta-item"><Icons.MapPin size={14} /> {j.location}</span>
                      <span className="meta-item">{j.employmentType}</span>
                      <span className="meta-item" style={{ color: '#18181b', fontWeight: 600 }}>
                        {fmtMoney(j.salaryMin, j.currency)} – {fmtMoney(j.salaryMax, j.currency)}
                      </span>
                      <span className="meta-item">Hạn nộp {j.deadline}</span>
                    </div>
                  </div>
                </div>
                <button
                  className="btn"
                  onClick={() => {
                    if (!user) return onNeedAuth();
                    if (user.role !== 'CANDIDATE') return notify('Vui lòng chuyển sang tài khoản Ứng viên để nộp hồ sơ.', true);
                    setSelectedJob(j);
                  }}
                >
                  <span>Ứng tuyển</span>
                </button>
              </div>

              <p style={{ margin: '12px 0 10px', color: '#52525b', fontSize: 13.5 }}>{j.description}</p>

              <div className="between" style={{ alignItems: 'center' }}>
                <div>{j.skills?.map((s) => <span key={s} className="chip">{s}</span>)}</div>
                <span className="muted">Yêu cầu {j.minExperienceYears}+ năm KN</span>
              </div>
            </article>
          ))}
        </>
      )}

      {/* ĐƠN ỨNG TUYỂN CỦA TÔI */}
      {tab === 'apps' && (
        <div>
          {myApps.length === 0 && (
            <div className="card">
              <EmptyState title="Bạn chưa ứng tuyển vị trí nào" subtitle="Các hồ sơ bạn đã nộp và tiến độ xét duyệt sẽ hiển thị tại đây." />
            </div>
          )}
          {myApps.map((a) => (
            <div key={a.id} className="card">
              <div className="between">
                <div>
                  <h3 style={{ margin: '0 0 4px', fontSize: 16.5 }}>{a.jobTitle}</h3>
                  <div className="meta-list">
                    <span className="meta-item">Đã nộp {fmtDateTime(a.createdAt)}</span>
                    <span className="meta-item"><Icons.FileText size={14} /> {a.cvOriginalName}</span>
                  </div>
                </div>
                <div className="row">
                  <StatusBadge value={a.status} />
                  <button className="btn btn-outline btn-sm" onClick={() => downloadBlob(`/applications/${a.id}/cv`, a.cvOriginalName)}>
                    <Icons.Download size={14} />
                    <span>Tải CV</span>
                  </button>
                </div>
              </div>

              {a.matchingScore != null && (
                <div className="card card-subtle" style={{ marginTop: 12, marginBottom: 0, padding: '11px 14px' }}>
                  <div className="between" style={{ alignItems: 'center', marginBottom: 6 }}>
                    <span style={{ fontWeight: 600, fontSize: 13 }}>Độ phù hợp với yêu cầu công việc</span>
                    <ScoreGauge score={a.matchingScore} />
                  </div>
                  <div>
                    {a.matchedSkills?.map((s) => <span key={s} className="chip chip-match">✓ {s}</span>)}
                    {a.missingSkills?.map((s) => <span key={s} className="chip chip-miss">Chưa thấy trong CV: {s}</span>)}
                  </div>
                </div>
              )}

              <StageStepper status={a.status} />
            </div>
          ))}
        </div>
      )}

      {/* LỊCH PHỎNG VẤN */}
      {tab === 'interviews' && (
        <div>
          {myInterviews.length === 0 && (
            <div className="card">
              <EmptyState title="Chưa có lịch phỏng vấn" subtitle="Lịch phỏng vấn và tệp lịch chuẩn .ics sẽ xuất hiện khi phòng Nhân sự sắp xếp." />
            </div>
          )}
          {myInterviews.map((iv) => (
            <div key={iv.id} className="card">
              <div className="between">
                <div>
                  <h3 style={{ margin: '0 0 5px', fontSize: 16.5 }}>{iv.jobTitle} · Vòng {iv.round}</h3>
                  <div className="meta-list">
                    <span className="meta-item"><Icons.Calendar size={14} /> <b>{fmtDateTime(iv.startAt)}</b> – {fmtDateTime(iv.endAt)}</span>
                    <span className="meta-item">{iv.mode}</span>
                    <span className="meta-item">Người phỏng vấn: {iv.interviewerName}</span>
                  </div>
                  {iv.meetingLink && (
                    <div style={{ marginTop: 8 }}>
                      <a className="btn btn-outline btn-sm" href={iv.meetingLink} target="_blank" rel="noreferrer">
                        <Icons.Video size={14} />
                        <span>Vào phòng họp trực tuyến</span>
                        <Icons.ExternalLink size={13} />
                      </a>
                    </div>
                  )}
                  {iv.location && <div className="muted" style={{ marginTop: 6 }}>Địa điểm: {iv.location}</div>}
                </div>
                <div className="row">
                  <StatusBadge value={iv.status} />
                  <button className="btn btn-outline btn-sm" onClick={() => downloadBlob(`/interviews/${iv.id}/ics`, `interview-${iv.id}.ics`)}>
                    <Icons.Download size={14} />
                    <span>Tải lịch (.ics)</span>
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* THƯ MỜI NHẬN VIỆC */}
      {tab === 'offers' && (
        <div>
          {myOffers.length === 0 && (
            <div className="card">
              <EmptyState title="Chưa có thư mời nhận việc" subtitle="Thư mời chính thức kèm bản PDF chi tiết chế độ đãi ngộ sẽ hiển thị tại đây." />
            </div>
          )}
          {myOffers.map((o) => (
            <div key={o.id} className="card">
              <div className="between">
                <div>
                  <h3 style={{ margin: '0 0 5px', fontSize: 16.5 }}>{o.jobTitle}</h3>
                  <div className="meta-list">
                    <span className="meta-item" style={{ color: '#18181b', fontWeight: 600 }}>
                      Mức lương: {fmtMoney(o.salary, o.currency)} / tháng
                    </span>
                    <span className="meta-item">Ngày nhận việc dự kiến: <b>{o.startDate}</b></span>
                    <span className="meta-item">Hạn phản hồi: {fmtDateTime(o.tokenExpiresAt)}</span>
                  </div>
                  <div className="muted" style={{ marginTop: 6 }}>
                    Vui lòng mở email thư mời để xác nhận nhận việc hoặc từ chối qua đường dẫn riêng của bạn.
                  </div>
                </div>
                <div className="row">
                  <StatusBadge value={o.status} />
                  <button className="btn btn-outline btn-sm" onClick={() => downloadBlob(`/offers/${o.id}/pdf`, `Offer-${o.jobTitle}.pdf`)}>
                    <Icons.Download size={14} />
                    <span>Xem bản PDF</span>
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* MODAL NỘP CV */}
      {selectedJob && (
        <div className="modal-backdrop" onClick={() => setSelectedJob(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className="between" style={{ marginBottom: 14 }}>
              <div>
                <h3 style={{ margin: '0 0 3px', fontSize: 18 }}>Ứng tuyển {selectedJob.title}</h3>
                <div className="muted">{selectedJob.location} · {fmtMoney(selectedJob.salaryMin)} – {fmtMoney(selectedJob.salaryMax)}</div>
              </div>
              <button className="btn btn-outline btn-sm" onClick={() => setSelectedJob(null)} aria-label="Đóng">
                <Icons.X size={15} />
              </button>
            </div>

            <form onSubmit={submitApplication}>
              <div className="field">
                <label>Hồ sơ CV (định dạng PDF, tối đa 5MB) *</label>
                <div className="dropzone" onClick={() => fileInputRef.current?.click()}>
                  <Icons.Upload size={20} />
                  <div style={{ fontWeight: 600, marginTop: 6, color: '#18181b' }}>
                    {cvFile ? cvFile.name : 'Chọn tệp PDF từ máy tính'}
                  </div>
                  <div className="muted">
                    {cvFile ? `${(cvFile.size / 1024).toFixed(1)} KB` : 'Hệ thống tự động trích xuất thông tin kỹ năng sau khi tải lên'}
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="application/pdf,.pdf"
                    style={{ display: 'none' }}
                    onChange={(e) => setCvFile(e.target.files?.[0] || null)}
                  />
                </div>
              </div>
              <div className="field">
                <label htmlFor="cover-letter">Lời nhắn tới bộ phận Tuyển dụng (không bắt buộc)</label>
                <textarea id="cover-letter" rows={3} value={coverLetter} onChange={(e) => setCoverLetter(e.target.value)} placeholder="Giới thiệu ngắn gọn về kinh nghiệm hoặc thời gian có thể bắt đầu..." />
              </div>
              <div className="row">
                <button className="btn" type="submit" disabled={submitting}>
                  <span>{submitting ? 'Đang gửi hồ sơ...' : 'Gửi hồ sơ ứng tuyển'}</span>
                </button>
                <button className="btn btn-outline" type="button" onClick={() => setSelectedJob(null)}>Huỷ</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
