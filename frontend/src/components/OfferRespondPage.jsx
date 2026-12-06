import React, { useEffect, useState } from 'react';
import { api, fmtMoney } from '../api.js';
import { Icons, StatusBadge } from './Icons.jsx';

export default function OfferRespondPage({ token }) {
  const [offer, setOffer] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [doneMsg, setDoneMsg] = useState('');

  useEffect(() => {
    api(`/offers/respond/${token}`, { auth: false })
      .then(setOffer)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [token]);

  async function respond(decision) {
    setSubmitting(true);
    setError('');
    try {
      const updated = await api(`/offers/respond/${token}`, { method: 'POST', auth: false, body: { decision, reason: reason || undefined } });
      setOffer((prev) => ({ ...prev, status: updated.status, canRespond: false, respondedAt: updated.respondedAt }));
      setDoneMsg(decision === 'ACCEPT'
        ? 'Chúc mừng! Hệ thống đã ghi nhận bạn CHẤP NHẬN Offer và đồng bộ trạng thái hồ sơ sang HIRED.'
        : 'Hệ thống đã ghi nhận phản hồi TỪ CHỐI Offer của bạn.');
    } catch (e) {
      setError(e.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div style={{ minHeight: '100vh', padding: '44px 16px', background: 'var(--bg)' }}>
      <div style={{ maxWidth: 680, margin: '0 auto' }}>
        <div className="page-header" style={{ marginBottom: 18 }}>
          <div>
            <div className="editorial-kicker">{offer?.companyName || 'NT Tech JSC'} · Thư mời nhận việc</div>
            <h1>Xác nhận đề nghị tuyển dụng</h1>
          </div>
          {offer && <StatusBadge value={offer.status} />}
        </div>

        <div className="card">
          {loading && <p>Đang xác thực liên kết và tải thông tin Offer...</p>}
          {error && (
            <div className="card" style={{ background: '#fef2f2', borderColor: '#fecaca', color: '#991b1b', display: 'flex', gap: 10, alignItems: 'center' }}>
              <Icons.XCircle size={18} />
              <span>{error}</span>
            </div>
          )}
          {doneMsg && (
            <div className="card" style={{ background: '#ecfdf5', borderColor: '#bbf7d0', color: '#166534', fontWeight: 600, display: 'flex', gap: 10, alignItems: 'center' }}>
              <Icons.CheckCircle size={18} />
              <span>{doneMsg}</span>
            </div>
          )}

          {offer && (
            <>
              <p style={{ marginTop: 0 }}>
                Kính gửi <b>{offer.candidateName}</b> ({offer.candidateEmail}), chúc mừng bạn đã vượt qua các vòng đánh giá phỏng vấn. Dưới đây là tóm tắt đề nghị tuyển dụng dành cho bạn:
              </p>

              <div className="grid grid-2" style={{ marginBottom: 16 }}>
                <div className="card card-subtle" style={{ marginBottom: 0 }}>
                  <div className="muted">Vị trí công việc</div>
                  <div style={{ fontWeight: 800, fontSize: 16, marginTop: 2 }}>{offer.jobTitle}</div>
                </div>
                <div className="card card-subtle" style={{ marginBottom: 0 }}>
                  <div className="muted">Mức lương Gross hàng tháng</div>
                  <div style={{ fontWeight: 800, fontSize: 16, color: '#15803d', marginTop: 2 }}>{fmtMoney(offer.salary, offer.currency)}</div>
                </div>
                <div className="card card-subtle" style={{ marginBottom: 0 }}>
                  <div className="muted">Ngày bắt đầu dự kiến</div>
                  <div style={{ fontWeight: 700, marginTop: 2 }}>{offer.startDate}</div>
                </div>
                <div className="card card-subtle" style={{ marginBottom: 0 }}>
                  <div className="muted">Thời hạn hiệu lực liên kết</div>
                  <div style={{ fontWeight: 700, marginTop: 2 }}>{new Date(offer.tokenExpiresAt).toLocaleString('vi-VN')}</div>
                </div>
              </div>

              {offer.benefits && (
                <div className="card card-subtle">
                  <div style={{ fontWeight: 700, marginBottom: 6 }}>Chế độ phúc lợi &amp; Đãi ngộ</div>
                  <pre style={{ whiteSpace: 'pre-wrap', margin: 0, fontFamily: 'inherit', color: '#334155' }}>{offer.benefits}</pre>
                </div>
              )}
              {offer.notes && <div className="muted" style={{ marginBottom: 14 }}>Ghi chú từ HR: {offer.notes}</div>}

              <div className="row" style={{ marginBottom: 18 }}>
                <a className="btn btn-outline" href={`/api/offers/respond/${token}/pdf`} target="_blank" rel="noreferrer">
                  <Icons.Download size={16} />
                  <span>Xem / Tải bản PDF Offer Letter</span>
                </a>
                <a className="btn btn-outline" href="/">
                  <span>Về cổng tuyển dụng ATS</span>
                </a>
              </div>

              {offer.canRespond ? (
                <div style={{ borderTop: '1px solid var(--color-border)', paddingTop: 18 }}>
                  <div className="field">
                    <label htmlFor="offer-reason">Ghi chú gửi bộ phận Nhân sự (hoặc lý do nếu từ chối)</label>
                    <textarea id="offer-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Nhập phản hồi của bạn (không bắt buộc)..." />
                  </div>
                  <div className="row">
                    <button className="btn btn-green" disabled={submitting} onClick={() => respond('ACCEPT')}>
                      <Icons.CheckCircle size={16} />
                      <span>Chấp nhận Offer (Xác nhận nhận việc)</span>
                    </button>
                    <button className="btn btn-ghost-red" disabled={submitting} onClick={() => respond('DECLINE')}>
                      <Icons.XCircle size={16} />
                      <span>Từ chối Offer</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="muted" style={{ borderTop: '1px solid var(--color-border)', paddingTop: 14 }}>
                  Token bảo mật dùng 1 lần này đã được sử dụng hoặc hết hạn (trạng thái hiện tại: <b>{offer.status}</b>).
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
