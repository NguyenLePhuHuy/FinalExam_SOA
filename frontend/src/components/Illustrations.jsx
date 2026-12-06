import React from 'react';

/** Logo viết tắt đơn sắc / tối giản cho từng phòng ban (không dùng gradient loè loẹt) */
export function DepartmentMark({ department = '', title = '' }) {
  const key = `${department} ${title}`.toLowerCase();
  let code = 'ENG';
  let tone = { bg: '#f1f5f9', color: '#0f172a', border: '#e2e8f0' };

  if (key.includes('data') || key.includes('python')) {
    code = 'DATA';
    tone = { bg: '#f0fdf4', color: '#166534', border: '#dcfce7' };
  } else if (key.includes('devops') || key.includes('infra')) {
    code = 'INFRA';
    tone = { bg: '#fffbeb', color: '#92400e', border: '#fef3c7' };
  } else if (key.includes('front') || key.includes('react')) {
    code = 'FE';
    tone = { bg: '#eff6ff', color: '#1e40af', border: '#dbeafe' };
  } else if (key.includes('intern') || key.includes('thực tập')) {
    code = 'INT';
    tone = { bg: '#faf5ff', color: '#6b21a8', border: '#f3e8ff' };
  }

  return (
    <div
      className="dept-mark"
      style={{ background: tone.bg, color: tone.color, border: `1px solid ${tone.border}` }}
      aria-hidden="true"
    >
      {code}
    </div>
  );
}

/** Biểu đồ ngang tối giản thống kê ứng viên theo giai đoạn cho HR */
export function RecruitmentFunnelChart({ stats }) {
  if (!stats?.byStatus) return null;
  const stages = [
    { key: 'APPLIED', label: 'Mới nộp', color: '#64748b' },
    { key: 'PARSING', label: 'Đang đọc CV', color: '#0284c7' },
    { key: 'SCREENING', label: 'Sàng lọc', color: '#2563eb' },
    { key: 'INTERVIEW', label: 'Phỏng vấn', color: '#4f46e5' },
    { key: 'OFFERED', label: 'Đã gửi Offer', color: '#d97706' },
    { key: 'HIRED', label: 'Đã nhận việc', color: '#16a34a' },
    { key: 'REJECTED', label: 'Không phù hợp', color: '#dc2626' },
  ];
  const maxVal = Math.max(1, ...stages.map((s) => stats.byStatus[s.key] || 0));

  return (
    <div className="grid grid-2" style={{ marginBottom: 20 }}>
      <div className="card" style={{ marginBottom: 0 }}>
        <div className="between" style={{ alignItems: 'baseline', marginBottom: 14 }}>
          <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>Phân bổ hồ sơ theo giai đoạn</h3>
          <span className="muted">{stats.total} hồ sơ</span>
        </div>
        <div style={{ display: 'grid', gap: 8 }}>
          {stages.map((s) => {
            const count = stats.byStatus[s.key] || 0;
            const pct = Math.round((count / maxVal) * 100);
            return (
              <div key={s.key} style={{ display: 'grid', gridTemplateColumns: '116px 1fr 34px', alignItems: 'center', gap: 10 }}>
                <span style={{ fontSize: 13, color: '#475569' }}>{s.label}</span>
                <div style={{ height: 8, background: '#f1f5f9', borderRadius: 4, overflow: 'hidden' }}>
                  <div style={{ width: `${count > 0 ? Math.max(6, pct) : 0}%`, height: '100%', background: s.color, borderRadius: 4 }} />
                </div>
                <span style={{ fontSize: 13, fontWeight: 600, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{count}</span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="card" style={{ marginBottom: 0 }}>
        <div className="between" style={{ alignItems: 'baseline', marginBottom: 14 }}>
          <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>Thống kê theo vị trí tuyển dụng</h3>
          <span className="muted">Điểm phù hợp TB</span>
        </div>
        {(!stats.perJob || stats.perJob.length === 0) ? (
          <div className="muted" style={{ padding: '24px 0', textAlign: 'center' }}>Chưa phát sinh hồ sơ ứng tuyển.</div>
        ) : (
          <div style={{ display: 'grid', gap: 10 }}>
            {stats.perJob.slice(0, 5).map((j) => (
              <div key={j.jobId} style={{ paddingBottom: 9, borderBottom: '1px solid #f1f5f9' }}>
                <div className="between" style={{ alignItems: 'baseline', marginBottom: 4 }}>
                  <span style={{ fontWeight: 600, fontSize: 13.5, color: '#0f172a' }}>{j.jobTitle}</span>
                  <span className="muted" style={{ fontVariantNumeric: 'tabular-nums' }}>
                    {j.total} hồ sơ · {j.avgScore != null ? `${j.avgScore}/100` : '—'}
                  </span>
                </div>
                <div style={{ height: 5, background: '#f1f5f9', borderRadius: 3, overflow: 'hidden' }}>
                  <div style={{ width: `${Math.min(100, Number(j.avgScore || 0))}%`, height: '100%', background: '#0f172a' }} />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function EmptyState({ title, subtitle }) {
  return (
    <div style={{ textAlign: 'center', padding: '36px 20px' }}>
      <div style={{ fontWeight: 600, color: '#0f172a', fontSize: 14.5 }}>{title}</div>
      {subtitle && <div className="muted" style={{ marginTop: 4 }}>{subtitle}</div>}
    </div>
  );
}
