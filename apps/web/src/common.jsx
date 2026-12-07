// The handful of pieces every screen uses.
//
// Extracted so that the screens which write — users, permissions — can be
// their own file without either copying these or importing App.jsx, which
// imports them back.

import React, { useCallback, useEffect, useRef, useState } from 'react';

import { heldBy, holderWords, turnOf, FDI_UPPER, FDI_LOWER, contactKey } from '@avm/core';

import { get } from './api.js';
import { t, stateWord } from './i18n/active.js';

// The mask and the two readers of it live in a plain module, so the test
// that holds this rule can import them without a JSX loader.
export { MASK, listOf, hidden } from './masking.js';
import { MASK } from './masking.js';

/** The mask, drawn. Says "not yours to see", never "there is none". */
export function Masked() {
  return <span className="masked" title={t('ui.notYoursToSee')}>{MASK}</span>;
}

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
/**
 * Can this person reach that screen at all?
 *
 * A screen often needs a second list to make itself readable — the names
 * behind a dropdown, the owner of a ticket. Asking for one the viewer has
 * no right to gets a 404, which the browser logs and the screen then draws
 * as an empty dropdown with no explanation. Nineteen of those across the
 * portal were found by walking every screen as every role on 06-12-2026.
 *
 * The menu is the honest answer to "may I": it is built from the same grid
 * the API enforces, so a module absent from it is a request that was always
 * going to be refused.
 */
export const canReach = (me, moduleKey) => Boolean(me?.menu?.find((m) => m.key === moduleKey));

/**
 * The same as `useRows`, but it does not ask when the answer would be no.
 *
 * `useRows(canReach(me, 'M04') && '/dentists')` — a falsy path fetches
 * nothing and returns an empty list, which is what the screen should draw
 * anyway.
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

/**
 * A table a person can actually use: search it, sort it, page through it.
 *
 * Built 06-12-2026, on Gaurav's instruction. With a thousand channel
 * partners there has to be a way to find one, and scrolling is not it.
 *
 * Everything lives in the address — the search text, the sort, the page, the
 * drill-down filter — so the back button works, a view can be sent to
 * somebody, and a reload lands where you were. The server is the only thing
 * that decides what is searchable or sortable; this asks it and draws what
 * it is told, rather than keeping a second list here that would drift.
 */
export function useBrowse(base, { filters = {}, sort, dir, limit = 25 } = {}) {
  const [q, setQ] = useState(() => fromAddress(base).q ?? '');
  const [typed, setTyped] = useState(q);
  const [page, setPage] = useState(1);
  const [order, setOrder] = useState(() => ({
    key: sort ?? fromAddress(base).sort ?? null,
    dir: dir ?? fromAddress(base).dir ?? 'asc',
  }));

  // Typing is not a query per keystroke. A quarter of a second after the
  // last key is long enough that a six-letter name is one request and short
  // enough that nobody notices waiting.
  useEffect(() => {
    const id = setTimeout(() => { setQ(typed); setPage(1); }, 250);
    return () => clearTimeout(id);
  }, [typed]);

  const params = new URLSearchParams();
  params.set('limit', String(limit));
  if (page > 1) params.set('page', String(page));
  if (q.trim()) params.set('q', q.trim());
  if (order.key) { params.set('sort', order.key); params.set('dir', order.dir); }
  for (const [k, v] of Object.entries(filters)) if (v) params.set(k, v);

  const path = `${base}?${params.toString()}`;
  const [out, setOut] = useState({ rows: null, total: 0, refusal: null, sortable: [], loading: true });
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let live = true;
    setOut((o) => ({ ...o, loading: true }));
    get(path)
      .then((d) => live && setOut({
        rows: d.rows, total: d.total ?? d.rows.length, refusal: null,
        sortable: d.sortable ?? [], sorted: d.sorted, forgave: d.forgave ?? false,
        loading: false,
      }))
      .catch((e) => live && setOut({
        rows: [], total: 0, refusal: e.message, sortable: [], forgave: false, loading: false,
      }));
    return () => { live = false; };
  }, [path, nonce]);

  // Sorting the same column again turns it round. A new column starts
  // ascending, which is what a person means by "sort by name".
  const sortOn = useCallback((key) => {
    setOrder((o) => ({ key, dir: o.key === key && o.dir === 'asc' ? 'desc' : 'asc' }));
    setPage(1);
  }, []);

  const pages = Math.max(1, Math.ceil((out.total ?? 0) / limit));

  return {
    ...out,
    q: typed,
    setQ: setTyped,
    clear: () => { setTyped(''); setQ(''); setPage(1); },
    order,
    sortOn,
    page,
    pages,
    setPage,
    limit,
    reload: () => setNonce((n) => n + 1),
  };
}

