// Home: the screen a person lands on.
//
// Decided 03-12-2026, one per role. It is one component rather than eleven
// because the server already decides what this person may see — a block a
// role cannot read is not sent at all — so the screen's job is to lay out
// whatever arrived, in a fixed order, and say nothing about who is looking.
//
// The order is the decision: **what is waiting on you comes first**, before
// any count. A dashboard whose top line is a vanity number teaches people
// not to read the top line.

import React, { useEffect, useState } from 'react';

import { get } from '../api.js';
import { formatDate } from '../i18n/index.js';
import { t } from '../i18n/active.js';

/** A number, grouped the Indian way, as every figure in this portal is. */
const grouped = (n) => new Intl.NumberFormat('en-IN').format(n);

/**
 * What is waiting on this person.
 *
 * Each line is a count and a way to go and deal with it. Nothing is listed
 * here that the person cannot act on, because a list of other people's
 * homework is noise on the one screen that should not have any.
 */
function Waiting({ rows, onGo }) {
  if (!rows.length) {
    return (
      <div className="card clear">
        <p>{t('ui.nothingOnYou')}</p>
      </div>
    );
  }

  return (
    <div className="card waiting">
      <h2>{t('ui.needsYou')}</h2>
      <ul>
        {rows.map((w) => (
          <li key={w.key} className={w.tone === 'warn' ? 'warn' : undefined}>
            <span className="count">{grouped(w.count)}</span>
            <span className="what">{t(`home.${w.key}`)}</span>
            {onGo && w.module && (
              <button type="button" className="plain" onClick={() => onGo(w)}>{t('ui.goThere')}</button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** One figure, with the sentence that says what it counts. */
function Tile({ tile }) {
  return (
    <div className={`tile${tile.tone === 'warn' && tile.value > 0 ? ' warn' : ''}`}>
      <div className="tilelabel">{t(`home.${tile.key}`)}</div>
      <div className="tilevalue">{grouped(tile.value)}</div>
      {tile.key === 'logins' && tile.note && (
        <div className="tilenote">
          {grouped(tile.note.staff)} {t('home.staff')} · {grouped(tile.note.outside)} {t('home.outside')}
        </div>
      )}
      {tile.key === 'signedInToday' && <div className="tilenote">{t('home.todayNotNow')}</div>}
    </div>
  );
}

export function Home({ me, onScreen }) {
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    get('/home')
      .then((d) => { if (alive) setData(d); })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [me?.me?.role, me?.viewing_as?.role]);

  if (failed) {
    return (
      <>
        <h1>{t('ui.home')}</h1>
        <p className="sub">{t('ui.homeUnavailable')}</p>
      </>
    );
  }
  if (!data) return <h1>{t('ui.home')}</h1>;

  return (
    <>
      <h1>{t('ui.home')}</h1>
      <p className="sub">{formatDate(data.on)}</p>

      {/* Each line knows which screen deals with it, by the spine's own
          module key, so this screen needs no map of its own — and a line
          whose screen this person has no menu entry for simply loses its
          button rather than offering a door that opens on a refusal. */}
      <Waiting
        rows={data.waiting}
        onGo={onScreen ? (w) => {
          const m = me.menu.find((x) => x.key === w.module);
          if (m) onScreen(m);
        } : null}
      />

      {data.tiles.length > 0 && (
        <div className="tiles">
          {data.tiles.map((x) => <Tile key={x.key} tile={x} />)}
        </div>
      )}

      <div className="homeblocks">
        {data.blocks.map((b) => (
          <div className="card" key={b.key}>
            <h2>{t(`home.${b.key}`)}</h2>

            {b.key === 'recentAccess' && (
              <ul className="trail">
                {b.rows.map((row, i) => (
                  <li key={`${row.at}-${i}`}>
                    <span className="when">{formatDate(row.at)}</span>
                    <span className="what">{t(`action.${row.action}`, row.action)}</span>
                    {row.who && <span className="who">{row.who}</span>}
                  </li>
                ))}
              </ul>
            )}

            {b.key === 'quietPartners' && (
              <>
                <p className="hint">{t('home.quietNote')}</p>
                <ul className="plainlist">
                  {b.rows.map((row) => (
                    <li key={row.ref}><span className="ref">{row.ref}</span> {row.name}</li>
                  ))}
                  {/* A count, not a sentence: there is no way to put a number
                      inside a translated line without an interpolator, and the
                      portal has none. */}
                  {b.more > 0 && <li className="muted">+{grouped(b.more)}</li>}
                </ul>
              </>
            )}

            {b.rows.length === 0 && <p className="hint">{t('ui.notYet')}</p>}
          </div>
        ))}
      </div>
    </>
  );
}
