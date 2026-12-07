// M04 Dentists · M27 Patients
//
// Two screens, split on 06-12-2026 on Gaurav's instruction. They were one,
// and that was wrong for a reason worth writing down: "which dentists does
// this channel partner have" and "find this patient" are different
// questions, and a page holding both tables could answer neither well —
// neither could be searched, sorted or paged on its own.
//
// Both follow the same shape, which is the shape every table in the portal
// now follows: a search box over the whole row, headings that sort, the
// parent it belongs to shown on every row with a way into it, and a filter
// a drill-down arrived with shown in words with a way out.
//
// The chain reads Channel partner → Dentist → Patient → Case → Treatment
// plan, and it is walkable in both directions: down through the counts, up
// through the parent column.

import React, { useEffect, useState } from 'react';

import { get, post } from '../api.js';
import { formatDate } from '../i18n/index.js';
import { t } from '../i18n/active.js';
import { STATES, PRACTICE_TYPES, ENGAGEMENT_KINDS, engagementsOf } from '@avm/core';
import {
  AskLine, Done, Field, FilterChip, Pager, Parent, Refusal, Search, Table,
  state, useBrowse,
} from '../common.jsx';
import {
  ageFrom, BLANK_PATIENT, NewPatientFields, patientBody,
  patientCorrection, patientToForm,
} from './cases.jsx';

/**
 * What a screen needs to act on a row and show how it went.
 *
 * Every one of these screens does the same three things — call the API,
 * say what happened, ask the list again — so it is written once.
 */
function useActing(reload) {
  const [note, setNote] = useState(null);
  const [refusal, setRefusal] = useState(null);
  const [busy, setBusy] = useState(false);
  // The row that is waiting for a reason. Both screens here act on rows in
  // a table, so the field appears under the table with the row named in it
  // rather than inside a cell, where it would have nowhere to sit.
  const [asking, setAsking] = useState(null);

  const act = async (fn, message) => {
    setBusy(true);
    setRefusal(null);
    try {
      await fn();
      setNote(message);
      reload();
    } catch (err) {
      setRefusal(err.message);
    } finally {
      setBusy(false);
    }
  };
  return { note, refusal, busy, act, setRefusal, asking, setAsking };
}

/**
 * The dentists, searchable, with the channel partner they belong to.
 *
 * Opened on its own it shows every dentist the viewer may see. Opened from
 * a partner's row it shows that partner's, with the partner's name in a
 * chip and one click to take it off again.
 */
/** A chair nobody has opened a case from in six weeks.
 *
 *  Six weeks rather than a month: a single-chair clinic with a case every
 *  five weeks is busy, and calling that one quiet trains people to ignore
 *  the mark. It is a hint on a date, never a state — the dentist is active
 *  until somebody decides otherwise. */
const QUIET_DAYS = 42;
const quiet = (at) => {
  if (!at) return false;
  return (Date.now() - new Date(at).getTime()) / 86400000 > QUIET_DAYS;
};