/** What the address already says, for a view somebody was sent. */
function fromAddress() {
  try {
    const p = new URLSearchParams(window.location.search);
    return { q: p.get('q'), sort: p.get('sort'), dir: p.get('dir') };
  } catch { return {}; }
}

/**
 * The search box.
 *
 * One box for the whole table, because a person looking for Saili Jadhav
 * should not first have to decide which column her name is in. What it
 * searches is listed under it, in words, so nobody wonders why a mobile
 * number found nothing.
 */
export function Search({ value, onChange, onClear, searching, placeholder, hint, forgave }) {
  const box = useRef(null);

  // "/" puts the cursor in the search box from anywhere on the page, the way
  // every tool these people already use behaves.
  useEffect(() => {
    const key = (e) => {
      if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) {
        e.preventDefault();
        box.current?.focus();
      }
      if (e.key === 'Escape' && document.activeElement === box.current) onClear?.();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClear]);

  return (
    <div className="search">
      <div className="searchbox">
        <input
          ref={box}
          type="search"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder ?? t('ui.searchThis')}
          aria-label={placeholder ?? t('ui.searchThis')}
        />
        {value
          ? <button type="button" className="plain small" onClick={onClear}>{t('ui.clear')}</button>
          : <kbd aria-hidden="true">/</kbd>}
      </div>
      {/* Said plainly. A near miss that looks like a hit is how somebody
          acts on the wrong patient's record. */}
      {forgave && <p className="hint"><b>{t('ui.closeMatches')}</b></p>}
      {hint && <p className="hint">{hint}</p>}
      {searching && <p className="hint">{t('ui.searching')}</p>}
    </div>
  );
}

/**
 * The filter a drill-down arrived with, in words, with a way out.
 *
 * A filter a person cannot see is a page that looks broken — they search for
 * something that is certainly there, find nothing, and lose faith in the
 * search rather than noticing the filter.
 */
export function FilterChip({ label, value, onClear }) {
  if (!value) return null;
  return (
    <div className="chips">
      <span className="chip">
        <b>{label}</b> {value}
        <button type="button" onClick={onClear} aria-label={t('ui.clearFilter')}>×</button>
      </span>
    </div>
  );
}

/**
 * A table whose headings sort.
 *
 * `head` is a list of `{ label, key, num }`. A heading with a `key` the
 * server says is sortable becomes a button with an arrow; one without stays
 * a plain heading, so a column nobody can sort never looks like one that is
 * simply not working.
 */
