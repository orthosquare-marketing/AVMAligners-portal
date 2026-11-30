// The handful of pieces every screen uses.
//
// Extracted so that the screens which write — users, permissions — can be
// their own file without either copying these or importing App.jsx, which
// imports them back.

import React, { useCallback, useEffect, useState } from 'react';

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

/** What the rule said, in the rule's own words. */
export function Refusal({ children }) {
  return children ? <div className="refusal">{children}</div> : null;
}

/** Something worked. Said plainly and briefly, then gone on the next action. */
export function Done({ children }) {
  return children ? <div className="done">{children}</div> : null;
}
