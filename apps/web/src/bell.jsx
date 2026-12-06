// The bell.
//
// Top right of every screen, for every login, including the ones that hold
// no module at all. Before 06-12-2026 the portal held nineteen lifecycles
// and 209 state moves and told nobody about any of them: a treating dentist
// learned their patient's plan was ready to seal by signing in and looking,
// and if they did not sign in the case stopped with nobody told it had.
//
// Three decisions worth knowing when changing this.
//
// **It polls, and slowly.** Every ninety seconds, and once more whenever the
// tab comes back to the front, which is when somebody is actually about to
// look. A portal this size does not need a socket to carry a handful of
// messages a day, and a socket is a connection to keep alive, re-authorise
// and reason about on a phone that has been in a pocket for an hour.
//
// **It stores a key, not a sentence.** The server sends `notice.planWaiting`
// and its variables; the words are chosen here, in the language this person
// has picked. So the same notice reads in Tamil tonight and in English
// tomorrow, and a change of wording reaches every notice ever sent.
//
// **It never shows a name.** Not a rule it enforces — the server already
// refuses to put one in a notice, because the same row is what email and
// WhatsApp are built from and those travel outside every scope check the
// portal has. This only draws what arrives.

import React, { useCallback, useEffect, useRef, useState } from 'react';

import { sentence } from '@avm/core';

import { get, post } from './api.js';
import { formatDate } from './i18n/index.js';
import { t } from './i18n/active.js';

/** How often to ask. Slow on purpose — see the note above. */
const EVERY = 90_000;

/**
 * One notice's words, in this person's language.
 *
 * The building is `sentence` in core, shared with the morning digest and
 * with whatever sends the email, so one notice cannot be worded three ways.
 * It also drops a sentence whose fact is missing rather than leaving a stub:
 * a dispatch with no waybill yet reads "The aligners have been dispatched.
 * AVM-2026-0869" and not "… Waybill . AVM-2026-0869".
 */
const words = (say, vars = {}) => sentence(t(say), vars);

export function Bell({ onGo }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState([]);
  const [unread, setUnread] = useState(0);
  const [busy, setBusy] = useState(false);
  const box = useRef(null);

  const load = useCallback(async () => {
    try {
      const d = await get('/notices?limit=25');
      setRows(d.rows ?? []);
      setUnread(d.unread ?? 0);
    } catch {
      // A bell that cannot reach the server says nothing rather than
      // throwing a banner across a screen somebody is working in. The count
      // simply stops changing, and the next poll fixes it.
    }
  }, []);

  useEffect(() => {
    load();
    const id = setInterval(load, EVERY);
    // Coming back to the tab is the moment somebody is about to look, and
    // the one moment a stale count is actually noticed.
    const onShow = () => { if (!document.hidden) load(); };
    document.addEventListener('visibilitychange', onShow);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', onShow); };
  }, [load]);

  // Click away to close, the same as the account menu beside it.
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);

  const openOne = async (n) => {
    if (!n.read_at) {
      // Marked read on the way to the thing it is about, not on hover: a
      // list that clears itself as a thumb drags past it loses the one
      // notice somebody meant to come back to.
      await post(`/notices/${n._id}/read`, {}).catch(() => {});
      setUnread((u) => Math.max(0, u - 1));
      setRows((list) => list.map((x) => (x._id === n._id ? { ...x, read_at: new Date().toISOString() } : x)));
    }
    if (n.module && onGo) { setOpen(false); onGo(n); }
  };

  const clear = async () => {
    setBusy(true);
    try {
      await post('/notices/read-all', {});
      await load();
    } finally { setBusy(false); }
  };

  return (
    <div className={`bell${open ? ' open' : ''}`} ref={box}>
      <button
        type="button"
        className="plain bellbutton"
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={unread
          ? `${t('ui.notices')} — ${unread} ${t('ui.unread')}`
          : t('ui.notices')}
        onClick={() => { setOpen((x) => !x); if (!open) load(); }}
      >
        <span className="bellglyph" aria-hidden="true">🔔</span>
        {unread > 0 && (
          <span className="dot" aria-hidden="true">{unread > 99 ? '99+' : unread}</span>
        )}
      </button>

      {open && (
        <div className="bellmenu" role="menu">
          <div className="bellhead">
            <b>{t('ui.notices')}</b>
            {unread > 0 && (
              <button type="button" className="plain small" disabled={busy} onClick={clear}>
                {t('ui.markAllRead')}
              </button>
            )}
          </div>

          {rows.length === 0 ? (
            <p className="hint pad">{t('ui.nothingToldYou')}</p>
          ) : (
            <ul>
              {rows.map((n) => (
                <li key={n._id} className={[
                  n.read_at ? 'read' : 'fresh',
                  n.urgency === 'urgent' ? 'urgent' : '',
                ].filter(Boolean).join(' ')}
                >
                  <button type="button" className="plain line" onClick={() => openOne(n)}>
                    <span className="said">{words(n.say, n.vars)}</span>
                    <span className="when">
                      {/* The reference stays inside the sentence, because the
                          same sentence travels alone by email and WhatsApp
                          where there is no second line to put it on. So it is
                          only repeated here when the wording left it out. */}
                      {n.ref && !words(n.say, n.vars).includes(n.ref)
                        ? <span className="ref">{n.ref}</span> : null}
                      {formatDate(n.at)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
