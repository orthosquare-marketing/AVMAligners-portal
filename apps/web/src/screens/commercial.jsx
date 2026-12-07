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

import { nextStates, LEAD_SOURCES, LIFECYCLES, runGuards, SETTINGS } from '@avm/core';
import { get, post } from '../api.js';
import { formatDate, formatMoney } from '../i18n/index.js';
import { t, words } from '../i18n/active.js';

/** Whole numbers, grouped the Indian way. */
const grouped = (n) => new Intl.NumberFormat('en-IN').format(n ?? 0);

/** Paise as whole rupees, or the mask where the reader may not see money. */
const rupeesOf = (paise) => (paise === MASK ? MASK : formatMoney(paise));
import { AskLine, FilterChip, MASK, Pager, Search, useBrowse, canReach, Done, Field, Opened, Refusal, Table, state, useRows } from '../common.jsx';

const OUTCOMES = [
  { key: 'no_answer', word: 'ui.outcome_no_answer' },
  { key: 'call_back', word: 'ui.outcome_call_back' },
  { key: 'interested', word: 'ui.outcome_interested' },
  { key: 'not_interested', word: 'ui.outcome_not_interested' },
  { key: 'wrong_number', word: 'ui.outcome_wrong_number' },
];

// Which desk a role is on. The same two lists as the spine's DESK, written
// again here because the front end never imports the spine: it is told what
// it holds and works out what to offer from that.
const BIZDEV_DESK = ['bizdev', 'bizdev_head'];
const SALES_DESK = ['sales_member', 'sales_head'];
const PROGRAM_HEAD = 'sales_program_head';

const deskOf = (role) => {
  if (BIZDEV_DESK.includes(role)) return 'bizdev';
  if (SALES_DESK.includes(role)) return 'sales';
  return null;
};

/**
 * Is this lead on my desk?
 *
 * A sales person keeps seeing a lead they sourced after it moves to the call
 * centre, so a lead on the list is not necessarily a lead to work. This is
 * what turns the buttons off, with the reason beside them, instead of letting
 * somebody press one and be refused.
 */
const onMyDesk = (role, lead) => {
  if (role === PROGRAM_HEAD || role === 'super_admin') return true;
  const mine = deskOf(role);
  if (!mine) return true;
  return (lead?.desk ?? 'bizdev') === mine;
};

const WORKERS = [...BIZDEV_DESK, ...SALES_DESK, PROGRAM_HEAD, 'super_admin'];

/** The name of a source, in the language in force. An older row may still
 *  hold free text, so that is shown as it stands rather than as a blank. */
const sourceName = (x) => (x ? t(`source.${x}`, x) : '—');

const deskName = (desk) => (desk === 'sales' ? t('ui.salesDesk') : t('ui.bizdevDesk'));

/**
 * Who is credited with a lead, named by desk.
 *
 * Sourcing is always credited; a desk that nurtured it shares the credit. The
 * people are held as user ids, and a user id is never shown to anybody, so
 * this says which desks earned it — which is what the credit is settled
 * between in any case.
 */
const credit = (l) => {
  const desks = [...new Set([l?.sourced_desk, ...(l?.nurtured_desks ?? [])].filter(Boolean))];
  if (desks.length === 0) return '—';
  const sourced = l?.sourced_desk ? deskName(l.sourced_desk) : null;
  const shared = desks.filter((d) => d !== l?.sourced_desk).map(deskName);
  if (!sourced) return shared.join(', ');
  return shared.length
    ? `${sourced} (${t('ui.sourced')}), ${shared.join(', ')} (${t('ui.nurtured')})`
    : `${sourced} (${t('ui.sourced')})`;
};

/**
 * Why this move would be refused, in the server's own words, or null.
 *
 * Read off the lifecycle and answered by the server's own guards. It used to
 * be two hand-written flags on the table below — `needsCall` and
 * `needsOwner` — and the second of them tested the wrong field: the screen
 * looked at `owner_id` while the guard looks at `accepted_by`. A lead with an
 * owner who had not yet accepted it therefore showed "Send for a visit" live,
 * and the server refused the press. Found on 07-12-2026 by walking the four
 * desks and pressing it.
 *
 * Both guards on this lifecycle read nothing but the lead itself, which this
 * panel holds, so there is nothing to pass and nothing to guess.
 */
const blocking = (lead, to) => {
  const needs = (LIFECYCLES.lead?.moves ?? [])
    .filter((m) => m.to === to && (m.from ?? []).includes(lead?.state))
    .flatMap((m) => m.needs ?? [])
    // `reason_given` is asked for on the page by the control itself, so it
    // is not a reason to disable anything.
    .filter((n) => n !== 'reason_given');
  if (!needs.length) return null;
  const r = runGuards(needs, lead, {});
  return r.ok ? null : r.reason;
};

/** Moves the lead lifecycle allows, by role. Both desks work leads. */
const LEAD_MOVES = {
  new: [{ to: 'contacted', word: 'ui.markContacted', roles: WORKERS }],
  contacted: [{ to: 'qualified', word: 'ui.markQualified', roles: WORKERS }],
  // Two roads out of qualified, decided 03-12-2026. The distributor wants a
  // visit, so the program head sends it across and sales works it; or no
  // visit is needed and Business Development closes it themselves.
  qualified: [
    {
      // "Send for a visit", not "send to sales": the desk transfer beside it
      // is called "Send to the sales team", and from the programme head's
      // seat both appeared, both disabled, saying what read as the same
      // thing. They are not the same thing — one moves which desk works the
      // lead, this one is the road out of `qualified` that exists because the
      // distributor wants somebody to come and see them.
      to: 'with_sales', word: 'ui.sendToSales',
      roles: [...SALES_DESK, PROGRAM_HEAD, 'super_admin'],
    },
    {
      to: 'won', word: 'ui.markWon',
      roles: [...BIZDEV_DESK, PROGRAM_HEAD, 'super_admin'],
    },
  ],
  with_sales: [{ to: 'won', word: 'ui.markWon', roles: [...SALES_DESK, PROGRAM_HEAD, 'super_admin'] }],
  won: [],
  lost: [],
};

