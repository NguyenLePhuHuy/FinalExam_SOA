import React, { useEffect, useState } from 'react';
import { api, getSession, setSession } from './api.js';
import { Icons } from './components/Icons.jsx';
import AuthModal from './components/AuthModal.jsx';
import CandidatePortal from './components/CandidatePortal.jsx';
import HrDashboard from './components/HrDashboard.jsx';
import InterviewerDashboard from './components/InterviewerDashboard.jsx';
import OfferRespondPage from './components/OfferRespondPage.jsx';

const initials = (name = '') =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(-2)
    .map((w) => w[0]?.toUpperCase())
    .join('') || 'U';

const ROLE_NAME = {
  HR: 'Recruiter',
  INTERVIEWER: 'Interviewer',
  CANDIDATE: 'Ứng viên',
};

export default function App() {
  const path = window.location.pathname;
  const respondMatch = path.match(/^\/offer-response\/([^/]+)/);
  if (respondMatch) return <OfferRespondPage token={respondMatch[1]} />;

  const [user, setUser] = useState(() => getSession()?.user || null);
  const [showAuth, setShowAuth] = useState(false);
  const [toast, setToast] = useState(null);

  function notify(msg, isError = false) {
    setToast({ msg, isError });
    setTimeout(() => setToast(null), 4200);
  }

  useEffect(() => {
    if (!getSession()?.accessToken) return;
    api('/auth/me').then(setUser).catch(() => { setSession(null); setUser(null); });
  }, []);

  async function logout() {
    const s = getSession();
    if (s?.refreshToken) {
      await api('/auth/logout', { method: 'POST', auth: false, body: { refreshToken: s.refreshToken } }).catch(() => {});
    }
    setSession(null);
    setUser(null);
    notify('Đã đăng xuất.');
  }

  return (
    <div>
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">NT</span>
          <span>NT Tech</span>
          <span className="brand-divider">/</span>
          <span className="brand-section">
            {user?.role === 'HR' ? 'Talent Workspace' : user?.role === 'INTERVIEWER' ? 'Interview Portal' : 'Careers'}
          </span>
        </div>

        <div className="row">
          <a className="nav-link" href="http://localhost:8080/api/docs" target="_blank" rel="noreferrer">
            <span>API Docs</span>
            <Icons.ExternalLink size={13} />
          </a>
          <a className="nav-link" href="http://localhost:8025" target="_blank" rel="noreferrer">
            <span>Mailbox</span>
            <Icons.ExternalLink size={13} />
          </a>

          {user ? (
            <>
              <div className="user-chip">
                <span className="avatar">{initials(user.fullName)}</span>
                <span style={{ fontWeight: 600 }}>{user.fullName}</span>
                <span className="role-pill">{ROLE_NAME[user.role] || user.role}</span>
              </div>
              <button className="nav-link" onClick={logout} title="Đăng xuất">
                <Icons.LogOut size={15} />
                <span>Thoát</span>
              </button>
            </>
          ) : (
            <button className="btn btn-sm" onClick={() => setShowAuth(true)}>
              <span>Đăng nhập</span>
            </button>
          )}
        </div>
      </header>

      <main className="container">
        {!user && <CandidatePortal user={null} onNeedAuth={() => setShowAuth(true)} notify={notify} />}
        {user?.role === 'CANDIDATE' && <CandidatePortal user={user} onNeedAuth={() => setShowAuth(true)} notify={notify} />}
        {user?.role === 'HR' && <HrDashboard user={user} notify={notify} />}
        {user?.role === 'INTERVIEWER' && <InterviewerDashboard user={user} notify={notify} />}
      </main>

      {showAuth && (
        <AuthModal
          onClose={() => setShowAuth(false)}
          onSuccess={(u) => { setUser(u); setShowAuth(false); }}
          notify={notify}
        />
      )}

      {toast && (
        <div className={`toast ${toast.isError ? 'toast-err' : 'toast-ok'}`} role="status" aria-live="polite">
          {toast.isError ? <Icons.XCircle size={16} /> : <Icons.CheckCircle size={16} />}
          <span>{toast.msg}</span>
        </div>
      )}
    </div>
  );
}
