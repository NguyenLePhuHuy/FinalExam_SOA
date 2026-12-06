import React from 'react';

/**
 * Bộ SVG Icon đồng bộ theo chuẩn Lucide (stroke 1.85, round caps/joins).
 * Mọi icon trang trí mặc định gắn aria-hidden="true" theo quy tắc Accessibility của UI/UX Pro Max.
 */
const Base = ({ size = 18, children, className = '', label }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.85"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={`icon ${className}`}
    aria-hidden={label ? undefined : 'true'}
    aria-label={label}
    role={label ? 'img' : undefined}
  >
    {children}
  </svg>
);

export const Icons = {
  Layers: (p) => (
    <Base {...p}>
      <polygon points="12 2 2 7 12 12 22 7 12 2" />
      <polyline points="2 17 12 22 22 17" />
      <polyline points="2 12 12 17 22 12" />
    </Base>
  ),
  Briefcase: (p) => (
    <Base {...p}>
      <rect x="2" y="7" width="20" height="14" rx="2" ry="2" />
      <path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16" />
    </Base>
  ),
  Search: (p) => (
    <Base {...p}>
      <circle cx="11" cy="11" r="8" />
      <line x1="21" y1="21" x2="16.65" y2="16.65" />
    </Base>
  ),
  MapPin: (p) => (
    <Base {...p}>
      <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
      <circle cx="12" cy="10" r="3" />
    </Base>
  ),
  Dollar: (p) => (
    <Base {...p}>
      <line x1="12" y1="1" x2="12" y2="23" />
      <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
    </Base>
  ),
  Clock: (p) => (
    <Base {...p}>
      <circle cx="12" cy="12" r="10" />
      <polyline points="12 6 12 12 16 14" />
    </Base>
  ),
  Calendar: (p) => (
    <Base {...p}>
      <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
      <line x1="16" y1="2" x2="16" y2="6" />
      <line x1="8" y1="2" x2="8" y2="6" />
      <line x1="3" y1="10" x2="21" y2="10" />
    </Base>
  ),
  FileText: (p) => (
    <Base {...p}>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
      <line x1="16" y1="13" x2="8" y2="13" />
      <line x1="16" y1="17" x2="8" y2="17" />
      <line x1="10" y1="9" x2="8" y2="9" />
    </Base>
  ),
  Upload: (p) => (
    <Base {...p}>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="17 8 12 3 7 8" />
      <line x1="12" y1="3" x2="12" y2="15" />
    </Base>
  ),
  Download: (p) => (
    <Base {...p}>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </Base>
  ),
  Award: (p) => (
    <Base {...p}>
      <circle cx="12" cy="8" r="7" />
      <polyline points="8.21 13.89 7 23 12 20 17 23 15.79 13.88" />
    </Base>
  ),
  Users: (p) => (
    <Base {...p}>
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </Base>
  ),
  Mail: (p) => (
    <Base {...p}>
      <path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z" />
      <polyline points="22,6 12,13 2,6" />
    </Base>
  ),
  CheckCircle: (p) => (
    <Base {...p}>
      <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
      <polyline points="22 4 12 14.01 9 11.01" />
    </Base>
  ),
  XCircle: (p) => (
    <Base {...p}>
      <circle cx="12" cy="12" r="10" />
      <line x1="15" y1="9" x2="9" y2="15" />
      <line x1="9" y1="9" x2="15" y2="15" />
    </Base>
  ),
  X: (p) => (
    <Base {...p}>
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </Base>
  ),
  Plus: (p) => (
    <Base {...p}>
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </Base>
  ),
  Refresh: (p) => (
    <Base {...p}>
      <polyline points="23 4 23 10 17 10" />
      <polyline points="1 20 1 14 7 14" />
      <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
    </Base>
  ),
  ExternalLink: (p) => (
    <Base {...p}>
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
      <polyline points="15 3 21 3 21 9" />
      <line x1="10" y1="14" x2="21" y2="3" />
    </Base>
  ),
  LogOut: (p) => (
    <Base {...p}>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <polyline points="16 17 21 12 16 7" />
      <line x1="21" y1="12" x2="9" y2="12" />
    </Base>
  ),
  UserCheck: (p) => (
    <Base {...p}>
      <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="8.5" cy="7" r="4" />
      <polyline points="17 11 19 13 23 9" />
    </Base>
  ),
  ClipboardCheck: (p) => (
    <Base {...p}>
      <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
      <rect x="8" y="2" width="8" height="4" rx="1" ry="1" />
      <path d="m9 14 2 2 4-4" />
    </Base>
  ),
  Video: (p) => (
    <Base {...p}>
      <polygon points="23 7 16 12 23 17 23 7" />
      <rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
    </Base>
  ),
  Sparkles: (p) => (
    <Base {...p}>
      <path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3L12 3Z" />
    </Base>
  ),
  BookOpen: (p) => (
    <Base {...p}>
      <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
      <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
    </Base>
  ),
  Trash: (p) => (
    <Base {...p}>
      <polyline points="3 6 5 6 21 6" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    </Base>
  ),
  Shield: (p) => (
    <Base {...p}>
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
    </Base>
  ),
  ArrowRight: (p) => (
    <Base {...p}>
      <line x1="5" y1="12" x2="19" y2="12" />
      <polyline points="12 5 19 12 12 19" />
    </Base>
  ),
};

