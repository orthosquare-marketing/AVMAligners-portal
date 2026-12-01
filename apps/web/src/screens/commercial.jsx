// The commercial end: enquiries coming in, the territories they are counted
// against, and the tickets that come back afterwards.
//
// A lead is a person who asked about aligners. Three things decide whether
// this screen is useful or a liability:
//
//   - Consent. A lead with no contact consent is not called. The screen says
//     so on the row, because the person who would make the call is the person
//     reading it.
//   - Every call leaves a row. Not a note somebody might write, but an
//     outcome from a fixed list, with its time, which is what makes "we
//     called them four times" a fact rather than a claim.
//   - A lead reaches sales by being accepted by name. Nobody throws a
//     qualified lead over a wall and calls it handed over.

import React, { useState } from 'react';

import { post } from '../api.js';
import { formatDate, formatMoney } from '../i18n/index.js';
import { t, words } from '../i18n/active.js';
import { useRows, Table, Field, Refusal, Done, state } from '../common.jsx';

const OUTCOMES = [
  { key: 'no_answer', word: 'ui.outcome_no_answer' },
  { key: 'call_back', word: 'ui.outcome_call_back' },
  { key: 'interested', word: 'ui.outcome_interested' },
  { key: 'not_interested', word: 'ui.outcome_not_interested' },
  { key: 'wrong_number', word: 'ui.outcome_wrong_number' },
];

/** Moves the lead lifecycle allows, by role. */
const LEAD_MOVES = {
  new: [{ to: 'contacted', word: 'ui.markContacted', roles: ['bizdev', 'super_admin'] }],
  contacted: [{ to: 'qualified', word: 'ui.markQualified', roles: ['bizdev', 'super_admin'], needsCall: true }],
  qualified: [{
    to: 'with_sales', word: 'ui.sendToSales',
    roles: ['bizdev', 'sales_head', 'super_admin'], needsOwner: true,
  }],
  with_sales: [{ to: 'won', word: 'ui.markWon', roles: ['sales_head', 'sales_member', 'super_admin'] }],
  won: [],
  lost: [],
};

const LOSE = {
  to: 'lost', word: 'ui.markLost',
  roles: ['bizdev', 'sales_head', 'sales_member', 'super_admin'], needsReason: true,
};

const TICKET_MOVES = {
  open: [{ to: 'acknowledged', word: 'ui.acknowledge', roles: ['support', 'super_admin'] }],
  reopened: [{ to: 'acknowledged', word: 'ui.acknowledge', roles: ['support', 'super_admin'] }],
  acknowledged: [
    { to: 'with_owner', word: 'ui.withOwner', roles: ['support', 'super_admin'] },
    { to: 'resolved', word: 'ui.resolveIt', roles: ['support', 'super_admin'], needsResolution: true },
  ],
  with_owner: [{ to: 'resolved', word: 'ui.resolveIt', roles: ['support', 'super_admin'], needsResolution: true }],
  resolved: [{ to: 'closed', word: 'ui.closeIt', roles: ['support', 'super_admin'] }],
  closed: [{ to: 'reopened', word: 'ui.reopenIt', roles: ['support', 'partner', 'super_admin'] }],
};

// ---------------------------------------------------------------------------
// M07 · Enquiries and leads
// ---------------------------------------------------------------------------

