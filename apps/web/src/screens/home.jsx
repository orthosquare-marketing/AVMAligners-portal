// Home: the screen a person lands on.
//
// Decided 03-12-2026, one per role; the range, the filters and the charts
// added 04-12-2026 so that a role can analyse and not only glance.
//
// It is one component rather than eleven because the server already decides
// what this person may see — a block a role cannot read is not sent at all —
// so the screen's job is to lay out whatever arrived, in a fixed order, and
// say nothing about who is looking.
//
// The order is the decision: **what is waiting on you comes first**, before
// any figure. A dashboard whose top line is a vanity number teaches people
// not to read the top line. The queue is never filtered either — something
// waiting on you in November is still waiting on you today, and a date
// range that could hide it would make this the one screen you cannot trust.
//
// The charts are hand-drawn SVG rather than a charting library. Three
// reasons, in order: the portal would otherwise carry a dependency for two
// shapes; a library's defaults are not these ten scripts and not this
// palette; and an axis drawn here can be made to tell the truth about an
// empty week, which a library given sparse data usually will not.

import React, { useEffect, useState } from 'react';

import { get } from '../api.js';
import { formatDate, formatMoney } from '../i18n/index.js';
import { t, roleName, stateWord } from '../i18n/active.js';

/** A number, grouped the Indian way, as every figure in this portal is. */
const grouped = (n) => new Intl.NumberFormat('en-IN').format(n);

/** The ranges on offer. Custom is last because it asks for two more fields. */
const RANGES = ['today', '7d', '30d', '90d', '365d', 'custom'];

/** A label for a bar, in whatever vocabulary that chart is counting in. */
function labelFor(kind, value) {
  if (value === 'rest') return t('home.rest');
  if (value === 'unknown') return t('home.unknown');
  if (kind === 'role') return roleName(value);
  if (kind === 'state') return stateWord(value);
  if (kind === 'source') return t(`source.${value}`, value);
  // A territory is typed by hand, so the same place arrives as "West" from
  // one person and "west" from another. Shown in one case here rather than
  // rewritten in the record, which is somebody's data and not this screen's
  // to correct.
  return String(value).charAt(0).toLocaleUpperCase() + String(value).slice(1);
}

/**
 * A bar chart, lying on its side.
 *
 * Horizontal because the labels are words — a role, a state, a lead source —
 * and words under vertical bars either turn sideways or get cut. The bar is
 * a plain div rather than SVG for the same reason: it wraps, it scales with
 * the text, and it needs no measuring.
 */
