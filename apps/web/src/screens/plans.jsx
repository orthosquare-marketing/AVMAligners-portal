// Treatment plans and the medicolegal approval.
//
// Two screens, thirteen of the designed pages between them: the planner's
// queue, records check, setup, IPR and staging, sending for approval, the
// second review and the changes asked for; and the treating dentist's waiting
// list, the approval itself, sending a plan back, and the sealed record.
//
// They are two screens rather than thirteen because each of those pages is a
// step on the same plan, and a planner who has to leave the record to do the
// next step loses the thread of it. The steps are still in order down the
// panel, and each one says whose it is.
//
// The part that matters most in the whole portal is the approve button, and
// almost everything here exists to make it honest:
//
//   nothing is approved that cannot be made — the tray counts and the setup
//   must be on the record before a plan can even be sent;
//   nothing is approved by accident — the password is re-entered at the
//   moment of sealing, and the screen says so in those words;
//   nothing approved is edited — an approved plan is superseded by a new
//   one, never corrected, and the screen offers no way to try.
//
// The server enforces every one of those. This file only makes sure nobody
// is shown a button whose refusal the server would have to explain.

import React, { useEffect, useState } from 'react';

import { RECORD_WANTS } from '@avm/core';

import { get, post, uploadFile, downloadFile, fileObjectUrl } from '../api.js';
import { formatDate } from '../i18n/index.js';
import { t, moduleName } from '../i18n/active.js';
import {
  Done, Field, FilterChip, Opened, Pager, Parent, Refusal, Search, Table,
  state, useBrowse, useRows,
} from '../common.jsx';

/** A plan cannot be sent for approval without these. */
const needed = (p) => {
  const short = [];
  if (!p?.plan_file_id) short.push('col.setup');
  if (p?.upper_count == null || p?.lower_count == null) short.push('ui.trayCounts');
  return short;
};

const counts = (p) => (
  p?.upper_count == null && p?.lower_count == null
    ? '—'
    // Which arch is which, said in words. It read "18 / 16", and a dentist
    // looking at two numbers in a row has to remember which way round the
    // portal writes them — Gaurav, 07-12-2026, asked for the number of trays
    // for the upper and lower arch, and that is a reasonable thing to want
    // without having to know a convention.
    : `${p?.upper_count ?? '—'} upper · ${p?.lower_count ?? '—'} lower`
);

/**
 * The cases sent for planning that have no plan on them yet.
 *
 * Gaurav, 07-12-2026, having pressed Send for planning and then gone looking
 * for the case: "in the screen treatment plans of planning team, I'm not
 * able to see my patient."
 *
 * He could not, and nothing was broken. This screen lists **plans**, and no
 * plan existed — a case arriving in `in_planning` creates nothing, because
 * the plan is what the planner is about to build. So the handover landed on
 * an empty table, and the screen that was supposed to be the planner's inbox
 * had no way even to start one: `POST /plans` has existed since the first
 * week and no button anywhere called it.
 *
 * Which is the third time today the same fault has turned up wearing a
 * different coat: a move that works, a receiving screen that shows nothing,
 * and a person reasonably concluding the portal lost their case. An empty
 * queue and a queue that cannot be read look identical, and only one of them
 * is good news.
 *
 * So the cases are fetched on their own and the ones already carrying a plan
 * are taken out here rather than asked for separately — a planner wants one
 * list of what is waiting, not two lists to reconcile.
 */