const LOSE = {
  to: 'lost', word: 'ui.markLost',
  roles: WORKERS, needsReason: true,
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
  // Which source to show, if any.
  //
  // 07-12-2026. Gaurav: "Namrata's team should be able to get these by the
  // source type." The route has filtered on source since it was written;
  // the screen never offered it, so the column told you where a lead came
  // from and gave you no way to ask for all of them.
  const [source, setSource] = useState('');
  const browse = useBrowse('/leads', { sort: 'created_at', dir: 'desc', filters: { source } });
  const { rows, total, refusal, reload } = browse;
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

      <Search
        value={browse.q}
        onChange={browse.setQ}
        onClear={browse.clear}
        forgave={browse.forgave}
        hint={t('ui.searchLeadsOn')}
      />

      {/* By source. The desks work one channel at a time — the Meta leads
        * this morning, the website forms this afternoon — and a column that
        * says where each one came from without letting you ask for all of
        * them is half an answer. */}
      <div className="row mt">
        <Field label={t('ui.byChannel')} htmlFor="lead-source">
          <select id="lead-source" value={source} onChange={(e) => setSource(e.target.value)}>
            <option value="">{t('ui.everySource')}</option>
            {LEAD_SOURCES.map((x) => (
              <option key={x} value={x}>{t(`source.${x}`, x)}</option>
            ))}
          </select>
        </Field>
        {source && (
          <FilterChip
            label={t('ui.byChannel')}
            value={t(`source.${source}`, source)}
            onClear={() => setSource('')}
          />
        )}
      </div>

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
          lists={me?.lists}
          onDone={(message) => { setAdding(false); setNote(message); reload(); }}
          onCancel={() => setAdding(false)}
        />
      )}

      <div className="mt">
        <Table
          browse={browse}
          head={[
          { label: 'Name', key: 'name' }, { label: 'City', key: 'city' }, { label: 'Source' }, { label: 'Desk' },
          { label: 'Visit' },
          { label: 'Calls' }, { label: 'Follow up' }, { label: 'State', key: 'state' }, { label: 'Action' },
        ]}
        >
          {rows?.map((l) => (
            <tr key={l._id}>
              <td>
                <b>{l.name}</b>
                {!l.contact_consent && (
                  <> · <span style={{ color: 'var(--red)' }}>{t('ui.noConsent')}</span></>
                )}
              </td>
              <td>{l.city ?? '—'}</td>
              <td>{sourceName(l.source)}</td>
              <td>
                {deskName(l.desk)}
                {!onMyDesk(role, l) && <> · <span className="sub">{t('ui.viewOnly')}</span></>}
              </td>
              {/* The caller hears the distributor ask for a visit and ticks it
                  on the call. The decision is the program head's, out of
                  `qualified`, so she should see which ones asked without
                  opening every lead in the list. */}
              <td>{l.visit_needed ? <b>{t('ui.wantsAVisit')}</b> : <span className="sub">—</span>}</td>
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
        <Opened what={open}>
          <OneLead
            lead={rows.find((l) => l._id === open)}
            role={role}
            lists={me?.lists}
            onChanged={(message) => { setNote(message); reload(); }}
            onClose={() => setOpen(null)}
          />
        </Opened>
      )}
    </>
  );
}

/**
 * Moving a lead between the two desks.
 *
 * One person may do this, and the screen only draws it for her — but the
 * server refuses it for everybody else in any case, because a control nobody
 * can see is not a rule.
 */
function MoveDesk({ lead, busy, onMoved, onRefused }) {
  const [reason, setReason] = useState('');
  const to = (lead?.desk ?? 'bizdev') === 'bizdev' ? 'sales' : 'bizdev';
  const ready = reason.trim().length >= 2;

  return (
    <div className="step mt">
      <h3>{t('ui.moveDesk')}</h3>
      <p className="sub">{t('ui.moveDeskExplained')}</p>
      <Field label={t('col.reason')} htmlFor="l-deskreason">
        <input
          id="l-deskreason" value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </Field>
      <div className="row">
        <button
          type="button" disabled={busy || !ready}
          onClick={async () => {
            try {
              const out = await post(`/leads/${lead._id}/transfer`, {
                to_desk: to, reason: reason.trim(),
              });
              setReason('');
              onMoved(out, t('ui.deskMoved'));
            } catch (err) {
              onRefused(err.message);
            }
          }}
        >
          {to === 'sales' ? t('ui.moveToSales') : t('ui.moveToBizdev')}
        </button>
        {!ready && <span className="sub">{t('ui.moveDeskNeedsReason')}</span>}
      </div>
    </div>
  );
}

/**
 * Handing a lead to somebody on the desk it is on.
 *
 * Only the head of that desk and the program head see this, and the server
 * refuses it for everybody else in any case. The roster comes from the leads
 * route rather than from the access area, because a desk head has no
 * business in the list of logins and every business knowing who is on their
 * own desk.
 */
function HandOver({ lead, busy, onGiven, onRefused }) {
  const [members, setMembers] = useState(null);
  const [chosen, setChosen] = useState('');

  const desk = lead?.desk ?? 'bizdev';
  React.useEffect(() => {
    let live = true;
    get(`/leads/desk-members?desk=${desk}`)
      .then((out) => { if (live) setMembers(out.members ?? []); })
      .catch(() => { if (live) setMembers([]); });
    return () => { live = false; };
  }, [desk]);

  const holder = members?.find((m) => m.id === lead?.owner_id);

  return (
    <div className="step mt">
      <h3>{t('ui.handLeadOver')}</h3>
      <p className="sub">{t('ui.handLeadOverExplained')}</p>

      <p className="hint">
        {t('ui.withNow')} <b>{holder ? holder.name : t('ui.nobodyYet')}</b>
      </p>

      <div className="formrow">
        <Field label={t('ui.person')} htmlFor="l-owner">
          <select
            id="l-owner" value={chosen}
            onChange={(e) => setChosen(e.target.value)}
          >
            <option value="">{t('ui.choosePerson')}</option>
            {(members ?? []).map((m) => (
              <option key={m.id} value={m.id}>{m.name}</option>
            ))}
          </select>
        </Field>
        <button
          type="button"
          disabled={busy || !chosen}
          onClick={async () => {
            try {
              const out = await post(`/leads/${lead._id}/assign`, { owner_id: chosen });
              setChosen('');
              onGiven(out, t('ui.leadHandedOver'));
            } catch (err) {
              onRefused(err.message);
            }
          }}
        >
          {t('ui.giveItToThem')}
        </button>
      </div>

      {members && members.length === 0 && <p className="hint">{t('ui.nobodyOnThisDesk')}</p>}
    </div>
  );
}

/**
 * What the call turned up — stage two.
 *
 * None of this is on the ad form: a form that asks a stranger for their firm
 * name and what kind of business they run is a form nobody finishes. It is
 * heard on the call and written down afterwards, by whoever is holding the
 * lead.
 */