export function Table({ head, children, browse, empty }) {
  const sortable = browse?.sortable ?? [];
  const order = browse?.order ?? {};

  return (
    <div className="card">
      <table>
        <thead>
          <tr>
            {head.map((h) => {
              // A sortable heading is a transparent button with indigo text.
              // The `sort` class on it is not decoration: the blanket button
              // hover in styles.css excludes it by name, because that rule
              // puts an indigo background behind text that is already indigo
              // and the heading went unreadable under the pointer.
              const can = h.key && sortable.includes(h.key);
              const on = can && order.key === h.key;
              return (
                <th
                  key={h.label}
                  className={[h.num ? 'num' : '', can ? 'sortable' : '', on ? 'sorted' : '']
                    .filter(Boolean).join(' ') || undefined}
                  aria-sort={on ? (order.dir === 'asc' ? 'ascending' : 'descending') : undefined}
                >
                  {can ? (
                    <button type="button" className="sort" onClick={() => browse.sortOn(h.key)}>
                      {col(h.label)}
                      {/* Both arrows greyed until the column is the one in
                          force, so every sortable column says so without
                          twelve arrows shouting at once. */}
                      <span className="arrows" aria-hidden="true">
                        {on ? (order.dir === 'asc' ? '▲' : '▼') : '▾'}
                      </span>
                    </button>
                  ) : col(h.label)}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
      {empty && <p className="nomatch">{empty}</p>}
    </div>
  );
}

/**
 * Where you are in a long list, and how to move.
 *
 * Says the count in words — "26 to 50 of 1,043" — because "page 2" tells a
 * person nothing about whether what they want is ahead or behind them.
 */
export function Pager({ browse }) {
  if (!browse || browse.pages <= 1) return null;
  const from = (browse.page - 1) * browse.limit + 1;
  const to = Math.min(browse.total, browse.page * browse.limit);
  return (
    <div className="pager">
      <button
        type="button" className="plain"
        disabled={browse.page <= 1}
        onClick={() => browse.setPage(browse.page - 1)}
      >
        ←
      </button>
      <span className="hint">
        {formatCount(from)}–{formatCount(to)} {t('ui.stepOf')} {formatCount(browse.total)}
      </span>
      <button
        type="button" className="plain"
        disabled={browse.page >= browse.pages}
        onClick={() => browse.setPage(browse.page + 1)}
      >
        →
      </button>
    </div>
  );
}

/** Indian digit grouping, the way every other number in the portal is shown. */
const formatCount = (n) => new Intl.NumberFormat('en-IN').format(n ?? 0);

/**
 * A parent on a row: its name, and a way into it.
 *
 * Never a database id, and nothing at all where the viewer's role may not
 * read the parent — an empty column reads as a fault, and a masked one
 * invites somebody to ask why.
 */
export function Parent({ of, onOpen }) {
  if (!of?.name && !of?.ref) return <span className="muted">—</span>;
  // A name this reader may not have comes back masked. Showing the mask
  // paints a column of dots, which reads as a broken screen rather than as a
  // rule being kept — Gaurav, 07-12-2026, looking at exactly that: "I can't
  // see patient's name, dentist's name."
  //
  // So the reference stands in its place. It is what the portal shows a
  // person everywhere else, it can be read aloud down a telephone, and it
  // says nothing the reader was not already entitled to. Dots where a name
  // belongs say only that something is being kept from you.
  const masked = typeof of.name === 'string' && /^[•·*]+$/.test(of.name.trim());
  const shown = (masked ? of.ref : of.name) ?? of.ref;
  if (!shown) return <span className="muted">—</span>;
  if (!onOpen) return <span>{shown}</span>;
  return (
    <button type="button" className="link" onClick={() => onOpen(of)} title={of.ref ?? undefined}>
      {shown}
    </button>
  );
}

/** A labelled control. The label is translated; the control is whatever the
 *  caller puts inside. */
/**
 * Does this field's own control say it is required?
 *
 * Read off the child rather than passed in beside it. Gaurav, 07-12-2026:
 * "we cannot differentiate between mandatory fields and non mandatory
 * fields. There is no clue that we can differentiate it." He was going
 * through forms where about one field in six is compulsory and nothing on
 * the screen said which.
 *
 * The obvious fix is a `required` prop on `Field`, and it is the wrong one:
 * it would be a second statement of a fact the input already makes, free to
 * disagree with it, and the disagreement would be invisible — a field marked
 * compulsory that submits empty, or worse, an unmarked one that blocks the
 * form. There are well over two hundred of these across the screens, so
 * "somebody will keep the two in step" is not a plan.
 *
 * So it asks the control. `required` on the input is what the browser
 * actually enforces, which makes the mark true by construction: mark and
 * behaviour cannot drift, because they are the same fact read once.
 */
const marksItselfRequired = (children) => React.Children
  .toArray(children)
  .some((kid) => React.isValidElement(kid) && kid.props?.required === true);

export function Field({ label, htmlFor, children, hint }) {
  const must = marksItselfRequired(children);
  return (
    <div className="field">
      <label htmlFor={htmlFor}>
        {label}
        {/* The star carries no information on its own — plenty of people have
            never been told what it means, and a screen reader says
            "asterisk" — so the word is there too, and the star is hidden
            from assistive technology rather than read out twice. */}
        {must && (
          <>
            <span className="req" aria-hidden="true">*</span>
            <span className="reqword">{t('ui.required')}</span>
          </>
        )}
      </label>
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

/**
 * Whose move it is on this record.
 *
 * Replaces a sentence that four screens inferred from the wrong question.
 * They each held a table of the moves a role may make, found none for the
 * state in front of them, and printed *"This case is waiting on somebody
 * else. Nothing here is yours to move."* — which is not what no-button
 * means. On a case at `approved` it meant the move is a panel rather than a
 * button, so the partner was told they were waiting on somebody else
 * directly underneath "Nothing is made until you do." On an invoice at
 * `sent` it meant the payer has no state move to make, while the payment
 * was the one thing anybody was waiting for.
 *
 * So the question is asked of the turn, which is read off the record's own
 * state and the lifecycle's `by` list, and the three answers are different
 * things:
 *
 *   - nobody's move — a closed case, a paid invoice: say that.
 *   - yours — name the act, and how long it has sat.
 *   - somebody else's — name them, and the act they owe.
 *
 * `extra` lets a screen add the control that discharges the turn (release
 * sets, a payment page) under the sentence that asks for it, so the ask and
 * the means are in one place.
 */
export function WhoseTurn({ entity, row, me, extra = null }) {
  const turn = row ? turnOf(entity, row) : null;
  if (!row) return null;

  if (!turn) {
    return <p className="hint">{t('ui.nobodysMove')}</p>;
  }

  const mine = heldBy(turn, me?.me, row);
  const who = holderWords(turn).map((k) => t(k)).join(' / ');
  const held = turn.held === null ? null
    : t(turn.held === 1 ? 'ui.oneDaySoFar' : 'ui.daysSoFar').replace('{n}', turn.held);

  return (
    <>
      <p className={turn.late ? 'alert' : 'hint'}>
        <b>{mine ? t('ui.yoursToDo') : `${t('ui.waitingOn')} ${who}`}</b>
        {' — '}{t(turn.does)}
        {held ? ` · ${held}` : ''}
        {turn.late ? ` · ${t('ui.late')}` : ''}
      </p>
      {mine ? extra : null}
    </>
  );
}

/**
 * Ask for one line of text, on the page.
 *
 * Added 07-12-2026, replacing seven `window.prompt` calls across five
 * screens. Three things were wrong with the prompt and only the first is
 * obvious:
 *
 * - It is a browser modal, so it stops the page dead. The screens walk and
 *   the browser extension both hang on one, which is why an automated walk
 *   of the onboarding reported "nothing thrown" while the review it had
 *   just clicked silently did nothing at all: `prompt` returns null when
 *   nothing can answer it, and every one of these call sites reads null as
 *   "cancelled".
 * - It cannot be translated. The portal keeps every user-facing string as a
 *   key in ten languages, and a browser modal renders its own buttons in
 *   whatever language the browser is set to.
 * - It has no room for a hint, and a reason field with no hint is the one
 *   most likely to be filled in with "ok".
 *
 * Used inline where the control was: the button sets the asking state, this
 * appears under it, and `onDone` gets the text.
 */
export function AskLine({ label, hint, cta, busy, optional = false, onDone, onCancel }) {
  const [value, setValue] = useState('');
  // Some of these are required by the route and some are not. A note the
  // server would accept empty must not be made compulsory by the screen:
  // that is the same fault as a control the server would refuse being left
  // enabled, the other way round.
  const ready = optional || Boolean(value.trim());
  return (
    <div className="mt">
      <Field label={label} htmlFor="askline" hint={hint}>
        <input
          id="askline"
          value={value}
          autoFocus
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && ready) onDone(value.trim()); }}
        />
      </Field>
      <div className="row">
        <button type="button" disabled={busy || !ready} onClick={() => onDone(value.trim())}>
          {cta ?? t('ui.save')}
        </button>
        <button type="button" className="plain" disabled={busy} onClick={onCancel}>
          {t('ui.cancel')}
        </button>
      </div>
    </div>
  );
}

// The tooth chart. One drawing, four jobs.
//
// Gaurav, 08-12-2026, asking how the planner should raise a point about IPR
// with the treating dentist: "there has to be ... what you can say
// infographic interface so that through that interface actually it can show
// which are the teeth actually that planner is really speaking about."
//
// He is right, and the reason is specific. "0.3mm between 31 and 32" is four
// numbers in a row, two of which are tooth numbers and two of which are not,
// and a dentist reading it at the end of a clinic day has to decode it before
// they can disagree with it. A picture of the teeth with a mark in the gap
// needs no decoding. The same sentence read wrong takes enamel off the wrong
// tooth, and enamel does not go back.
//
// FDI numbering, drawn as the clinician sees the patient: upper arch on top
// running from the patient's upper right (18) across the midline to their
// upper left (28), lower arch beneath it. The numbers are printed on the
// teeth, because a chart that only a planner can read is a chart the dentist
// approves on trust.
//
// Four jobs, one component:
//   - the planner marking IPR, which is tapped in the gaps between teeth
//   - the planner marking attachments, which is tapped on the teeth
//   - the dentist leaving a note on a tooth when sending a plan back
//   - the planner pointing at the teeth their question is about
//
// Written once because they are the same drawing. Written four times they
// would be four drawings that disagree about which side is the patient's
// right, which is the one mistake in this picture that nobody notices and
// everybody acts on.

// A tooth is 30 wide and 40 tall with 4 between them, which leaves the gap
// just wide enough to be tapped with a thumb on a phone once the chart is
// scaled to the screen.
const W = 30;
const H = 40;
const GAP = 4;
const PITCH = W + GAP;
const PAD = 14;
const ROW = H + 34;              // a row of teeth plus room for its label

const arcWidth = 16 * PITCH - GAP;
const BOX = { w: arcWidth + PAD * 2, h: ROW * 2 + PAD * 2 };

/**
 * One arch.
 *
 * Teeth first, then the gaps on top of them, so a tap near a contact lands
 * on the contact: the gap's target is deliberately wider than the gap it
 * marks, or it cannot be hit on a phone.
 */
function Arch({
  // `row`, not `teeth`: the name of a classed field means "this came from
  // the server and may be a mask", and a test holds that. These are the
  // chart's own sixteen, which are never anything else.
  row, y, label, marks, onTooth, onContact, selected,
}) {
  const gaps = row.slice(0, -1).map((a, i) => [a, row[i + 1], i]);

  return (
    <g>
      <text x={PAD} y={y - 8} className="tc-label">{label}</text>

      {row.map((tooth, i) => {
        const mark = marks?.teeth?.[tooth];
        const x = PAD + i * PITCH;
        const on = selected?.tooth === tooth;
        const pressable = Boolean(onTooth);
        return (
          <g
            key={tooth}
            className={[
              'tc-tooth',
              mark ? 'is-marked' : '',
              on ? 'is-on' : '',
              pressable ? 'is-pressable' : '',
            ].filter(Boolean).join(' ')}
            // A tooth is only a control where tapping it does something. A
            // button that does nothing is worse than no button: on the IPR
            // chart the teeth are the scenery and the gaps are the controls.
            {...(pressable ? {
              role: 'button',
              tabIndex: 0,
              'aria-pressed': on,
              'aria-label': `${t('ui.tooth')} ${tooth}${mark ? ` · ${mark.title ?? ''}` : ''}`,
              onClick: () => onTooth(tooth),
              onKeyDown: (e) => {
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onTooth(tooth); }
              },
            } : { 'aria-hidden': 'true' })}
          >
            <rect x={x} y={y} width={W} height={H} rx="6" />
            <text x={x + W / 2} y={y + H / 2 + 4} className="tc-num">{tooth}</text>
            {/* What is on this tooth — an attachment's stage, or a dot for a
                note. Short enough to read at this size; the detail is in the
                table beside the chart, never squeezed into the drawing. */}
            {mark?.badge && (
              <text x={x + W / 2} y={y + H + 12} className="tc-badge">{mark.badge}</text>
            )}
          </g>
        );
      })}

      {gaps.map(([a, b, i]) => {
        const key = contactKey(a, b);
        const mark = marks?.contacts?.[key];
        const cx = PAD + (i + 1) * PITCH - GAP / 2;
        const on = selected?.contact === key;
        const pressable = Boolean(onContact);
        return (
          <g
            key={key}
            className={[
              'tc-gap',
              mark ? 'is-marked' : '',
              on ? 'is-on' : '',
              pressable ? 'is-pressable' : '',
            ].filter(Boolean).join(' ')}
            {...(pressable ? {
              role: 'button',
              tabIndex: 0,
              'aria-pressed': on,
              'aria-label': `${t('ui.betweenTeeth')} ${a} ${b}${mark?.badge ? ` · ${mark.badge}` : ''}`,
              onClick: () => onContact(key, [a, b]),
              onKeyDown: (e) => {
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onContact(key, [a, b]); }
              },
            } : { 'aria-hidden': 'true' })}
          >
            {/* The target, wider than the mark it carries. Transparent, and
                the thing that is actually tapped. */}
            <rect className="tc-target" x={cx - PITCH / 3} y={y} width={(PITCH / 3) * 2} height={H} />
            <rect className="tc-nick" x={cx - 2} y={y + 4} width="4" height={H - 8} rx="2" />
            {mark?.badge && (
              <text x={cx} y={y - 3} className="tc-badge">{mark.badge}</text>
            )}
          </g>
        );
      })}
    </g>
  );
}

/**
 * The chart.
 *
 * `marks` is what to paint: `{ teeth: { '13': { badge, title } }, contacts:
 * { '13-12': { badge, title } } }`. The caller decides what a mark means,
 * because the same drawing carries IPR at one moment and attachments at
 * another, and a chart that knew about IPR would be a chart that has to be
 * taught about every next thing.
 */
export function ToothChart({
  marks, onTooth, onContact, selected, caption,
}) {
  return (
    <figure className="tooth-chart">
      <svg
        viewBox={`0 0 ${BOX.w} ${BOX.h}`}
        className="tc"
        role="img"
        aria-label={caption ?? t('ui.toothChart')}
      >
        <Arch
          row={FDI_UPPER} y={PAD + 14} label={t('ui.upperArch')}
          marks={marks} onTooth={onTooth} onContact={onContact} selected={selected}
        />
        <Arch
          row={FDI_LOWER} y={PAD + 14 + ROW} label={t('ui.lowerArch')}
          marks={marks} onTooth={onTooth} onContact={onContact} selected={selected}
        />
      </svg>
      {/* Which side is which. The one mistake on this drawing that nobody
          notices and everybody acts on, so it is written on the page rather
          than left to be remembered. */}
      <figcaption>{caption ?? t('ui.chartIsPatientFacing')}</figcaption>
    </figure>
  );
}