export function Leads({ me }) {
  const { rows, total, refusal, reload } = useRows('/leads?limit=100');
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState(null);
  const [note, setNote] = useState(null);

  const role = me?.me?.role;
  const held = me?.menu?.find((m) => m.key === 'M07')?.level ?? 0;
  const mayAdd = held >= 2;

  // The ones somebody should be ringing today.
  const due = (rows ?? []).filter((l) => l.next_follow_up
    && new Date(l.next_follow_up) <= new Date()
    && !['won', 'lost'].includes(l.state));

  return (
    <>
      <h1>{t('module.M07')}</h1>
      <p className="sub">
        {total} {total === 1 ? t('ui.lead') : t('ui.leads')} {t('ui.leadsExplained')}
      </p>

      <Refusal>{refusal}</Refusal>
      <Done>{note}</Done>

      {due.length > 0 && (
        <p className="sub"><b>{due.length}</b> {t('ui.dueToCall')}</p>
      )}

      {mayAdd && !adding && (
        <div className="row mt">
          <button type="button" onClick={() => { setAdding(true); setNote(null); }}>
            {t('ui.addLead')}
          </button>
        </div>
      )}

      {adding && (
        <AddLead
          onDone={(message) => { setAdding(false); setNote(message); reload(); }}
          onCancel={() => setAdding(false)}
        />
      )}

      <div className="mt">
        <Table head={[
          { label: 'Name' }, { label: 'City' }, { label: 'Source' },
          { label: 'Calls' }, { label: 'Follow up' }, { label: 'State' }, { label: 'Action' },
        ]}>
          {rows?.map((l) => (
            <tr key={l._id}>
              <td>
                <b>{l.name}</b>
                {!l.contact_consent && (
                  <> · <span style={{ color: 'var(--red)' }}>{t('ui.noConsent')}</span></>
                )}
              </td>
              <td>{l.city ?? '—'}</td>
              <td>{l.source ?? '—'}</td>
              <td className="num">{l.call_outcomes?.length ?? 0}</td>
              <td>{l.next_follow_up ? formatDate(l.next_follow_up) : '—'}</td>
              <td>{state(l.state)}</td>
              <td>
                <button
                  type="button" className="plain small"
                  onClick={() => setOpen(open === l._id ? null : l._id)}
                >
                  {open === l._id ? t('ui.close') : t('ui.open')}
                </button>
              </td>
            </tr>
          ))}
        </Table>
      </div>

      {rows && rows.length === 0 && !refusal && <div className="empty">{t('ui.noLeadsYet')}</div>}

      {open && (
        <OneLead
          lead={rows.find((l) => l._id === open)}
          role={role}
          onChanged={(message) => { setNote(message); reload(); }}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}

/** A new enquiry. Consent is asked here because it decides what may follow. */
function AddLead({ onDone, onCancel }) {
  const [form, setForm] = useState({
    name: '', city: '', phone: '', source: '', territory: '', contact_consent: false,
  });
  const [refusal, setRefusal] = useState(null);
  const [busy, setBusy] = useState(false);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const ready = form.name.trim().length >= 2;

  return (
    <form
      className="panel mt"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setRefusal(null);
        try {
          await post('/leads', {
            name: form.name.trim(),
            city: form.city.trim() || undefined,
            phone: form.phone.trim() || undefined,
            source: form.source.trim() || undefined,
            territory: form.territory.trim() || undefined,
            contact_consent: form.contact_consent,
          });
          onDone(t('ui.leadAdded'));
        } catch (err) {
          setRefusal(err.message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>{t('ui.addLead')}</h2>
      <p className="sub">{t('ui.addLeadExplained')}</p>

      <Refusal>{refusal}</Refusal>

      <div className="formrow">
        <Field label={t('col.name')} htmlFor="l-name">
          <input id="l-name" required value={form.name} onChange={set('name')} />
        </Field>
        <Field label={t('col.city')} htmlFor="l-city">
          <input id="l-city" value={form.city} onChange={set('city')} />
        </Field>
        <Field label={t('col.phone')} htmlFor="l-phone">
          <input id="l-phone" value={form.phone} onChange={set('phone')} />
        </Field>
      </div>

      <div className="formrow">
        <Field label={t('col.source')} htmlFor="l-source" hint={t('ui.sourceHint')}>
          <input id="l-source" value={form.source} onChange={set('source')} />
        </Field>
        <Field label={t('col.territory')} htmlFor="l-territory">
          <input id="l-territory" value={form.territory} onChange={set('territory')} />
        </Field>
      </div>

      <label className="check">
        <input
          type="checkbox" checked={form.contact_consent}
          onChange={(e) => setForm({ ...form, contact_consent: e.target.checked })}
        />
        <span>{t('ui.contactConsent')}</span>
      </label>
      <p className="hint">{t('ui.consentNeeded')}</p>

      <div className="row">
        <button type="submit" disabled={busy || !ready}>{t('ui.addIt')}</button>
        <button type="button" className="plain" onClick={onCancel}>{t('ui.cancel')}</button>
      </div>
    </form>
  );
}

/** One lead: what happened on each call, and where it goes next. */
function OneLead({ lead, role, onChanged, onClose }) {
  const [l, setL] = useState(lead);
  const [refusal, setRefusal] = useState(null);
  const [busy, setBusy] = useState(false);
  const [call, setCall] = useState({ outcome: 'no_answer', note: '', next_follow_up: '' });
  const [reason, setReason] = useState(null);

  React.useEffect(() => {
    setL(lead);
    setCall({ outcome: 'no_answer', note: '', next_follow_up: '' });
    setReason(null);
  }, [lead?._id]);

  const calls = l?.call_outcomes ?? [];
  const moves = (LEAD_MOVES[l?.state] ?? []).filter((m) => m.roles.includes(role));
  const mayLose = !['won', 'lost'].includes(l?.state) && LOSE.roles.includes(role);
  const mayCall = ['bizdev', 'super_admin'].includes(role) && !['won', 'lost'].includes(l?.state);
  const mayAccept = l?.state === 'qualified' && ['sales_head', 'sales_member', 'super_admin'].includes(role);

  const act = async (fn, message) => {
    setBusy(true);
    setRefusal(null);
    try {
      const out = await fn();
      if (out && out._id) setL(out);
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
          <h2>{l?.name}</h2>
          <p className="sub">
            {l?.city ?? '—'} · {t(`state.${l?.state}`)}
            {l?.owner_id ? ` · ${t('ui.withSalesOwner')}` : ''}
          </p>
        </div>
        <button type="button" className="plain small" onClick={onClose}>{t('ui.close')}</button>
      </div>

      <Refusal>{refusal}</Refusal>

      <dl className="facts">
        <div><dt>{t('col.phone')}</dt><dd>{l?.phone ?? '—'}</dd></div>
        <div><dt>{t('col.source')}</dt><dd>{l?.source ?? '—'}</dd></div>
        <div><dt>{t('col.territory')}</dt><dd>{l?.territory ?? '—'}</dd></div>
        <div>
          <dt>{t('col.consent')}</dt>
          <dd>
            {l?.contact_consent
              ? t('ui.consentGiven')
              : <b style={{ color: 'var(--red)' }}>{t('ui.noConsent')}</b>}
          </dd>
        </div>
      </dl>

      {mayCall && (
        l?.contact_consent ? (
          <div className="step mt">
            <h3>{t('ui.recordACall')}</h3>
            <div className="formrow">
              <Field label={t('col.outcome')} htmlFor="l-outcome">
                <select
                  id="l-outcome" value={call.outcome}
                  onChange={(e) => setCall({ ...call, outcome: e.target.value })}
                >
                  {OUTCOMES.map((o) => <option key={o.key} value={o.key}>{t(o.word)}</option>)}
                </select>
              </Field>
              <Field label={t('ui.callAgainOn')} htmlFor="l-next">
                <input
                  id="l-next" type="date" value={call.next_follow_up}
                  onChange={(e) => setCall({ ...call, next_follow_up: e.target.value })}
                />
              </Field>
            </div>
            <Field label={t('col.note')} htmlFor="l-note">
              <input
                id="l-note" value={call.note}
                onChange={(e) => setCall({ ...call, note: e.target.value })}
              />
            </Field>
            <div className="row">
              <button
                type="button"
                disabled={busy}
                onClick={() => act(
                  () => post(`/leads/${l._id}/call`, {
                    outcome: call.outcome,
                    note: call.note.trim() || undefined,
                    next_follow_up: call.next_follow_up || null,
                  }),
                  t('ui.callRecorded'),
                ).then(() => setCall({ ...call, note: '' }))}
              >
                {t('ui.recordIt')}
              </button>
            </div>
          </div>
        ) : (
          <p className="hint mt">{t('ui.noConsentNoCall')}</p>
        )
      )}

      <div className="step mt">
        <h3>{t('ui.whatHappenedOnTheCalls')}</h3>
        <Table head={[{ label: 'When' }, { label: 'Outcome' }, { label: 'Note' }]}>
          {calls.map((c, n) => (
            <tr key={n}>
              <td>{c.at ? formatDate(c.at) : '—'}</td>
              <td>{t(OUTCOMES.find((o) => o.key === c.outcome)?.word ?? '', words(c.outcome))}</td>
              <td>{c.note ?? '—'}</td>
            </tr>
          ))}
        </Table>
        {calls.length === 0 && <p className="hint">{t('ui.noCallsYet')}</p>}
      </div>

      <div className="step mt">
        <h3>{t('ui.whatNext')}</h3>
        {moves.length === 0 && !mayLose && !mayAccept && (
          <p className="hint">{t('ui.waitingOnSomebodyElse')}</p>
        )}
        <div className="row">
          {mayAccept && (
            <button
              type="button"
              disabled={busy}
              onClick={() => act(() => post(`/leads/${l._id}/accept`, {}), t('ui.leadAccepted'))}
            >
              {t('ui.acceptIt')}
            </button>
          )}
          {moves.map((m) => {
            const blocked = (m.needsCall && calls.length === 0)
              || (m.needsOwner && !l?.owner_id);
            return (
              <button
                key={m.to}
                type="button"
                disabled={busy || blocked}
                onClick={() => act(
                  () => post(`/leads/${l._id}/state`, { to: m.to }),
                  t('ui.leadMoved'),
                )}
              >
                {t(m.word)}
              </button>
            );
          })}
          {mayLose && reason === null && (
            <button type="button" className="plain" onClick={() => setReason('')}>
              {t('ui.markLost')}
            </button>
          )}
        </div>
        {moves.some((m) => m.needsCall) && calls.length === 0 && (
          <p className="hint">{t('ui.noCallNoQualify')}</p>
        )}
        {moves.some((m) => m.needsOwner) && !l?.owner_id && (
          <p className="hint">{t('ui.needsAcceptingFirst')}</p>
        )}

        {reason !== null && (
          <div className="mt">
            <Field label={t('col.reason')} htmlFor="l-reason" hint={t('ui.lostReasonHint')}>
              <input id="l-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
            </Field>
            <div className="row">
              <button
                type="button"
                disabled={busy || reason.trim().length < 5}
                onClick={() => act(
                  () => post(`/leads/${l._id}/state`, { to: 'lost', reason: reason.trim() }),
                  t('ui.leadMoved'),
                ).then(() => setReason(null))}
              >
                {t('ui.markLost')}
              </button>
              <button type="button" className="plain" onClick={() => setReason(null)}>
                {t('ui.cancel')}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// M09 · Territories and targets
// ---------------------------------------------------------------------------

export function Territories({ me }) {
  const { rows, total, refusal, reload } = useRows('/territories?limit=100');
  const leads = useRows('/leads?limit=500');
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState(null);

  const held = me?.menu?.find((m) => m.key === 'M09')?.level ?? 0;
  const mayAdd = held >= 3;

  // Leads standing against each territory, counted here rather than stored,
  // so the figure cannot drift from the leads it came from.
  const countFor = (name) => (leads.rows ?? [])
    .filter((l) => (l.territory ?? '').toLowerCase() === (name ?? '').toLowerCase()).length;
  const wonFor = (name) => (leads.rows ?? [])
    .filter((l) => (l.territory ?? '').toLowerCase() === (name ?? '').toLowerCase()
      && l.state === 'won').length;

  return (
    <>
      <h1>{t('module.M09')}</h1>
      <p className="sub">
        {total} {total === 1 ? t('ui.territory') : t('ui.territoriesCount')} {t('ui.territoriesExplained')}
      </p>

      <Refusal>{refusal}</Refusal>
      <Done>{note}</Done>

      {mayAdd && !adding && (
        <div className="row mt">
          <button type="button" onClick={() => { setAdding(true); setNote(null); }}>
            {t('ui.addTerritory')}
          </button>
        </div>
      )}

      {adding && (
        <AddTerritory
          onDone={(message) => { setAdding(false); setNote(message); reload(); }}
          onCancel={() => setAdding(false)}
        />
      )}

      <div className="mt">
        <Table head={[
          { label: 'Territory' }, { label: 'Period' }, { label: 'Target' },
          { label: 'Leads' }, { label: 'Won' },
        ]}>
          {rows?.map((tr) => (
            <tr key={tr._id}>
              <td><b>{tr.name}</b></td>
              <td>{tr.period}</td>
              <td className="num">{formatMoney(tr.target_paise)}</td>
              <td className="num">{countFor(tr.name)}</td>
              <td className="num">{wonFor(tr.name)}</td>
            </tr>
          ))}
        </Table>
      </div>

      {rows && rows.length === 0 && !refusal && <div className="empty">{t('ui.noTerritoriesYet')}</div>}
      <p className="hint mt">{t('ui.territoryCountsExplained')}</p>
    </>
  );
}

function AddTerritory({ onDone, onCancel }) {
  const [form, setForm] = useState({ name: '', period: '', target_rupees: '' });
  const [refusal, setRefusal] = useState(null);
  const [busy, setBusy] = useState(false);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const ready = form.name.trim().length >= 2 && form.period.trim().length >= 4;

  return (
    <form
      className="panel mt"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setRefusal(null);
        try {
          await post('/territories', {
            name: form.name.trim(),
            period: form.period.trim(),
            target_rupees: Number(form.target_rupees || 0),
          });
          onDone(t('ui.territoryAdded'));
        } catch (err) {
          setRefusal(err.message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>{t('ui.addTerritory')}</h2>

      <Refusal>{refusal}</Refusal>

      <div className="formrow">
        <Field label={t('col.name')} htmlFor="tr-name">
          <input id="tr-name" required value={form.name} onChange={set('name')} />
        </Field>
        <Field label={t('col.period')} htmlFor="tr-period" hint={t('ui.periodHint')}>
          <input id="tr-period" required value={form.period} onChange={set('period')} />
        </Field>
        <Field label={t('col.target')} htmlFor="tr-target">
          <input
            id="tr-target" type="number" min="0" step="1"
            value={form.target_rupees} onChange={set('target_rupees')}
          />
        </Field>
      </div>

      <div className="row">
        <button type="submit" disabled={busy || !ready}>{t('ui.addIt')}</button>
        <button type="button" className="plain" onClick={onCancel}>{t('ui.cancel')}</button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// M24 · Tickets
// ---------------------------------------------------------------------------

export function Tickets({ me }) {
  const { rows, total, refusal, reload } = useRows('/tickets?limit=100');
  const [raising, setRaising] = useState(false);
  const [open, setOpen] = useState(null);
  const [note, setNote] = useState(null);

  const role = me?.me?.role;
  const held = me?.menu?.find((m) => m.key === 'M24')?.level ?? 0;
  const mayRaise = held >= 2;

  return (
    <>
      <h1>{t('module.M24')}</h1>
      <p className="sub">
        {total} {total === 1 ? t('ui.ticket') : t('ui.tickets')} {t('ui.ticketsExplained')}
      </p>

      <Refusal>{refusal}</Refusal>
      <Done>{note}</Done>

      {mayRaise && !raising && (
        <div className="row mt">
          <button type="button" onClick={() => { setRaising(true); setNote(null); }}>
            {t('ui.raiseATicket')}
          </button>
        </div>
      )}

      {raising && (
        <RaiseTicket
          onDone={(message) => { setRaising(false); setNote(message); reload(); }}
          onCancel={() => setRaising(false)}
        />
      )}

      <div className="mt">
        <Table head={[
          { label: 'Ticket' }, { label: 'Type' }, { label: 'Subject' },
          { label: 'Respond by' }, { label: 'State' }, { label: 'Action' },
        ]}>
          {rows?.map((k) => (
            <tr key={k._id}>
              <td className="ref">{k.ref}</td>
              <td>{t(`ui.ticket_${k.type}`, words(k.type))}</td>
              <td>{k.subject}</td>
              <td>
                {k.respond_by
                  ? (new Date(k.respond_by) < new Date() && !['resolved', 'closed'].includes(k.state)
                    ? <b style={{ color: 'var(--red)' }}>{formatDate(k.respond_by)}</b>
                    : formatDate(k.respond_by))
                  : '—'}
              </td>
              <td>{state(k.state)}</td>
              <td>
                <button
                  type="button" className="plain small"
                  onClick={() => setOpen(open === k.ref ? null : k.ref)}
                >
                  {open === k.ref ? t('ui.close') : t('ui.open')}
                </button>
              </td>
            </tr>
          ))}
        </Table>
      </div>

      {rows && rows.length === 0 && !refusal && <div className="empty">{t('ui.noTicketsYet')}</div>}

      {open && (
        <OneTicket
          ticket={rows.find((k) => k.ref === open)}
          role={role}
          onChanged={(message) => { setNote(message); reload(); }}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}

function RaiseTicket({ onDone, onCancel }) {
  const [form, setForm] = useState({ type: 'product', subject: '', body: '' });
  const [refusal, setRefusal] = useState(null);
  const [busy, setBusy] = useState(false);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const ready = form.subject.trim().length >= 5;

  return (
    <form
      className="panel mt"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setRefusal(null);
        try {
          const out = await post('/tickets', {
            type: form.type,
            subject: form.subject.trim(),
            body: form.body.trim() || undefined,
          });
          onDone(`${out.ref ?? ''} ${t('ui.ticketRaised')}`.trim());
        } catch (err) {
          setRefusal(err.message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>{t('ui.raiseATicket')}</h2>

      <Refusal>{refusal}</Refusal>

      <div className="formrow">
        <Field label={t('col.type')} htmlFor="k-type">
          <select id="k-type" value={form.type} onChange={set('type')}>
            {['product', 'it', 'building', 'equipment', 'billing', 'other'].map((x) => (
              <option key={x} value={x}>{t(`ui.ticket_${x}`, x)}</option>
            ))}
          </select>
        </Field>
        <Field label={t('col.subject')} htmlFor="k-subject">
          <input id="k-subject" required value={form.subject} onChange={set('subject')} />
        </Field>
      </div>

      <Field label={t('col.what_happened')} htmlFor="k-body">
        <textarea id="k-body" rows={3} value={form.body} onChange={set('body')} />
      </Field>

      <div className="row">
        <button type="submit" disabled={busy || !ready}>{t('ui.raiseIt')}</button>
        <button type="button" className="plain" onClick={onCancel}>{t('ui.cancel')}</button>
      </div>
    </form>
  );
}

/** One ticket. Resolving it needs the resolution written down. */
function OneTicket({ ticket, role, onChanged, onClose }) {
  const [k, setK] = useState(ticket);
  const [refusal, setRefusal] = useState(null);
  const [busy, setBusy] = useState(false);
  const [resolution, setResolution] = useState('');

  React.useEffect(() => {
    setK(ticket);
    setResolution(ticket?.resolution ?? '');
  }, [ticket?._id]);

  const moves = (TICKET_MOVES[k?.state] ?? []).filter((m) => m.roles.includes(role));
  const mayOwn = ['support', 'super_admin'].includes(role) && !k?.owner_id;

  const act = async (fn, message) => {
    setBusy(true);
    setRefusal(null);
    try {
      const out = await fn();
      if (out && out._id) setK(out);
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
          <h2>{k?.ref}</h2>
          <p className="sub">
            {t(`ui.ticket_${k?.type}`, words(k?.type))} · {t(`state.${k?.state}`)}
          </p>
        </div>
        <button type="button" className="plain small" onClick={onClose}>{t('ui.close')}</button>
      </div>

      <Refusal>{refusal}</Refusal>

      <dl className="facts">
        <div><dt>{t('col.subject')}</dt><dd>{k?.subject}</dd></div>
        <div><dt>{t('col.respond_by')}</dt><dd>{k?.respond_by ? formatDate(k.respond_by) : '—'}</dd></div>
      </dl>

      {k?.body && <p className="sub">{k.body}</p>}

      {mayOwn && (
        <div className="row mt">
          <button
            type="button" disabled={busy}
            onClick={() => act(() => post(`/tickets/${k.ref}/own`, {}), t('ui.ticketOwned'))}
          >
            {t('ui.takeIt')}
          </button>
        </div>
      )}

      {moves.some((m) => m.needsResolution) && (
        <div className="step mt">
          <h3>{t('ui.theResolution')}</h3>
          <p className="hint">{t('ui.resolutionExplained')}</p>
          <Field label={t('col.resolution')} htmlFor="k-resolution">
            <textarea
              id="k-resolution" rows={2} value={resolution}
              onChange={(e) => setResolution(e.target.value)}
            />
          </Field>
        </div>
      )}

      <div className="step mt">
        <h3>{t('ui.whatNext')}</h3>
        {moves.length === 0 && <p className="hint">{t('ui.waitingOnSomebodyElse')}</p>}
        <div className="row">
          {moves.map((m) => {
            const blocked = m.needsResolution && resolution.trim().length < 5;
            return (
              <button
                key={m.to}
                type="button"
                disabled={busy || blocked}
                onClick={() => act(
                  () => post(`/tickets/${k.ref}/state`, {
                    to: m.to,
                    ...(m.needsResolution ? { resolution: resolution.trim() } : {}),
                  }),
                  t('ui.ticketMoved'),
                )}
              >
                {t(m.word)}
              </button>
            );
          })}
        </div>
        {moves.some((m) => m.needsResolution) && resolution.trim().length < 5 && (
          <p className="hint">{t('ui.noResolutionNoClose')}</p>
        )}
      </div>
    </div>
  );
}
