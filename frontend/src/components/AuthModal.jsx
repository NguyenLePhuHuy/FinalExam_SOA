import React, { useState } from 'react';
import { api, setSession } from '../api.js';
import { Icons } from './Icons.jsx';

const DEMO_ACCOUNTS = [
  { role: 'HR', desc: 'Quản trị tuyển dụng & Offer', email: 'hr@ats.local', password: 'Hr@123456' },
  { role: 'INTERVIEWER', desc: 'Lịch rảnh & chấm điểm PV', email: 'interviewer@ats.local', password: 'Interviewer@123' },
  { role: 'CANDIDATE', desc: 'Nộp CV PDF & theo dõi đơn', email: 'candidate@ats.local', password: 'Candidate@123' },
];

export default function AuthModal({ onClose, onSuccess, notify }) {
  const [mode, setMode] = useState('login');
  const [email, setEmail] = useState('hr@ats.local');
  const [password, setPassword] = useState('Hr@123456');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const data = mode === 'login'
        ? await api('/auth/login', { method: 'POST', auth: false, body: { email, password } })
        : await api('/auth/register', { method: 'POST', auth: false, body: { email, password, fullName, phone: phone || undefined } });
      setSession(data);
      notify(`Đăng nhập thành công: ${data.user.fullName} (${data.user.role})`);
      onSuccess(data.user);
    } catch (err) {
      notify(err.message, true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" style={{ maxWidth: 490 }} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="auth-dialog-title">
        <div className="between" style={{ marginBottom: 14 }}>
          <div>
            <h3 id="auth-dialog-title" style={{ margin: '0 0 3px', fontSize: 19 }}>
              {mode === 'login' ? 'Đăng nhập hệ thống ATS' : 'Tạo tài khoản Ứng viên'}
            </h3>
            <div className="muted">Xác thực JWT qua API Gateway · Phân quyền RBAC 3 vai trò</div>
          </div>
          <button className="btn btn-outline btn-sm" onClick={onClose} aria-label="Đóng hộp thoại">
            <Icons.X size={16} />
          </button>
        </div>

        <div className="tabs" style={{ width: '100%', display: 'grid', gridTemplateColumns: '1fr 1fr', marginBottom: 16 }}>
          <button type="button" className={`tab ${mode === 'login' ? 'active' : ''}`} style={{ justifyContent: 'center' }} onClick={() => setMode('login')}>
            Đăng nhập
          </button>
          <button type="button" className={`tab ${mode === 'register' ? 'active' : ''}`} style={{ justifyContent: 'center' }} onClick={() => setMode('register')}>
            Đăng ký Ứng viên
          </button>
        </div>

        {mode === 'login' && (
          <div className="card card-subtle" style={{ padding: 12, marginBottom: 16 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: '#334155', marginBottom: 8 }}>
              Chuyển nhanh tài khoản mẫu (Seed Accounts):
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
              {DEMO_ACCOUNTS.map((a) => {
                const selected = email === a.email;
                return (
                  <button
                    key={a.email}
                    type="button"
                    onClick={() => { setEmail(a.email); setPassword(a.password); }}
                    style={{
                      textAlign: 'left',
                      padding: '8px 10px',
                      borderRadius: 8,
                      cursor: 'pointer',
                      fontFamily: 'inherit',
                      background: selected ? '#e0f2fe' : '#ffffff',
                      border: `1px solid ${selected ? '#0284c7' : '#cbd5e1'}`,
                    }}
                  >
                    <div style={{ fontWeight: 800, fontSize: 11.5, color: '#0369a1' }}>{a.role}</div>
                    <div style={{ fontSize: 11, color: '#475569', marginTop: 2 }}>{a.desc}</div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <form onSubmit={submit}>
          {mode === 'register' && (
            <div className="grid grid-2">
              <div className="field">
                <label htmlFor="reg-name">Họ và tên *</label>
                <input id="reg-name" required value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Nguyễn Văn A" />
              </div>
              <div className="field">
                <label htmlFor="reg-phone">Số điện thoại</label>
                <input id="reg-phone" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0901234567" />
              </div>
            </div>
          )}
          <div className="field">
            <label htmlFor="auth-email">Địa chỉ Email *</label>
            <input id="auth-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="auth-pass">Mật khẩu * (tối thiểu 8 ký tự)</label>
            <input id="auth-pass" type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          <button className="btn" style={{ width: '100%', minHeight: 42 }} disabled={busy}>
            <span>{busy ? 'Đang xác thực...' : mode === 'login' ? 'Đăng nhập vào hệ thống' : 'Đăng ký & Đăng nhập ngay'}</span>
            {!busy && <Icons.ArrowRight size={16} />}
          </button>
        </form>
      </div>
    </div>
  );
}
