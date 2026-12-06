// Quality: judging a set, the non-conformance that follows a bad one, and
// the instructions the floor is allowed to work from.
//
// Three screens that exist for the same reason: when something goes wrong,
// somebody has to be able to say what was made, what was wrong with it, what
// was done about it, and which instruction the people on the floor were
// following at the time. Each of those is a register row, and a register row
// is only worth having if it was written at the moment it describes.
//
// One rule runs through all three. Judging a set is the Quality Check's own
// authority and nobody else's — not the production head, not even Super
// Admin, who holds full access to the quality area and still may not judge.
// Full access is not the same thing as the authority to say a tray is fit to
// put in a patient's mouth. The screen says so where the button would be.

import React, { useEffect, useState } from 'react';

import { post } from '../api.js';
import { formatDate } from '../i18n/index.js';
import { t, words } from '../i18n/active.js';
import { canReach, FilterChip, Pager, Search, useBrowse, Done, Field, Opened, Refusal, Table, state, useRows } from '../common.jsx';

/** Only this role may judge a set. The server holds the same list. */
const JUDGE = 'quality';

const RESULTS = [
  { key: 'pass', word: 'ui.passed' },
  { key: 'reject', word: 'ui.rejected' },
  { key: 'rework', word: 'ui.rework' },
];

/** Moves the non-conformance lifecycle allows, by role. */
const NC_MOVES = {
  open: [{ to: 'contained', word: 'ui.contained', roles: ['quality', 'production_head', 'super_admin'] }],
  contained: [{ to: 'cause_found', word: 'ui.causeFound', roles: ['quality', 'production_head', 'super_admin'] }],
  cause_found: [{ to: 'action_set', word: 'ui.actionSet', roles: ['production_head', 'super_admin'] }],
  action_set: [{ to: 'checked', word: 'ui.checkedIt', roles: ['quality', 'super_admin'] }],
  checked: [{ to: 'closed', word: 'ui.closeIt', roles: ['quality', 'super_admin'], needsEvidence: true }],
  closed: [],
};

/** References, so no screen shows a database id to a person. */
function useRefs(collection, limit = 200) {
  const { rows, refusal } = useRows(`${collection}?limit=${limit}`);
  return (id) => {
    if (!id || refusal) return null;
    return rows?.find((r) => String(r._id) === String(id))?.ref ?? null;
  };
}

/** The same for a person: a name, or nothing. Never a user id. */
function useNames(me) {
  // Only Access may list the sign-ins. Everybody else gets the owner's id
  // resolved to nothing, which is what the screen already draws.
  const { rows, refusal } = useRows(canReach(me, 'M01') && '/users?limit=200');
  return (id) => {
    if (!id || refusal) return null;
    return rows?.find((r) => String(r._id) === String(id))?.name ?? null;
  };
}

// ---------------------------------------------------------------------------
// M16 · Quality check
// ---------------------------------------------------------------------------

export function QualityCheck({ me }) {
  const browse = useBrowse('/quality', { sort: 'at', dir: 'desc' });
  const { rows, total, refusal, reload } = browse;
  const [judging, setJudging] = useState(false);
  const [note, setNote] = useState(null);
  const batchRef = useRefs('/batches');

  const role = me?.me?.role;
  const mayJudge = role === JUDGE;

  return (
    <>
      <h1>{t('module.M16')}</h1>
      <p className="sub">
        {total} {total === 1 ? t('ui.result') : t('ui.results')} {t('ui.resultsNeverChange')}
      </p>

      <Refusal>{refusal}</Refusal>
      <Done>{note}</Done>

      <Search
        value={browse.q}
        onChange={browse.setQ}
        onClear={browse.clear}
        forgave={browse.forgave}
        hint={t('ui.searchByReference')}
      />

      {!judging && (
        mayJudge ? (
          <div className="row mt">
            <button type="button" onClick={() => { setJudging(true); setNote(null); }}>
              {t('ui.judgeASet')}
            </button>
          </div>
        ) : (
          <p className="hint mt">{t('ui.onlyQualityJudges')}</p>
        )
      )}

      {judging && (
        <JudgeSet
          onDone={(message) => { setJudging(false); setNote(message); reload(); }}
          onCancel={() => setJudging(false)}
        />
      )}

      <div className="mt">
        <Table
          browse={browse}
          head={[
          { label: 'When', key: 'at' }, { label: 'Batch' }, { label: 'Set', key: 'set_ref' },
          { label: 'Result' }, { label: 'Defect' }, { label: 'Judged by' },
        ]}
        >
          {rows?.map((q) => (
            <tr key={q._id}>
              <td>{q.at ? formatDate(q.at) : '—'}</td>
              <td className="ref">{batchRef(q.batch_id) ?? '—'}</td>
              {/* The name a person reads, which is what is marked on the
                  tray. The id behind it means nothing to anybody holding
                  one. */}
              <td>{q.set_ref ?? q.set_id}</td>
              <td>
                {q.result === 'pass'
                  ? <span className="state">{t('ui.passed')}</span>
                  : <b style={{ color: 'var(--red)' }}>{t(RESULTS.find((r) => r.key === q.result)?.word ?? '', words(q.result))}</b>}
              </td>
              <td>{q.defect ?? '—'}</td>
              <td>{q.actor_name ?? '—'}</td>
            </tr>
          ))}
        </Table>
      </div>

      {rows && rows.length === 0 && !refusal && <div className="empty">{t('ui.noResultsYet')}</div>}
    </>
  );
}