function Bars({ rows, labels }) {
  const top = Math.max(...rows.map((r) => r.value), 1);
  return (
    <ul className="bars">
      {rows.map((row) => (
        <li key={row.label}>
          <span className="barlabel">{labelFor(labels, row.label)}</span>
          <span className="bartrack">
            <span className="barfill" style={{ width: `${Math.round((row.value / top) * 100)}%` }} />
          </span>
          <span className="barvalue">{grouped(row.value)}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * A line over time.
 *
 * Every bucket in the range is drawn, including the empty ones, because a
 * line that skips its quiet weeks lies about the shape of the work. The
 * highest point is labelled and so are the two ends; labelling every point
 * on a year of weeks would be unreadable, and labelling none would make the
 * chart decorative.
 */
function Line({ rows, kind }) {
  if (rows.length < 2) return <p className="hint">{t('home.tooShortToPlot')}</p>;

  const w = 640;
  const h = 160;
  const pad = { top: 12, right: 8, bottom: 22, left: 30 };
  const top = Math.max(...rows.map((r) => r.value), 1);
  const x = (i) => pad.left + (i * (w - pad.left - pad.right)) / (rows.length - 1);
  const y = (v) => pad.top + (1 - v / top) * (h - pad.top - pad.bottom);

  const line = rows.map((r, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(r.value).toFixed(1)}`).join(' ');
  const area = `${line} L${x(rows.length - 1).toFixed(1)},${y(0).toFixed(1)} L${x(0).toFixed(1)},${y(0).toFixed(1)} Z`;
  const peak = rows.reduce((best, r, i) => (r.value > rows[best].value ? i : best), 0);

  return (
    <figure className="chart">
      <svg
        viewBox={`0 0 ${w} ${h}`}
        role="img"
        aria-label={`${t('home.peak')} ${grouped(rows[peak].value)} ${formatDate(rows[peak].at)}`}
        preserveAspectRatio="none"
      >
        {/* The floor and the ceiling, so a reader can see the scale without
            a grid over the whole thing. */}
        <line x1={pad.left} y1={y(0)} x2={w - pad.right} y2={y(0)} className="axis" />
        <line x1={pad.left} y1={y(top)} x2={w - pad.right} y2={y(top)} className="axis faint" />
        <text x={pad.left - 6} y={y(top) + 4} className="tick" textAnchor="end">{grouped(top)}</text>
        <text x={pad.left - 6} y={y(0) + 4} className="tick" textAnchor="end">0</text>

        <path d={area} className="areafill" />
        <path d={line} className="linestroke" />
        {rows[peak].value > 0 && <circle cx={x(peak)} cy={y(rows[peak].value)} r="3.5" className="peakdot" />}
      </svg>
      <figcaption>
        <span>{formatDate(rows[0].at)}</span>
        <span className="peaklabel">
          {t('home.peak')} {grouped(rows[peak].value)} · {formatDate(rows[peak].at)}
          {kind === 'week' ? ` (${t('home.perWeek')})` : ''}
        </span>
        <span>{formatDate(rows[rows.length - 1].at)}</span>
      </figcaption>
    </figure>
  );
}

/** What is waiting on this person. Never filtered — see the note at the top. */
function Waiting({ rows, onGo }) {
  if (!rows.length) {
    return <div className="card clear"><p>{t('ui.nothingOnYou')}</p></div>;
  }
  return (
    <div className="card waiting">
      <h2>{t('ui.needsYou')}</h2>
      <p className="hint">{t('home.queueIgnoresFilters')}</p>
      <ul>
        {rows.map((w) => (
          <li key={w.key} className={w.tone === 'warn' ? 'warn' : undefined}>
            <span className="count">{grouped(w.count)}</span>
            {/* A turn carries its own namespace (`turn.approvePlan`) because
                it is the same sentence wherever it is shown — on here, in
                the bell, in the morning digest. The older lines are
                home-screen-only and keep their `home.` prefix. */}
            <span className="what">{t(w.key.includes('.') ? w.key : `home.${w.key}`)}</span>
            {/* How long it has been sitting, which is the part that makes
                the line worth acting on. A count alone says there is work;
                "oldest 9 days" says which work. */}
            {w.oldest > 0 && (
              <span className="hint age">
                {t('ui.waitingDays').replace('{n}', grouped(w.oldest))}
                {w.late > 0 && ` · ${t('ui.andLate').replace('{n}', grouped(w.late))}`}
              </span>
            )}
            {onGo && w.module && (
              <button type="button" className="plain" onClick={() => onGo(w)}>{t('ui.goThere')}</button>
            )}
            {/* Which records, and not only how many.
                Walking the portal as a channel partner on 06-12-2026, this
                line read "Order the aligners — 1 order, 56 days late" and
                the button landed on a screen of seven cases with nothing to
                say which one was late. The refs were in the answer all
                along — `waitingFor` has carried up to five of them since it
                was written — and the screen threw them away.

                So each is a control that opens that record. The screen
                button stays, because more than five is a list to work
                through rather than items to pick from. */}
            {onGo && w.refs?.length > 0 && (
              <span className="refs">
                {w.refs.map((ref) => (
                  <button
                    key={ref}
                    type="button"
                    className="link"
                    onClick={() => onGo(w, ref)}
                  >
                    {ref}
                  </button>
                ))}
                {w.count > w.refs.length && (
                  <span className="hint">
                    {t('ui.andMore').replace('{n}', grouped(w.count - w.refs.length))}
                  </span>
                )}
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Tile({ tile }) {
  return (
    <div className={`tile${tile.tone === 'warn' && tile.value > 0 ? ' warn' : ''}`}>
      <div className="tilelabel">{t(`home.${tile.key}`)}</div>
      {/* Money is held in paise everywhere in this portal and shown as whole
        * rupees. A tile that printed 41300000 for ₹4,13,000 would be the
        * money block's first and worst bug, so the unit travels with the
        * figure rather than being guessed from the key's name. */}
      <div className="tilevalue">
        {tile.unit === 'paise' ? formatMoney(tile.value) : grouped(tile.value)}
      </div>
      {tile.key === 'logins' && tile.note && (
        <div className="tilenote">
          {grouped(tile.note.staff)} {t('home.staff')} · {grouped(tile.note.outside)} {t('home.outside')}
        </div>
      )}
      {tile.key === 'signedIn' && <div className="tilenote">{t('home.notWhoIsOnline')}</div>}
    </div>
  );
}

/**
 * The range and the filters.
 *
 * Only filters the server offered are shown. It offers territory only where
 * there is more than one to choose between, because a select with a single
 * option is a control that does nothing.
 */
function Filters({ range, filters, applied, onChange }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const asInput = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');
  useEffect(() => {
    setFrom(asInput(range.from));
    setTo(asInput(range.to));
  }, [range.from, range.to]);

  return (
    <div className="filters">
      <label>
        <span>{t('home.period')}</span>
        <select value={range.asked} onChange={(e) => onChange({ range: e.target.value, from: '', to: '' })}>
          {RANGES.map((k) => <option key={k} value={k}>{t(`home.range.${k}`)}</option>)}
        </select>
      </label>

      {range.asked === 'custom' && (
        <>
          <label>
            <span>{t('home.from')}</span>
            <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label>
            <span>{t('home.to')}</span>
            <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
          </label>
          <button
            type="button"
            disabled={!from || !to || from > to}
            onClick={() => onChange({ range: 'custom', from, to })}
          >
            {t('home.apply')}
          </button>
        </>
      )}

      {filters.map((f) => (
        <label key={f.key}>
          <span>{t(`home.filter.${f.key}`)}</span>
          <select value={applied[f.key] ?? ''} onChange={(e) => onChange({ [f.key]: e.target.value })}>
            <option value="">{t('home.all')}</option>
            {f.values.map((v) => <option key={v} value={v}>{labelFor(f.labels, v)}</option>)}
          </select>
        </label>
      ))}
    </div>
  );
}

export function Home({ me, onScreen, drill }) {
  const [query, setQuery] = useState({ range: '30d' });
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    setFailed(false);
    const q = new URLSearchParams(Object.entries(query).filter(([, v]) => v)).toString();
    get(`/home?${q}`)
      .then((d) => { if (alive) setData(d); })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [query, me?.me?.role, me?.viewing_as?.role]);

  const change = (patch) => setQuery((q) => ({ ...q, ...patch }));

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

      <Filters range={data.range} filters={data.filters} applied={data.applied} onChange={change} />

      {/* A half-typed date is not worth refusing the whole screen over, but
          it is worth saying, so nobody analyses a quarter believing it is a
          month. */}
      {data.range.fellBack && <p className="hint warnhint">{t('home.rangeFellBack')}</p>}

      <Waiting
        rows={data.waiting}
        onGo={onScreen ? (w, ref = null) => {
          // With a reference, straight to that record — the same door the
          // bell uses, so a queue line and a notice about the same thing
          // land in the same place.
          if (ref && drill) return drill(w.module, { ref });
          const m = me.menu.find((x) => x.key === w.module);
          if (m) onScreen(m);
          return undefined;
        } : null}
      />

      {/* Two kinds of figure, kept apart on purpose. A case was raised on a
          date and can be counted over a period; a partner being live is true
          today and cannot. Putting them in one grid under one date filter
          would quietly misreport the second kind. */}
      {data.period.length > 0 && (
        <section className="figures">
          <h2>
            {t('home.inThisPeriod')}
            <small>{formatDate(data.range.from)} – {formatDate(data.range.to)}</small>
          </h2>
          <div className="tiles">{data.period.map((x) => <Tile key={x.key} tile={x} />)}</div>
        </section>
      )}

      {data.now.length > 0 && (
        <section className="figures">
          <h2>
            {t('home.rightNow')}
            <small>{t('home.notAffectedByDates')}</small>
          </h2>
          <div className="tiles">{data.now.map((x) => <Tile key={x.key} tile={x} />)}</div>
        </section>
      )}

      {data.charts.length > 0 && (
        <div className="homeblocks">
          {data.charts.map((c) => (
            <div className="card" key={c.key}>
              <h2>{t(`home.${c.key}`)}</h2>
              {c.kind === 'line'
                ? <Line rows={c.rows} kind={c.bucket} />
                : <Bars rows={c.rows} labels={c.labels} />}
            </div>
          ))}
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

            {b.key === 'offersEnding' && (
              <ul className="plainlist">
                {b.rows.map((row) => (
                  <li key={row.ref}>
                    <span className="ref">{row.ref}</span> {row.name}
                    {row.at ? ` · ${formatDate(row.at)}` : ''}
                  </li>
                ))}
                {b.more > 0 && <li className="muted">+{grouped(b.more)}</li>}
              </ul>
            )}

            {b.key === 'oldestUnpaid' && (
              <>
                <p className="hint">{t('home.oldestUnpaidNote')}</p>
                <ul className="plainlist">
                  {b.rows.map((row) => (
                    <li key={row.ref}>
                      <span className="ref">{row.ref}</span>
                      {' '}
                      {formatMoney(row.value)}
                      {' · '}
                      {t('home.daysOld').replace('{n}', grouped(row.days))}
                    </li>
                  ))}
                  {b.more > 0 && <li className="muted">+{grouped(b.more)}</li>}
                </ul>
              </>
            )}

            {b.key === 'quietPartners' && (
              <>
                <p className="hint">{t('home.quietNote')}</p>
                <ul className="plainlist">
                  {b.rows.map((row) => (
                    <li key={row.ref}><span className="ref">{row.ref}</span> {row.name}</li>
                  ))}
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
