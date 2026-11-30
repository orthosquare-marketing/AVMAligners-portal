// One API client. One origin, one app, no gateway in front of it.
//
// The access token is held in memory only. The refresh token goes in
// sessionStorage, which is cleared when the tab closes — a shared factory
// machine should not stay signed in because somebody walked away.

const BASE = import.meta.env.VITE_API_URL || '/api';

let accessToken = null;
let onSignOut = () => {};

export const setSignOutHandler = (fn) => { onSignOut = fn; };

export function setTokens(t) {
  accessToken = t?.access_token ?? null;
  try {
    if (t?.refresh_token) sessionStorage.setItem('rt', t.refresh_token);
    else if (t === null) sessionStorage.removeItem('rt');
  } catch { /* a locked-down browser is not a reason to fail */ }
}

export const hasSession = () => {
  try { return !!sessionStorage.getItem('rt'); } catch { return false; }
};

let refreshing = null;

export async function refresh() {
  let rt = null;
  try { rt = sessionStorage.getItem('rt'); } catch { /* ignore */ }
  if (!rt) return null;

  refreshing ||= fetch(`${BASE}/session/refresh`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ refresh_token: rt }),
  })
    .then((r) => (r.ok ? r.json() : null))
    .finally(() => { refreshing = null; });

  const data = await refreshing;
  if (!data) { setTokens(null); return null; }
  setTokens(data);
  return data;
}

export async function api(method, path, body, retry = true) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  if (res.status === 401 && retry && !path.startsWith('/session/')) {
    if (await refresh()) return api(method, path, body, false);
    onSignOut();
  }

  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    // The API already answers in a sentence a person can read. Pass it
    // through rather than inventing a second wording here, so what the user
    // sees is what the rule actually said.
    const err = new Error(data.error || 'Something went wrong.');
    err.status = res.status;
    err.code = data.code;
    err.details = data.details;
    throw err;
  }
  return data;
}

export const get = (p) => api('GET', p);
export const post = (p, b) => api('POST', p, b);
