const STORAGE_KEY = 'ats_session';

export function getSession() {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); } catch { return null; }
}

export function setSession(session) {
  if (session) localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  else localStorage.removeItem(STORAGE_KEY);
}

let refreshing = null;

async function refreshAccessToken() {
  const s = getSession();
  if (!s?.refreshToken) return null;
  if (!refreshing) {
    refreshing = fetch('/api/auth/refresh', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refreshToken: s.refreshToken }),
    })
      .then((r) => r.json())
      .then((json) => {
        if (!json.success) { setSession(null); return null; }
        setSession(json.data);
        return json.data.accessToken;
      })
      .catch(() => { setSession(null); return null; })
      .finally(() => { refreshing = null; });
  }
  return refreshing;
}

export async function api(path, { method = 'GET', body, formData, auth = true } = {}) {
  const doFetch = async (token) => {
    const headers = {};
    if (token) headers.authorization = `Bearer ${token}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    return fetch(`/api${path}`, {
      method,
      headers,
      body: formData || (body !== undefined ? JSON.stringify(body) : undefined),
    });
  };

  let token = auth ? getSession()?.accessToken : null;
  let res = await doFetch(token);
  if (res.status === 401 && auth && getSession()?.refreshToken) {
    token = await refreshAccessToken();
    if (token) res = await doFetch(token);
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.success === false) {
    const err = new Error(json.error?.message || `HTTP ${res.status}`);
    err.code = json.error?.code;
    err.status = res.status;
    throw err;
  }
  return json.data;
}

export async function downloadBlob(path, filename) {
  const s = getSession();
  const res = await fetch(`/api${path}`, {
    headers: s?.accessToken ? { authorization: `Bearer ${s.accessToken}` } : {},
  });
  if (!res.ok) throw new Error('Không tải được file.');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export const fmtMoney = (n, cur = 'VND') => {
  if (n == null) return 'Thoả thuận';
  const s = new Intl.NumberFormat('vi-VN').format(Number(n));
  return cur === 'VND' ? `${s} ₫` : `${s} ${cur}`;
};

export const fmtDateTime = (d) => d ? new Date(d).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' }) : '—';