function WhatTheCallFound({ lead, lists, busy, onSaved, onRefused }) {
  const [form, setForm] = useState({
    firm_name: lead?.firm_name ?? '',
    state_name: lead?.state_name ?? '',
    business_type: lead?.business_type ?? '',
    email: lead?.email ?? '',
    pin_code: lead?.pin_code ?? '',
    visit_needed: lead?.visit_needed ?? false,
  });

  React.useEffect(() => {
    setForm({
      firm_name: lead?.firm_name ?? '',
      state_name: lead?.state_name ?? '',
      business_type: lead?.business_type ?? '',
      email: lead?.email ?? '',
      pin_code: lead?.pin_code ?? '',
      visit_needed: lead?.visit_needed ?? false,
    });
  }, [lead?._id]);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  return (
    <div className="step mt">
      <h3>{t('ui.whatTheCallFoundOut')}</h3>

      <div className="formrow">
        <Field label={t('col.firm_name')} htmlFor="l-firm">
          <input id="l-firm" value={form.firm_name} onChange={set('firm_name')} />
        </Field>
        <Field label={t('col.business_type')} htmlFor="l-biztype">
          <select id="l-biztype" value={form.business_type} onChange={set('business_type')}>
            <option value="">{t('ui.chooseOne')}</option>
            {(lists?.business_types ?? []).map((k) => (
              <option key={k} value={k}>{t(`business.${k}`)}</option>
            ))}
          </select>
        </Field>
      </div>

      <div className="formrow">
        <Field label={t('col.email')} htmlFor="l-email2">
          <input id="l-email2" type="email" value={form.email} onChange={set('email')} />
        </Field>
        <Field label={t('col.pin_code')} htmlFor="l-pin2">
          <input
            id="l-pin2" inputMode="numeric" maxLength={6}
            value={form.pin_code} onChange={set('pin_code')}
          />
        </Field>
        <Field label={t('col.state_name')} htmlFor="l-state">
          <input id="l-state" value={form.state_name} onChange={set('state_name')} />
        </Field>
      </div>

      <label className="check">
        <input
          type="checkbox" checked={form.visit_needed}
          onChange={(e) => setForm({ ...form, visit_needed: e.target.checked })}
        />
        <span>{t('ui.visitNeeded')}</span>
      </label>
      <p className="hint">{t('ui.visitNeededHint')}</p>

      <div className="row">
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            try {
              const out = await post(`/leads/${lead._id}`, {
                firm_name: form.firm_name.trim() || undefined,
                state_name: form.state_name.trim() || undefined,
                business_type: form.business_type || undefined,
                email: form.email.trim() || undefined,
                pin_code: form.pin_code.trim() || undefined,
                visit_needed: form.visit_needed,
              });
              onSaved(out, t('ui.leadSaved'));
            } catch (err) {
              onRefused(err.message);
            }
          }}
        >
          {t('ui.saveIt')}
        </button>
      </div>
    </div>
  );
}

/** A new enquiry. Consent is asked here because it decides what may follow. */
function AddLead({ lists, onDone, onCancel }) {
  const [form, setForm] = useState({
    name: '', city: '', phone: '', email: '', pin_code: '',
    source: '', source_note: '', territory: '',
    contact_consent: false, consent_method: '',
  });
  const [refusal, setRefusal] = useState(null);
  const [busy, setBusy] = useState(false);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  // Consent has to say how it was given, so the button stays disabled until
  // it does — the server refuses it either way, and a control that is going
  // to be refused should say so before it is pressed.
  const ready = form.name.trim().length >= 2
    && (!form.contact_consent || form.consent_method)
    && (form.source !== 'other' || form.source_note.trim().length > 1);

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
            email: form.email.trim() || undefined,
            pin_code: form.pin_code.trim() || undefined,
            source: form.source || undefined,
            source_note: form.source === 'other' ? form.source_note.trim() : undefined,
            territory: form.territory.trim() || undefined,
            contact_consent: form.contact_consent,
            consent_method: form.consent_method || undefined,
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
        <Field label={t('col.email')} htmlFor="l-email">
          <input id="l-email" type="email" value={form.email} onChange={set('email')} />
        </Field>
        <Field label={t('col.pin_code')} htmlFor="l-pin" hint={t('ui.pinCodeHint')}>
          <input
            id="l-pin" inputMode="numeric" maxLength={6}
            value={form.pin_code} onChange={set('pin_code')}
          />
        </Field>
      </div>

      <div className="formrow">
        {/* A list, not a box. As free text this became "meta", "Meta", "FB"
            and "facebook ad" — four sources in every report that counts
            them. */}
        <Field label={t('col.source')} htmlFor="l-source" hint={t('ui.sourceHint')}>
          <select id="l-source" value={form.source} onChange={set('source')}>
            <option value="">{t('ui.chooseSource')}</option>
            {(lists?.lead_sources ?? []).map((k) => (
              <option key={k} value={k}>{t(`source.${k}`)}</option>
            ))}
          </select>
        </Field>
        <Field label={t('col.territory')} htmlFor="l-territory">
          <input id="l-territory" value={form.territory} onChange={set('territory')} />
        </Field>
      </div>

      {form.source === 'other' && (
        <Field label={t('ui.whereFrom')} htmlFor="l-sourcenote" hint={t('ui.whereFromHint')}>
          <input id="l-sourcenote" value={form.source_note} onChange={set('source_note')} />
        </Field>
      )}

      <label className="check">
        <input
          type="checkbox" checked={form.contact_consent}
          onChange={(e) => setForm({ ...form, contact_consent: e.target.checked })}
        />
        <span>{t('ui.contactConsent')}</span>
      </label>
      <p className="hint">{t('ui.consentNeeded')}</p>

      {/* A tick on its own says nothing about what they agreed to. The time
          is the portal's own, taken when the lead is created. */}
      {form.contact_consent && (
        <Field label={t('ui.howConsentGiven')} htmlFor="l-consentmethod">
          <select
            id="l-consentmethod" value={form.consent_method}
            onChange={set('consent_method')}
          >
            <option value="">{t('ui.chooseOne')}</option>
            {(lists?.consent_methods ?? []).map((k) => (
              <option key={k} value={k}>{t(`consent.${k}`)}</option>
            ))}
          </select>
        </Field>
      )}

      <div className="row">
        <button type="submit" disabled={busy || !ready}>{t('ui.addIt')}</button>
        <button type="button" className="plain" onClick={onCancel}>{t('ui.cancel')}</button>
      </div>
    </form>
  );
}