const STAGE_ORDER = ['APPLIED', 'PARSING', 'SCREENING', 'INTERVIEW', 'OFFERED', 'HIRED'];
const STAGE_LABELS = {
  APPLIED: 'Đã nộp',
  PARSING: 'Bóc tách CV',
  SCREENING: 'Sàng lọc',
  INTERVIEW: 'Phỏng vấn',
  OFFERED: 'Gửi Offer',
  HIRED: 'Trúng tuyển',
  REJECTED: 'Từ chối',
};

export function StatusBadge({ value, prefix }) {
  if (!value) return null;
  const label = STAGE_LABELS[value] || value;
  return (
    <span className={`badge badge-${value}`}>
      <span className="badge-dot" aria-hidden="true" />
      {prefix ? `${prefix}: ${label}` : label}
    </span>
  );
}

/** Thanh tiến trình 6 bước vòng đời đơn ứng tuyển chuẩn SOA */
export function StageStepper({ status }) {
  const isRejected = status === 'REJECTED';
  const activeIdx = STAGE_ORDER.indexOf(status);
  return (
    <div className="stepper" aria-label={`Trạng thái ứng tuyển: ${status}`}>
      {STAGE_ORDER.map((step, i) => {
        let state = 'upcoming';
        if (isRejected) state = i === 0 ? 'done' : 'rejected';
        else if (i < activeIdx || status === 'HIRED') state = 'done';
        else if (i === activeIdx) state = 'current';
        return (
          <div key={step} className={`step step-${state}`}>
            <div className="step-node">{state === 'done' ? '✓' : i + 1}</div>
            <div className="step-label">{STAGE_LABELS[step]}</div>
          </div>
        );
      })}
      {isRejected && (
        <div className="step step-rejected-final">
          <div className="step-node">✕</div>
          <div className="step-label">Đã từ chối</div>
        </div>
      )}
    </div>
  );
}

/** Vòng điểm khớp JD trực quan */
export function ScoreGauge({ score }) {
  if (score == null) return <span className="muted">Đang chấm...</span>;
  const s = Math.max(0, Math.min(100, Number(score)));
  const tone = s >= 75 ? 'high' : s >= 50 ? 'mid' : 'low';
  return (
    <div className={`score-pill score-${tone}`} title={`Điểm khớp JD: ${s}/100`}>
      <div className="score-bar">
        <div className="score-fill" style={{ width: `${s}%` }} />
      </div>
      <span className="score-text">{s}/100</span>
    </div>
  );
}
