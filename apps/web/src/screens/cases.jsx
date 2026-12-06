// Cases, and the people a case is about.
//
// Fifteen of the designed screens: the partner's case list, the three steps
// of sending a new case, the case itself and its progress, asking for a
// change, and the dentist and patient records underneath it.
//
// Two things here are not conveniences and are not skippable:
//
//   consent is recorded before a patient record exists, because a tray gets
//   made from that record and nobody should be able to start without it;
//   a patient under eighteen has a guardian named, for the same reason.
//
// Both are refused by the server. The form asks for them in the right order
// so that the refusal is rare rather than routine, and says why.
//
// An erasure is here too, but it is Admin's, not the partner's: a DPDP
// request is answered by the named Grievance Officer, and the portal treats
// it as a privacy act rather than a clinical one.

import React, { useEffect, useState } from 'react';

import { get, post, uploadFile, downloadFile } from '../api.js';
import { formatDate, formatMoney } from '../i18n/index.js';
import { t } from '../i18n/active.js';
import {
  OCCLUSAL_CLASSES, IPR_INTENTS, ATTACHMENT_INTENTS, MIDLINE_INTENTS,
  VERTICAL_INTENTS, ARCH_FORMS, CROSSBITE_SITES, STATES,
} from '@avm/core';
import { Done, Field, MASK, Opened, Refusal, Table, state, useRows } from '../common.jsx';
import { PlanFilm } from './plans.jsx';

const SUPPLY = { full: 'ui.fullSupply', phased: 'ui.phasedSupply' };

const money = (paise) => (paise === MASK || paise == null ? '—' : formatMoney(paise));

/** What the case lifecycle allows, by who is asking. */
const MOVES = {
  // The treating dentist took the clinical end of the case on 03-12-2026:
  // they raise it, upload the records, and say when the records are done.
  created: [{ to: 'records_complete', word: 'ui.recordsComplete', roles: ['dentist'] }],
  records_complete: [{ to: 'in_planning', word: 'ui.sendToPlanning', roles: ['planner', 'admin', 'super_admin'] }],
  in_planning: [],
  // Nothing from `approved` here on purpose: the move out of it is the
  // partner releasing sets, and that is its own panel with the block's
  // balance beside it, not a button that would be refused.
  approved: [],
  released: [{ to: 'in_production', word: 'ui.startProduction', roles: ['production_head', 'factory_head', 'super_admin'] }],
  in_production: [],
  dispatched: [{ to: 'delivered', word: 'ui.markDelivered', roles: ['logistics', 'dispatch', 'partner', 'factory_head', 'super_admin'] }],
  delivered: [{ to: 'in_treatment', word: 'ui.treatmentStarted', roles: ['dentist', 'partner', 'super_admin'] }],
  in_treatment: [{ to: 'closed', word: 'ui.closeCase', roles: ['dentist', 'admin', 'super_admin'] }],
};

const CANCELLABLE = ['created', 'records_complete', 'in_planning'];

// What a case's drawer can hold, and the accept attribute each needs.
const CASE_FILES = [
  { kind: 'record', word: 'ui.kindRecord', accept: 'image/jpeg,image/png,image/heic,application/pdf' },
  { kind: 'scan', word: 'ui.kindScan', accept: '.stl,application/zip,application/octet-stream' },
  { kind: 'video', word: 'ui.kindVideo', accept: 'video/mp4,video/quicktime' },
];

// ---------------------------------------------------------------------------
// M10 · Cases and records
// ---------------------------------------------------------------------------

/** Raising a case is the treating dentist's — SOLE_AUTHORITY in the spine. */
const SOLE_CASE_RAISER = 'dentist';

export function Cases({ me }) {
  const { rows, total, refusal, reload } = useRows('/cases?limit=100');
  // The case carries the patient's id, and an id on screen tells nobody
  // anything. The partner's own patients are few, so they are fetched once
  // and the row shows the code and the name the partner chose.
  const patients = useRows('/patients?limit=200');
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState(null);
  const [note, setNote] = useState(null);

  const nameOf = (c) => {
    if (c.patient_name) return c.patient_name;
    const p = patients.rows?.find((x) => String(x._id) === String(c.patient_id));
    // Never the id. A patient this reader cannot look up is a line left
    // out, not a database key put in front of somebody.
    return p ? `${p.patient_code} — ${p.patient_name}` : '—';
  };

  const role = me?.me?.role;
  const held = me?.menu?.find((m) => m.key === 'M10')?.level ?? 0;
  // Only a partner can open a case: the record is filed against their
  // account, and a case with nobody behind it has nowhere to go.
  // Raising a case is the treating dentist's, and has been since 03-12-2026.
  // This asked for a partner_id instead, which is the one thing a dentist
  // login does not have — so the button was hidden from the only role that
  // may press it, and shown to the partner, whom the server refuses. Both
  // halves of that were wrong, and neither showed up as an error: the
  // dentist simply had no way in, and the partner got a refusal after the
  // press rather than a disabled control before it.
  const mayOpen = held >= 2 && [SOLE_CASE_RAISER, 'super_admin'].includes(role);

  return (
    <>
      <h1>{t('module.M10')}</h1>
      <p className="sub">
        {total} {total === 1 ? t('ui.case') : t('ui.cases')} {t('ui.caseIsTheThread')}
      </p>

      <Refusal>{refusal}</Refusal>
      <Done>{note}</Done>

      {mayOpen && !adding && (
        <div className="row mt">
          <button type="button" onClick={() => { setAdding(true); setNote(null); }}>
            {t('ui.newCase')}
          </button>
        </div>
      )}

      {adding && (
        <NewCase
          me={me}
          onDone={(message) => {
            setAdding(false); setNote(message);
            reload();
            // A case just opened may have brought a new patient with it.
            patients.reload();
          }}
          onCancel={() => setAdding(false)}
        />
      )}

      <div className="mt">
        <Table head={[
          { label: 'Case' }, { label: 'Patient' }, { label: 'Supply' },
          { label: 'State' }, { label: 'Needed by' }, { label: 'Cost', num: true },
          { label: 'Action' },
        ]}>
          {rows?.map((c) => (
            <tr key={c._id}>
              <td className="ref">{c.ref}</td>
              <td>{nameOf(c)}</td>
              <td>{t(SUPPLY[c.supply_type] ?? '', c.supply_type ?? '—')}</td>
              <td>{state(c.state)}</td>
              <td>{c.needed_by ? formatDate(c.needed_by) : '—'}</td>
              <td className="num">{money(c.cost_paise)}</td>
              <td>
                <button
                  type="button"
                  className="plain small"
                  onClick={() => setOpen(open === c._id ? null : c._id)}
                >
                  {open === c._id ? t('ui.close') : t('ui.open')}
                </button>
              </td>
            </tr>
          ))}
        </Table>
      </div>

      {rows && rows.length === 0 && !refusal && <div className="empty">{t('ui.noCasesYet')}</div>}

      {open && (
        <Opened what={open}>
          <OneCase
            theCase={rows.find((c) => c._id === open)}
            patientName={nameOf(rows.find((c) => c._id === open) ?? {})}
            role={role}
            onChanged={(message) => { setNote(message); reload(); }}
            onClose={() => setOpen(null)}
          />
        </Opened>
      )}
    </>
  );
}

