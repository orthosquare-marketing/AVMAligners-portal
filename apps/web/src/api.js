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

// Viewing the portal as a role (03-12-2026). It is one header, set once and
// sent on everything, because the alternative — passing it down to every
// screen that calls the API — is the kind of thread that gets dropped on the
// one screen nobody remembers. It is deliberately not kept in sessionStorage:
// a role view should not survive a reload and quietly become how he thinks
// the portal looks.
let viewingAs = null;
export const setViewingAs = (role) => { viewingAs = role || null; };
export const getViewingAs = () => viewingAs;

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
      // Not sent to the endpoint that starts or ends a view, so that leaving
      // one never depends on the view being off already.
      ...(viewingAs && path !== '/view-as' ? { 'x-view-as': viewingAs } : {}),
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

/**
 * Upload one file, with progress.
 *
 * XMLHttpRequest rather than fetch, for one reason: fetch cannot report how
 * far a 200 MB video has got, and an upload with no progress is an upload
 * people cancel and start again.
 *
 * The token lives in memory here and nowhere else, so this is the only place
 * that can attach it — a screen cannot reach into storage for one, because
 * there is nothing there to reach for.
 */
export function uploadFile(path, file, onProgress) {
  return new Promise((resolve, reject) => {
    const send = (retry) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${BASE}${path}`);
      if (accessToken) xhr.setRequestHeader('authorization', `Bearer ${accessToken}`);

      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && onProgress) onProgress(Math.round((e.loaded / e.total) * 100));
      };

      xhr.onload = async () => {
        let data = {};
        try { data = JSON.parse(xhr.responseText); } catch { /* not json */ }

        if (xhr.status === 401 && retry) {
          if (await refresh()) return send(false);
          onSignOut();
        }
        if (xhr.status >= 200 && xhr.status < 300) return resolve(data);

        // The API's own sentence, which says what to do about it.
        const err = new Error(data.error || 'The upload did not complete.');
        err.status = xhr.status;
        err.code = data.code;
        return reject(err);
      };

      xhr.onerror = () => reject(new Error('The upload did not complete.'));

      const body = new FormData();
      body.append('file', file);
      xhr.send(body);
    };
    send(true);
  });
}

/**
 * Fetch a file's bytes and hand them to the browser as a download.
 *
 * A plain link cannot carry the token, so this fetches with it and saves
 * what comes back. That does mean the whole file passes through memory on
 * the way: fine for a photograph, heavy for a 200 MB video, and the reason
 * to move the bytes to object storage with signed links when files outgrow
 * the database.
 */
/**
 * The same bytes, as an object URL to play in the page rather than save.
 *
 * A treatment plan is watched, not downloaded — the dentist plays it with
 * the patient sitting in front of them. The file route needs the bearer
 * token, so a plain <video src> cannot reach it; this fetches once and hands
 * back a URL the player can use. The caller revokes it when the page closes,
 * or the blob stays in memory for the life of the tab.
 */
export async function fileObjectUrl(path) {
  const res = await fetch(`${BASE}${path}`, {
    headers: accessToken ? { authorization: `Bearer ${accessToken}` } : {},
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || 'That file could not be fetched.');
  }
  const blob = await res.blob();
  return { url: URL.createObjectURL(blob), type: blob.type };
}

export async function downloadFile(path, filename) {
  const go = async (retry) => {
    const res = await fetch(`${BASE}${path}`, {
      headers: accessToken ? { authorization: `Bearer ${accessToken}` } : {},
    });
    if (res.status === 401 && retry) {
      if (await refresh()) return go(false);
      onSignOut();
    }
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || 'That file could not be fetched.');
    }
    return res.blob();
  };

  const blob = await go(true);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || 'download';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Let the click start before the URL is taken away again.
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