export function Dentists({ me, opened, drill }) {
  const partner = opened?.partner ?? null;
  const browse = useBrowse('/dentists', { filters: { partner: partner?.ref } });
  const { note, refusal, busy, act, asking, setAsking } = useActing(browse.reload);
  const [adding, setAdding] = useState(false);

  const role = me?.me?.role;
  const held = me?.menu?.find((m) => m.key === 'M04')?.level ?? 0;
  const mayWork = held >= 2 && Boolean(me?.me?.partner_id);

  // The viewer's own account, and only for one question: when it trades both
  // ways, a new chair has to say which way it is supplied, because nothing
  // else can — the chair decides the brand on the box. Fetched rather than
  // read off `me`, which carries who somebody is and not what their account
  // sells. Where the account trades one way the chair inherits it and this
  // is never asked.
  const [mineAccount, setMineAccount] = useState(null);
  useEffect(() => {
    if (!me?.me?.partner_id) return undefined;
    let alive = true;
    get('/partners?limit=1')
      .then((out) => { if (alive) setMineAccount((out.rows ?? [])[0] ?? null); })
      .catch(() => { if (alive) setMineAccount(null); });
    return () => { alive = false; };
  }, [me?.me?.partner_id]);
  const mayApprove = role === 'admin' || role === 'super_admin';
  const mayEscalate = role === 'sales_program_head';
  const canSeePatients = Boolean(me?.menu?.find((m) => m.key === 'M27'));

  // Anything waiting for approval comes first, and an escalated one before
  // that — the point of escalating is to be seen. Only while the person has
  // not asked for an order of their own: once they sort by a column, that
  // is what they want and a clever reordering underneath is a bug.
  const rows = browse.order?.key
    ? (browse.rows ?? [])
    : [...(browse.rows ?? [])].sort((a, b) => {
      const rank = (d) => (d.escalated_at ? 0 : (d.state === 'proposed' ? 1 : 2));
      return rank(a) - rank(b);
    });

  return (
    <>
      <h1>{t('module.M04')}</h1>
      <p className="sub">{t('ui.dentistsExplained')}</p>

      <Refusal>{refusal}</Refusal>
      <Done>{note}</Done>

      <FilterChip
        label={t('col.channel_partner')}
        value={partner?.name}
        onClear={() => drill?.('M04', null)}
      />

      <Search
        value={browse.q}
        onChange={browse.setQ}
        onClear={browse.clear}
        forgave={browse.forgave}
        hint={t('ui.searchDentistsOn')}
      />

      {mayWork && !adding && (
        <div className="row">
          <button type="button" onClick={() => setAdding(true)}>{t('ui.addDentist')}</button>
        </div>
      )}
      {adding && (
        <AddDentist
          busy={busy}
          lists={me?.lists}
          account={mineAccount}
          onSave={(body) => act(() => post('/dentists', body), t('ui.dentistAdded'))
            .then(() => setAdding(false))}
          onCancel={() => setAdding(false)}
        />
      )}

      <Table
        browse={browse}
        empty={browse.rows && rows.length === 0
          ? (browse.q ? t('ui.nothingFound') : t('ui.nothingHereYet'))
          : null}
        head={[
          { label: 'Name', key: 'name' },
          { label: 'Reference', key: 'ref' },
          { label: 'Channel partner' },
          { label: 'Registration' },
          { label: 'Clinic', key: 'clinic' },
          { label: 'City', key: 'city' },
          { label: 'Patients' },
          { label: 'Cases' },
          { label: 'State', key: 'state' },
          { label: 'Action' },
        ]}
      >
        {rows.map((d) => (
          <tr key={d._id}>
            <td>
              <b>{d.name}</b>
              {d.escalated_at && (
                <> · <span style={{ color: 'var(--red)' }}>{t('ui.escalated')}</span></>
              )}
            </td>
            <td className="ref">{d.ref}</td>
            {/* One level up. Clicking it opens the partner's own screen,
                filtered to that partner, so the chain walks both ways. */}
            <td>
              <Parent
                of={d.partner}
                onOpen={(p) => drill?.('M05', { partner: p })}
              />
            </td>
            <td>
              {d.registration_number ?? '—'}
              {d.registration_verified_at
                ? <> · <span className="state">{t('ui.checked')}</span></>
                : <> · <span className="muted">{t('ui.notChecked')}</span></>}
            </td>
            <td>
              {d.clinic
                ?? (d.practice_type === 'visiting_consultant'
                  ? t('practice.visiting_consultant')
                  : '—')}
            </td>
            <td>{d.city ?? '—'}</td>
            {/* One level down. Not a stored count — the patients screen
                counts what is there when it opens. */}
            <td>
              {canSeePatients ? (
                <button
                  type="button" className="link"
                  onClick={() => drill?.('M27', { dentist: { ref: d.ref, name: d.name } })}
                >
                  {t('ui.seePatients')}
                </button>
              ) : <span className="muted">—</span>}
            </td>
            {/* Whether this chair is producing. Counted from the cases,
                not stored: a partner's business is keeping chairs busy, and
                a roster of everybody marked `active` said nothing about
                which of them had ever opened anything. */}
            <td>
              {d.cases_raised > 0 ? (
                <>
                  <b>{d.cases_raised}</b>
                  {d.last_case_at && (
                    <span className={quiet(d.last_case_at) ? 'warnhint' : 'hint'}>
                      {' · '}{formatDate(d.last_case_at)}
                    </span>
                  )}
                </>
              ) : <span className="muted">{t('ui.noneYet')}</span>}
            </td>
            <td>{state(d.state)}</td>
            <td>
              <div className="row">
                {mayApprove && d.state === 'proposed' && !d.registration_verified_at && (
                  <button
                    type="button" className="plain small" disabled={busy}
                    onClick={() => act(
                      () => post(`/dentists/${d.ref}/registration-checked`, {}),
                      t('ui.registrationChecked'),
                    )}
                  >
                    {t('ui.markChecked')}
                  </button>
                )}
                {mayApprove && d.state === 'proposed' && d.registration_verified_at && (
                  <button
                    type="button" className="small" disabled={busy}
                    onClick={() => act(
                      () => post(`/dentists/${d.ref}/state`, { to: 'active' }),
                      t('ui.dentistApproved'),
                    )}
                  >
                    {t('ui.approveDentist')}
                  </button>
                )}
                {mayEscalate && d.state === 'proposed' && !d.escalated_at && (
                  <button
                    type="button" className="plain small" disabled={busy}
                    onClick={() => setAsking({ kind: 'escalate', ref: d.ref, name: d.name })}
                  >
                    {t('ui.escalate')}
                  </button>
                )}
                {mayWork && ['active', 'inactive'].includes(d.state) && (
                  <button
                    type="button" className="plain small" disabled={busy}
                    onClick={() => act(
                      () => post(`/dentists/${d.ref}/state`, {
                        to: d.state === 'active' ? 'inactive' : 'active',
                      }),
                      t('ui.dentistUpdated'),
                    )}
                  >
                    {d.state === 'active' ? t('ui.makeInactive') : t('ui.makeActive')}
                  </button>
                )}
              </div>
            </td>
          </tr>
        ))}
      </Table>

      {asking?.kind === 'escalate' && (
        <AskLine
          label={`${t('ui.escalationReasonPrompt')} — ${asking.name}`}
          hint={t('ui.reasonHint')}
          cta={t('ui.escalate')}
          busy={busy}
          onCancel={() => setAsking(null)}
          onDone={(reason) => {
            if (reason.length < 5) return;
            setAsking(null);
            act(
              () => post(`/dentists/${asking.ref}/escalate`, { reason }),
              t('ui.escalationRaised'),
            );
          }}
        />
      )}

      <Pager browse={browse} />
    </>
  );
}