/** One lead: what happened on each call, and where it goes next. */
function OneLead({ lead, role, lists, onChanged, onClose }) {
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
  // A lead on your list is not always a lead to work: you keep seeing one you
  // sourced after it moves to the other desk. Everything below is held back
  // by that, with the reason shown, rather than refused after the press.
  const mine = onMyDesk(role, l);
  const otherDesk = (l?.desk ?? 'bizdev') === 'bizdev'
    ? t('ui.withBizdevDesk') : t('ui.withSalesDesk');

  const moves = mine ? (LEAD_MOVES[l?.state] ?? []).filter((m) => m.roles.includes(role)) : [];
  const mayLose = mine && !['won', 'lost'].includes(l?.state) && LOSE.roles.includes(role);
  const mayCall = mine && WORKERS.includes(role) && !['won', 'lost'].includes(l?.state);
  // Accepting picks up a lead already standing on the sales desk. It used to
  // pull one across from Business Development, which made sending a
  // distributor a visit the sales desk's own decision; since 03-12-2026 that
  // crossing is the program head's.
  const mayAccept = l?.state === 'qualified'
    && (l?.desk ?? 'bizdev') === 'sales'
    && [...SALES_DESK, PROGRAM_HEAD, 'super_admin'].includes(role);
  const mayTransfer = role === PROGRAM_HEAD && !['won', 'lost'].includes(l?.state);
  // The head of the desk the lead is on hands it to somebody by name.
  const mayHandOver = !['won', 'lost'].includes(l?.state)
    && (role === PROGRAM_HEAD || role === 'super_admin'
      || role === { bizdev: 'bizdev_head', sales: 'sales_head' }[l?.desk ?? 'bizdev']);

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
            {/* Somebody owns every lead, on either desk, so an owner is not
                what makes a lead "with sales" — being on the sales desk is.
                The line used to appear on every lead that had an owner at
                all, which said "with sales" over the call centre's own
                board. */}
            {l?.desk === 'sales' && l?.owner_id ? ` · ${t('ui.withSalesOwner')}` : ''}
          </p>
        </div>
        <button type="button" className="plain small" onClick={onClose}>{t('ui.close')}</button>
      </div>

      <Refusal>{refusal}</Refusal>

      <dl className="facts">
        <div><dt>{t('col.phone')}</dt><dd>{l?.phone ?? '—'}</dd></div>
        <div><dt>{t('col.source')}</dt><dd>{sourceName(l?.source)}</dd></div>
        <div><dt>{t('col.territory')}</dt><dd>{l?.territory ?? '—'}</dd></div>
        <div>
          <dt>{t('col.consent')}</dt>
          <dd>
            {l?.contact_consent
              ? t('ui.consentGiven')
              : <b style={{ color: 'var(--red)' }}>{t('ui.noConsent')}</b>}
          </dd>
        </div>
        <div>
          <dt>{t('col.desk')}</dt>
          <dd>{deskName(l?.desk)}</dd>
        </div>
        <div>
          <dt>{t('col.visit')}</dt>
          <dd>{l?.visit_needed ? <b>{t('ui.wantsAVisit')}</b> : t('ui.noVisitAsked')}</dd>
        </div>
        {/* Credit, named by desk rather than by person: who worked a lead is
            a user id, and a user id is never put in front of anybody. The
            desks are what the credit is settled between anyway. */}
        <div>
          <dt>{t('col.credit')}</dt>
          <dd>{credit(l)}</dd>
        </div>
      </dl>

      {!mine && (
        <p className="sub">{t('ui.notYourDesk')} {otherDesk}</p>
      )}

      {mayHandOver && (
        <HandOver
          lead={l}
          busy={busy}
          onGiven={(out, message) => { setL(out); onChanged(message); }}
          onRefused={setRefusal}
        />
      )}

      {mayTransfer && (
        <MoveDesk
          lead={l}
          busy={busy}
          onMoved={(out, message) => { setL(out); onChanged(message); }}
          onRefused={setRefusal}
        />
      )}

      {mayCall && (
        <WhatTheCallFound
          lead={l}
          lists={lists}
          busy={busy}
          onSaved={(out, message) => { setL(out); onChanged(message); }}
          onRefused={setRefusal}
        />
      )}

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
        {/* The call log of one lead: a short array already in hand, ordered
            as it happened. Nothing to search or re-sort, so no browse. */}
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
        {/* A won lead is not waiting on anybody — it is waiting to become an
            account, which is a different screen and worth saying. The old
            line read "waiting on somebody else" over a lead the person
            looking at it had just won themselves. */}
        {l?.state === 'won' && <p className="hint">{t('ui.nowRaiseTheAccount')}</p>}

        {l?.state !== 'won' && moves.length === 0 && !mayLose && !mayAccept && (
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
            const why = blocking(l, m.to);
            return (
              <React.Fragment key={m.to}>
                <button
                  type="button"
                  disabled={busy || Boolean(why)}
                  onClick={() => act(
                    () => post(`/leads/${l._id}/state`, { to: m.to }),
                    t('ui.leadMoved'),
                  )}
                >
                  {t(m.word)}
                </button>
                {why && <span className="hint">{why}</span>}
              </React.Fragment>
            );
          })}
          {mayLose && reason === null && (
            <button type="button" className="plain" onClick={() => setReason('')}>
              {t('ui.markLost')}
            </button>
          )}
        </div>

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
  const browse = useBrowse('/territories', { sort: 'name', dir: 'asc' });
  const { rows, total, refusal, reload } = browse;
  const leads = useRows('/leads?limit=500');
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState(null);
  // What each territory has actually done against its target. Asked of the
  // server, which counts it from the invoices, the register lines and the
  // receipts — three figures, because Gaurav's answer to which one a rupee
  // target measures was "all three, I guess": what was sold, what was
  // billed, and what reached the bank.
  const [progress, setProgress] = useState([]);
  React.useEffect(() => {
    get('/territories/progress')
      .then((r) => setProgress(r.rows ?? []))
      .catch(() => setProgress([]));
  }, []);
  const didFor = (name) => progress.find(
    (x) => (x.name ?? '').toLowerCase() === (name ?? '').toLowerCase()) ?? null;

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

      <Search
        value={browse.q}
        onChange={browse.setQ}
        onClear={browse.clear}
        forgave={browse.forgave}
        hint={t('ui.searchByName')}
      />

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
        <Table
          browse={browse}
          head={[
          { label: 'Territory' }, { label: 'Period' }, { label: 'Target' },
          { label: 'Invoiced' }, { label: 'Collected' }, { label: 'Aligners' },
          { label: 'Leads' }, { label: 'Won' },
        ]}
        >
          {rows?.map((tr) => {
            const did = didFor(tr.name);
            const target = tr.target_paise ?? 0;
            // Against the target, on what was billed. Shown beside the
            // figure rather than as a bar: a percentage somebody can read
            // aloud on a call is worth more than a shape.
            const share = target > 0 && did
              ? Math.round((did.invoiced_paise / target) * 100)
              : null;
            return (
              <tr key={tr._id}>
                <td><b>{tr.name}</b></td>
                <td>{tr.period}</td>
                <td className="num">{formatMoney(target)}</td>
                <td className="num">
                  {did ? formatMoney(did.invoiced_paise) : '—'}
                  {share !== null && <span className="muted"> · {share}%</span>}
                </td>
                <td className="num">{did ? formatMoney(did.collected_paise) : '—'}</td>
                <td className="num">{did ? grouped(did.aligners) : '—'}</td>
                <td className="num">{countFor(tr.name)}</td>
                <td className="num">{wonFor(tr.name)}</td>
              </tr>
            );
          })}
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
  const browse = useBrowse('/tickets', { sort: 'created_at', dir: 'desc' });
  const { rows, total, refusal, reload } = browse;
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

      <Search
        value={browse.q}
        onChange={browse.setQ}
        onClear={browse.clear}
        forgave={browse.forgave}
        hint={t('ui.searchTicketsOn')}
      />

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
        <Table
          browse={browse}
          head={[
          { label: 'Ticket' }, { label: 'Type' }, { label: 'Subject', key: 'subject' },
          { label: 'Respond by' }, { label: 'State', key: 'state' }, { label: 'Action' },
        ]}
        >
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
        <Opened what={open}>
          <OneTicket
            ticket={rows.find((k) => k.ref === open)}
            role={role}
            onChanged={(message) => { setNote(message); reload(); }}
            onClose={() => setOpen(null)}
          />
        </Opened>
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

// ---------------------------------------------------------------------------
// M28 · Offers
// ---------------------------------------------------------------------------
//
// Gaurav, 06-12-2026: "if there are clear offers going on, on our portal...
// then that discount can be automatically added." So this screen is only for
// setting one up and stopping it; nothing here applies a discount, because
// the till does that by itself and a discount somebody has to remember to
// apply is the thing he was asking to be rid of.
//
// Drafting is open to the sales area. Running one is the Sales Program Head's
// alone, and the server refuses anybody else — so the buttons here are
// disabled with the reason beside them rather than left to be pressed.