/**
 * Judging one set.
 *
 * A reject needs its defect named. "It was wrong" closes nothing and teaches
 * nobody anything, and the corrective action that follows is built out of
 * what the defect actually said. The server refuses a reject without one, so
 * the button is disabled until there is one and the reason is on the screen.
 */
function JudgeSet({ onDone, onCancel }) {
  const batches = useRows('/batches?limit=100');
  const [form, setForm] = useState({ batch_id: '', set_id: '', result: 'pass', defect: '' });
  const [refusal, setRefusal] = useState(null);
  const [busy, setBusy] = useState(false);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  // A batch is judged once it has been through its stations.
  const judgeable = (batches.rows ?? []).filter((b) => ['through_stations', 'held'].includes(b.state));
  const needsDefect = form.result !== 'pass';
  const ready = form.batch_id && form.set_id.trim() && (!needsDefect || form.defect.trim().length > 2);

  return (
    <form
      className="panel mt"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setRefusal(null);
        try {
          await post('/quality', {
            batch_id: String(form.batch_id),
            set_id: form.set_id.trim(),
            result: form.result,
            defect: needsDefect ? form.defect.trim() : null,
          });
          onDone(t('ui.resultRecorded'));
        } catch (err) {
          setRefusal(err.message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>{t('ui.judgeASet')}</h2>
      <p className="sub">{t('ui.judgingExplained')}</p>

      <Refusal>{refusal}</Refusal>

      {judgeable.length === 0 ? (
        <p className="hint">{t('ui.nothingToJudge')}</p>
      ) : (
        <>
          <div className="formrow">
            <Field label={t('col.batch')} htmlFor="q-batch">
              <select id="q-batch" required value={form.batch_id} onChange={set('batch_id')}>
                <option value="">{t('ui.chooseBatch')}</option>
                {judgeable.map((b) => (
                  <option key={b._id} value={String(b._id)}>
                    {b.ref} — {b.station}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t('col.set')} htmlFor="q-set">
              <input id="q-set" required value={form.set_id} onChange={set('set_id')} />
            </Field>
          </div>

          <Field label={t('col.result')} htmlFor="q-result">
            <select id="q-result" value={form.result} onChange={set('result')}>
              {RESULTS.map((r) => <option key={r.key} value={r.key}>{t(r.word)}</option>)}
            </select>
          </Field>

          {needsDefect && (
            <Field
              label={t('col.defect')}
              htmlFor="q-defect"
              hint={t('ui.defectHint')}
            >
              <input
                id="q-defect" required value={form.defect} onChange={set('defect')}
                placeholder={t('ui.defectPlaceholder')}
              />
            </Field>
          )}

          <div className="row">
            <button type="submit" disabled={busy || !ready}>{t('ui.recordTheResult')}</button>
            <button type="button" className="plain" onClick={onCancel}>{t('ui.cancel')}</button>
          </div>
          {!ready && needsDefect && <p className="hint">{t('ui.defectNeeded')}</p>}
        </>
      )}
    </form>
  );
}

// ---------------------------------------------------------------------------
// M17 · Non-conformance
// ---------------------------------------------------------------------------

export function NonConformance({ me }) {
  const browse = useBrowse('/nonconformances', { sort: 'created_at', dir: 'desc' });
  const { rows, total, refusal, reload } = browse;
  const [raising, setRaising] = useState(false);
  const [open, setOpen] = useState(null);
  const [note, setNote] = useState(null);

  const nameOf = useNames(me);

  const role = me?.me?.role;
  const held = me?.menu?.find((m) => m.key === 'M17')?.level ?? 0;
  const mayRaise = held >= 2;

  return (
    <>
      <h1>{t('module.M17')}</h1>
      <p className="sub">
        {total} {total === 1 ? t('ui.nonconformance') : t('ui.nonconformances')} {t('ui.ncExplained')}
      </p>

      <Refusal>{refusal}</Refusal>
      <Done>{note}</Done>

      <Search
        value={browse.q}
        onChange={browse.setQ}
        onClear={browse.clear}
        forgave={browse.forgave}
        hint={t('ui.searchNcOn')}
      />

      {mayRaise && !raising && (
        <div className="row mt">
          <button type="button" onClick={() => { setRaising(true); setNote(null); }}>
            {t('ui.raiseNc')}
          </button>
        </div>
      )}

      {raising && (
        <RaiseNc
          onDone={(message) => { setRaising(false); setNote(message); reload(); }}
          onCancel={() => setRaising(false)}
        />
      )}

      <div className="mt">
        <Table
          browse={browse}
          head={[
          { label: 'Reference', key: 'ref' }, { label: 'What happened' }, { label: 'Owner' },
          { label: 'Due', key: 'due_date' }, { label: 'State', key: 'state' }, { label: 'Action' },
        ]}
        >
          {rows?.map((n) => (
            <tr key={n._id}>
              <td className="ref">{n.ref}</td>
              <td>{n.what_happened}</td>
              <td>{n.owner_name ?? nameOf(n.owner_id) ?? '—'}</td>
              <td>{n.due_date ? formatDate(n.due_date) : '—'}</td>
              <td>{state(n.state)}</td>
              <td>
                <button
                  type="button"
                  className="plain small"
                  onClick={() => setOpen(open === n._id ? null : n._id)}
                >
                  {open === n._id ? t('ui.close') : t('ui.open')}
                </button>
              </td>
            </tr>
          ))}
        </Table>
      </div>

      {rows && rows.length === 0 && !refusal && <div className="empty">{t('ui.noNcYet')}</div>}

      {open && (
        <Opened what={open}>
          <OneNc
            nc={rows.find((n) => n._id === open)}
            role={role}
            onChanged={(message) => { setNote(message); reload(); }}
            onClose={() => setOpen(null)}
          />
        </Opened>
      )}
    </>
  );
}

/** Raising one. What happened has to be said in a sentence, not a word. */
function RaiseNc({ onDone, onCancel }) {
  const batches = useRows('/batches?limit=100');
  const [form, setForm] = useState({ what_happened: '', batch_id: '', due_date: '' });
  const [refusal, setRefusal] = useState(null);
  const [busy, setBusy] = useState(false);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const ready = form.what_happened.trim().length >= 10;

  return (
    <form
      className="panel mt"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setRefusal(null);
        try {
          const out = await post('/nonconformances', {
            what_happened: form.what_happened.trim(),
            batch_id: form.batch_id ? String(form.batch_id) : null,
            due_date: form.due_date || null,
          });
          onDone(`${out.ref ?? ''} ${t('ui.ncRaised')}`.trim());
        } catch (err) {
          setRefusal(err.message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>{t('ui.raiseNc')}</h2>
      <p className="sub">{t('ui.raiseNcExplained')}</p>

      <Refusal>{refusal}</Refusal>

      <Field label={t('col.what_happened')} htmlFor="n-what" hint={t('ui.whatHappenedHint')}>
        <textarea
          id="n-what" rows={3} required
          value={form.what_happened} onChange={set('what_happened')}
        />
      </Field>

      <div className="formrow">
        <Field label={t('col.batch')} htmlFor="n-batch">
          <select id="n-batch" value={form.batch_id} onChange={set('batch_id')}>
            <option value="">{t('ui.noBatch')}</option>
            {(batches.rows ?? []).map((b) => (
              <option key={b._id} value={String(b._id)}>{b.ref} — {b.station}</option>
            ))}
          </select>
        </Field>
        <Field label={t('col.due')} htmlFor="n-due">
          <input id="n-due" type="date" value={form.due_date} onChange={set('due_date')} />
        </Field>
      </div>

      <div className="row">
        <button type="submit" disabled={busy || !ready}>{t('ui.raiseIt')}</button>
        <button type="button" className="plain" onClick={onCancel}>{t('ui.cancel')}</button>
      </div>
      {!ready && <p className="hint">{t('ui.whatHappenedNeeded')}</p>}
    </form>
  );
}

/**
 * One non-conformance, through its five steps.
 *
 * Containment, cause, action and the evidence that the action worked. The
 * closing move needs evidence on the record — the server refuses without it,
 * so the button says so rather than waiting to be pressed.
 */
function OneNc({ nc, role, onChanged, onClose }) {
  const [n, setN] = useState(nc);
  const [refusal, setRefusal] = useState(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ containment: '', cause: '', action: '', evidence: '' });

  useEffect(() => {
    setN(nc);
    setForm({
      containment: nc?.containment ?? '',
      cause: nc?.cause ?? '',
      action: nc?.action ?? '',
      evidence: (nc?.evidence ?? []).join(', '),
    });
  }, [nc?._id]);

  const moves = (NC_MOVES[n?.state] ?? []).filter((m) => m.roles.includes(role));
  const hasEvidence = (n?.evidence ?? []).length > 0;
  const mayWrite = n?.state !== 'closed'
    && ['quality', 'production_head', 'super_admin'].includes(role);

  const act = async (fn, message) => {
    setBusy(true);
    setRefusal(null);
    try {
      const out = await fn();
      if (out && out._id) setN(out);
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
          <h2>{n?.ref}</h2>
          <p className="sub">{t(`state.${n?.state}`)}</p>
        </div>
        <button type="button" className="plain small" onClick={onClose}>{t('ui.close')}</button>
      </div>

      <Refusal>{refusal}</Refusal>

      <dl className="facts">
        <div><dt>{t('col.what_happened')}</dt><dd>{n?.what_happened}</dd></div>
        <div><dt>{t('col.due')}</dt><dd>{n?.due_date ? formatDate(n.due_date) : '—'}</dd></div>
      </dl>

      {mayWrite && (
        <div className="step mt">
          <h3>{t('ui.theInvestigation')}</h3>
          <Field label={t('col.containment')} htmlFor="n-contain" hint={t('ui.containmentHint')}>
            <textarea
              id="n-contain" rows={2} value={form.containment}
              onChange={(e) => setForm({ ...form, containment: e.target.value })}
            />
          </Field>
          <Field label={t('col.cause')} htmlFor="n-cause">
            <textarea
              id="n-cause" rows={2} value={form.cause}
              onChange={(e) => setForm({ ...form, cause: e.target.value })}
            />
          </Field>
          <Field label={t('col.action')} htmlFor="n-action">
            <textarea
              id="n-action" rows={2} value={form.action}
              onChange={(e) => setForm({ ...form, action: e.target.value })}
            />
          </Field>
          <Field label={t('col.evidence')} htmlFor="n-evidence" hint={t('ui.evidenceHint')}>
            <input
              id="n-evidence" value={form.evidence}
              onChange={(e) => setForm({ ...form, evidence: e.target.value })}
            />
          </Field>
          <div className="row">
            <button
              type="button"
              disabled={busy}
              onClick={() => act(
                () => post(`/nonconformances/${n.ref}`, {
                  containment: form.containment.trim() || null,
                  cause: form.cause.trim() || null,
                  action: form.action.trim() || null,
                  evidence: form.evidence.trim()
                    ? form.evidence.split(',').map((s) => s.trim()).filter(Boolean)
                    : [],
                }),
                t('ui.ncSaved'),
              )}
            >
              {t('ui.save')}
            </button>
          </div>
        </div>
      )}

      <div className="step mt">
        <h3>{t('ui.whatNext')}</h3>
        {moves.length === 0 && <p className="hint">{t('ui.waitingOnSomebodyElse')}</p>}
        <div className="row">
          {moves.map((m) => {
            const blocked = m.needsEvidence && !hasEvidence;
            return (
              <button
                key={m.to}
                type="button"
                disabled={busy || blocked}
                onClick={() => act(
                  () => post(`/nonconformances/${n.ref}/state`, { to: m.to }),
                  t('ui.ncMoved'),
                )}
              >
                {t(m.word)}
              </button>
            );
          })}
        </div>
        {moves.some((m) => m.needsEvidence) && !hasEvidence && (
          <p className="hint">{t('ui.noEvidenceYet')}</p>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// M25 · Controlled documents
// ---------------------------------------------------------------------------

export function Documents({ me }) {
  const browse = useBrowse('/documents', { sort: 'number', dir: 'asc' });
  const { rows, total, refusal, reload } = browse;
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState(null);
  const [busy, setBusy] = useState(false);
  const [denied, setDenied] = useState(null);

  const role = me?.me?.role;
  const mayIssue = ['quality', 'super_admin'].includes(role);
  const held = me?.menu?.find((m) => m.key === 'M25')?.level ?? 0;
  const mayAdd = held >= 2;

  const issue = async (doc) => {
    setBusy(true);
    setDenied(null);
    setNote(null);
    try {
      await post(`/documents/${doc.number}/${doc.version}/issue`, { station: doc.station ?? null });
      setNote(t('ui.documentIssued'));
      reload();
    } catch (err) {
      setDenied(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <h1>{t('module.M25')}</h1>
      <p className="sub">{total} {total === 1 ? t('ui.document') : t('ui.documents')} {t('ui.documentsExplained')}</p>

      <Refusal>{refusal ?? denied}</Refusal>
      <Done>{note}</Done>

      <Search
        value={browse.q}
        onChange={browse.setQ}
        onClear={browse.clear}
        forgave={browse.forgave}
        hint={t('ui.searchDocumentsOn')}
      />

      {mayAdd && !adding && (
        <div className="row mt">
          <button type="button" onClick={() => { setAdding(true); setNote(null); }}>
            {t('ui.addDocument')}
          </button>
        </div>
      )}

      {adding && (
        <AddDocument
          onDone={(message) => { setAdding(false); setNote(message); reload(); }}
          onCancel={() => setAdding(false)}
        />
      )}

      <div className="mt">
        <Table
          browse={browse}
          head={[
          { label: 'Number', key: 'number' }, { label: 'Title', key: 'title' }, { label: 'Version', key: 'version' },
          { label: 'Station' }, { label: 'Review by', key: 'review_date' }, { label: 'State', key: 'state' }, { label: 'Action' },
        ]}
        >
          {rows?.map((d) => (
            <tr key={d._id}>
              <td className="ref">{d.number}</td>
              <td>{d.title}</td>
              <td>{d.version}</td>
              <td>{d.station ?? '—'}</td>
              <td>{d.review_date ? formatDate(d.review_date) : '—'}</td>
              <td>{state(d.state)}</td>
              <td>
                {mayIssue && d.state === 'draft' && (
                  <button
                    type="button" className="plain small" disabled={busy}
                    onClick={() => issue(d)}
                  >
                    {t('ui.issueToFloor')}
                  </button>
                )}
                {d.state === 'live' && <span className="hint">{t('ui.onTheFloor')}</span>}
              </td>
            </tr>
          ))}
        </Table>
      </div>

      {rows && rows.length === 0 && !refusal && <div className="empty">{t('ui.noDocumentsYet')}</div>}
    </>
  );
}

/** A new document, or a new version of one that exists. */
function AddDocument({ onDone, onCancel }) {
  const [form, setForm] = useState({ number: '', title: '', version: '', station: '', review_date: '' });
  const [refusal, setRefusal] = useState(null);
  const [busy, setBusy] = useState(false);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const ready = form.number.trim().length >= 2 && form.title.trim().length >= 3 && form.version.trim();

  return (
    <form
      className="panel mt"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setRefusal(null);
        try {
          await post('/documents', {
            number: form.number.trim(),
            title: form.title.trim(),
            version: form.version.trim(),
            station: form.station.trim() || null,
            review_date: form.review_date || null,
          });
          onDone(t('ui.documentAdded'));
        } catch (err) {
          setRefusal(err.message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>{t('ui.addDocument')}</h2>
      <p className="sub">{t('ui.addDocumentExplained')}</p>

      <Refusal>{refusal}</Refusal>

      <div className="formrow">
        <Field label={t('col.number')} htmlFor="d-number" hint={t('ui.documentNumberHint')}>
          <input id="d-number" required value={form.number} onChange={set('number')} />
        </Field>
        <Field label={t('col.version')} htmlFor="d-version">
          <input id="d-version" required value={form.version} onChange={set('version')} />
        </Field>
      </div>

      <Field label={t('col.title')} htmlFor="d-title">
        <input id="d-title" required value={form.title} onChange={set('title')} />
      </Field>

      <div className="formrow">
        <Field label={t('col.station')} htmlFor="d-station">
          <input id="d-station" value={form.station} onChange={set('station')} />
        </Field>
        <Field label={t('col.review_date')} htmlFor="d-review">
          <input id="d-review" type="date" value={form.review_date} onChange={set('review_date')} />
        </Field>
      </div>

      <div className="row">
        <button type="submit" disabled={busy || !ready}>{t('ui.addIt')}</button>
        <button type="button" className="plain" onClick={onCancel}>{t('ui.cancel')}</button>
      </div>
    </form>
  );
}