/**
 * The patients, searchable, with the dentist whose chair they sit in.
 *
 * Deliberately thin: a code, a name, an age, who consented and when. Nothing
 * clinical lives here — that is on the case — and the name is masked for
 * every role that has no business knowing who the person is. The search
 * respects the same masking, so a role that cannot read a name cannot find
 * somebody by one either.
 */
export function Patients({ me, opened, drill }) {
  const dentist = opened?.dentist ?? null;
  const partner = opened?.partner ?? null;
  const browse = useBrowse('/patients', {
    filters: { dentist: dentist?.ref, partner: partner?.ref },
  });
  const { note, refusal, busy, act, asking, setAsking } = useActing(browse.reload);

  const role = me?.me?.role;
  const mayErase = role === 'admin' || role === 'super_admin';
  const canSeeCases = Boolean(me?.menu?.find((m) => m.key === 'M10'));

  // The chain Gaurav set out runs partner → dentist → patient → case, and
  // until 07-12-2026 a patient could only be registered from inside the
  // new-case form. The route has always taken one on its own — it even says
  // so: "a dentist adding their own patient needs no id: their login carries
  // the chair" — so a dentist with a patient but no case yet had nowhere to
  // put them. Write on cases is what the route asks for.
  const mayAdd = (me?.menu?.find((m) => m.key === 'M27')?.level ?? 0) >= 2;
  const [adding, setAdding] = useState(null);

  // Correcting what was typed. Gaurav, 07-12-2026: "why there is no edit
  // option available once the patient record is created?" There was no
  // reason — nobody had built one, so a misspelt name or a date of birth a
  // year out was permanent, and the way round it was a second record for the
  // same person, which is worse than the typo: the cases split across the
  // two and neither shows the whole treatment.
  //
  // Same permission as adding, because it is the same act — writing a
  // patient's details — and the same fields, minus the chair and consent.
  const [editing, setEditing] = useState(null);

  return (
    <>
      <h1>{t('module.M27')}</h1>
      <p className="sub">{t('ui.patientsAreMinimal')}</p>

      <Refusal>{refusal}</Refusal>
      <Done>{note}</Done>

      <FilterChip
        label={t('col.dentist')}
        value={dentist?.name}
        onClear={() => drill?.('M27', null)}
      />
      <FilterChip
        label={t('col.channel_partner')}
        value={partner?.name}
        onClear={() => drill?.('M27', null)}
      />

      <Search
        value={browse.q}
        onChange={browse.setQ}
        onClear={browse.clear}
        forgave={browse.forgave}
        hint={t('ui.searchPatientsOn')}
      />

      {mayAdd && !adding && (
        <div className="row mt">
          <button type="button" onClick={() => setAdding({ ...BLANK_PATIENT })}>
            {t('ui.newPatient')}
          </button>
        </div>
      )}

      {adding && (
        <form
          className="panel mt"
          onSubmit={(e) => {
            e.preventDefault();
            act(async () => {
              await post('/patients', patientBody(adding));
              setAdding(null);
            }, t('ui.patientAdded'));
          }}
        >
          <h2>{t('ui.newPatient')}</h2>
          <p className="sub">{t('ui.patientGoesToYourChair')}</p>
          <NewPatientFields value={adding} lists={me?.lists} onChange={setAdding} />
          <div className="row mt">
            <button type="submit" disabled={busy || !adding.patient_name.trim()}>
              {busy ? t('ui.saving') : t('ui.addThePatient')}
            </button>
            <button type="button" className="plain" onClick={() => setAdding(null)}>
              {t('ui.cancel')}
            </button>
          </div>
        </form>
      )}

      {editing && (
        <form
          className="panel mt"
          onSubmit={(e) => {
            e.preventDefault();
            act(async () => {
              await post(`/patients/${editing.ref}`, patientCorrection(editing.form));
              setEditing(null);
            }, t('ui.patientCorrected'));
          }}
        >
          <h2>{t('ui.correctPatient')}</h2>
          <p className="sub">{t('ui.correctPatientHint')}</p>
          <NewPatientFields
            value={editing.form}
            lists={me?.lists}
            correcting
            onChange={(form) => setEditing({ ...editing, form })}
          />
          <div className="row mt">
            <button type="submit" disabled={busy || !editing.form.patient_name.trim()}>
              {busy ? t('ui.saving') : t('ui.saveTheCorrection')}
            </button>
            <button type="button" className="plain" onClick={() => setEditing(null)}>
              {t('ui.cancel')}
            </button>
          </div>
        </form>
      )}

      <Table
        browse={browse}
        empty={browse.rows && browse.rows.length === 0
          ? (browse.q ? t('ui.nothingFound') : t('ui.nothingHereYet'))
          : null}
        head={[
          // The portal's own code first, because that is the one on the
          // tray and the one that is unique. The clinic's number sits beside
          // it, for the dentist who knows the patient by it.
          { label: 'Code', key: 'ref' },
          { label: "Clinic's number", key: 'patient_code' },
          { label: 'Name', key: 'patient_name' },
          { label: 'Dentist' },
          { label: 'Age', num: true },
          { label: 'Cases' },
          { label: 'Consent' },
          { label: 'State', key: 'state' },
          { label: 'Action' },
        ]}
      >
        {browse.rows?.map((p) => (
          <tr key={p._id}>
            <td className="ref">{p.ref}</td>
            <td>{p.patient_code || <span className="muted">—</span>}</td>
            <td>{p.patient_name}</td>
            <td>
              <Parent
                of={p.dentist}
                onOpen={(d) => drill?.('M04', { dentist: d })}
              />
            </td>
            <td className="num">{ageFrom(p.date_of_birth) ?? '—'}</td>
            <td>
              {canSeeCases ? (
                <button
                  type="button" className="link"
                  onClick={() => drill?.('M10', {
                    patient: { ref: p.ref, name: p.patient_name ?? p.patient_code },
                  })}
                >
                  {t('ui.seeCases')}
                </button>
              ) : <span className="muted">—</span>}
            </td>
            <td>
              {p.consent_at
                ? <span className="state">{formatDate(p.consent_at)}</span>
                : <b style={{ color: 'var(--red)' }}>{t('ui.noConsent')}</b>}
            </td>
            <td>{state(p.state)}</td>
            <td>
              {/* The erasure is Admin's and is deliberate: it answers a
                  request under the DPDP Act, and the register keeps the fact
                  that it happened without keeping what was erased. */}
              {/* An erased patient has no details left to correct, so the
                  control is not offered rather than offered and refused. */}
              {mayAdd && p.state !== 'erased' && (
                <button
                  type="button" className="plain small" disabled={busy}
                  onClick={() => {
                    setAdding(null);
                    setEditing({ ref: p.ref, form: patientToForm(p) });
                  }}
                >
                  {t('ui.correct')}
                </button>
              )}
              {mayErase && p.state !== 'erased' && (
                <button
                  type="button" className="plain small" disabled={busy}
                  onClick={() => setAsking({ kind: 'erase', id: p._id, name: p.ref })}
                >
                  {t('ui.erase')}
                </button>
              )}
            </td>
          </tr>
        ))}
      </Table>

      {asking?.kind === 'erase' && (
        <AskLine
          label={`${t('ui.erasureReasonPrompt')} — ${asking.name}`}
          hint={t('ui.reasonHint')}
          cta={t('ui.erase')}
          busy={busy}
          onCancel={() => setAsking(null)}
          onDone={(reason) => {
            if (reason.length < 5) return;
            setAsking(null);
            act(
              () => post(`/patients/${asking.id}/state`, { to: 'erased', reason }),
              t('ui.patientErased'),
            );
          }}
        />
      )}

      <Pager browse={browse} />
    </>
  );
}