export function Offers({ me }) {
  const { rows, total, refusal, reload } = useRows('/offers?limit=100');
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState(null);
  const [busy, setBusy] = useState(false);
  const [denied, setDenied] = useState(null);
  const [stopping, setStopping] = useState(null);
  const [why, setWhy] = useState('');

  const held = me?.menu?.find((m) => m.key === 'M28')?.level ?? 0;
  const mayDraft = held >= 2;

  /**
   * Which moves this person may make on this offer — asked of the lifecycle
   * itself rather than named here.
   *
   * This read `role === 'sales_program_head'` for a day, and the day after,
   * running an offer became Marketing's. A screen that keeps its own copy of
   * an authority is a screen that disagrees with the server the first time
   * the authority moves — and it disagrees silently, by offering a button
   * that is refused or hiding one that would work.
   *
   * `nextStates` keeps the moves a guard blocks, so an offer that is not
   * sound still shows its button with the refusal behind it, and drops only
   * the moves this person may not make at all.
   */
  const movesOn = (offer) => nextStates('offer', offer, me?.me ?? {})
    .reduce((m, x) => ({ ...m, [x.to]: x }), {});

  const act = async (fn, message) => {
    setBusy(true);
    setDenied(null);
    try {
      await fn();
      setNote(message);
      reload();
    } catch (err) {
      setDenied(err.message);
    } finally {
      setBusy(false);
    }
  };

  /** What the offer takes off, in words a partner would recognise. */
  const takesOff = (o) => (o.kind === 'percent'
    ? `${o.percent}%`
    : `${formatMoney(o.off_paise)} ${t('ui.perAligner')}`);

  /** Who it covers. An empty list is everybody, and says so. */
  const covers = (o) => {
    const bits = [];
    if (o.partner_ids?.length) bits.push(`${o.partner_ids.length} ${t('ui.partnersCount')}`);
    if (o.customer_types?.length) {
      bits.push(o.customer_types.map((k) => t(`ui.customer_${k}`, k)).join(', '));
    }
    if (o.box_levels?.length) bits.push(o.box_levels.join(', '));
    if (o.min_quantity) bits.push(`${o.min_quantity}+`);
    return bits.length ? bits.join(' · ') : t('ui.everybody');
  };

  return (
    <>
      <h1>{t('module.M28')}</h1>
      <p className="sub">
        {total} {total === 1 ? t('ui.offer') : t('ui.offersCount')} {t('ui.offersExplained')}
      </p>

      <Refusal>{refusal || denied}</Refusal>
      <Done>{note}</Done>

      {mayDraft && !adding && (
        <div className="row mt">
          <button type="button" onClick={() => { setAdding(true); setNote(null); }}>
            {t('ui.addOffer')}
          </button>
        </div>
      )}

      {adding && (
        <AddOffer
          onDone={(message) => { setAdding(false); setNote(message); reload(); }}
          onCancel={() => setAdding(false)}
        />
      )}

      <div className="mt">
        <Table head={[
          { label: 'Offer' }, { label: 'Name' }, { label: 'Takes off' },
          { label: 'Covers' }, { label: 'Runs' }, { label: 'State' }, { label: 'Action' },
        ]}>
          {rows?.map((o) => (
            <tr key={o._id}>
              <td className="ref">{o.ref}</td>
              <td>{o.name}</td>
              <td className="num">{takesOff(o)}</td>
              <td className="hint">{covers(o)}</td>
              <td>
                {formatDate(o.runs_from)} – {formatDate(o.runs_to)}
              </td>
              <td>{state(o.state)}</td>
              <td>{(() => {
                const moves = movesOn(o);
                return (
                  <>
                    {o.state === 'draft' && moves.live && (
                      <button
                        type="button" className="plain small"
                        disabled={busy || !moves.live.ok}
                        title={moves.live.ok ? undefined : moves.live.reason}
                        onClick={() => act(
                          () => post(`/offers/${o.ref}/state`, { to: 'live' }),
                          t('ui.offerIsRunning'),
                        )}
                      >
                        {t('ui.runIt')}
                      </button>
                    )}
                    {o.state === 'live' && moves.ended && (
                      <button
                        type="button" className="plain small"
                        disabled={busy}
                        onClick={() => { setStopping(o.ref); setWhy(''); setDenied(null); }}
                      >
                        {t('ui.stopIt')}
                      </button>
                    )}
                    {/* The reason beside the control rather than instead of
                        it — CLAUDE.md — on its own line, or the two run
                        together and read as one nonsense sentence. */}
                    {o.state === 'draft' && !moves.live && (
                      <div className="hint">{t('ui.onlyMarketingRuns')}</div>
                    )}
                    {o.state === 'draft' && moves.live && !moves.live.ok && (
                      <div className="hint">{moves.live.reason}</div>
                    )}
                    {o.state === 'ended' && o.ended_reason && (
                      <span className="hint">{o.ended_reason}</span>
                    )}
                  </>
                );
              })()}</td>
            </tr>
          ))}
        </Table>
      </div>

      {/* Stopping one early takes a reason, asked for on the page.
          Deliberately not a browser prompt: a modal dialog blocks everything
          behind it, including the screens walk, and a reason typed into a
          grey box nobody can style is a reason nobody can read back. */}
      {stopping && (
        <div className="panel mt">
          <h2>{t('ui.stopIt')} · {stopping}</h2>
          <p className="sub">{t('ui.whyStopIt')}</p>
          <Field label={t('col.reason')} htmlFor="of-why">
            <input id="of-why" value={why} onChange={(e) => setWhy(e.target.value)} />
          </Field>
          <div className="row">
            <button
              type="button"
              disabled={busy || why.trim().length < 5}
              onClick={() => act(
                () => post(`/offers/${stopping}/state`, { to: 'ended', reason: why.trim() }),
                t('ui.offerStopped'),
              ).then(() => setStopping(null))}
            >
              {t('ui.stopIt')}
            </button>
            <button type="button" className="plain" onClick={() => setStopping(null)}>
              {t('ui.cancel')}
            </button>
          </div>
        </div>
      )}

      {rows && rows.length === 0 && !refusal && <div className="empty">{t('ui.noOffersYet')}</div>}
    </>
  );
}

