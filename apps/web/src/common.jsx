// The handful of pieces every screen uses.
//
// Extracted so that the screens which write — users, permissions — can be
// their own file without either copying these or importing App.jsx, which
// imports them back.

import React, { useCallback, useEffect, useRef, useState } from 'react';

import { get } from './api.js';
import { t, stateWord } from './i18n/active.js';

export const MASK = '••••';

/** A column heading, translated where it has a key. */
export const col = (label) =>
  t(`col.${String(label).toLowerCase().replace(/ /g, '_')}`, label);

export const state = (v) => <span className="state">{stateWord(v)}</span>;

/**
 * Rows from the API, with a way to ask again.
 *
 * `reload` is what makes a screen that writes possible: after a change, the
 * list has to show the change, and re-fetching is the honest way to know
 * what the server actually did rather than guessing from what was sent.
 */
export function useRows(path) {
  const [state_, setState] = useState({ rows: null, total: 0, refusal: null });
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let live = true;
    // A null path means this screen has nothing to ask for yet — a panel only
    // one role ever sees, or one waiting on something else to be chosen.
    // Fetching "null" answers 404 and shows that role a refusal for a screen
    // that was never theirs.
    if (!path) return undefined;
    get(path)
      .then((out) => live && setState({ rows: out.rows, total: out.total, refusal: null }))
      .catch((err) => live && setState({ rows: [], total: 0, refusal: err.message }));
    return () => { live = false; };
  }, [path, nonce]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  return { ...state_, reload };
}

export function Table({ head, children }) {
  return (
    <div className="card">
      <table>
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h.label} className={h.num ? 'num' : undefined}>{col(h.label)}</th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

/** A labelled control. The label is translated; the control is whatever the
 *  caller puts inside. */
export function Field({ label, htmlFor, children, hint }) {
  return (
    <div className="field">
      <label htmlFor={htmlFor}>{label}</label>
      {children}
      {hint && <p className="hint">{hint}</p>}
    </div>
  );
}

/**
 * The panel a row opens into.
 *
 * Every screen here is a table with the detail underneath it, which is the
 * right shape — the row stays on screen, and nothing is hidden behind a
 * modal. What it got wrong is where the page was left standing: opening the
 * third row of a long list put the panel below the fold, so the thing you
 * just asked for was somewhere off the bottom of the screen and you had to
 * go and find it. Reported on 05-12-2026, in those words.
 *
 * So the panel brings the page to itself. `what` is whichever row is open,
 * so moving from one row straight to another scrolls again rather than
 * leaving you at the first one.
 *
 * It also takes focus. Scrolling moves the eye; without this the keyboard
 * and the screen reader are still up in the table, and the next Tab goes to
 * the row after the button that was just pressed. preventScroll because the
 * scroll is already being done properly, with the sticky bar accounted for
 * in the CSS, and letting focus do its own would undo that.
 */
export function Opened({ what, children }) {
  const box = useRef(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    // Someone who has asked their system for less motion gets the jump.
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    try {
      el.scrollIntoView({ block: 'start', behavior: still ? 'auto' : 'smooth' });
    } catch {
      el.scrollIntoView(); // older browsers take no options
    }
    el.focus?.({ preventScroll: true });
  }, [what]);

  return <div className="opened" ref={box} tabIndex={-1}>{children}</div>;
}

/** What the rule said, in the rule's own words. */
export function Refusal({ children }) {
  return children ? <div className="refusal">{children}</div> : null;
}

/** Something worked. Said plainly and briefly, then gone on the next action. */
export function Done({ children }) {
  return children ? <div className="done">{children}</div> : null;
}