function AddDentist({ busy, lists, account, onSave, onCancel }) {
  const [form, setForm] = useState({
    name: '', registration_number: '', state_council: '', practice_type: 'own_clinic',
    mobile: '', email: '', clinic: '', clinic_address: '', clinic_gstin: '',
    qualification: '', years_of_practice: '', city: '', clinic_state: '',
    pin_code: '', consent: false, engagement: '',
  });

  // Asked only where the account holds both ways. One way, and the chair
  // inherits it: a second copy of a fact the account already states is a
  // field that can drift, and a chair out of step with its partner prints
  // the wrong brand on a box.
  const bothWays = engagementsOf(account).length > 1;
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  // A visiting consultant has no clinic of their own, so the clinic stops
  // being asked for and where they are is asked instead. The registration
  // number is compulsory either way: it belongs to the person.
  const visiting = form.practice_type === 'visiting_consultant';
  const ready = form.name.trim().length >= 2
    && form.registration_number.trim().length >= 3
    && form.state_council.trim().length >= 2
    && form.mobile.trim().length >= 6
    && form.email.trim().length >= 5
    && (visiting || form.clinic.trim().length > 1)
    && (!bothWays || ENGAGEMENT_KINDS.includes(form.engagement))
    && form.consent;

  return (
    <form
      className="panel mt"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({
          name: form.name.trim(),
          registration_number: form.registration_number.trim(),
          state_council: form.state_council.trim(),
          practice_type: form.practice_type,
          mobile: form.mobile.trim(),
          email: form.email.trim(),
          clinic: form.clinic.trim() || undefined,
          clinic_address: form.clinic_address.trim() || undefined,
          clinic_gstin: form.clinic_gstin.trim() || undefined,
          qualification: form.qualification.trim() || undefined,
          years_of_practice: form.years_of_practice === ''
            ? undefined : Number(form.years_of_practice),
          city: form.city.trim() || undefined,
          clinic_state: form.clinic_state || undefined,
          pin_code: form.pin_code.trim() || undefined,
          engagement: bothWays ? form.engagement : undefined,
          consent: form.consent,
        });
      }}
    >
      <h3>{t('ui.addDentist')}</h3>
      <p className="sub">{t('ui.addDentistExplained')}</p>

      <Field label={t('col.name')} htmlFor="d-name">
        <input id="d-name" required minLength={2} value={form.name} onChange={set('name')} />
      </Field>

      <div className="formrow">
        <Field label={t('col.registration')} htmlFor="d-reg" hint={t('ui.dentistRegistrationHint')}>
          <input
            id="d-reg" required value={form.registration_number}
            onChange={set('registration_number')}
          />
        </Field>
        <Field label={t('col.state_council')} htmlFor="d-council">
          <input id="d-council" required value={form.state_council} onChange={set('state_council')} />
        </Field>
      </div>

      {bothWays && (
        <Field label={t('ui.howSupplied')} htmlFor="d-way" hint={t('ui.howSuppliedExplained')}>
          <select id="d-way" required value={form.engagement} onChange={set('engagement')}>
            <option value="">{t('ui.chooseOne')}</option>
            <option value="distributor">{t('ui.distributor')}</option>
            <option value="oem">{t('ui.oemPartner')}</option>
          </select>
        </Field>
      )}

      <Field label={t('ui.howTheyPractise')} htmlFor="d-practice">
        <select id="d-practice" value={form.practice_type} onChange={set('practice_type')}>
          {(lists?.practice_types ?? ['own_clinic']).map((k) => (
            <option key={k} value={k}>{t(`practice.${k}`)}</option>
          ))}
        </select>
      </Field>

      <div className="formrow">
        <Field label={t('col.mobile')} htmlFor="d-mobile">
          <input id="d-mobile" required value={form.mobile} onChange={set('mobile')} />
        </Field>
        <Field label={t('col.email')} htmlFor="d-email" hint={t('ui.dentistSignsInHint')}>
          <input id="d-email" type="email" required value={form.email} onChange={set('email')} />
        </Field>
      </div>

      {!visiting && (
        <div className="formrow">
          <Field label={t('col.clinic')} htmlFor="d-clinic">
            <input id="d-clinic" required value={form.clinic} onChange={set('clinic')} />
          </Field>
          <Field label={t('col.gstin')} htmlFor="d-gstin">
            <input id="d-gstin" value={form.clinic_gstin} onChange={set('clinic_gstin')} />
          </Field>
        </div>
      )}

      <div className="formrow">
        <Field
          label={visiting ? t('ui.theirAddress') : t('ui.clinicAddress')}
          htmlFor="d-address"
        >
          <input id="d-address" value={form.clinic_address} onChange={set('clinic_address')} />
        </Field>
        <Field label={t('col.city')} htmlFor="d-city">
          <input id="d-city" value={form.city} onChange={set('city')} />
        </Field>
        {/* The aligners come here, so this is a delivery address and not a
            record of where somebody practises. A courier matches on the
            state's name, which is why it is chosen and not typed. */}
        <Field label={t('col.clinicState')} htmlFor="d-state">
          <select id="d-state" value={form.clinic_state} onChange={set('clinic_state')}>
            <option value="">{t('ui.chooseState')}</option>
            {STATES.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </Field>
        <Field label={t('col.pin_code')} htmlFor="d-pin">
          <input
            id="d-pin" inputMode="numeric" maxLength={6}
            value={form.pin_code} onChange={set('pin_code')}
          />
        </Field>
      </div>

      <div className="formrow">
        <Field label={t('col.qualification')} htmlFor="d-qual">
          <input id="d-qual" value={form.qualification} onChange={set('qualification')} />
        </Field>
        <Field label={t('col.years_of_practice')} htmlFor="d-years">
          <input
            id="d-years" inputMode="numeric" value={form.years_of_practice}
            onChange={set('years_of_practice')}
          />
        </Field>
      </div>

      <label className="check">
        <input
          type="checkbox" checked={form.consent}
          onChange={(e) => setForm({ ...form, consent: e.target.checked })}
        />
        <span>{t('ui.dentistConsent')}</span>
      </label>
      <p className="hint">{t('ui.adminApprovesHint')}</p>

      <div className="row mt">
        <button type="submit" disabled={busy || !ready}>
          {busy ? t('ui.saving') : t('ui.save')}
        </button>
        <button type="button" className="plain" onClick={onCancel}>{t('ui.cancel')}</button>
      </div>
    </form>
  );
}