/** A new offer. Drafted here; it discounts nothing until it is run. */
function AddOffer({ onDone, onCancel }) {
  const [form, setForm] = useState({
    name: '', kind: 'percent', percent: '', off_rupees: '',
    bundle_quantity: '', bundle_rupees: '', gift_item: '', gift_held: '',
    runs_from: '', runs_to: '', min_quantity: '', customer_types: [],
  });
  const [refusal, setRefusal] = useState(null);
  const [busy, setBusy] = useState(false);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const toggle = (kind) => () => setForm({
    ...form,
    customer_types: form.customer_types.includes(kind)
      ? form.customer_types.filter((x) => x !== kind)
      : [...form.customer_types, kind],
  });

  // A bundle is priced as a block, so what has to be filled in is the block
  // and its price rather than an amount off each aligner.
  const bundling = form.kind === 'bundle';
  const amount = form.kind === 'percent' ? form.percent : form.off_rupees;
  const priced = bundling
    ? Number(form.bundle_quantity) > 0 && Number(form.bundle_rupees) > 0
    : Number(amount) > 0;
  // A free item needs both halves or neither: an offer promising a scanner
  // without saying how many are held cannot close itself when they run out,
  // which is what Gaurav asked for on 07-12-2026.
  const giftOk = (!form.gift_item.trim() && !form.gift_held)
    || (form.gift_item.trim() && Number(form.gift_held) > 0);
  const ready = form.name.trim().length >= 2 && form.runs_from && form.runs_to
    && priced && giftOk;

  return (
    <form
      className="panel mt"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setRefusal(null);
        try {
          await post('/offers', {
            name: form.name.trim(),
            kind: form.kind,
            percent: form.kind === 'percent' ? Number(form.percent) : null,
            off_rupees: form.kind === 'per_unit' ? Number(form.off_rupees) : null,
            bundle_quantity: bundling ? Number(form.bundle_quantity) : null,
            bundle_rupees: bundling ? Number(form.bundle_rupees) : null,
            gift_item: form.gift_item.trim() || null,
            gift_held: form.gift_item.trim() ? Number(form.gift_held) : null,
            runs_from: form.runs_from,
            runs_to: form.runs_to,
            min_quantity: form.min_quantity ? Number(form.min_quantity) : null,
            customer_types: form.customer_types,
          });
          onDone(t('ui.offerAdded'));
        } catch (err) {
          setRefusal(err.message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>{t('ui.addOffer')}</h2>
      <p className="sub">{t('ui.addOfferExplained')}</p>

      <Refusal>{refusal}</Refusal>

      <Field label={t('col.name')} htmlFor="of-name" hint={t('ui.offerNameHint')}>
        <input id="of-name" required value={form.name} onChange={set('name')} />
      </Field>

      <div className="formrow">
        <Field label={t('col.takes_off')} htmlFor="of-kind">
          <select id="of-kind" value={form.kind} onChange={set('kind')}>
            <option value="percent">{t('ui.aPercentage')}</option>
            <option value="per_unit">{t('ui.anAmountPerAligner')}</option>
            <option value="bundle">{t('ui.aBlockAtAPrice')}</option>
          </select>
        </Field>
        {bundling ? (
          <>
            <Field label={t('ui.howManyAligners')} htmlFor="of-bq" hint={t('ui.bundleIsExact')}>
              <input
                id="of-bq" type="number" min="1" step="1"
                value={form.bundle_quantity} onChange={set('bundle_quantity')}
              />
            </Field>
            <Field label={t('ui.forThisMuch')} htmlFor="of-bp" hint={t('ui.inRupeesForTheBlock')}>
              <input
                id="of-bp" type="number" min="1" step="1"
                value={form.bundle_rupees} onChange={set('bundle_rupees')}
              />
            </Field>
          </>
        ) : form.kind === 'percent' ? (
          <Field label={t('ui.aPercentage')} htmlFor="of-pc" hint={t('ui.percentHint')}>
            <input
              id="of-pc" type="number" min="1" max="50" step="0.5"
              value={form.percent} onChange={set('percent')}
            />
          </Field>
        ) : (
          <Field label={t('ui.anAmountPerAligner')} htmlFor="of-off">
            <input
              id="of-off" type="number" min="1" step="1"
              value={form.off_rupees} onChange={set('off_rupees')}
            />
          </Field>
        )}
      </div>

      <div className="formrow">
        <Field label={t('ui.runsFrom')} htmlFor="of-from">
          <input id="of-from" type="date" required value={form.runs_from} onChange={set('runs_from')} />
        </Field>
        {/* Required, because the one thing everybody forgets is to turn a
            discount off. */}
        <Field label={t('ui.runsTo')} htmlFor="of-to" hint={t('ui.runsToHint')}>
          <input id="of-to" type="date" required value={form.runs_to} onChange={set('runs_to')} />
        </Field>
        {!bundling && (
          <Field label={t('ui.minQuantity')} htmlFor="of-min" hint={t('ui.minQuantityHint')}>
            <input id="of-min" type="number" min="1" step="1" value={form.min_quantity} onChange={set('min_quantity')} />
          </Field>
        )}
      </div>

      {/* Something free with it, and how many we hold. Aligners are printed;
          a scanner is a thing in a store, so the offer closes itself when the
          last one is promised rather than promising one that is not there. */}
      <div className="formrow">
        <Field label={t('ui.freeWithIt')} htmlFor="of-gift" hint={t('ui.freeWithItHint')}>
          <input id="of-gift" value={form.gift_item} onChange={set('gift_item')} />
        </Field>
        {form.gift_item.trim() && (
          <Field label={t('ui.howManyHeld')} htmlFor="of-held" hint={t('ui.offerClosesWhenGone')}>
            <input
              id="of-held" type="number" min="1" step="1"
              value={form.gift_held} onChange={set('gift_held')}
            />
          </Field>
        )}
      </div>

      <Field label={t('col.customer_type')} htmlFor="of-dist" hint={t('ui.emptyMeansEverybody')}>
        <div className="row">
          <label htmlFor="of-dist">
            <input
              id="of-dist" type="checkbox"
              checked={form.customer_types.includes('distributor')}
              onChange={toggle('distributor')}
            />
            {' '}{t('ui.customer_distributor')}
          </label>
          <label htmlFor="of-oem">
            <input
              id="of-oem" type="checkbox"
              checked={form.customer_types.includes('oem')}
              onChange={toggle('oem')}
            />
            {' '}{t('ui.customer_oem')}
          </label>
        </div>
      </Field>

      <div className="row">
        <button type="submit" disabled={busy || !ready}>{t('ui.saveTheDraft')}</button>
        <button type="button" className="plain" onClick={onCancel}>{t('ui.cancel')}</button>
      </div>
    </form>
  );
}


// ---------------------------------------------------------------------------
// M29 · Lead sources
// ---------------------------------------------------------------------------

/**
 * Where leads come in from, and the keys that let them in.
 *
 * 07-12-2026. Gaurav: "marketing has to connect the sources to the portal —
 * Facebook or Meta, then Google, then websites — then Namrata should get all
 * the leads from these sources and she should be able to see from which
 * source the lead is coming."
 *
 * The key is shown once, here, and never again: it is not stored, only its
 * hash and its last four characters, so this screen cannot show it a second
 * time however often somebody asks. That is said plainly on the screen
 * rather than discovered later.
 */
export function LeadSources({ me }) {
  const { rows, total, refusal, reload } = useRows('/lead-sources?limit=100');
  const [adding, setAdding] = useState(false);
  const [issued, setIssued] = useState(null);   // the key, once
  const [note, setNote] = useState(null);
  const [denied, setDenied] = useState(null);
  const [busy, setBusy] = useState(false);
  const [stopping, setStopping] = useState(null);

  const held = me?.menu?.find((m) => m.key === 'M29')?.level ?? 0;
  const mayConnect = held >= 2;

  const act = async (fn, message) => {
    setBusy(true);
    setDenied(null);
    try { const out = await fn(); setNote(message); reload(); return out; }
    catch (e) { setDenied(e.message); return null; }
    finally { setBusy(false); }
  };

  return (
    <>
      <h1>{t('module.M29')}</h1>
      <p className="sub">
        {total} {total === 1 ? t('ui.leadSource') : t('ui.leadSources')} {t('ui.leadSourcesExplained')}
      </p>

      <Refusal>{refusal || denied}</Refusal>
      <Done>{note}</Done>

      {issued && (
        <div className="panel mt">
          <h2>{t('ui.theKey')}</h2>
          <p className="hint">{t('ui.theKeyShownOnce')}</p>
          <p className="ref" style={{ fontSize: '1.2em', wordBreak: 'break-all' }}>{issued.key}</p>
          <div className="row">
            <button
              type="button"
              onClick={() => navigator.clipboard?.writeText(issued.key).catch(() => {})}
            >
              {t('ui.copy')}
            </button>
            <button type="button" className="plain" onClick={() => setIssued(null)}>
              {t('ui.done')}
            </button>
          </div>
          <p className="hint">{t('ui.whereToPasteTheKey').replace('{ref}', issued.ref)}</p>

          {/* What the form has to send, for the person who will build it.
              Marketing takes this key to a web developer, and without this
              they take the key alone: the developer posts, is told "some of
              that is not right", and comes back. Four lines here saves that
              round trip. The channel, the desk and the territory are left
              out on purpose — those come from the key, never from the form,
              so that a cold list cannot arrive dressed as Meta. */}
          <div className="step mt">
            <h3>{t('ui.whatTheFormSends')}</h3>
            <pre className="code">{`POST ${window.location.origin}/api/intake/leads
x-intake-key: <the key above>
content-type: application/json

{
  "name": "Sample Dental Depot",
  "contact_consent": true,
  "consent_method": "web_form",
  "phone": "+91 90000 11111",
  "email": "enquiry@example.com",
  "city": "Nashik",
  "pin_code": "422001",
  "firm_name": "Sample Dental Depot LLP",
  "note": "Asked about white label boxes.",
  "campaign_tag": "diwali-2026",
  "utm": { "source": "google", "medium": "cpc", "campaign": "aligner-partners" },
  "gclid": null,
  "fbclid": null
}`}</pre>
            <p className="hint">{t('ui.formFieldsExplained')}</p>
          </div>
        </div>
      )}

      {mayConnect && !adding && (
        <div className="row mt">
          <button type="button" onClick={() => { setAdding(true); setNote(null); }}>
            {t('ui.connectASource')}
          </button>
        </div>
      )}

      {adding && (
        <ConnectSource
          busy={busy}
          onCancel={() => setAdding(false)}
          onSave={async (body) => {
            const out = await act(() => post('/lead-sources', body), t('ui.sourceConnected'));
            if (out?.key) { setIssued(out); setAdding(false); }
          }}
        />
      )}

      <div className="mt">
        <Table head={[
          { label: 'Source' }, { label: 'Channel' }, { label: 'Desk' },
          { label: 'Territory' }, { label: 'Key' }, { label: 'Last used' },
          { label: 'State' }, { label: 'Action' },
        ]}>
          {rows?.map((x) => (
            <tr key={x._id}>
              <td><b>{x.name}</b> <span className="ref">{x.ref}</span></td>
              <td>{t(`source.${x.source}`, x.source)}</td>
              <td>{t(`desk.${x.desk}`, x.desk)}</td>
              <td>{words(x.territory) || '—'}</td>
              {/* The last four characters, which is all that is kept. */}
              <td className="ref">····{x.key_last4}</td>
              <td>{x.last_used_at ? formatDate(x.last_used_at) : <span className="muted">{t('ui.notYet')}</span>}</td>
              <td>{state(x.state)}</td>
              <td>
                {mayConnect && x.state === 'live' && (
                  <button
                    type="button" className="plain small" disabled={busy}
                    onClick={() => setStopping(x.ref)}
                  >
                    {t('ui.revokeTheKey')}
                  </button>
                )}
              </td>
            </tr>
          ))}
        </Table>
      </div>

      {stopping && (
        <AskLine
          label={t('ui.reasonPrompt')}
          hint={t('ui.revokeHint')}
          cta={t('ui.revokeTheKey')}
          busy={busy}
          onCancel={() => setStopping(null)}
          onDone={(reason) => {
            if (reason.length < 5) return;
            const ref = stopping;
            setStopping(null);
            act(() => post(`/lead-sources/${ref}/state`, { to: 'revoked', reason }), t('ui.keyRevoked'));
          }}
        />
      )}

      {rows && rows.length === 0 && !refusal && <div className="empty">{t('ui.noSourcesYet')}</div>}
      <p className="hint mt">{t('ui.leadSourcesFootnote')}</p>
    </>
  );
}

function ConnectSource({ busy, onSave, onCancel }) {
  const [form, setForm] = useState({ name: '', source: 'meta_paid', desk: 'bizdev', territory: '' });
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const ready = form.name.trim().length >= 2;

  return (
    <form
      className="panel mt"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        onSave({
          name: form.name.trim(),
          source: form.source,
          desk: form.desk,
          territory: form.territory.trim() || null,
        });
      }}
    >
      <h2>{t('ui.connectASource')}</h2>
      <p className="sub">{t('ui.connectExplained')}</p>

      <div className="formrow">
        <Field label={t('col.name')} htmlFor="ls-name" hint={t('ui.sourceNameHint')}>
          <input id="ls-name" required value={form.name} onChange={set('name')} />
        </Field>
        <Field label={t('ui.channel')} htmlFor="ls-source">
          <select id="ls-source" value={form.source} onChange={set('source')}>
            {LEAD_SOURCES.map((x) => (
              <option key={x} value={x}>{t(`source.${x}`, x)}</option>
            ))}
          </select>
        </Field>
        <Field label={t('ui.desk')} htmlFor="ls-desk" hint={t('ui.deskHint')}>
          <select id="ls-desk" value={form.desk} onChange={set('desk')}>
            <option value="bizdev">{t('desk.bizdev', 'Business Development')}</option>
            <option value="sales">{t('desk.sales', 'Sales')}</option>
          </select>
        </Field>
        <Field label={t('col.territory')} htmlFor="ls-territory" hint={t('ui.sourceTerritoryHint')}>
          <input id="ls-territory" value={form.territory} onChange={set('territory')} />
        </Field>
      </div>

      <div className="row">
        <button type="submit" disabled={busy || !ready}>{t('ui.connectIt')}</button>
        <button type="button" className="plain" onClick={onCancel}>{t('ui.cancel')}</button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// M31 · Discount approvals
// ---------------------------------------------------------------------------

/**
 * A discount deeper than the programme head may give on her own word.
 *
 * Gaurav's case, 07-12-2026: a channel partner gives a bigger order — three
 * or four hundred aligners in one shot — and expects a special rate she is
 * not eligible to give. She asks Management; Management says go ahead.
 *
 * Two seats on one screen, which is why it reads as a conversation rather
 * than a form: she asks and sees the answer, Management answers and sees
 * what is waiting. Accounts never opens it — the sale finds the approval
 * itself, because an approval somebody has to remember to apply is one that
 * gets forgotten.
 */
export function DiscountApprovals({ me }) {
  const browse = useBrowse('/discount-requests', { sort: 'created_at', dir: 'desc' });
  const [asking, setAsking] = useState(null);
  const [deciding, setDeciding] = useState(null);
  const [note, setNote] = useState(null);
  const [refusal, setRefusal] = useState(null);
  const [busy, setBusy] = useState(false);

  const role = me?.me?.role;
  const mayAsk = (me?.menu?.find((m) => m.key === 'M31')?.level ?? 0) >= 2;
  // Management answers it. The server says so too; this only decides whether
  // the controls are drawn at all.
  const mayAnswer = ['management', 'super_admin'].includes(role);
  const pct = Math.round(SETTINGS.discount_limit_sales_head * 100);

  const act = async (fn, said) => {
    setBusy(true);
    setRefusal(null);
    try {
      await fn();
      setNote(said);
      browse.reload();
      return true;
    } catch (err) {
      setRefusal(err.message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <h1>{t('module.M31')}</h1>
      <p className="sub">{t('ui.discountsExplained').replace('{pct}', pct)}</p>

      <Refusal>{refusal}</Refusal>
      <Done>{note}</Done>

      <Search
        value={browse.q}
        onChange={browse.setQ}
        onClear={browse.clear}
        forgave={browse.forgave}
        hint={t('ui.searchDiscountsOn')}
      />

      {mayAsk && !asking && (
        <div className="row mt">
          <button
            type="button"
            onClick={() => setAsking({
              partner_ref: '', quantity: '', rate_rupees: '', list_rate_rupees: '', reason: '',
            })}
          >
            {t('ui.askForADiscount')}
          </button>
        </div>
      )}

      {asking && (
        <form
          className="panel mt"
          onSubmit={(e) => {
            e.preventDefault();
            act(() => post('/discount-requests', {
              partner_ref: asking.partner_ref.trim(),
              quantity: Number(asking.quantity),
              rate_rupees: Number(asking.rate_rupees),
              list_rate_rupees: Number(asking.list_rate_rupees),
              reason: asking.reason.trim(),
            }), t('ui.discountAsked')).then((ok) => { if (ok) setAsking(null); });
          }}
        >
          <h2>{t('ui.askForADiscount')}</h2>
          <p className="sub">{t('ui.askOnlyPastYourLimit').replace('{pct}', pct)}</p>
          <div className="formrow">
            <Field label={t('col.channel_partner')} htmlFor="dc-partner" hint={t('ui.partnerRefHint')}>
              <input
                id="dc-partner" required value={asking.partner_ref}
                onChange={(e) => setAsking({ ...asking, partner_ref: e.target.value })}
              />
            </Field>
            <Field label={t('col.quantity')} htmlFor="dc-qty">
              <input
                id="dc-qty" type="number" min="1" required value={asking.quantity}
                onChange={(e) => setAsking({ ...asking, quantity: e.target.value })}
              />
            </Field>
          </div>
          <div className="formrow">
            <Field label={t('ui.rateAskedFor')} htmlFor="dc-rate" hint={t('ui.inRupeesPerAligner')}>
              <input
                id="dc-rate" type="number" min="0" step="1" required value={asking.rate_rupees}
                onChange={(e) => setAsking({ ...asking, rate_rupees: e.target.value })}
              />
            </Field>
            <Field label={t('ui.rateOnTheList')} htmlFor="dc-list" hint={t('ui.inRupeesPerAligner')}>
              <input
                id="dc-list" type="number" min="0" step="1" required value={asking.list_rate_rupees}
                onChange={(e) => setAsking({ ...asking, list_rate_rupees: e.target.value })}
              />
            </Field>
          </div>
          <Field label={t('ui.whyTheyAreAsking')} htmlFor="dc-why" hint={t('ui.managementReadsThis')}>
            <input
              id="dc-why" required minLength={10} value={asking.reason}
              onChange={(e) => setAsking({ ...asking, reason: e.target.value })}
            />
          </Field>
          <div className="row mt">
            <button type="submit" disabled={busy}>{busy ? t('ui.saving') : t('ui.sendToManagement')}</button>
            <button type="button" className="plain" onClick={() => setAsking(null)}>{t('ui.cancel')}</button>
          </div>
        </form>
      )}

      <div className="mt">
        <Table
          browse={browse}
          head={[
            { label: 'Reference', key: 'ref' }, { label: 'Partner' }, { label: 'Aligners', num: true },
            { label: 'Asked for', num: true }, { label: 'On the list', num: true },
            { label: 'Off', num: true }, { label: 'Why' },
            { label: 'State', key: 'state' }, { label: 'Action' },
          ]}
        >
          {browse.rows?.map((d) => {
            // Counted, not carried: how deep the concession is, from the two
            // rates on the record.
            const off = (d.list_rate_paise && d.rate_paise !== MASK && d.list_rate_paise !== MASK)
              ? Math.round(((d.list_rate_paise - d.rate_paise) / d.list_rate_paise) * 1000) / 10
              : null;
            return (
              <tr key={d._id}>
                <td className="ref">{d.ref}</td>
                <td>{d.partner?.name ?? d.partner?.ref ?? '—'}</td>
                <td className="num">{grouped(d.quantity)}</td>
                <td className="num">{rupeesOf(d.rate_paise)}</td>
                <td className="num">{rupeesOf(d.list_rate_paise)}</td>
                <td className="num">{off === null ? '—' : `${off}%`}</td>
                <td>{d.reason}</td>
                <td>
                  {state(d.state)}
                  {d.state === 'declined' && d.state_reason && (
                    <div className="hint">{d.state_reason}</div>
                  )}
                  {d.spent_on_ref && (
                    <div className="hint">{t('ui.usedOn')} {d.spent_on_ref}</div>
                  )}
                </td>
                <td>
                  {mayAnswer && d.state === 'asked' && deciding !== d.ref && (
                    <div className="row">
                      <button
                        type="button" disabled={busy}
                        onClick={() => act(
                          () => post(`/discount-requests/${d.ref}/state`, { to: 'approved' }),
                          t('ui.discountApproved'),
                        )}
                      >
                        {t('ui.goAhead')}
                      </button>
                      <button type="button" className="plain" onClick={() => setDeciding(d.ref)}>
                        {t('ui.sayNo')}
                      </button>
                    </div>
                  )}
                  {mayAnswer && deciding === d.ref && (
                    <AskLine
                      label={t('ui.whyNot')}
                      hint={t('ui.sheReadsThis')}
                      cta={t('ui.sayNo')}
                      busy={busy}
                      onCancel={() => setDeciding(null)}
                      onDone={(reason) => {
                        if (reason.trim().length < 5) return;
                        setDeciding(null);
                        act(
                          () => post(`/discount-requests/${d.ref}/state`, { to: 'declined', reason }),
                          t('ui.discountDeclined'),
                        );
                      }}
                    />
                  )}
                  {!mayAnswer && <span className="sub">—</span>}
                </td>
              </tr>
            );
          })}
        </Table>
      </div>

      {browse.rows && browse.rows.length === 0 && <div className="empty">{t('ui.noDiscountsAsked')}</div>}
    </>
  );
}