function WaitingForAPlan({ plans, mayWork, onStarted }) {
  const [cases, setCases] = useState(null);
  const [busy, setBusy] = useState(null);
  const [refusal, setRefusal] = useState(null);

  const load = () => {
    get('/cases?state=in_planning&limit=50')
      .then((r) => setCases(r.rows ?? []))
      .catch(() => setCases([]));
  };
  useEffect(load, []);

  const withPlans = new Set((plans ?? []).map((p) => String(p.case_id)));
  const waiting = (cases ?? []).filter((c) => !withPlans.has(String(c._id)));

  if (!cases || !waiting.length) return null;

  async function start(c) {
    setBusy(String(c._id));
    setRefusal(null);
    try {
      await post('/plans', { case_id: String(c._id) });
      load();
      onStarted?.();
    } catch (e) {
      setRefusal(e.message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="panel mt">
      <h2>{t('ui.waitingForAPlan')}</h2>
      <p className="sub">{t('ui.waitingForAPlanHint')}</p>
      <Refusal>{refusal}</Refusal>
      <table className="rows">
        <thead>
          <tr>
            <th>{t('col.case')}</th>
            <th>{t('col.patient')}</th>
            <th>{t('col.dentist')}</th>
            <th>{t('col.alignersExpected')}</th>
            <th>{t('ui.action')}</th>
          </tr>
        </thead>
        <tbody>
          {waiting.map((c) => (
            <tr key={c._id}>
              <td className="ref">{c.ref}</td>
              <td><Parent of={c.patient} /></td>
              <td><Parent of={c.dentist} /></td>
              <td className="num">{c.rx?.aligners_expected ?? '—'}</td>
              <td>
                {mayWork ? (
                  <button type="button" disabled={busy === String(c._id)} onClick={() => start(c)}>
                    {busy === String(c._id) ? t('ui.saving') : t('ui.startThePlan')}
                  </button>
                ) : <span className="muted">—</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * The records planning is waiting for, and the control to ask for more.
 *
 * Gaurav, 07-12-2026: "in the planning team section, while they are entering
 * the cases, just add a section for requesting a record from the treating
 * dentist... it will be then shown on the treating dentist screen which
 * records they need."
 *
 * One component, shown on both screens, because both seats are looking at
 * the same list and only the controls differ: the planner asks, the dentist
 * says they have uploaded it. Written twice it would be two lists that
 * disagree the first time either changes.
 */
export function RecordRequests({ caseId, me, onChanged }) {
  const [rows, setRows] = useState(null);
  const [asking, setAsking] = useState(false);
  const [wants, setWants] = useState([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState(null);

  const role = me?.me?.role;
  const mayAsk = role === 'planner' || role === 'planning_lead'
    || role === 'admin' || role === 'super_admin';
  const mayProvide = role === 'dentist' || role === 'partner'
    || role === 'admin' || role === 'super_admin';

  const load = () => {
    if (!caseId) return;
    get(`/record-requests?case_id=${encodeURIComponent(caseId)}`)
      .then((r) => setRows(r.rows ?? []))
      .catch(() => setRows([]));
  };
  useEffect(load, [caseId]);

  const open = (rows ?? []).filter((r) => r.state === 'open');

  async function ask(e) {
    e.preventDefault();
    setBusy(true);
    setRefusal(null);
    try {
      await post('/record-requests', {
        case_id: String(caseId),
        wants,
        note: note.trim() || null,
      });
      setWants([]); setNote(''); setAsking(false);
      load();
      onChanged?.();
    } catch (err) { setRefusal(err.message); } finally { setBusy(false); }
  }

  async function close(row, to, reason) {
    setBusy(true);
    setRefusal(null);
    try {
      await post(`/record-requests/${row.ref}/state`, { to, ...(reason ? { reason } : {}) });
      load();
      onChanged?.();
    } catch (err) { setRefusal(err.message); } finally { setBusy(false); }
  }

  if (!rows) return null;

  return (
    <div className="step mt">
      <h3>{t('ui.recordsAskedFor')}</h3>
      <Refusal>{refusal}</Refusal>

      {open.length === 0 && !asking && (
        <p className="hint">{t('ui.nothingAskedFor')}</p>
      )}

      {open.map((r) => (
        <div key={r._id} className="panel">
          <p>
            <b>{r.wants.map((w) => t(`want.${w}`)).join(' · ')}</b>
            {' — '}
            <span className="muted">{r.ref}</span>
          </p>
          {r.note && <p className="hint">{r.note}</p>}
          <div className="row">
            {mayProvide && (
              <button type="button" disabled={busy} onClick={() => close(r, 'provided')}>
                {t('ui.iHaveUploadedThese')}
              </button>
            )}
            {mayAsk && (
              <button
                type="button" className="plain" disabled={busy}
                onClick={() => close(r, 'withdrawn', t('ui.noLongerNeeded'))}
              >
                {t('ui.withdrawTheRequest')}
              </button>
            )}
          </div>
        </div>
      ))}

      {mayAsk && !asking && (
        <div className="row">
          <button type="button" className="plain" onClick={() => setAsking(true)}>
            {t('ui.askForRecords')}
          </button>
        </div>
      )}

      {mayAsk && asking && (
        <form className="panel" onSubmit={ask}>
          <fieldset className="plain">
            <legend>{t('ui.whichRecords')}</legend>
            <div className="row">
              {RECORD_WANTS.map((w) => (
                <label key={w} className="tick">
                  <input
                    type="checkbox"
                    checked={wants.includes(w)}
                    onChange={(e) => setWants(e.target.checked
                      ? [...wants, w]
                      : wants.filter((x) => x !== w))}
                  />
                  {t(`want.${w}`)}
                </label>
              ))}
            </div>
          </fieldset>

          {/* Required only with "other", which is the one choice that says
              nothing on its own. The server refuses it too — this just
              means the dentist is never sent a request they cannot act on. */}
          <Field
            label={t('col.note')}
            htmlFor="rr-note"
            hint={wants.includes('other') ? t('ui.sayWhatElse') : t('ui.noteOptional')}
          >
            <input
              id="rr-note" value={note} maxLength={1000}
              required={wants.includes('other')}
              onChange={(e) => setNote(e.target.value)}
            />
          </Field>

          <div className="row mt">
            <button type="submit" disabled={busy || wants.length === 0}>
              {busy ? t('ui.saving') : t('ui.sendTheRequest')}
            </button>
            <button type="button" className="plain" onClick={() => setAsking(false)}>
              {t('ui.cancel')}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

/**
 * A planner's clinical question to the treating dentist, and the answer.
 *
 * Gaurav, 08-12-2026, on whether the planner has any way to raise a point
 * about IPR. They could ask for a file, and the dentist could approve or
 * send back a whole plan. There was nothing in between, so a small doubt
 * cost either a guess or a round of planning.
 *
 * One component on both screens, like the record request above it, because
 * both seats read the same question and only the controls differ: the
 * planner asks and may withdraw, the dentist answers. Written twice it
 * would be two panels that disagree the first time either changes.
 *
 * The case does not stop while they talk. Nothing here moves the case, and
 * nothing here is a rejection — a plan that is wrong still gets sent back
 * in the usual way.
 */
export function ClinicalQueries({ caseId, planId, me, onChanged }) {
  const [rows, setRows] = useState(null);
  const [asking, setAsking] = useState(false);
  const [question, setQuestion] = useState('');
  const [answers, setAnswers] = useState({});   // ref -> what is being typed
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState(null);

  const role = me?.me?.role;
  const mayAsk = role === 'planner' || role === 'planning_lead'
    || role === 'admin' || role === 'super_admin';
  // The dentist's own clinical call. A partner holds the account, not the
  // chair, so it may read the question and may not answer it.
  const mayAnswer = role === 'dentist' || role === 'admin' || role === 'super_admin';

  const load = () => {
    if (!caseId) return;
    get(`/clinical-queries?case_id=${encodeURIComponent(caseId)}`)
      .then((r) => setRows(r.rows ?? []))
      .catch(() => setRows([]));
  };
  useEffect(load, [caseId]);

  const open = (rows ?? []).filter((r) => r.state === 'open');
  // Answered questions stay on the panel: the answer is what the plan was
  // built on, and a year later it is the only record that it was asked.
  const done = (rows ?? []).filter((r) => r.state === 'answered');

  async function ask(e) {
    e.preventDefault();
    setBusy(true);
    setRefusal(null);
    try {
      await post('/clinical-queries', {
        case_id: String(caseId),
        question: question.trim(),
        ...(planId ? { plan_id: String(planId) } : {}),
      });
      setQuestion(''); setAsking(false);
      load();
      onChanged?.();
    } catch (err) { setRefusal(err.message); } finally { setBusy(false); }
  }

  async function move(row, to, extra) {
    setBusy(true);
    setRefusal(null);
    try {
      await post(`/clinical-queries/${row.ref}/state`, { to, ...extra });
      setAnswers((a) => ({ ...a, [row.ref]: '' }));
      load();
      onChanged?.();
    } catch (err) { setRefusal(err.message); } finally { setBusy(false); }
  }

  if (!rows) return null;
  // Nothing to show a seat that can neither ask nor answer and has no
  // question to read.
  if (!mayAsk && !mayAnswer && open.length === 0 && done.length === 0) return null;

  return (
    <div className="step mt">
      <h3>{t('ui.clinicalQueries')}</h3>
      <Refusal>{refusal}</Refusal>

      {open.length === 0 && done.length === 0 && !asking && (
        <p className="hint">{t('ui.noClinicalQuestion')}</p>
      )}

      {open.map((r) => (
        <div key={r._id} className="panel">
          <p><b>{r.question}</b> <span className="muted">{r.ref}</span></p>
          {mayAnswer && (
            <>
              <Field label={t('ui.yourAnswer')} htmlFor={`cq-${r.ref}`} hint={t('ui.answerPlainly')}>
                <input
                  id={`cq-${r.ref}`} maxLength={2000}
                  value={answers[r.ref] ?? ''}
                  onChange={(e) => setAnswers((a) => ({ ...a, [r.ref]: e.target.value }))}
                />
              </Field>
              <div className="row mt">
                <button
                  type="button"
                  disabled={busy || (answers[r.ref] ?? '').trim().length < 5}
                  onClick={() => move(r, 'answered', { answer: (answers[r.ref] ?? '').trim() })}
                >
                  {t('ui.answerTheQuestion')}
                </button>
              </div>
            </>
          )}
          {mayAsk && (
            <div className="row">
              <button
                type="button" className="plain" disabled={busy}
                onClick={() => move(r, 'withdrawn', { reason: t('ui.answeredItself') })}
              >
                {t('ui.withdrawTheQuestion')}
              </button>
            </div>
          )}
        </div>
      ))}

      {done.map((r) => (
        <div key={r._id} className="panel">
          <p>{r.question} <span className="muted">{r.ref}</span></p>
          <p><b>{t('ui.answered')}:</b> {r.answer}</p>
        </div>
      ))}

      {mayAsk && !asking && open.length === 0 && (
        <div className="row">
          <button type="button" className="plain" onClick={() => setAsking(true)}>
            {t('ui.askTheDentist')}
          </button>
        </div>
      )}

      {mayAsk && asking && (
        <form className="panel" onSubmit={ask}>
          <Field label={t('ui.yourQuestion')} htmlFor="cq-new" hint={t('ui.askPlainly')}>
            <input
              id="cq-new" value={question} maxLength={2000} required
              onChange={(e) => setQuestion(e.target.value)}
            />
          </Field>
          <div className="row mt">
            <button type="submit" disabled={busy || question.trim().length < 10}>
              {busy ? t('ui.saving') : t('ui.sendTheQuestion')}
            </button>
            <button type="button" className="plain" onClick={() => setAsking(false)}>
              {t('ui.cancel')}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// M11 · Treatment plans — the planner's screen
// ---------------------------------------------------------------------------

export function Plans({ me, opened, drill }) {
  const forCase = opened?.case ?? null;
  const dentist = opened?.dentist ?? null;
  const browse = useBrowse('/plans', {
    filters: { case: forCase?.ref, dentist: dentist?.ref },
  });
  const { rows, total, refusal, reload } = browse;
  const [open, setOpen] = useState(null);
  const [note, setNote] = useState(null);

  const held = me?.menu?.find((m) => m.key === 'M11')?.level ?? 0;
  const mayWork = held >= 2;

  // The queue, in the order a planner works: what has come back first,
  // because somebody is waiting on it, then the working copies, then what
  // is already with the treating dentist.
  const ORDER = { draft: 0, waiting_approval: 1, approved: 2, superseded: 3 };
  // Unless the person has asked for an order of their own, in which case
  // that is what they get rather than this one underneath it.
  const queue = browse.order?.key
    ? (rows ?? [])
    : [...(rows ?? [])].sort((a, b) => (
      (ORDER[a.state] ?? 9) - (ORDER[b.state] ?? 9)
    ));

  const waiting = queue.filter((p) => p.state === 'waiting_approval').length;

  return (
    <>
      <h1>{t('module.M11')}</h1>
      <p className="sub">
        {total} {total === 1 ? t('ui.plan') : t('ui.plans')} {t('ui.nothingWithoutApproval')}
      </p>

      <Refusal>{refusal}</Refusal>
      <Done>{note}</Done>

      <FilterChip
        label={t('col.case')}
        value={forCase?.ref ?? forCase?.name}
        onClear={() => drill?.('M11', null)}
      />
      <FilterChip
        label={t('col.dentist')}
        value={dentist?.name}
        onClear={() => drill?.('M11', null)}
      />

      <Search
        value={browse.q}
        onChange={browse.setQ}
        onClear={browse.clear}
        forgave={browse.forgave}
        hint={t('ui.searchPlansOn')}
      />

      {waiting > 0 && (
        <p className="hint">{waiting} {t('ui.withTheOrthodontist')}</p>
      )}

      <WaitingForAPlan plans={rows} mayWork={mayWork} onStarted={reload} />

      <div className="mt">
        <Table
          browse={browse}
          empty={rows && queue.length === 0
            ? (browse.q ? t('ui.nothingFound') : t('ui.nothingHereYet'))
            : null}
          head={[
            { label: 'Case', key: 'case_ref' },
            { label: 'Patient' },
            // The treating dentist, added 07-12-2026. A plan goes to one
            // named clinician for the seal, and this screen is where a
            // planner picks the next one up: without the name they have to
            // open the case to find out whose it is.
            { label: 'Dentist' },
            { label: 'Version', num: true, key: 'version' },
            { label: 'State', key: 'state' },
            { label: 'Trays' },
            { label: 'Setup' },
            { label: 'Approval' },
            { label: 'Action' },
          ]}
        >
          {queue.map((p) => (
            <tr key={p._id}>
              <td className="ref">
                <Parent
                  of={{ ref: p.case_ref, name: p.case_ref }}
                  onOpen={p.case_ref
                    ? () => drill?.('M10', { case: { ref: p.case_ref, name: p.case_ref } })
                    : undefined}
                />
              </td>
              <td>
                <Parent
                  of={p.patient}
                  onOpen={(pt) => drill?.('M27', { patient: pt })}
                />
              </td>
              <td>
                <Parent of={p.dentist} />
              </td>
              <td className="num">{p.version ?? 1}</td>
              <td>{state(p.state)}</td>
              <td className="num">{counts(p)}</td>
              <td>
                {p.plan_file_id
                  ? <span className="state">{t('ui.onRecord')}</span>
                  : <span className="muted">{t('ui.notYet')}</span>}
              </td>
              <td>
                {p.state !== 'approved'
                  ? <span className="muted">—</span>
                  : p.approval_id
                    ? <span className="state">{t('ui.sealed')}</span>
                    : <b style={{ color: 'var(--red)' }}>{t('ui.noSealedApproval')}</b>}
              </td>
              <td>
                <button
                  type="button"
                  className="plain small"
                  onClick={() => setOpen(open === p._id ? null : p._id)}
                >
                  {open === p._id ? t('ui.close') : t('ui.open')}
                </button>
              </td>
            </tr>
          ))}
        </Table>
      </div>

      {rows && rows.length === 0 && !refusal && <div className="empty">{t('ui.noPlansYet')}</div>}

      {open && (
        <Opened what={open}>
          <OnePlan
            plan={queue.find((p) => p._id === open)}
            me={me}
            mayWork={mayWork}
            onChanged={(message) => { setNote(message); reload(); }}
            onClose={() => setOpen(null)}
          />
        </Opened>
      )}
    </>
  );
}

/**
 * One plan, with the steps in the order they happen.
 *
 * Records check, setup, IPR and staging, the second review, and sending it
 * for approval. Each step says what it is waiting for, so a planner can see
 * why the next one is not available yet without pressing anything.
 */

/**
 * The 3D plan, played in the page.
 *
 * This is the screen the whole case turns on. The dentist watches the plan,
 * shows it to the patient in the chair, and seals or refuses it here —
 * rather than being asked to approve a file name, which is what the portal
 * asked for until 06-12-2026.
 *
 * The file route wants the bearer token, so a plain <video src> cannot
 * reach it. The bytes are fetched once into an object URL and the URL is
 * revoked when the panel closes, or the blob would sit in memory for the
 * life of the tab.
 */
/**
 * The IPR chart, as a table a clinician can read.
 *
 * It was a status line that said "on record". Gaurav, 07-12-2026: on the
 * treatment plans screen we need to see the plan video and the IPR chart for
 * that patient. A dentist about to put their name to a plan is being asked
 * to agree to enamel being cut between particular teeth, and "on record"
 * tells them nothing about which teeth or how much.
 *
 * The chart is whatever the planner recorded, so this draws what is there
 * rather than assuming a shape: a stage, the teeth either side of the cut,
 * and the millimetres. Anything it does not recognise is shown as it was
 * stored, because a chart half-drawn is worse than one shown plainly.
 */
/**
 * The records the plan was built from, where the dentist is signing.
 *
 * Gaurav, 07-12-2026, on the approval screen: "there are no photographs, no
 * references. There is simply an approval, and there is no way to check that
 * approval against what kind of cases or records."
 *
 * Read-only on purpose. The uploader belongs on the case, where the dentist
 * raises it; here they are checking, not adding, and a second upload control
 * on the signing screen invites a record to be slipped in after the plan was
 * made from the earlier ones.
 *
 * Photographs are shown rather than listed, because a filename tells a
 * clinician nothing and the whole point of this block is that they look.
 * Everything else — an OPG as a PDF, a scan, a video — is a line that opens.
 */
export function PlanRecords({ caseId }) {
  const [rows, setRows] = useState(null);
  const [failed, setFailed] = useState(null);

  useEffect(() => {
    let alive = true;
    if (!caseId) { setRows([]); return undefined; }
    get(`/files?case_id=${encodeURIComponent(caseId)}&limit=100`)
      .then((r) => { if (alive) setRows((r.rows ?? []).filter((f) => f.state !== 'expired')); })
      .catch((e) => { if (alive) setFailed(e.message); });
    return () => { alive = false; };
  }, [caseId]);

  if (failed) return <p className="hint">{failed}</p>;
  if (!rows) return null;

  if (!rows.length) {
    // Said plainly rather than left blank. A plan built from no records at
    // all is a thing the dentist should notice before signing, not after.
    return (
      <div className="step mt">
        <h3>{t('ui.theRecords')}</h3>
        <p className="hint">{t('ui.noRecordsOnCase')}</p>
      </div>
    );
  }

  const pictures = rows.filter((f) => (f.content_type ?? '').startsWith('image/'));
  const others = rows.filter((f) => !(f.content_type ?? '').startsWith('image/'));

  return (
    <div className="step mt">
      <h3>{t('ui.theRecords')}</h3>
      {pictures.length > 0 && (
        <div className="shots">
          {pictures.map((f) => (
            <a key={f._id} href={fileObjectUrl(f._id)} target="_blank" rel="noreferrer">
              <img src={fileObjectUrl(f._id)} alt={f.kind ?? t('ui.theRecords')} />
            </a>
          ))}
        </div>
      )}
      {others.length > 0 && (
        <ul className="plainlist">
          {others.map((f) => (
            <li key={f._id}>
              <button type="button" className="link" onClick={() => downloadFile(f._id, f.name)}>
                {f.name ?? f.kind}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function IprChart({ chart }) {
  if (!chart) return null;
  const rows = Array.isArray(chart) ? chart : (chart.cuts ?? chart.rows ?? null);
  if (!Array.isArray(rows) || !rows.length) {
    return <pre className="plain-json">{JSON.stringify(chart, null, 2)}</pre>;
  }
  return (
    <table className="grid">
      <thead>
        <tr>
          <th>{t('ui.stage')}</th>
          <th>{t('ui.betweenTeeth')}</th>
          <th className="num">{t('ui.millimetres')}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={`${r.stage ?? i}-${r.between ?? r.teeth ?? i}`}>
            <td>{r.stage ?? r.set ?? '—'}</td>
            <td>{r.between ?? (Array.isArray(r.teeth) ? r.teeth.join('–') : r.teeth) ?? '—'}</td>
            <td className="num">{r.mm ?? r.amount ?? '—'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function PlanFilm({ plan }) {
  const [film, setFilm] = useState(null);
  const [refusal, setRefusal] = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let url = null;
    let gone = false;
    if (!plan?.plan_file_id) { setFilm(null); return undefined; }
    setLoading(true);
    fileObjectUrl(`/files/${plan.plan_file_id}/content`)
      .then((got) => {
        if (gone) { URL.revokeObjectURL(got.url); return; }
        url = got.url;
        setFilm(got);
      })
      .catch((e) => !gone && setRefusal(e.message))
      .finally(() => !gone && setLoading(false));
    return () => {
      gone = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [plan?.plan_file_id]);

  if (!plan?.plan_file_id) {
    return <p className="hint">{t('ui.noPlanFilmYet')}</p>;
  }

  return (
    <div className="film">
      {loading && <p className="hint">{t('ui.fetchingPlan')}</p>}

      {film?.type?.startsWith('video/') && (
        // Controls and nothing else: no autoplay, because this is played
        // deliberately in front of a patient, not when a page happens to open.
        <video src={film.url} controls preload="metadata" style={{ width: '100%', borderRadius: 8 }}>
          {t('ui.videoNotSupported')}
        </video>
      )}

      {film && !film.type?.startsWith('video/') && (
        <p className="hint">{t('ui.planIsAModel')}</p>
      )}

      <div className="row mt">
        <button
          type="button"
          className="plain"
          onClick={() => downloadFile(`/files/${plan.plan_file_id}/content`, `${plan.case_ref ?? 'plan'}.file`)}
        >
          {t('ui.downloadPlan')}
        </button>
      </div>

      <Refusal>{refusal}</Refusal>
    </div>
  );
}

function OnePlan({ plan, me, mayWork, onChanged, onClose }) {
  const [p, setP] = useState(plan);
  const [refusal, setRefusal] = useState(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [showIpr, setShowIpr] = useState(false);
  const [leadNote, setLeadNote] = useState('');

  useEffect(() => { setP(plan); setEditing(false); }, [plan?._id]);

  const short = needed(p);
  const working = p?.state === 'draft';
  const sealed = p?.state === 'approved';

  const act = async (fn, message) => {
    setBusy(true);
    setRefusal(null);
    try {
      const out = await fn();
      if (out && out._id) setP(out);
      onChanged(message);
      return true;
    } catch (err) {
      setRefusal(err.message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="panel mt">
      <div className="panelhead">
        <div>
          <h2>{t('ui.caseWord')} {p?.case_ref ?? '—'}</h2>
          <p className="sub">
            {t('ui.version')} {p?.version ?? 1} · {t(`state.${p?.state}`)}
            {p?.state_changed_at ? ` · ${formatDate(p.state_changed_at)}` : ''}
          </p>
        </div>
        <button type="button" className="plain small" onClick={onClose}>{t('ui.close')}</button>
      </div>

      <Refusal>{refusal}</Refusal>

      {sealed && <p className="hint">{t('ui.approvedNeverEdited')}</p>}

      {/* Why it came back.
          The treating dentist types what should change when she sends a plan
          back, the lifecycle stores it on the plan as `state_reason`, and
          until 07-12-2026 no screen showed it: the planner saw a plan that
          had quietly become a draft again and had to go and ask. Found by
          walking the two of them as a pair — she sent one back and the
          reason reached nobody. It is the whole content of the handover, so
          it goes at the top, not in the history. */}
      {p?.state === 'draft' && p?.state_reason && (
        <div className="step mt">
          <h3>{t('ui.sentBackBy')}</h3>
          <p>{p.state_reason}</p>
          {p.state_changed_at && (
            <p className="hint">{formatDate(p.state_changed_at)}</p>
          )}
        </div>
      )}

      {/* 1 · the records and the setup */}
      {editing
        ? (
          <EditPlan
            plan={p}
            busy={busy}
            onSave={(body) => act(
              () => post(`/plans/${p._id}`, body),
              t('ui.planSaved'),
            ).then((ok) => { if (ok) setEditing(false); })}
            onCancel={() => setEditing(false)}
          />
        )
        : (
          <>
            <PlanFilm plan={p} />

            <dl className="facts">
              <div>
                <dt>{t('col.setup')}</dt>
                <dd>{p?.plan_file_id ? t('ui.onRecord') : <span className="muted">{t('ui.notYet')}</span>}</dd>
              </div>
              <div><dt>{t('ui.trayCounts')}</dt><dd>{counts(p)}</dd></div>
              <div>
                <dt>{t('col.ipr')}</dt>
                <dd>
                  {p?.ipr_chart
                    ? (
                      <button type="button" className="link" onClick={() => setShowIpr((x) => !x)}>
                        {showIpr ? t('ui.hideIpr') : t('ui.seeIpr')}
                      </button>
                    )
                    : <span className="muted">{t('ui.notYet')}</span>}
                </dd>
              </div>
              <div><dt>{t('col.staging')}</dt><dd>{p?.staging ? t('ui.onRecord') : <span className="muted">{t('ui.notYet')}</span>}</dd></div>
              <div><dt>{t('col.attachments')}</dt><dd>{(p?.attachments ?? []).length || '—'}</dd></div>
            </dl>

            {/* The records planning is waiting for. On the plan, because
                this is where the planner notices something is missing. */}
            <RecordRequests caseId={p?.case_id} me={me} />
            <ClinicalQueries caseId={p?.case_id} planId={p?._id} me={me} />

            {/* The IPR chart itself, rather than the word "on record".
                Gaurav, 07-12-2026: on the treatment plans screen we need to
                see the plan video and the IPR chart for that patient. The
                video was already here; the chart was a status line saying it
                existed, which tells a dentist about to seal a plan nothing
                about what is being cut. */}
            {showIpr && p?.ipr_chart && (
              <div className="step mt">
                <h3>{t('col.ipr')}</h3>
                <IprChart chart={p.ipr_chart} />
              </div>
            )}

            {mayWork && working && (
              <div className="row">
                <button type="button" className="plain" onClick={() => setEditing(true)}>
                  {t('ui.editPlan')}
                </button>

                {/* Taking the film or the chart back off, asked for by
                    Gaurav on 07-12-2026 going through Dr. Kanchan's seat.
                    The ordinary case is the wrong film uploaded or the
                    staging re-rendered, and until now the only way out was a
                    whole new version of the plan — a version number burned
                    on a mistake nobody had seen, and a case history reading
                    as three attempts where there was one.

                    Draft only, which is why these are not drawn at
                    once the plan is with the dentist: the server refuses it there
                    and a control that would be refused is not offered. */}
                {p?.state === 'draft' && p?.plan_file_id && (
                  <button
                    type="button" className="plain" disabled={busy}
                    onClick={() => act(
                      () => post(`/plans/${p._id}/remove`, { what: 'plan_file' }),
                      t('ui.filmRemoved'),
                    )}
                  >
                    {t('ui.removeTheFilm')}
                  </button>
                )}
                {p?.state === 'draft' && p?.ipr_chart && (
                  <button
                    type="button" className="plain" disabled={busy}
                    onClick={() => act(
                      () => post(`/plans/${p._id}/remove`, { what: 'ipr_chart' }),
                      t('ui.iprRemoved'),
                    )}
                  >
                    {t('ui.removeTheIpr')}
                  </button>
                )}
              </div>
            )}
          </>
        )}

      {/* No second review.
          It was taken out of the lifecycle on 05-12-2026 — Namrata
          Dholabhai: nobody gives a second review on a plan, the planning
          team's own orthodontists produce it and no one else looks before
          the treating dentist does. The spine lost the state that day and
          this screen kept the step: a heading, an explanation, and a button
          that posted a move to a state the lifecycle no longer had.

          So the planner's own next step, the one that reads as the obvious
          thing to press on a fresh draft, was refused every time — found on
          07-12-2026 reading this file for an unrelated reason, which is the
          only way it would ever have been found, because the refusal looks
          exactly like the portal doing nothing. Removed rather than
          relabelled: the step does not exist, and the planner's move out of
          a draft is sending it for approval, below. */}

      {/* 3 · with the treating dentist */}
      <div className="step mt">
        <h3>{t('ui.stepApproval')}</h3>
        {short.length > 0 && !sealed && (
          <p className="hint">
            {t('ui.cannotSendWithout')} {short.map((k) => t(k)).join(', ')}.
          </p>
        )}
        {p?.state === 'waiting_approval' && <p className="hint">{t('ui.withDentistNow')}</p>}
        {p?.state === 'with_lead' && <p className="hint">{t('ui.withLeadNow')}</p>}
        {p?.state === 'not_chosen' && (
          <p className="hint">
            {t('ui.notChosenNow')}
            {p?.state_reason ? ` · ${p.state_reason}` : ''}
          </p>
        )}
        {sealed && (
          <p className="hint">
            {t('ui.approvedOn')} {p?.approved_at ? formatDate(p.approved_at) : '—'}
            {p?.approval_id ? ` · ${t('ui.sealed')}` : ''}
          </p>
        )}
        {mayWork && working && (
          <div className="row">
            <button
              type="button"
              disabled={busy || short.length > 0}
              onClick={() => act(
                () => post(`/plans/${p._id}/state`, { to: 'waiting_approval' }),
                t('ui.sentForApproval'),
              ).then((ok) => { if (ok) onClose(); })}
            >
              {t('ui.sendForApproval')}
            </button>
            {/* The lead review, optional on Gaurav's instruction of
                07-12-2026. A planner who wants a second pair of eyes has
                somewhere to send it; a planner who does not is not made to
                wait for one. Both buttons want the same things on the plan,
                so they are disabled together and for the same stated
                reason — a plan too thin for the dentist is too thin for the
                lead to judge either. */}
            <button
              type="button"
              className="ghost"
              disabled={busy || short.length > 0}
              onClick={() => act(
                () => post(`/plans/${p._id}/state`, { to: 'with_lead' }),
                t('ui.sentToLead'),
              ).then((ok) => { if (ok) onClose(); })}
            >
              {t('ui.sendToLead')}
            </button>
          </div>
        )}
        {/* The lead's own two moves, on the same panel the planner built it
            on. A separate review screen would show the lead a plan stripped
            of the record it belongs to, which is the one thing a reviewer
            needs. */}
        {mayWork && p?.state === 'with_lead' && me?.role === 'planning_lead' && (
          <>
            <Field label={t('ui.whatToChange')} htmlFor={`lead-note-${p._id}`}>
              <input
                id={`lead-note-${p._id}`}
                value={leadNote}
                onChange={(e) => setLeadNote(e.target.value)}
              />
            </Field>
            <div className="row">
              <button
                type="button"
                disabled={busy}
                onClick={() => act(
                  () => post(`/plans/${p._id}/state`, { to: 'waiting_approval' }),
                  t('ui.sentForApproval'),
                ).then((ok) => { if (ok) onClose(); })}
              >
                {t('ui.passToDentist')}
              </button>
              {/* A reason is what the server asks for, so the button says so
                  and stays disabled until there is one, rather than being
                  pressed and refused. */}
              <button
                type="button"
                className="plain"
                disabled={busy || leadNote.trim().length < 5}
                title={leadNote.trim().length < 5 ? t('ui.leadReasonNeeded') : undefined}
                onClick={() => act(
                  () => post(`/plans/${p._id}/state`, {
                    to: 'draft', reason: leadNote.trim(),
                  }),
                  t('ui.sentBack'),
                )}
              >
                {t('ui.sendBackToPlanner')}
              </button>
            </div>
            {leadNote.trim().length < 5 && (
              <p className="hint">{t('ui.leadReasonNeeded')}</p>
            )}
          </>
        )}
      </div>

      {/* 4 · set generation, once the dentist has sealed it */}
      <SetGeneration plan={p} me={me} onChanged={onChanged} />
    </div>
  );
}

/**
 * Set generation: the approved plan turned into printable stage files, and
 * handed to the floor.
 *
 * Gaurav, 07-12-2026, laying out the step that was missing between an
 * approval and the factory: "once the plan is approved... then it will be
 * sent for set generation. In set generation they will be preparing the sets
 * as per the plan, that is the number of upper arches and the lower arches
 * required for that particular treatment, and we will upload that as a
 * folder or a zip file... then send for printing, and the production team
 * will get the notification. And after receiving file from the production,
 * they should mention that they have received the file."
 *
 * It lives on the plan rather than on a page of its own, because every
 * number it needs is on the plan and a planner who has to leave the record
 * to do the next step loses the thread of it — the same reasoning that keeps
 * the thirteen designed planning pages as one panel.
 *
 * The last state is the one worth having. "Sent for printing" and "the floor
 * has the files" are different facts, and the gap between them is where a
 * case used to go quiet: the planner believed it was with production,
 * production had not looked, and neither of them was wrong.
 */
function SetGeneration({ plan, me, onChanged }) {
  const [rows, setRows] = useState(null);
  const [files, setFiles] = useState(null);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState(null);
  const [note, setNote] = useState('');

  const role = me?.me?.role;
  const mayGenerate = ['planner', 'planning_lead', 'admin', 'super_admin'].includes(role);
  const mayReceive = ['production_head', 'factory_head', 'admin', 'super_admin'].includes(role);

  const planId = plan?._id ? String(plan._id) : null;

  const load = async () => {
    if (!planId) return;
    try {
      const [gens, got] = await Promise.all([
        get(`/set-generations?plan_id=${encodeURIComponent(planId)}`),
        get(`/files?plan_id=${encodeURIComponent(planId)}&kind=set_files&limit=50`),
      ]);
      setRows(gens.rows ?? []);
      setFiles(got.rows ?? []);
    } catch { setRows([]); setFiles([]); }
  };
  useEffect(() => { load(); }, [planId]);

  // Only on a sealed plan. Generating sets from a plan the dentist has not
  // approved is the one thing the whole approval exists to prevent, and the
  // server refuses it — so the panel is not drawn rather than drawn and
  // refused.
  if (plan?.state !== 'approved') return null;
  if (!rows) return null;

  const live = rows.find((g) => g.state === 'generating' || g.state === 'sent_for_printing');
  const done = rows.filter((g) => g.state === 'received');

  async function run(fn, word) {
    setBusy(true);
    setRefusal(null);
    try {
      await fn();
      await load();
      onChanged?.(word);
    } catch (e) { setRefusal(e.message); } finally { setBusy(false); }
  }

  const sendZip = async (file) => {
    setBusy(true);
    setRefusal(null);
    try {
      await uploadFile(`/files?kind=set_files&of=${encodeURIComponent(planId)}`, file);
      await load();
    } catch (e) { setRefusal(e.message); } finally { setBusy(false); }
  };

  return (
    <div className="step mt">
      <h3>{t('ui.setGeneration')}</h3>
      <p className="hint">{t('ui.setGenerationHint')}</p>
      <Refusal>{refusal}</Refusal>

      {!live && mayGenerate && (
        <div className="row">
          <button
            type="button" disabled={busy}
            onClick={() => run(
              () => post('/set-generations', { plan_id: planId, note: note.trim() || null }),
              t('ui.setGeneration'),
            )}
          >
            {t('ui.openSetGeneration')}
          </button>
        </div>
      )}

      {live && (
        <>
          <dl className="facts">
            <div><dt>{t('col.ref')}</dt><dd className="ref">{live.ref}</dd></div>
            <div><dt>{t('col.state')}</dt><dd>{state(live.state)}</dd></div>
            <div>
              <dt>{t('ui.trayCounts')}</dt>
              <dd>{`${live.upper_count ?? '—'} upper · ${live.lower_count ?? '—'} lower`}</dd>
            </div>
          </dl>
          {live.note && <p className="hint">{live.note}</p>}

          <h4>{t('ui.theGeneratedSets')}</h4>
          {(files ?? []).length === 0
            ? <p className="hint">{t('ui.nothingHereYet')}</p>
            : (
              <ul className="plain">
                {(files ?? []).map((f) => (
                  <li key={f._id}>
                    {f.filename}
                    {' · '}
                    {Math.max(1, Math.round(f.size_bytes / 1024))} KB
                    {' · '}
                    <button
                      type="button" className="link"
                      onClick={() => downloadFile(`/files/${f._id}/content`, f.filename)
                        .catch((e) => setRefusal(e.message))}
                    >
                      {t('ui.download')}
                    </button>
                  </li>
                ))}
              </ul>
            )}

          {/* A folder is not something a browser can upload, so it is a zip,
              and the hint says so before anybody tries to drag a folder in. */}
          {mayGenerate && live.state === 'generating' && (
            <Field label={t('ui.kindSetFiles')} htmlFor="sg-file" hint={t('ui.zipAFolderFirst')}>
              <input
                id="sg-file" type="file" disabled={busy}
                accept=".zip,application/zip,application/x-zip-compressed"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) sendZip(f); e.target.value = ''; }}
              />
            </Field>
          )}

          <div className="row">
            {mayGenerate && live.state === 'generating' && (
              <button
                type="button"
                // The server refuses it with no files, so the control says
                // why rather than being left to be pressed.
                disabled={busy || (files ?? []).length === 0}
                onClick={() => run(
                  () => post(`/set-generations/${live.ref}/state`, { to: 'sent_for_printing' }),
                  t('ui.sentForPrinting'),
                )}
              >
                {t('ui.sendForPrinting')}
              </button>
            )}
            {mayReceive && live.state === 'sent_for_printing' && (
              <button
                type="button" disabled={busy}
                onClick={() => run(
                  () => post(`/set-generations/${live.ref}/state`, { to: 'received' }),
                  t('ui.filesReceived'),
                )}
              >
                {t('ui.weHaveTheFiles')}
              </button>
            )}
          </div>
          {(files ?? []).length === 0 && mayGenerate && live.state === 'generating' && (
            <p className="hint">{t('ui.uploadBeforeSending')}</p>
          )}
        </>
      )}

      {done.map((g) => (
        <p key={g._id} className="hint">
          {g.ref}
          {' · '}
          {state(g.state)}
          {g.state_changed_at ? ` · ${formatDate(g.state_changed_at)}` : ''}
        </p>
      ))}
    </div>
  );
}

/** The setup, the chart, the staging and the counts. */
function EditPlan({ plan, busy, onSave, onCancel }) {
  const [form, setForm] = useState({

    upper_count: plan?.upper_count ?? '',
    lower_count: plan?.lower_count ?? '',
    ipr: plan?.ipr_chart ? JSON.stringify(plan.ipr_chart) : '',
    staging: plan?.staging ? JSON.stringify(plan.staging) : '',
  });
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const asJson = (text) => {
    const s = text.trim();
    if (!s) return null;
    try { return JSON.parse(s); } catch { return s; }
  };

  return (
    <form
      className="mt"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({

          upper_count: form.upper_count === '' ? null : Number(form.upper_count),
          lower_count: form.lower_count === '' ? null : Number(form.lower_count),
          ipr_chart: asJson(form.ipr),
          staging: asJson(form.staging),
        });
      }}
    >
      <div className="formrow">
        <Field label={t('col.upper')} htmlFor="pl-upper">
          <input id="pl-upper" type="number" min="0" max="120" value={form.upper_count} onChange={set('upper_count')} />
        </Field>
        <Field label={t('col.lower')} htmlFor="pl-lower">
          <input id="pl-lower" type="number" min="0" max="120" value={form.lower_count} onChange={set('lower_count')} />
        </Field>
      </div>
      <p className="hint">{t('ui.traysAreApproved')}</p>

      <Field label={t('col.ipr')} htmlFor="pl-ipr" hint={t('ui.iprHint')}>
        <textarea id="pl-ipr" rows={3} value={form.ipr} onChange={set('ipr')} />
      </Field>

      <Field label={t('col.staging')} htmlFor="pl-staging" hint={t('ui.stagingHint')}>
        <textarea id="pl-staging" rows={3} value={form.staging} onChange={set('staging')} />
      </Field>

      <div className="row mt">
        <button type="submit" disabled={busy}>{busy ? t('ui.saving') : t('ui.save')}</button>
        <button type="button" className="plain" onClick={onCancel}>{t('ui.cancel')}</button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// M12 · Medicolegal approval — the treating dentist's screen
//
// The seal moved here from our in-house orthodontist on 03-12-2026. They can
// still read this queue, because clinical support is their job; what they
// can no longer do is sign.
// ---------------------------------------------------------------------------

export function Approval({ me }) {
  // The waiting queue is the table that grows, so it is the one that browses:
  // searchable by case reference and sortable by how long a plan has been
  // waiting, which is the column this screen exists to make uncomfortable.
  // The approval log below it is a register and stays as it is.
  const browse = useBrowse('/plans', {
    filters: { state: 'waiting_approval' }, sort: 'state_changed_at', dir: 'asc',
  });
  const { rows, refusal, reload } = browse;
  const approved = useRows('/plans?state=approved&limit=50');
  const [open, setOpen] = useState(null);
  const [note, setNote] = useState(null);

  // Super Admin is not on this list and never was: seniority does not buy
  // the medicolegal approval.
  const mayApprove = me?.me?.role === 'dentist';

  // Gaurav, 07-12-2026: a planner sends several plans and the dentist picks
  // the best one. So a case with more than one plan waiting is a choice, and
  // the dentist has to be told that before they press — approving one sets
  // the others aside, and a dentist who did not know that would believe the
  // other two were still coming. Counted off the rows that are here rather
  // than kept on the case, where it could drift.
  const perCase = {};
  for (const p of rows ?? []) {
    const k = p.case_ref ?? p.case_id ?? '?';
    perCase[k] = (perCase[k] ?? 0) + 1;
  }
  const optionsOn = (p) => perCase[p?.case_ref ?? p?.case_id ?? '?'] ?? 1;

  return (
    <>
      <h1>{t('module.M12')}</h1>
      <p className="sub">{t('ui.approvalExplained')}</p>

      <Refusal>{refusal}</Refusal>
      <Done>{note}</Done>

      {!mayApprove && <p className="hint">{t('ui.onlyDentistApproves')}</p>}

      <h2 className="mt">{t('ui.waitingForApproval')}</h2>

      <Search
        value={browse.q}
        onChange={browse.setQ}
        onClear={browse.clear}
        forgave={browse.forgave}
        hint={t('ui.searchPlansOn')}
      />

      <Table
        browse={browse}
        head={[
          { label: 'Case', key: 'case_ref' },
          // Gaurav, 07-12-2026: "there is only case number, and we have no
          // clue which patient that case is supposed to be."
          { label: 'Patient' }, { label: 'Version', num: true, key: 'version' },
          { label: 'Trays' }, { label: 'Setup' },
          { label: 'Waiting since', key: 'state_changed_at' }, { label: 'Action' },
        ]}
      >
        {rows?.map((p) => (
          <tr key={p._id}>
            <td className="ref">{p.case_ref ?? '—'}</td>
            <td><Parent of={p.patient} /></td>
            <td className="num">{p.version ?? 1}</td>
            <td className="num">{counts(p)}</td>
            <td>
              {p.plan_file_id ? t('ui.onRecord') : <span className="muted">{t('ui.notYet')}</span>}
              {optionsOn(p) > 1 && (
                <span className="muted"> · {t('ui.oneOfSeveral')}</span>
              )}
            </td>
            <td>{p.state_changed_at ? formatDate(p.state_changed_at) : '—'}</td>
            <td>
              <button
                type="button"
                className="plain small"
                onClick={() => setOpen(open === p._id ? null : p._id)}
              >
                {open === p._id ? t('ui.close') : t('ui.open')}
              </button>
            </td>
          </tr>
        ))}
      </Table>

      {rows && rows.length === 0 && !refusal && (
        <div className="empty">{t('ui.nothingWaiting')}</div>
      )}

      {open && (
        <Opened what={open}>
          <ApprovePlan
            plan={rows.find((p) => p._id === open)}
            options={optionsOn(rows.find((p) => p._id === open))}
            mayApprove={mayApprove}
            onChanged={(message) => { setNote(message); setOpen(null); reload(); approved.reload(); }}
            onClose={() => setOpen(null)}
          />
        </Opened>
      )}

      {/* The approval log: what has been sealed, and whether the plan still
          matches what was sealed. A plan that no longer matches is the one
          thing this screen exists to make visible. */}
      <h2 className="mt">{t('ui.approvalLog')}</h2>
      {/* Six cells per row, so six headings. The Patient column was added on
          07-12-2026 — "there is only case number, and we have no clue which
          patient that case is supposed to be" — and the waiting queue above
          got its heading while this table did not. Every column after Case
          has been sitting under the wrong heading ever since: the patient
          under Version, the version under Trays, the trays under Approved,
          the date under Record, and the seal under nothing at all.

          Which is exactly how a medicolegal log comes to read as though it
          says only "Sealed" and nothing about what was approved. Nothing
          threw, so no walk could see it. */}
      <Table head={[
        { label: 'Case' }, { label: 'Patient' }, { label: 'Version', num: true },
        { label: 'Trays', num: true }, { label: 'Approved' }, { label: 'Record' },
      ]}>
        {approved.rows?.map((p) => (
          <tr key={p._id}>
            <td className="ref">{p.case_ref ?? '—'}</td>
            <td><Parent of={p.patient} /></td>
            <td className="num">{p.version ?? 1}</td>
            <td className="num">{counts(p)}</td>
            <td>{p.approved_at ? formatDate(p.approved_at) : '—'}</td>
            <td>
              {p.approval_id
                ? <span className="state">{t('ui.sealed')}</span>
                : <b style={{ color: 'var(--red)' }}>{t('ui.noSealedApproval')}</b>}
            </td>
          </tr>
        ))}
      </Table>
      {approved.rows && approved.rows.length === 0 && (
        <div className="empty">{t('ui.nothingApprovedYet')}</div>
      )}
    </>
  );
}

/**
 * Approving, or sending it back.
 *
 * The password is re-entered at the moment of sealing. This screen never
 * sees it: the field is a confirmation that the person typed it, and what
 * goes to the server is that confirmation, never the password itself. The
 * register row is written before the plan moves, so a failed write leaves
 * no approved plan rather than an approved plan with no evidence.
 */
function ApprovePlan({ plan, options = 1, mayApprove, onChanged, onClose }) {
  const [registration, setRegistration] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [note, setNote] = useState('');
  const [refusal, setRefusal] = useState(null);
  const [busy, setBusy] = useState(false);

  const act = async (fn, message) => {
    setBusy(true);
    setRefusal(null);
    try {
      await fn();
      onChanged(message);
    } catch (err) {
      setRefusal(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="panel mt">
      <div className="panelhead">
        <div>
          <h2>{t('ui.caseWord')} {plan?.case_ref ?? '—'}</h2>
          <p className="sub">
            {plan?.patient?.name ?? plan?.patient?.ref ?? t('ui.notYet')}
            {' · '}{t('ui.version')} {plan?.version ?? 1}
          </p>
        </div>
        <button type="button" className="plain small" onClick={onClose}>{t('ui.close')}</button>
      </div>

      <Refusal>{refusal}</Refusal>

      {/* What is actually being sealed, where the dentist can look at it.
          Gaurav, 07-12-2026: "there are no photographs, no references. There
          is simply an approval, and there is no way to check that approval
          against what kind of cases or records."
          He is right, and it is the sharpest version of the problem in this
          portal: the medicolegal seal is the dentist's in law, and they were
          being asked to put their name to a case reference and two numbers.
          The plan they are approving, the records it was built from and the
          enamel it proposes to cut are all here now, above the signing. */}
      <PlanFilm plan={plan} />

      {plan?.ipr_chart && (
        <div className="step mt">
          <h3>{t('col.ipr')}</h3>
          <IprChart chart={plan.ipr_chart} />
        </div>
      )}

      <PlanRecords caseId={plan?.case_id} />

      {/* Exactly what the approval will cover. Nothing else from the plan is
          sealed, so this list is the approval. */}
      <h3 className="mt">{t('ui.whatIsApproved')}</h3>
      <dl className="facts">
        <div>
          <dt>{t('col.setup')}</dt>
          <dd>{plan?.plan_file_id ? t('ui.onRecord') : '—'}</dd>
        </div>
        <div><dt>{t('col.upper')}</dt><dd>{plan?.upper_count ?? '—'}</dd></div>
        <div><dt>{t('col.lower')}</dt><dd>{plan?.lower_count ?? '—'}</dd></div>
        <div><dt>{t('col.ipr')}</dt><dd>{plan?.ipr_chart ? t('ui.onRecord') : '—'}</dd></div>
        <div><dt>{t('col.staging')}</dt><dd>{plan?.staging ? t('ui.onRecord') : '—'}</dd></div>
      </dl>

      {mayApprove && (
        <>
          <div className="step mt">
            <h3>{t('ui.sealThis')}</h3>
            <p className="hint">{t('ui.sealExplained')}</p>
            {/* Said where the button is, not only in the list above:
                a dentist who scrolled straight to the seal would
                otherwise set two plans aside without being told. */}
            {options > 1 && (
              <p className="hint">{t('ui.approvingSetsOthersAside')}</p>
            )}

            <Field label={t('col.registration')} htmlFor="ap-reg" hint={t('ui.registrationHint')}>
              <input id="ap-reg" value={registration} onChange={(e) => setRegistration(e.target.value)} />
            </Field>

            <div className="field check">
              <label htmlFor="ap-confirm">
                <input
                  id="ap-confirm"
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                />
                {' '}{t('ui.iReenteredMyPassword')}
              </label>
            </div>

            <div className="row">
              <button
                type="button"
                disabled={busy || !confirmed}
                onClick={() => act(
                  () => post(`/plans/${plan._id}/approve`, {
                    password_reentered: true,
                    approver_registration: registration.trim() || null,
                  }),
                  t('ui.approvedAndSealed'),
                )}
              >
                {t('ui.approveAndSeal')}
              </button>
            </div>
          </div>

          <div className="step mt">
            <h3>{t('ui.sendItBack')}</h3>
            <p className="hint">{t('ui.sendBackExplained')}</p>
            <Field label={t('ui.whatToChange')} htmlFor="ap-note">
              <input id="ap-note" value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
            <div className="row">
              <button
                type="button"
                className="plain"
                disabled={busy || note.trim().length < 5}
                onClick={() => act(
                  () => post(`/plans/${plan._id}/state`, {
                    to: 'draft', reason: note.trim(),
                  }),
                  t('ui.sentBack'),
                )}
              >
                {t('ui.sendBackToPlanner')}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