/**
 * A new case, in the three steps the designs set out: the patient and the
 * dentist, the prescription, the records.
 *
 * The patient and the dentist are made here if they are new, chosen if they
 * are not, because a partner sending a second case for the same patient
 * should not be made to type them again.
 */
function NewCase({ me, onDone, onCancel }) {
  const patients = useRows('/patients?limit=200');
  const dentists = useRows('/dentists?limit=200');

  const [step, setStep] = useState(1);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState(null);

  const [patientId, setPatientId] = useState('');
  const [newPatient, setNewPatient] = useState(null);
  const [form, setForm] = useState({
    supply_type: 'full', product: 'aligner', prescription: '', needed_by: '',
    place_of_treatment: '', declaration: false,
  });

  // The prescription sheet. Four of these have no safe default and the
  // server will refuse the case without them; the rest default to leaving
  // things as they are, which is what a dentist who does not mention them
  // means. Set here rather than left empty so the form opens on the common
  // answer instead of on a row of blanks.
  const [rx, setRx] = useState({
    chief_concern: '',
    canine_right: '', canine_left: '', molar_right: '', molar_left: '',
    ipr: '', attachments: '',
    midline_upper: 'maintain', midline_lower: 'maintain',
    overbite: 'maintain', overjet: 'maintain',
    arch_form_upper: 'maintain', arch_form_lower: 'maintain',
    crossbite: [], do_not_move: '', extractions: '',
  });
  const setRxField = (k) => (e) => setRx({ ...rx, [k]: e.target.value });

  // FDI notation, typed as "16, 26" and sent as a list. Anything that is
  // not two digits is dropped rather than sent and refused: the field is a
  // convenience and the server's rule is the authority.
  const teeth = (s) => String(s || '').split(/[^0-9]+/).filter((x) => /^[1-8][1-8]$/.test(x));

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setRefusal(null);
    try {
      // The people first, because the case cannot exist without them.
      //
      // The age leaves an input as text and the record wants a number. Sent
      // as text it fails validation before the consent rule is ever reached,
      // so the person is told "some of that is not right" when the real
      // answer was "consent has not been recorded".
      const patientBody = newPatient && {
        patient_code: newPatient.patient_code.trim(),
        patient_name: newPatient.patient_name.trim(),
        ...(newPatient.date_of_birth ? { date_of_birth: newPatient.date_of_birth } : {}),
        ...(newPatient.sex ? { sex: newPatient.sex } : {}),
        guardian_name: newPatient.guardian_name?.trim() || null,
        guardian_relationship: newPatient.guardian_relationship?.trim() || null,
        guardian_contact: newPatient.guardian_contact?.trim() || null,
        consent: Boolean(newPatient.consent),
        ...(newPatient.consent_method ? { consent_method: newPatient.consent_method } : {}),
      };
      const p = patientId || (await post('/patients', patientBody))._id;

      // The dentist comes from the signed-in chair, not from this form:
      // a dentist works through exactly one partner, and asking them to
      // pick is asking them to get the billing wrong.
      const out = await post('/cases', {
        patient_id: String(p),
        supply_type: form.supply_type,
        product: form.product.trim(),
        prescription: form.prescription.trim() || null,
        rx: {
          ...Object.fromEntries(
            Object.entries(rx).filter(([k, v]) => typeof v === 'string' && v !== ''
              && k !== 'do_not_move' && k !== 'extractions'),
          ),
          crossbite: rx.crossbite,
          do_not_move: teeth(rx.do_not_move),
          extractions: teeth(rx.extractions),
        },
        needed_by: form.needed_by || null,
        place_of_treatment: form.place_of_treatment.trim() || undefined,
        declaration: form.declaration,
      });
      onDone(`${out.ref} — ${t('ui.caseOpened')}`);
    } catch (err) {
      setRefusal(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="panel mt" onSubmit={submit}>
      <h2>{t('ui.newCase')}</h2>
      <p className="sub">{t('ui.newCaseExplained')}</p>

      {/* 1 · who it is for */}
      <div className="step">
        <h3>{t('ui.stepPatientDentist')}</h3>

        <Field label={t('ui.patient')} htmlFor="c-patient">
          <select
            id="c-patient"
            value={newPatient ? 'new' : patientId}
            onChange={(e) => {
              if (e.target.value === 'new') {
                setPatientId('');
                setNewPatient({
                  patient_code: '', patient_name: '', date_of_birth: '', sex: '',
                  guardian_name: '', guardian_relationship: '', guardian_contact: '',
                  consent: false, consent_method: '',
                });
              } else { setNewPatient(null); setPatientId(e.target.value); }
            }}
          >
            <option value="">{t('ui.choosePatient')}</option>
            <option value="new">{t('ui.aNewPatient')}</option>
            {patients.rows?.map((p) => (
              <option key={p._id} value={p._id}>{p.patient_code} — {p.patient_name}</option>
            ))}
          </select>
        </Field>

        {newPatient && (
          <NewPatientFields value={newPatient} lists={me?.lists} onChange={setNewPatient} />
        )}

        {/* The dentist is whoever is signed in. A treating dentist raises
            their own cases, so asking them to pick a dentist from a list is
            asking them to get it wrong. */}
      </div>

      {/* 2 · what is being asked for */}
      <div className="step mt">
        <h3>{t('ui.stepPrescription')}</h3>
        <div className="formrow">
          <Field label={t('col.supply')} htmlFor="c-supply">
            <select id="c-supply" value={form.supply_type} onChange={set('supply_type')}>
              <option value="full">{t('ui.fullSupply')}</option>
              <option value="phased">{t('ui.phasedSupply')}</option>
            </select>
          </Field>
          <Field label={t('col.product')} htmlFor="c-product">
            <input id="c-product" required value={form.product} onChange={set('product')} />
          </Field>
        </div>
        {/* The prescription, as a sheet.
            Four answers have no safe default and the server refuses the case
            without them: the chief concern, the diagnosis on both sides, IPR
            and attachments. The rest open on "maintain", which is what a
            dentist who does not mention them means. */}
        <Field label={t('col.chiefConcern')} htmlFor="rx-concern" hint={t('ui.chiefConcernHint')}>
          <input id="rx-concern" required value={rx.chief_concern} onChange={setRxField('chief_concern')} />
        </Field>

        <div className="formrow">
          <Field label={t('col.canineRight')} htmlFor="rx-cr">
            <select id="rx-cr" required value={rx.canine_right} onChange={setRxField('canine_right')}>
              <option value="">{t('ui.choose')}</option>
              {OCCLUSAL_CLASSES.map((c) => <option key={c} value={c}>{t(`ui.occl_${c}`)}</option>)}
            </select>
          </Field>
          <Field label={t('col.canineLeft')} htmlFor="rx-cl">
            <select id="rx-cl" required value={rx.canine_left} onChange={setRxField('canine_left')}>
              <option value="">{t('ui.choose')}</option>
              {OCCLUSAL_CLASSES.map((c) => <option key={c} value={c}>{t(`ui.occl_${c}`)}</option>)}
            </select>
          </Field>
          <Field label={t('col.molarRight')} htmlFor="rx-mr">
            <select id="rx-mr" required value={rx.molar_right} onChange={setRxField('molar_right')}>
              <option value="">{t('ui.choose')}</option>
              {OCCLUSAL_CLASSES.map((c) => <option key={c} value={c}>{t(`ui.occl_${c}`)}</option>)}
            </select>
          </Field>
          <Field label={t('col.molarLeft')} htmlFor="rx-ml">
            <select id="rx-ml" required value={rx.molar_left} onChange={setRxField('molar_left')}>
              <option value="">{t('ui.choose')}</option>
              {OCCLUSAL_CLASSES.map((c) => <option key={c} value={c}>{t(`ui.occl_${c}`)}</option>)}
            </select>
          </Field>
        </div>

        <div className="formrow">
          <Field label={t('col.ipr')} htmlFor="rx-ipr" hint={t('ui.iprAllowedHint')}>
            <select id="rx-ipr" required value={rx.ipr} onChange={setRxField('ipr')}>
              <option value="">{t('ui.choose')}</option>
              {IPR_INTENTS.map((c) => <option key={c} value={c}>{t(`ui.ipr_${c}`)}</option>)}
            </select>
          </Field>
          <Field label={t('col.attachments')} htmlFor="rx-att" hint={t('ui.attachmentsHint')}>
            <select id="rx-att" required value={rx.attachments} onChange={setRxField('attachments')}>
              <option value="">{t('ui.choose')}</option>
              {ATTACHMENT_INTENTS.map((c) => <option key={c} value={c}>{t(`ui.att_${c}`)}</option>)}
            </select>
          </Field>
        </div>

        <div className="formrow">
          <Field label={t('col.midlineUpper')} htmlFor="rx-mu">
            <select id="rx-mu" value={rx.midline_upper} onChange={setRxField('midline_upper')}>
              {MIDLINE_INTENTS.map((c) => <option key={c} value={c}>{t(`ui.mid_${c}`)}</option>)}
            </select>
          </Field>
          <Field label={t('col.midlineLower')} htmlFor="rx-mlo">
            <select id="rx-mlo" value={rx.midline_lower} onChange={setRxField('midline_lower')}>
              {MIDLINE_INTENTS.map((c) => <option key={c} value={c}>{t(`ui.mid_${c}`)}</option>)}
            </select>
          </Field>
          <Field label={t('col.overbite')} htmlFor="rx-ob">
            <select id="rx-ob" value={rx.overbite} onChange={setRxField('overbite')}>
              {VERTICAL_INTENTS.map((c) => <option key={c} value={c}>{t(`ui.vert_${c}`)}</option>)}
            </select>
          </Field>
          <Field label={t('col.overjet')} htmlFor="rx-oj">
            <select id="rx-oj" value={rx.overjet} onChange={setRxField('overjet')}>
              {VERTICAL_INTENTS.map((c) => <option key={c} value={c}>{t(`ui.vert_${c}`)}</option>)}
            </select>
          </Field>
        </div>

        <div className="formrow">
          <Field label={t('col.archUpper')} htmlFor="rx-au">
            <select id="rx-au" value={rx.arch_form_upper} onChange={setRxField('arch_form_upper')}>
              {ARCH_FORMS.map((c) => <option key={c} value={c}>{t(`ui.arch_form_${c}`)}</option>)}
            </select>
          </Field>
          <Field label={t('col.archLower')} htmlFor="rx-al">
            <select id="rx-al" value={rx.arch_form_lower} onChange={setRxField('arch_form_lower')}>
              {ARCH_FORMS.map((c) => <option key={c} value={c}>{t(`ui.arch_form_${c}`)}</option>)}
            </select>
          </Field>
        </div>

        <fieldset className="plain">
          <legend>{t('col.crossbite')}</legend>
          <div className="row">
            {CROSSBITE_SITES.map((site) => (
              <label key={site} className="tick">
                <input
                  type="checkbox"
                  checked={rx.crossbite.includes(site)}
                  onChange={(e) => setRx({
                    ...rx,
                    crossbite: e.target.checked
                      ? [...rx.crossbite, site]
                      : rx.crossbite.filter((x) => x !== site),
                  })}
                />
                {t(`ui.xbite_${site}`)}
              </label>
            ))}
          </div>
        </fieldset>

        <div className="formrow">
          <Field label={t('col.doNotMove')} htmlFor="rx-dnm" hint={t('ui.doNotMoveHint')}>
            <input id="rx-dnm" value={rx.do_not_move} onChange={setRxField('do_not_move')} placeholder="16, 26" />
          </Field>
          <Field label={t('col.extractions')} htmlFor="rx-ext" hint={t('ui.fdiHint')}>
            <input id="rx-ext" value={rx.extractions} onChange={setRxField('extractions')} placeholder="14, 24" />
          </Field>
        </div>

        <Field label={t('col.prescription')} htmlFor="c-rx" hint={t('ui.prescriptionHint')}>
          <input id="c-rx" value={form.prescription} onChange={set('prescription')} />
        </Field>
        <Field label={t('col.needed_by')} htmlFor="c-needed" hint={t('ui.neededByHint')}>
          <input id="c-needed" type="date" value={form.needed_by} onChange={set('needed_by')} />
        </Field>
      </div>

      {/* 3 · the records
          They are uploaded onto the case once it exists, because a file has
          to hang off something. The case opens without them and cannot be
          marked complete until they are actually there. */}
      <div className="step mt">
        <h3>{t('ui.stepRecords')}</h3>
        <p className="hint">{t('ui.recordsAfterOpening')}</p>
      </div>

      {/* 4 · the declaration
          Where the patient was actually seen, and the dentist saying the
          case is theirs and correct. It is kept with their name and the
          time, which is what makes it evidence rather than a sentence in an
          agreement nobody can produce. */}
      <div className="step mt">
        <h3>{t('ui.stepDeclaration')}</h3>
        <Field
          label={t('col.place_of_treatment')}
          htmlFor="c-place"
          hint={t('ui.placeOfTreatmentHint')}
        >
          <input id="c-place" value={form.place_of_treatment} onChange={set('place_of_treatment')} />
        </Field>

        <label className="check">
          <input
            type="checkbox" checked={form.declaration}
            onChange={(e) => setForm({ ...form, declaration: e.target.checked })}
          />
          <span>{t('ui.theDeclaration')}</span>
        </label>
        <p className="hint">{t('ui.declarationKept')}</p>
      </div>

      <Refusal>{refusal}</Refusal>

      <div className="row mt">
        <button type="submit" disabled={busy || !form.declaration}>
          {busy ? t('ui.saving') : t('ui.openTheCase')}
        </button>
        <button type="button" className="plain" onClick={onCancel}>{t('ui.cancel')}</button>
      </div>
    </form>
  );
}

/** How old somebody is today, from their birthday. Never stored. */
const ageFrom = (dob) => {
  if (!dob) return null;
  const born = new Date(dob);
  if (Number.isNaN(born.getTime())) return null;
  const now = new Date();
  let age = now.getFullYear() - born.getFullYear();
  const month = now.getMonth() - born.getMonth();
  if (month < 0 || (month === 0 && now.getDate() < born.getDate())) age -= 1;
  return age;
};

/** A patient who is not on file yet. Consent and the guardian are the point. */
function NewPatientFields({ value, lists, onChange }) {
  // From the birthday, not from a number somebody typed. Treatment runs
  // eighteen months: an age typed on the first day is wrong for most of it.
  const age = ageFrom(value.date_of_birth);
  const minor = age !== null && age < 18;
  const set = (k) => (e) => onChange({
    ...value, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value,
  });

  return (
    <>
      <div className="formrow">
        <Field label={t('col.patient_code')} htmlFor="c-pcode" hint={t('ui.patientCodeHint')}>
          <input id="c-pcode" required value={value.patient_code} onChange={set('patient_code')} />
        </Field>
        <Field label={t('col.patient_name')} htmlFor="c-pname">
          <input id="c-pname" required minLength={2} value={value.patient_name} onChange={set('patient_name')} />
        </Field>
      </div>

      <div className="formrow">
        <Field
          label={t('col.date_of_birth')}
          htmlFor="c-pdob"
          hint={age === null ? t('ui.dobHint') : `${age} ${t('ui.yearsOld')}`}
        >
          <input id="c-pdob" type="date" value={value.date_of_birth} onChange={set('date_of_birth')} />
        </Field>
        <Field label={t('col.sex')} htmlFor="c-psex">
          <select id="c-psex" value={value.sex} onChange={set('sex')}>
            <option value="">{t('ui.notSaid')}</option>
            <option value="female">{t('sex.female')}</option>
            <option value="male">{t('sex.male')}</option>
            <option value="other">{t('sex.other')}</option>
          </select>
        </Field>
      </div>

      {minor && (
        <div className="formrow">
          <Field label={t('col.guardian')} htmlFor="c-guardian" hint={t('ui.guardianNeeded')}>
            <input id="c-guardian" required value={value.guardian_name} onChange={set('guardian_name')} />
          </Field>
          <Field label={t('col.guardian_relationship')} htmlFor="c-grel">
            <input id="c-grel" value={value.guardian_relationship} onChange={set('guardian_relationship')} />
          </Field>
          <Field label={t('col.guardian_contact')} htmlFor="c-gcontact" hint={t('ui.guardianContactHint')}>
            <input id="c-gcontact" required value={value.guardian_contact} onChange={set('guardian_contact')} />
          </Field>
        </div>
      )}

      <div className="field check">
        <label htmlFor="c-consent">
          <input id="c-consent" type="checkbox" checked={value.consent} onChange={set('consent')} />
          {' '}{t('ui.consentRecorded')}
        </label>
        <p className="hint">{t('ui.consentExplained')}</p>
      </div>

      {value.consent && (
        <Field label={t('ui.howConsentGiven')} htmlFor="c-consentmethod">
          <select id="c-consentmethod" value={value.consent_method} onChange={set('consent_method')}>
            <option value="">{t('ui.chooseOne')}</option>
            {(lists?.consent_methods ?? []).map((k) => (
              <option key={k} value={k}>{t(`consent.${k}`)}</option>
            ))}
          </select>
        </Field>
      )}
    </>
  );
}

/** One case: what it is, where it has got to, and what may happen next. */
/**
 * A case's drawer: what has been uploaded, and the control to add more.
 *
 * It streams the file straight at the API with XMLHttpRequest rather than
 * fetch, for one reason: fetch cannot report how far a 200 MB video has got,
 * and an upload with no progress is an upload people cancel and start again.
 *
 * The capacity is asked for first and shown, because the portal runs on a
 * 512 MB database and "upload failed" after two minutes of a video is the
 * worst possible way to learn there was no room.
 */
function CaseFiles({ caseId, role, onChanged }) {
  const [rows, setRows] = useState(null);
  const [room, setRoom] = useState(null);
  const [kind, setKind] = useState('record');
  const [busy, setBusy] = useState(0);
  const [refusal, setRefusal] = useState(null);

  const mayAdd = [SOLE_CASE_RAISER, 'super_admin'].includes(role);

  const load = async () => {
    try {
      const [list, capacity] = await Promise.all([
        get(`/files?case_id=${encodeURIComponent(caseId)}&limit=100`),
        get('/files/capacity'),
      ]);
      setRows(list.rows ?? []);
      setRoom(capacity);
    } catch (err) {
      setRefusal(err.message);
    }
  };

  useEffect(() => { if (caseId) load(); }, [caseId]);

  const send = async (file) => {
    setRefusal(null);
    setBusy(1);
    try {
      await uploadFile(
        `/files?kind=${kind}&of=${encodeURIComponent(caseId)}`,
        file,
        (pct) => setBusy(Math.max(1, pct)),
      );
      await load();
      onChanged(t('ui.fileUploaded'));
    } catch (err) {
      setRefusal(err.message);
    } finally {
      setBusy(0);
    }
  };

  const sizes = room?.kinds?.find((k) => k.key === kind);
  const full = room?.level === 'full';

  return (
    <div className="step mt">
      <h3>{t('ui.theRecords')}</h3>

      <Refusal>{refusal}</Refusal>

      {rows && rows.length === 0 && <p className="hint">{t('ui.nothingUploadedYet')}</p>}

      {rows && rows.length > 0 && (
        <Table head={[
          { label: 'File' }, { label: 'Kind' }, { label: 'Size', num: true },
          { label: 'Uploaded' }, { label: 'State' }, { label: 'Action' },
        ]}>
          {rows.map((f) => (
            <tr key={f._id}>
              <td>{f.filename}</td>
              <td>{t(`ui.kind${f.kind.charAt(0).toUpperCase()}${f.kind.slice(1)}`, f.kind)}</td>
              <td className="num">{Math.max(1, Math.round(f.size_bytes / 1024))} KB</td>
              <td>{f.created_at ? formatDate(f.created_at) : '—'}</td>
              <td>{state(f.state)}</td>
              <td>
                {f.state === 'expired'
                  ? <span className="muted">{t('ui.retentionPassed')}</span>
                  : (
                    <button
                      type="button"
                      className="plain small"
                      onClick={() => downloadFile(`/files/${f._id}/content`, f.filename)
                        .catch((err) => setRefusal(err.message))}
                    >
                      {t('ui.download')}
                    </button>
                  )}
              </td>
            </tr>
          ))}
        </Table>
      )}

      {mayAdd && (
        <div className="mt">
          <div className="formrow">
            <Field label={t('col.kind')} htmlFor="f-kind">
              <select id="f-kind" value={kind} onChange={(e) => setKind(e.target.value)}>
                {CASE_FILES.map((k) => (
                  <option key={k.kind} value={k.kind}>{t(k.word)}</option>
                ))}
              </select>
            </Field>
            <Field label={t('ui.chooseFile')} htmlFor="f-file">
              <input
                id="f-file"
                type="file"
                disabled={busy > 0 || full}
                accept={CASE_FILES.find((k) => k.kind === kind)?.accept}
                onChange={(e) => { const f = e.target.files?.[0]; if (f) send(f); e.target.value = ''; }}
              />
            </Field>
          </div>

          {/* Said before anybody picks a file, not after. */}
          {sizes && (
            <p className="hint">
              {t('ui.upToSize')} {Math.round(sizes.max_bytes / (1024 * 1024))} MB.
              {room?.level === 'nearly_full'
                ? ` ${t('ui.storageNearlyFull')}`
                : ''}
            </p>
          )}
          {full && <p className="hint"><b>{t('ui.storageFull')}</b></p>}
          {busy > 0 && <p className="hint">{t('ui.uploading')} {busy}%</p>}
        </div>
      )}
    </div>
  );
}

/**
 * The channel partner's gate: releasing sets for production.
 *
 * Shown to the partner on a case the dentist has sealed, with the block's
 * balance beside it and the sets already released listed underneath — so the
 * two questions a partner actually has ("how many have I got left" and "what
 * have I already sent") are answered where the decision is made rather than
 * on another screen.
 *
 * The button is disabled with the reason beside it when the server would
 * refuse: an empty block, or no sets named. A control that would be refused
 * is a control that should not be pressable.
 */
function ReleaseSets({ theCase, role, onChanged }) {
  const [block, setBlock] = useState(null);
  const [range, setRange] = useState({ arch: 'both', set_from: '', set_to: '' });
  const [refusal, setRefusal] = useState(null);
  const [busy, setBusy] = useState(false);

  const mine = role === 'partner';
  const ready = theCase?.state === 'approved' || theCase?.state === 'in_production';

  // Its own account, asked for by name rather than built from an id. Scope
  // returns exactly one row to a partner — its own — so this is the partner's
  // reference without the screen ever handling a database id.
  const accounts = useRows(mine ? '/partners?limit=2' : null);
  const partnerRef = accounts.rows?.[0]?.ref ?? null;

  useEffect(() => {
    if (!mine || !ready || !partnerRef) return;
    let gone = false;
    get(`/aligner-credit/${partnerRef}`)
      .then((b) => { if (!gone) setBlock(b); })
      .catch((err) => { if (!gone) setRefusal(err.message); });
    return () => { gone = true; };
  }, [mine, ready, partnerRef, theCase?.state]);

  if (!mine || !ready) return null;

  const from = Number(range.set_from);
  const to = Number(range.set_to);
  const sets = from >= 1 && to >= from ? to - from + 1 : 0;
  const wants = sets * (range.arch === 'both' ? 2 : 1);
  const left = block?.balance ?? 0;
  const short = wants > 0 && wants > left;

  // Only this case's releases, out of the whole block.
  const already = (block?.rows ?? []).filter(
    (r) => r.kind === 'consumed' && r.case_ref === theCase?.ref,
  );

  const send = async () => {
    setBusy(true);
    setRefusal(null);
    try {
      const out = await post(`/cases/${theCase.ref}/release`, {
        arch: range.arch, set_from: from, set_to: to,
      });
      setRange({ arch: 'both', set_from: '', set_to: '' });
      setBlock(await get(`/aligner-credit/${partnerRef}`));
      onChanged(`${t('ui.setsReleased')} ${out.aligners} · ${t('ui.blockFiled')} ${out.balance}`);
    } catch (err) {
      setRefusal(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="step mt">
      <h3>{t('ui.releaseSets')}</h3>
      <p className="hint">{t('ui.releaseExplained')}</p>

      <Refusal>{refusal ?? accounts.refusal}</Refusal>

      <dl className="facts">
        <div><dt>{t('col.leftInBlock')}</dt><dd><b>{left}</b></dd></div>
        {wants > 0 && (
          <div><dt>{t('col.aligners')}</dt><dd>{wants}</dd></div>
        )}
      </dl>

      <div className="formrow">
        <Field label={t('col.arch')} htmlFor="rel-arch">
          <select
            id="rel-arch"
            value={range.arch}
            onChange={(e) => setRange({ ...range, arch: e.target.value })}
          >
            <option value="both">{t('ui.arch_both')}</option>
            <option value="upper">{t('ui.arch_upper')}</option>
            <option value="lower">{t('ui.arch_lower')}</option>
          </select>
        </Field>
        <Field label={t('col.setFrom')} htmlFor="rel-from">
          <input
            id="rel-from" type="number" min="1" value={range.set_from}
            onChange={(e) => setRange({ ...range, set_from: e.target.value })}
          />
        </Field>
        <Field label={t('col.setTo')} htmlFor="rel-to">
          <input
            id="rel-to" type="number" min="1" value={range.set_to}
            onChange={(e) => setRange({ ...range, set_to: e.target.value })}
          />
        </Field>
      </div>

      <div className="row">
        <button type="button" disabled={busy || sets < 1 || short} onClick={send}>
          {t('ui.releaseThem')}
        </button>
        {sets < 1 && <span className="hint">{t('ui.nameTheSets')}</span>}
        {short && (
          <span className="hint">
            {t('ui.shortBy')} {wants - left}
          </span>
        )}
      </div>

      {already.length > 0 && (
        <Table head={[{ label: 'Row' }, { label: 'When' }, { label: 'Sets' }, { label: 'Aligners' }]}>
          {already.map((r) => (
            <tr key={r.credit_ref}>
              <td className="ref">{r.credit_ref}</td>
              <td>{r.at ? formatDate(r.at) : '—'}</td>
              <td>{r.set_from}–{r.set_to} · {t(`ui.arch_${r.arch}`, r.arch)}</td>
              <td className="num">{r.aligners}</td>
            </tr>
          ))}
        </Table>
      )}
    </div>
  );
}

/**
 * The history of the case, with the action on the line it belongs to.
 *
 * Built 06-12-2026, from the Doctor Site the dentist's interface was asked
 * to work like. The thing worth copying is not the list — it is that the
 * plan is opened from the line that says it was approved, and the
 * consignment read off the line that says it shipped. Nobody goes hunting on
 * another screen for the thing that belongs to the moment they are reading.
 *
 * The server assembles the lines and sends keys, not sentences, so this is
 * the same screen in all ten languages. Nothing here decides what happened.
 */
function CaseTimeline({ caseRef, onShowRecords }) {
  const [data, setData] = useState(null);
  const [refusal, setRefusal] = useState(null);
  const [open, setOpen] = useState(null);

  useEffect(() => {
    let gone = false;
    setData(null);
    if (!caseRef) return undefined;
    get(`/cases/${encodeURIComponent(caseRef)}/timeline`)
      .then((d) => !gone && setData(d))
      .catch((e) => !gone && setRefusal(e.message));
    return () => { gone = true; };
  }, [caseRef]);

  const standing = data?.standing;
  const lines = data?.lines ?? [];

  return (
    <div className="step mt">
      <h3>{t('ui.caseHistory')}</h3>
      <Refusal>{refusal}</Refusal>

      {standing && (
        <div className="standing">
          <p className="standingword">{t(standing.key, '—')}</p>
          {/* The bar says how far along, and nothing about how long is left:
              the portal does not know that and should not look as if it
              does. */}
          <div
            className="bar"
            role="progressbar"
            aria-valuenow={standing.step}
            aria-valuemin={0}
            aria-valuemax={standing.of}
            aria-label={t(standing.key, '')}
          >
            <span style={{ width: `${Math.round((standing.step / standing.of) * 100)}%` }} />
          </div>
          <p className="hint">{standing.step} {t('ui.stepOf')} {standing.of}</p>
        </div>
      )}

      {data && lines.length === 0 && <p className="hint">{t('ui.nothingYetOnCase')}</p>}

      <ol className="timeline">
        {lines.map((line, i) => {
          const id = `${line.key}-${line.at}-${i}`;
          return (
            <li key={id}>
              <div className="when">{formatDate(line.at)}</div>
              <div className="what">
                <p className="said">{t(line.key, line.key)}</p>
                {line.by_name && <p className="hint">{line.by_name}</p>}
                {line.reason && <p className="hint">{line.reason}</p>}

                {line.action === 'records' && (
                  <button type="button" className="plain small" onClick={onShowRecords}>
                    {line.count} {t('ui.recordsWord')}
                  </button>
                )}

                {line.action === 'plan' && (
                  <button
                    type="button"
                    className="plain small"
                    onClick={() => setOpen(open === id ? null : id)}
                  >
                    {t('ui.openThePlan')}
                  </button>
                )}

                {line.action === 'plan' && open === id && (
                  // Opened here rather than on another screen. The dentist is
                  // reading the case with the patient in the chair; sending
                  // them elsewhere to watch the film loses both of them.
                  <PlanFilm plan={{
                    plan_file_id: line.plan_file_id,
                    case_ref: data?.ref,
                  }}
                  />
                )}

                {line.action === 'tracking' && (
                  // The courier and the waybill, as text. No tracking link:
                  // the portal has no per-courier address to send anybody to,
                  // and a button that goes nowhere is worse than none.
                  <p className="waybill">{line.courier} · <b>{line.waybill}</b></p>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function OneCase({ theCase, patientName, role, onChanged, onClose }) {
  const [c, setC] = useState(theCase);
  const [refusal, setRefusal] = useState(null);
  const [busy, setBusy] = useState(false);
  // The records are already on this page, so the timeline's records line
  // brings them into view rather than opening a second copy of them.
  const records = React.useRef(null);

  useEffect(() => { setC(theCase); }, [theCase?._id]);

  const moves = (MOVES[c?.state] ?? []).filter((m) => m.roles.includes(role));
  const mayCancel = CANCELLABLE.includes(c?.state)
    && ['dentist', 'admin', 'super_admin'].includes(role);

  const act = async (fn, message) => {
    setBusy(true);
    setRefusal(null);
    try {
      const out = await fn();
      if (out && out._id) setC(out);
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
          <h2>{c?.ref}</h2>
          <p className="sub">
            {patientName} · {t(`state.${c?.state}`)}
            {c?.state_changed_at ? ` · ${formatDate(c.state_changed_at)}` : ''}
          </p>
        </div>
        <button type="button" className="plain small" onClick={onClose}>{t('ui.close')}</button>
      </div>

      <Refusal>{refusal}</Refusal>

      <dl className="facts">
        <div><dt>{t('col.supply')}</dt><dd>{t(SUPPLY[c?.supply_type] ?? '', c?.supply_type ?? '—')}</dd></div>
        <div><dt>{t('col.product')}</dt><dd>{c?.product ?? '—'}</dd></div>
        <div><dt>{t('col.chiefConcern')}</dt><dd>{c?.rx?.chief_concern ?? c?.prescription ?? <span className="muted">{t('ui.notYet')}</span>}</dd></div>

        <div><dt>{t('col.needed_by')}</dt><dd>{c?.needed_by ? formatDate(c.needed_by) : '—'}</dd></div>
      </dl>

      {c?.rx?.chief_concern && (
        <div className="step mt">
          <h3>{t('ui.theRx')}</h3>
          <dl className="facts">
            <div><dt>{t('col.canineRight')}</dt><dd>{t(`ui.occl_${c.rx.canine_right}`, '—')}</dd></div>
            <div><dt>{t('col.canineLeft')}</dt><dd>{t(`ui.occl_${c.rx.canine_left}`, '—')}</dd></div>
            <div><dt>{t('col.molarRight')}</dt><dd>{t(`ui.occl_${c.rx.molar_right}`, '—')}</dd></div>
            <div><dt>{t('col.molarLeft')}</dt><dd>{t(`ui.occl_${c.rx.molar_left}`, '—')}</dd></div>
            <div><dt>{t('col.ipr')}</dt><dd>{t(`ui.ipr_${c.rx.ipr}`, '—')}</dd></div>
            <div><dt>{t('col.attachments')}</dt><dd>{t(`ui.att_${c.rx.attachments}`, '—')}</dd></div>
            <div><dt>{t('col.midlineUpper')}</dt><dd>{t(`ui.mid_${c.rx.midline_upper}`, '—')}</dd></div>
            <div><dt>{t('col.midlineLower')}</dt><dd>{t(`ui.mid_${c.rx.midline_lower}`, '—')}</dd></div>
            <div><dt>{t('col.overbite')}</dt><dd>{t(`ui.vert_${c.rx.overbite}`, '—')}</dd></div>
            <div><dt>{t('col.overjet')}</dt><dd>{t(`ui.vert_${c.rx.overjet}`, '—')}</dd></div>
            <div><dt>{t('col.archUpper')}</dt><dd>{t(`ui.arch_form_${c.rx.arch_form_upper}`, '—')}</dd></div>
            <div><dt>{t('col.archLower')}</dt><dd>{t(`ui.arch_form_${c.rx.arch_form_lower}`, '—')}</dd></div>
            <div>
              <dt>{t('col.crossbite')}</dt>
              <dd>{c.rx.crossbite?.length
                ? c.rx.crossbite.map((s) => t(`ui.xbite_${s}`, s)).join(', ')
                : t('ui.none')}
              </dd>
            </div>
            {/* The one worth making loud: an implant or a bridge abutment the
                planner must not touch. Late is expensive. */}
            <div>
              <dt>{t('col.doNotMove')}</dt>
              <dd>{c.rx.do_not_move?.length
                ? <b>{c.rx.do_not_move.join(', ')}</b>
                : t('ui.none')}
              </dd>
            </div>
            <div>
              <dt>{t('col.extractions')}</dt>
              <dd>{c.rx.extractions?.length ? c.rx.extractions.join(', ') : t('ui.none')}</dd>
            </div>
          </dl>
          {c?.prescription && <p className="hint">{c.prescription}</p>}
        </div>
      )}

      <CaseTimeline
        caseRef={c?.ref}
        onShowRecords={() => records.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
      />

      <div ref={records}>
        <CaseFiles caseId={c?._id} role={role} onChanged={onChanged} />
      </div>

      <ReleaseSets theCase={c} role={role} onChanged={onChanged} />

      {/* What happens next, and who it is waiting on. */}
      <div className="step mt">
        <h3>{t('ui.whatNext')}</h3>
        {moves.length === 0
          ? <p className="hint">{t('ui.waitingOnSomebodyElse')}</p>
          : (
            <div className="row">
              {moves.map((m) => (
                <button
                  key={m.to}
                  type="button"
                  disabled={busy}
                  onClick={() => act(
                    () => post(`/cases/${c.ref}/state`, { to: m.to }),
                    t('ui.caseMoved'),
                  )}
                >
                  {t(m.word)}
                </button>
              ))}
            </div>
          )}

        {mayCancel && (
          <div className="row">
            <button
              type="button"
              className="plain"
              disabled={busy}
              onClick={() => {
                const reason = window.prompt(t('ui.reasonPrompt'));
                if (!reason || reason.trim().length < 5) return;
                act(
                  () => post(`/cases/${c.ref}/state`, { to: 'cancelled', reason: reason.trim() }),
                  t('ui.caseCancelled'),
                );
              }}
            >
              {t('ui.cancelCase')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// M04 · Dentists and patients
// ---------------------------------------------------------------------------

export function People({ me }) {
  const dentists = useRows('/dentists?limit=200');
  const patients = useRows('/patients?limit=200');
  const [note, setNote] = useState(null);
  const [refusal, setRefusal] = useState(null);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);

  const role = me?.me?.role;
  const held = me?.menu?.find((m) => m.key === 'M04')?.level ?? 0;
  const mayWork = held >= 2 && Boolean(me?.me?.partner_id);
  const mayErase = role === 'admin' || role === 'super_admin';
  // Approving a dentist is saying their council registration is real, which
  // is why it is Admin's and not the partner's or the program head's.
  const mayApprove = role === 'admin' || role === 'super_admin';
  const mayEscalate = role === 'sales_program_head';

  const act = async (fn, message, reload) => {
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

  return (
    <>
      <h1>{t('module.M04')}</h1>
      <p className="sub">{t('ui.peopleExplained')}</p>

      <Refusal>{refusal}</Refusal>
      <Done>{note}</Done>

      <h2 className="mt">{t('ui.dentists')}</h2>
      {mayWork && !adding && (
        <div className="row">
          <button type="button" onClick={() => setAdding(true)}>{t('ui.addDentist')}</button>
        </div>
      )}
      {adding && (
        <AddDentist
          busy={busy}
          lists={me?.lists}
          onSave={(body) => act(
            () => post('/dentists', body),
            t('ui.dentistAdded'),
            dentists.reload,
          ).then(() => setAdding(false))}
          onCancel={() => setAdding(false)}
        />
      )}

      <Table head={[
        { label: 'Name' }, { label: 'Registration' }, { label: 'Clinic' },
        { label: 'City' }, { label: 'State' }, { label: 'Action' },
      ]}>
        {/* Anything waiting for approval comes first, and an escalated one
            before that: the point of escalating is to be seen. */}
        {[...(dentists.rows ?? [])].sort((a, b) => {
          const rank = (d) => (d.escalated_at ? 0 : (d.state === 'proposed' ? 1 : 2));
          return rank(a) - rank(b);
        }).map((d) => (
          <tr key={d._id}>
            <td>
              <b>{d.name}</b>
              {d.escalated_at && (
                <> · <span style={{ color: 'var(--red)' }}>{t('ui.escalated')}</span></>
              )}
            </td>
            <td>
              {d.registration_number ?? '—'}
              {d.registration_verified_at
                ? <> · <span className="state">{t('ui.checked')}</span></>
                : <> · <span className="muted">{t('ui.notChecked')}</span></>}
            </td>
            <td>{d.clinic ?? (d.practice_type === 'visiting_consultant' ? t('practice.visiting_consultant') : '—')}</td>
            <td>{d.city ?? '—'}</td>
            <td>{state(d.state)}</td>
            <td>
              <div className="row">
                {mayApprove && d.state === 'proposed' && !d.registration_verified_at && (
                  <button
                    type="button" className="plain small" disabled={busy}
                    onClick={() => act(
                      () => post(`/dentists/${d.ref}/registration-checked`, {}),
                      t('ui.registrationChecked'),
                      dentists.reload,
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
                      dentists.reload,
                    )}
                  >
                    {t('ui.approveDentist')}
                  </button>
                )}
                {mayEscalate && d.state === 'proposed' && !d.escalated_at && (
                  <button
                    type="button" className="plain small" disabled={busy}
                    onClick={() => {
                      const reason = window.prompt(t('ui.escalationReasonPrompt'));
                      if (!reason || reason.trim().length < 5) return;
                      act(
                        () => post(`/dentists/${d.ref}/escalate`, { reason: reason.trim() }),
                        t('ui.escalationRaised'),
                        dentists.reload,
                      );
                    }}
                  >
                    {t('ui.escalate')}
                  </button>
                )}
                {mayWork && ['active', 'inactive'].includes(d.state) && (
                  <button
                    type="button"
                    className="plain small"
                    disabled={busy}
                    onClick={() => act(
                      () => post(`/dentists/${d.ref}/state`, {
                        to: d.state === 'active' ? 'inactive' : 'active',
                      }),
                      t('ui.dentistUpdated'),
                      dentists.reload,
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
      {dentists.rows && dentists.rows.length === 0 && <div className="empty">{t('ui.noDentistsYet')}</div>}

      <h2 className="mt">{t('ui.patients')}</h2>
      <p className="hint">{t('ui.patientsAreMinimal')}</p>
      <Table head={[
        { label: 'Code' }, { label: 'Name' }, { label: 'Age', num: true },
        { label: 'Consent' }, { label: 'State' }, { label: 'Action' },
      ]}>
        {patients.rows?.map((p) => (
          <tr key={p._id}>
            <td className="ref">{p.patient_code}</td>
            <td>{p.patient_name}</td>
            <td className="num">{ageFrom(p.date_of_birth) ?? '—'}</td>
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
              {mayErase && p.state !== 'erased' && (
                <button
                  type="button"
                  className="plain small"
                  disabled={busy}
                  onClick={() => {
                    const reason = window.prompt(t('ui.erasureReasonPrompt'));
                    if (!reason || reason.trim().length < 5) return;
                    act(
                      () => post(`/patients/${p._id}/state`, { to: 'erased', reason: reason.trim() }),
                      t('ui.patientErased'),
                      patients.reload,
                    );
                  }}
                >
                  {t('ui.erase')}
                </button>
              )}
            </td>
          </tr>
        ))}
      </Table>
      {patients.rows && patients.rows.length === 0 && <div className="empty">{t('ui.noPatientsYet')}</div>}
    </>
  );
}

function AddDentist({ busy, lists, onSave, onCancel }) {
  const [form, setForm] = useState({
    name: '', registration_number: '', state_council: '', practice_type: 'own_clinic',
    mobile: '', email: '', clinic: '', clinic_address: '', clinic_gstin: '',
    qualification: '', years_of_practice: '', city: '', clinic_state: '',
    pin_code: '', consent: false,
  });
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
