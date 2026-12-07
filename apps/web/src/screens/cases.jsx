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
  OCCLUSAL_CLASSES, MIDLINE_INTENTS,
  VERTICAL_INTENTS, ARCH_FORMS, CROSSBITE_SITES, STATES, runGuards, LIFECYCLES,
  ARCHES_TREATED, TREATMENT_GOALS, CROWDING_PLANS, PASSIVE_ARCHES,
} from '@avm/core';
import {
  AskLine, Done, Field, FilterChip, MASK, Opened, Pager, Parent, Refusal, Search, Table,
  canReach, state, useBrowse, useRows, WhoseTurn,
} from '../common.jsx';
import { PlanFilm, RecordRequests, ClinicalQueries } from './plans.jsx';

const SUPPLY = { full: 'ui.fullSupply', phased: 'ui.phasedSupply' };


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

// The guards this screen can answer for itself: both read nothing but the
// case and how many records are on it, and the case panel holds both.
const ANSWERABLE_HERE = ['records_present', 'prescription_present'];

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

export function Cases({ me, opened, drill }) {
  const patient = opened?.patient ?? null;
  const dentist = opened?.dentist ?? null;
  const browse = useBrowse('/cases', {
    filters: { patient: patient?.ref, dentist: dentist?.ref },
  });
  const { rows, total, refusal, reload } = browse;
  // The patient and the dentist come back on the row, resolved by the
  // server in one lookup per page. This screen used to fetch every patient
  // the viewer could see and match them up here — which worked while a
  // partner had thirty of them, quietly stopped at the two-hundredth, and
  // logged a 404 on every screen for the six roles that may read a case but
  // not a patient.
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState(null);
  const [note, setNote] = useState(null);

  // Never the id. A patient this reader may not see is a line left out,
  // not a database key put in front of somebody.
  const nameOf = (c) => c.patient?.name ?? c.patient_name ?? '—';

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

      <FilterChip
        label={t('col.patient')}
        value={patient?.name}
        onClear={() => drill?.('M10', null)}
      />
      <FilterChip
        label={t('col.dentist')}
        value={dentist?.name}
        onClear={() => drill?.('M10', null)}
      />

      <Search
        value={browse.q}
        onChange={browse.setQ}
        onClear={browse.clear}
        forgave={browse.forgave}
        hint={t('ui.searchCasesOn')}
      />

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
          }}
          onCancel={() => setAdding(false)}
        />
      )}

      <div className="mt">
        <Table
          browse={browse}
          empty={rows && rows.length === 0
            ? (browse.q ? t('ui.nothingFound') : t('ui.nothingHereYet'))
            : null}
          head={[
            { label: 'Case', key: 'ref' },
            { label: 'Patient' },
            { label: 'Dentist' },
            { label: 'Supply' },
            { label: 'State', key: 'state' },
            { label: 'Needed by', key: 'needed_by' },
            { label: 'Aligners', num: true },
            { label: 'Action' },
          ]}
        >
          {rows?.map((c) => (
            <tr key={c._id}>
              <td className="ref">{c.ref}</td>
              <td>
                <Parent
                  of={c.patient ?? { name: nameOf(c) }}
                  onOpen={c.patient ? (p) => drill?.('M27', { patient: p }) : undefined}
                />
              </td>
              <td>
                <Parent
                  of={c.dentist}
                  onOpen={(d) => drill?.('M04', { dentist: d })}
                />
              </td>
              <td>{t(SUPPLY[c.supply_type] ?? '', c.supply_type ?? '—')}</td>
              <td>{state(c.state)}</td>
              <td>{c.needed_by ? formatDate(c.needed_by) : '—'}</td>
              {/* What this case has drawn from the block, not what it
                  cost: we sell aligners, not cases, so the money is on the
                  block's invoice. The column read COST and showed a dash on
                  every row to every role, because `cost_paise` was declared
                  and never written. */}
              <td className="num">{c.aligners_used ?? 0}</td>
              <td>
                <button
                  type="button"
                  className="plain small"
                  onClick={() => setOpen(open === c._id ? null : c._id)}
                >
                  {open === c._id ? t('ui.close') : t('ui.open')}
                </button>
                {/* The last hop of the chain, 07-12-2026. Gaurav walked it
                  * out loud: a channel partner opens its dentists, a dentist
                  * its patients, a patient its cases — and then it stopped.
                  * Every other step had its control and this one did not,
                  * though the plans screen has filtered by case since it was
                  * written and the reverse hop, plan back to case, was
                  * already there. */}
                {canReach(me, 'M11') && (
                  <button
                    type="button"
                    className="plain small"
                    onClick={() => drill?.('M11', { case: { ref: c.ref, name: c.ref } })}
                  >
                    {t('ui.seeThePlans')}
                  </button>
                )}
              </td>
            </tr>
          ))}
        </Table>
      </div>

      <Pager browse={browse} />

      {open && (
        <Opened what={open}>
          <OneCase
            theCase={rows.find((c) => c._id === open)}
            patientName={nameOf(rows.find((c) => c._id === open) ?? {})}
            role={role}
            me={me}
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
  // Asked for only where the viewer may have them. A role that may raise a
  // case can read both; guarding anyway keeps a future grid change from
  // turning this form into two silent 404s and two empty dropdowns.
  const patients = useRows(canReach(me, 'M27') && '/patients?limit=200');

  const [step, setStep] = useState(1);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState(null);

  const [patientId, setPatientId] = useState('');
  const [newPatient, setNewPatient] = useState(null);
  const [form, setForm] = useState({
    supply_type: 'full', product: 'aligner', needed_by: '',
    place_of_treatment: '', declaration: false,
  });

  // The prescription sheet. Two answers are required — the chief complaint
  // and the expected aligner count — and everything else opens blank.
  //
  // It used to open on "maintain" for the midlines, the bite and the arch
  // forms, on the reasoning that a dentist who does not mention them means
  // leave them as they are. Gaurav, 07-12-2026, going through the form as
  // the treating dentist: "I am getting stopped at each and every level."
  // He was right twice over. A dropdown with no blank cannot be left
  // unanswered, so it reads as compulsory even where nothing refuses it;
  // and worse, it wrote "maintain" into the clinical sheet as though the
  // dentist had examined and said so. A defaulted clinical finding is not a
  // convenience, it is a finding nobody made. Blank means blank, and the
  // planner reads the occlusion off the OPG and the photographs.
  const [rx, setRx] = useState({
    chief_concern: '',
    aligners_expected: '',
    case_paper_no: '',
    additional_instructions: '',
    canine_right: '', canine_left: '', molar_right: '', molar_left: '',
    midline_upper: '', midline_lower: '',
    overbite: '', overjet: '',
    arch_form_upper: '', arch_form_lower: '',
    crossbite: [], do_not_move: '', extractions: '',
    // The five of 08-12-2026. Blank by default like the rest of the sheet:
    // an answer the dentist has not given must not look like one they have.
    arches: '', goal: '', crowding_plan: '', passive_arch: '', pontics: '',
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
      const p = patientId || (await post('/patients', patientBody(newPatient)))._id;

      // The dentist comes from the signed-in chair, not from this form:
      // a dentist works through exactly one partner, and asking them to
      // pick is asking them to get the billing wrong.
      const out = await post('/cases', {
        patient_id: String(p),
        supply_type: form.supply_type,
        product: form.product.trim(),

        rx: {
          ...Object.fromEntries(
            Object.entries(rx).filter(([k, v]) => typeof v === 'string' && v !== ''
              && k !== 'do_not_move' && k !== 'extractions' && k !== 'pontics'),
          ),
          crossbite: rx.crossbite,
          do_not_move: teeth(rx.do_not_move),
          extractions: teeth(rx.extractions),
          pontics: teeth(rx.pontics),
          // A number, not the string the input gives back. The route takes an
          // integer and a quoted "24" is refused as a field error, which
          // reads to a dentist like a typo in their own entry.
          aligners_expected: rx.aligners_expected === '' ? null : Number(rx.aligners_expected),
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
                setNewPatient({ ...BLANK_PATIENT });
              } else { setNewPatient(null); setPatientId(e.target.value); }
            }}
          >
            <option value="">{t('ui.choosePatient')}</option>
            <option value="new">{t('ui.aNewPatient')}</option>
            {patients.rows?.map((p) => (
              <option key={p._id} value={p._id}>
                {p.ref}{p.patient_code ? ` · ${p.patient_code}` : ''} — {p.patient_name}
              </option>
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
            Two answers are required and the server refuses the case without
            them: the chief complaint and how many aligners the dentist
            expects. Everything below them is optional, from Dr. Kanchan on
            07-12-2026 — a planner reads the occlusion off the OPG and the
            photographs, and twelve compulsory dropdowns produce a dentist
            picking the first option in each rather than a better
            prescription. The rest open on "maintain", which is what a
            dentist who does not mention them means. */}
        <Field label={t('col.chiefConcern')} htmlFor="rx-concern" hint={t('ui.chiefConcernHint')}>
          <input id="rx-concern" required value={rx.chief_concern} onChange={setRxField('chief_concern')} />
        </Field>

        <div className="formrow">
          <Field label={t('col.alignersExpected')} htmlFor="rx-count" hint={t('ui.alignersExpectedHint')}>
            <input
              id="rx-count" type="number" min={1} max={200} required
              value={rx.aligners_expected} onChange={setRxField('aligners_expected')}
            />
          </Field>
          <Field label={t('col.casePaperNo')} htmlFor="rx-paper" hint={t('ui.casePaperNoHint')}>
            <input id="rx-paper" value={rx.case_paper_no} onChange={setRxField('case_paper_no')} />
          </Field>
        </div>

        <p className="hint">{t('ui.findingsOptional')}</p>

        <div className="formrow">
          <Field label={t('col.canineRight')} htmlFor="rx-cr">
            <select id="rx-cr" value={rx.canine_right} onChange={setRxField('canine_right')}>
              <option value="">{t('ui.choose')}</option>
              {OCCLUSAL_CLASSES.map((c) => <option key={c} value={c}>{t(`ui.occl_${c}`)}</option>)}
            </select>
          </Field>
          <Field label={t('col.canineLeft')} htmlFor="rx-cl">
            <select id="rx-cl" value={rx.canine_left} onChange={setRxField('canine_left')}>
              <option value="">{t('ui.choose')}</option>
              {OCCLUSAL_CLASSES.map((c) => <option key={c} value={c}>{t(`ui.occl_${c}`)}</option>)}
            </select>
          </Field>
          <Field label={t('col.molarRight')} htmlFor="rx-mr">
            <select id="rx-mr" value={rx.molar_right} onChange={setRxField('molar_right')}>
              <option value="">{t('ui.choose')}</option>
              {OCCLUSAL_CLASSES.map((c) => <option key={c} value={c}>{t(`ui.occl_${c}`)}</option>)}
            </select>
          </Field>
          <Field label={t('col.molarLeft')} htmlFor="rx-ml">
            <select id="rx-ml" value={rx.molar_left} onChange={setRxField('molar_left')}>
              <option value="">{t('ui.choose')}</option>
              {OCCLUSAL_CLASSES.map((c) => <option key={c} value={c}>{t(`ui.occl_${c}`)}</option>)}
            </select>
          </Field>
        </div>

        {/* No IPR and no attachments here.
            Gaurav, 07-12-2026, reading the form as the treating dentist:
            "this IPR — not allowed, as needed, front teeth only, back teeth
            only — that should not be there. Attachment also."
            Both are planning decisions, not prescriptions. How much enamel to
            take between which teeth, and where to bond an attachment, are
            worked out from the setup once the movement is planned — they are
            the planner's output, and they come back to the dentist on the
            plan as the IPR chart and the attachment list, which is where the
            dentist agrees or refuses them. Asking at intake put the question
            before anybody could answer it, and the answer was then carried
            around as though it had been a clinical instruction.
            The occlusion above stays: that is examined in the chair and
            nowhere else. */}

        <div className="formrow">
          <Field label={t('col.midlineUpper')} htmlFor="rx-mu">
            <select id="rx-mu" value={rx.midline_upper} onChange={setRxField('midline_upper')}>
              <option value="">{t('ui.choose')}</option>
              {MIDLINE_INTENTS.map((c) => <option key={c} value={c}>{t(`ui.mid_${c}`)}</option>)}
            </select>
          </Field>
          <Field label={t('col.midlineLower')} htmlFor="rx-mlo">
            <select id="rx-mlo" value={rx.midline_lower} onChange={setRxField('midline_lower')}>
              <option value="">{t('ui.choose')}</option>
              {MIDLINE_INTENTS.map((c) => <option key={c} value={c}>{t(`ui.mid_${c}`)}</option>)}
            </select>
          </Field>
          <Field label={t('col.overbite')} htmlFor="rx-ob">
            <select id="rx-ob" value={rx.overbite} onChange={setRxField('overbite')}>
              <option value="">{t('ui.choose')}</option>
              {VERTICAL_INTENTS.map((c) => <option key={c} value={c}>{t(`ui.vert_${c}`)}</option>)}
            </select>
          </Field>
          <Field label={t('col.overjet')} htmlFor="rx-oj">
            <select id="rx-oj" value={rx.overjet} onChange={setRxField('overjet')}>
              <option value="">{t('ui.choose')}</option>
              {VERTICAL_INTENTS.map((c) => <option key={c} value={c}>{t(`ui.vert_${c}`)}</option>)}
            </select>
          </Field>
        </div>

        <div className="formrow">
          <Field label={t('col.archUpper')} htmlFor="rx-au">
            <select id="rx-au" value={rx.arch_form_upper} onChange={setRxField('arch_form_upper')}>
              <option value="">{t('ui.choose')}</option>
              {ARCH_FORMS.map((c) => <option key={c} value={c}>{t(`ui.arch_form_${c}`)}</option>)}
            </select>
          </Field>
          <Field label={t('col.archLower')} htmlFor="rx-al">
            <select id="rx-al" value={rx.arch_form_lower} onChange={setRxField('arch_form_lower')}>
              <option value="">{t('ui.choose')}</option>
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

        {/* The five Gaurav added on 08-12-2026, after asking what the major
            systems ask that this form did not. All optional, like the rest
            of the sheet, and blank by default — an answer the dentist has
            not given must not look like one they have. */}
        <div className="formrow">
          <Field label={t('col.arches')} htmlFor="rx-arch" hint={t('ui.archesHint')}>
            <select id="rx-arch" value={rx.arches} onChange={setRxField('arches')}>
              <option value="">{t('ui.choose')}</option>
              {ARCHES_TREATED.map((c) => <option key={c} value={c}>{t(`ui.arches_${c}`)}</option>)}
            </select>
          </Field>
          <Field label={t('col.goal')} htmlFor="rx-goal" hint={t('ui.goalHint')}>
            <select id="rx-goal" value={rx.goal} onChange={setRxField('goal')}>
              <option value="">{t('ui.choose')}</option>
              {TREATMENT_GOALS.map((c) => <option key={c} value={c}>{t(`ui.goal_${c}`)}</option>)}
            </select>
          </Field>
        </div>

        <div className="formrow">
          <Field label={t('col.crowdingPlan')} htmlFor="rx-crowd" hint={t('ui.crowdingPlanHint')}>
            <select id="rx-crowd" value={rx.crowding_plan} onChange={setRxField('crowding_plan')}>
              <option value="">{t('ui.choose')}</option>
              {CROWDING_PLANS.map((c) => <option key={c} value={c}>{t(`ui.crowding_${c}`)}</option>)}
            </select>
          </Field>
          <Field label={t('col.passiveArch')} htmlFor="rx-pass" hint={t('ui.passiveArchHint')}>
            <select id="rx-pass" value={rx.passive_arch} onChange={setRxField('passive_arch')}>
              <option value="">{t('ui.choose')}</option>
              {PASSIVE_ARCHES.map((c) => <option key={c} value={c}>{t(`ui.passive_${c}`)}</option>)}
            </select>
          </Field>
        </div>

        <div className="formrow">
          <Field label={t('col.pontics')} htmlFor="rx-pon" hint={t('ui.ponticsHint')}>
            <input id="rx-pon" value={rx.pontics} onChange={setRxField('pontics')} placeholder="36, 46" />
          </Field>
        </div>

        {/* Additional instructions, which is where Dr. Kanchan put everything
            the fields do not ask for: "if the doctor wants to mention
            anything, they can add it in the additional instructions."
            It stands where the old free-text "prescription" box used to —
            Gaurav, 07-12-2026: "then what is this prescription?" Two notes
            boxes on one sheet is one box too many, and the one with a name
            that means the whole sheet was the wrong one to keep. The column
            itself stays, read-only, for cases opened before today. */}
        <Field
          label={t('col.additionalInstructions')}
          htmlFor="rx-more"
          hint={t('ui.additionalInstructionsHint')}
        >
          <textarea
            id="rx-more" rows={3} maxLength={2000}
            value={rx.additional_instructions}
            onChange={setRxField('additional_instructions')}
          />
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
export const ageFrom = (dob) => {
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
/** A blank patient, so the new-case form and the patients screen agree. */
export const BLANK_PATIENT = {
  patient_code: '', patient_name: '', date_of_birth: '', sex: '',
  guardian_name: '', guardian_relationship: '', guardian_contact: '',
  consent: false, consent_method: '',
};

/**
 * What the patients route wants, from what the fields collected.
 *
 * Written once and shared, because the API refuses a patient on four
 * separate grounds — consent, how consent was given, a guardian's name and a
 * way to reach them — and a second copy of this mapping is a second place
 * for one of those to be dropped.
 */
export const patientBody = (v) => ({
  patient_code: v.patient_code.trim() || null,
  patient_name: v.patient_name.trim(),
  ...(v.date_of_birth ? { date_of_birth: v.date_of_birth } : {}),
  ...(v.sex ? { sex: v.sex } : {}),
  guardian_name: v.guardian_name?.trim() || null,
  guardian_relationship: v.guardian_relationship?.trim() || null,
  guardian_contact: v.guardian_contact?.trim() || null,
  consent: Boolean(v.consent),
  ...(v.consent_method ? { consent_method: v.consent_method } : {}),
});

/**
 * What a correction is allowed to carry.
 *
 * Narrower than `patientBody` on purpose, and it matches the route, which
 * refuses anything else outright: the chair is not here, because moving a
 * patient to another dentist is a transfer and takes their cases with it;
 * and consent is not here, because consent happened at a moment by a method
 * and cannot be amended into existence afterwards.
 */
export const patientCorrection = (v) => ({
  patient_code: v.patient_code.trim() || null,
  patient_name: v.patient_name.trim(),
  date_of_birth: v.date_of_birth || null,
  sex: v.sex || undefined,
  guardian_name: v.guardian_name?.trim() || null,
  guardian_relationship: v.guardian_relationship?.trim() || null,
  guardian_contact: v.guardian_contact?.trim() || null,
});

/** The date input wants YYYY-MM-DD; the record holds a date. */
export const forDateInput = (d) => {
  if (!d) return '';
  const when = new Date(d);
  return Number.isNaN(when.getTime()) ? '' : when.toISOString().slice(0, 10);
};

/** A patient's details, loaded into the form for correction. */
export const patientToForm = (p) => ({
  patient_code: p.patient_code ?? '',
  patient_name: p.patient_name ?? '',
  date_of_birth: forDateInput(p.date_of_birth),
  sex: p.sex ?? '',
  guardian_name: p.guardian_name ?? '',
  guardian_relationship: p.guardian_relationship ?? '',
  guardian_contact: p.guardian_contact ?? '',
  consent: Boolean(p.consent_at),
  consent_method: p.consent_method ?? '',
});

export function NewPatientFields({ value, lists, onChange, correcting = false }) {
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
        {/* The clinic's own number, and not required.
            Gaurav with Dr. Kanchan, 07-12-2026: "portal should generate its
            own code, and this code, that is Dr. Meera's code, should be
            optional, not mandatory." The portal's own PT-000001 is the code
            that travels on the tray; this is what the dentist calls the
            patient in her own records, kept so she can find them by it. */}
        <Field label={t('col.patient_code')} htmlFor="c-pcode" hint={t('ui.patientCodeHint')}>
          <input id="c-pcode" value={value.patient_code} onChange={set('patient_code')} />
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

      {/* Consent is not part of a correction.
          It was given on a day, by a method, and both are already on the
          record. A tick box offered again months later invites somebody to
          supply the consent rather than record it, which is the one thing
          this field must never be able to do. Correcting a misspelt name
          should not reopen the question of whether the patient agreed. */}
      {correcting ? (
        <p className="hint">{t('ui.consentNotCorrectedHere')}</p>
      ) : (
        <div className="field check">
          <label htmlFor="c-consent">
            <input id="c-consent" type="checkbox" checked={value.consent} onChange={set('consent')} />
            {' '}{t('ui.consentRecorded')}
          </label>
          <p className="hint">{t('ui.consentExplained')}</p>
        </div>
      )}

      {!correcting && value.consent && (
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
function CaseFiles({ caseId, role, onChanged, onCount }) {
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
      const got = list.rows ?? [];
      setRows(got);
      setRoom(capacity);
      // What the server's own guard counts: the clinical records on the
      // case, a swept file no longer among them. Counted from the rows that
      // are here rather than kept as a number on the case, which is the rule
      // this portal holds to everywhere else.
      onCount?.(got.filter((f) => ['record', 'scan', 'video'].includes(f.kind)
        && f.state !== 'expired').length);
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
function ReleaseSets({ theCase, role, me, onChanged }) {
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

  // What the plan calls for.
  //
  // This form asked FROM SET and TO SET of a partner who had no way to know
  // the answer: the numbers are on the approved plan, on another screen, and
  // walking the portal as a channel partner on 06-12-2026 there was nothing
  // on this one to say whether the case was eighteen sets or thirty. A form
  // that asks a question it could answer itself is a form people guess at,
  // and a guess here releases the wrong aligners against a paid block.
  //
  // Read through the drill-down the list already supports, so no database id
  // is handled. A partner who cannot read plans gets nothing and the hint
  // below says so rather than leaving the fields bare.
  const plans = useRows(
    mine && ready && theCase?.ref && canReach(me, 'M12')
      ? `/plans?case=${encodeURIComponent(theCase.ref)}&limit=5`
      : null,
  );
  const plan = (plans.rows ?? []).find((p) => p.state === 'approved')
    ?? (plans.rows ?? [])[0] ?? null;
  const upper = plan?.upper_count ?? null;
  const lower = plan?.lower_count ?? null;
  // The longest arch is the number of sets, because a set is a pair and the
  // shorter arch simply stops. Releasing to the upper count on a case whose
  // lower is shorter is the normal shape of the end of treatment.
  const calls = Math.max(upper ?? 0, lower ?? 0) || null;

  useEffect(() => {
    if (!mine || !ready || !partnerRef) return;
    let gone = false;
    get(`/aligner-credit/${partnerRef}`)
      .then((b) => { if (!gone) setBlock(b); })
      .catch((err) => { if (!gone) setRefusal(err.message); });
    return () => { gone = true; };
  }, [mine, ready, partnerRef, theCase?.state]);

  // Only this case's releases, out of the whole block.
  const already = (block?.rows ?? []).filter(
    (r) => r.kind === 'consumed' && r.case_ref === theCase?.ref,
  );
  // How far this case has got. Counted from the rows rather than kept
  // anywhere, so it cannot disagree with the register it came from.
  //
  // Declared here, above the effect that reads it, and that is not a
  // tidying preference. It sat below, and a `const` read before its own
  // line is a ReferenceError the moment the component runs — so every
  // partner opening any case got a blank screen. Shipped on 06-12-2026 and
  // found by opening a case on the live portal, because nothing else
  // looks: the tests do not render, a bundler resolves imports and not
  // order, and the screens walk opens screens from the menu and never
  // clicks into a record.
  const releasedTo = already.reduce((n, r) => Math.max(n, Number(r.set_to) || 0), 0);

  // Offered, not imposed: the next unreleased set through the end of the
  // plan, which is what a partner asks for nine times in ten. It fills only
  // while both fields are empty, so it never overwrites typing.
  useEffect(() => {
    if (!calls) return;
    setRange((r) => (r.set_from === '' && r.set_to === ''
      ? { ...r, set_from: String(Math.min(releasedTo + 1, calls)), set_to: String(calls) }
      : r));
  }, [calls, releasedTo]);

  if (!mine || !ready) return null;

  const from = Number(range.set_from);
  const to = Number(range.set_to);
  const sets = from >= 1 && to >= from ? to - from + 1 : 0;
  const wants = sets * (range.arch === 'both' ? 2 : 1);
  const left = block?.balance ?? 0;
  const short = wants > 0 && wants > left;
  const past = calls && to > calls;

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
        {calls && (
          <div>
            <dt>{t('ui.planCallsFor')}</dt>
            <dd>
              {calls} {t('col.sets').toLowerCase()}
              <span className="hint"> · {upper ?? '—'} / {lower ?? '—'} {t('ui.upperOverLower')}</span>
            </dd>
          </div>
        )}
        <div>
          <dt>{t('col.sets')}</dt>
          <dd>
            {releasedTo > 0
              ? t('ui.releasedUpTo').replace('{n}', releasedTo)
              : t('ui.nothingReleasedYet')}
          </dd>
        </div>
        {wants > 0 && (
          <div><dt>{t('col.aligners')}</dt><dd>{wants}</dd></div>
        )}
      </dl>
      {!calls && <p className="hint">{t('ui.planNotReadable')}</p>}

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
            id="rel-from" type="number" min="1" max={calls ?? undefined} value={range.set_from}
            onChange={(e) => setRange({ ...range, set_from: e.target.value })}
          />
        </Field>
        <Field label={t('col.setTo')} htmlFor="rel-to">
          <input
            id="rel-to" type="number" min="1" max={calls ?? undefined} value={range.set_to}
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
        {/* Said, not blocked. The server decides what a plan allows; this
            is the partner finding out before they press rather than after,
            which is the rule about a control the server would refuse. */}
        {past && (
          <span className="hint">{t('ui.pastThePlan').replace('{n}', calls)}</span>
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

function OneCase({ theCase, patientName, role, me, onChanged, onClose }) {
  const [c, setC] = useState(theCase);
  const [refusal, setRefusal] = useState(null);
  // How many records are on the case, reported by the drawer below. The move
  // to `records_complete` turns on it, and before 07-12-2026 the button was
  // live on an empty case: the panel said in words that it could not be
  // marked complete, and offered the button anyway, which answered 409.
  const [recordCount, setRecordCount] = useState(null);
  const [busy, setBusy] = useState(false);
  // Cancelling a case needs a reason, asked on the page (07-12-2026).
  const [cancelling, setCancelling] = useState(false);
  // Putting right what was typed. Gaurav, 07-12-2026: "if there is a
  // spelling mistake... that is doable if that is not causing any harm."
  // Open on the panel rather than a screen of its own, because a correction
  // is read against what it is correcting.
  const [fixing, setFixing] = useState(null);
  // The records are already on this page, so the timeline's records line
  // brings them into view rather than opening a second copy of them.
  const records = React.useRef(null);

  useEffect(() => { setC(theCase); }, [theCase?._id]);

  const moves = (MOVES[c?.state] ?? []).filter((m) => m.roles.includes(role));

  // Who may put a typo right, and while. The server is the authority — it
  // refuses once a plan is approved, and once the case has left the
  // building — and this only decides whether to offer the control.
  const GONE = ['approved', 'released', 'in_production', 'dispatched', 'delivered', 'in_treatment', 'closed', 'cancelled'];
  const mayFix = ['dentist', 'admin', 'super_admin'].includes(role) && !GONE.includes(c?.state);

  // Written once and placed twice: above the prescription while the case has
  // no records, at the foot of the panel once it has. Same component either
  // way, so the uploader keeps its state and there is never a second copy of
  // it on the page.
  const theRecords = (
    <div ref={records}>
      {/* What planning has asked for, above the uploader rather than below
          it. A dentist opening the case because they were told a record was
          missing should read what is missing before they reach the file
          picker, not after. */}
      <RecordRequests caseId={c?._id} me={me} onChanged={onChanged} />
      <ClinicalQueries caseId={c?._id} me={me} onChanged={onChanged} />
      <CaseFiles
        caseId={c?._id}
        role={role}
        onChanged={onChanged}
        onCount={(n) => {
          setRecordCount(n);
          // A refusal that has been answered is noise: the dentist was told
          // there were no records, uploaded one, and the line stayed up.
          if (n > 0) setRefusal(null);
        }}
      />
    </div>
  );

  /**
   * Why this move would be refused, in the server's own words, or null.
   *
   * The guard names are read off the lifecycle rather than written down
   * here, so the screen cannot drift from what the server will actually run
   * — a second copy of that list is a second place for it to go stale.
   *
   * It only answers for guards that read the case and the number of records,
   * because that is all this panel holds. The rest of the lifecycle turns on
   * a plan's approval, a quality result or a partner's credit, and a guessed
   * reason beside a live button is worse than no reason at all: where a move
   * needs one of those, nothing is claimed and the button stays as it was.
   */
  const blocking = (m) => {
    if (recordCount === null) return null;
    const needs = (LIFECYCLES.case?.moves ?? [])
      .filter((x) => x.to === m.to && (x.from ?? []).includes(c?.state))
      .flatMap((x) => x.needs ?? []);
    if (!needs.length || !needs.every((n) => ANSWERABLE_HERE.includes(n))) return null;
    const r = runGuards(needs, c, { record_count: recordCount });
    return r.ok ? null : r.reason;
  };
  const mayCancel = CANCELLABLE.includes(c?.state)
    && ['dentist', 'admin', 'super_admin'].includes(role);

  // Returns whether it worked, so a caller can close a form on success and
  // leave it open — with what the person typed still in it — on a refusal.
  // It returned nothing until 07-12-2026, which is the same shape the
  // planning panel already uses.
  const act = async (fn, message) => {
    setBusy(true);
    setRefusal(null);
    try {
      const out = await fn();
      if (out && out._id) setC(out);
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

      {/* Correcting a mistake.
          The server refuses once a plan has been approved on the case and
          says why, so the control is only offered while it would be taken —
          a control the server would refuse is disabled with the reason
          beside it, not left to be pressed. */}
      {mayFix && !fixing && (
        <div className="row">
          <button type="button" className="plain small" onClick={() => setFixing({
            chief_concern: c?.rx?.chief_concern ?? '',
            aligners_expected: c?.rx?.aligners_expected ?? '',
            additional_instructions: c?.rx?.additional_instructions ?? '',
          })}>
            {t('ui.correctAMistake')}
          </button>
        </div>
      )}
      {fixing && (
        <div className="step mt">
          <h3>{t('ui.correctAMistake')}</h3>
          <p className="hint">{t('ui.correctionKept')}</p>
          <Field label={t('col.chiefConcern')} htmlFor={`fx-cc-${c._id}`}>
            <input
              id={`fx-cc-${c._id}`}
              value={fixing.chief_concern}
              onChange={(e) => setFixing({ ...fixing, chief_concern: e.target.value })}
            />
          </Field>
          <Field label={t('col.alignersExpected')} htmlFor={`fx-ae-${c._id}`}>
            <input
              id={`fx-ae-${c._id}`}
              type="number"
              min={1}
              max={200}
              value={fixing.aligners_expected}
              onChange={(e) => setFixing({ ...fixing, aligners_expected: e.target.value })}
            />
          </Field>
          <Field
            label={t('col.additionalInstructions')}
            htmlFor={`fx-ai-${c._id}`}
            hint={t('ui.additionalInstructionsHint')}
          >
            <textarea
              id={`fx-ai-${c._id}`}
              rows={3}
              value={fixing.additional_instructions}
              onChange={(e) => setFixing({ ...fixing, additional_instructions: e.target.value })}
            />
          </Field>
          <div className="row">
            <button
              type="button"
              disabled={busy}
              onClick={() => act(() => post(`/cases/${c.ref}`, {
                rx: {
                  ...(c?.rx ?? {}),
                  chief_concern: fixing.chief_concern.trim() || null,
                  aligners_expected: fixing.aligners_expected === ''
                    ? null : Number(fixing.aligners_expected),
                  additional_instructions: fixing.additional_instructions.trim() || null,
                },
              }), t('ui.corrected')).then((ok) => { if (ok) setFixing(null); })}
            >
              {busy ? t('ui.saving') : t('ui.save')}
            </button>
            <button type="button" className="plain" onClick={() => setFixing(null)}>
              {t('ui.cancel')}
            </button>
          </div>
        </div>
      )}

      {/* The records come first while there are none.
          Gaurav, 07-12-2026, on the treating dentist's screen: "Records is
          completely blank. I don't know why it is only a sentence and
          nothing to upload." The uploader was there all along — at the
          bottom of the panel, below the prescription and the whole case
          history, which on a real case is two screens of scrolling. A
          control nobody can find is a control that does not exist, and this
          is the dentist's next move on a case they have just opened.
          Once records are on the case it goes back to the bottom, where it
          belongs: by then the panel is for reading, not for doing. */}
      {/* `recordCount > 0` and not `=== 0`, which is the whole bug.
          It read `recordCount === 0` here and `recordCount > 0` at the foot
          until 07-12-2026. The count starts at **null** — and null is
          neither equal to zero nor greater than it, so the records block
          rendered in neither place. On every case. The uploader is what
          sets the count, by reporting how many files it found, and it can
          only report that once it has rendered: it would not appear until
          it had spoken, and could not speak until it appeared.

          Gaurav found it on the live portal, raising a case in front of me:
          "Records is completely blank. I don't know why it is only a
          sentence and nothing to upload." Nothing threw, so the screen walk
          passed it, and so did opening the panel by hand — a section that
          renders nothing looks exactly like a section that is meant to be
          empty.

          Written as a single negation so the block is rendered exactly once
          whatever the count is, including before it is known. */}
      {!(recordCount > 0) && theRecords}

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

      {recordCount > 0 && theRecords}

      <ReleaseSets theCase={c} role={role} me={me} onChanged={onChanged} />

      {/* What happens next, and who it is waiting on. */}
      <div className="step mt">
        <h3>{t('ui.whatNext')}</h3>
        {/* Asked of the turn, not of the button table. A case at `approved`
            has no button here on purpose — the move is the release panel
            above — and inferring "waiting on somebody else" from that told
            the partner the opposite of the truth. */}
        <WhoseTurn entity="case" row={c} me={me} />
        {moves.length > 0
          && (
            <div className="row">
              {moves.map((m) => {
                const why = blocking(m);
                return (
                  <React.Fragment key={m.to}>
                    <button
                      type="button"
                      disabled={busy || Boolean(why)}
                      onClick={() => act(
                        () => post(`/cases/${c.ref}/state`, { to: m.to }),
                        t('ui.caseMoved'),
                      )}
                    >
                      {t(m.word)}
                    </button>
                    {/* Beside the control, not in a tooltip: on a phone there
                        is no mouse to find a tooltip with. */}
                    {why && <span className="hint">{why}</span>}
                  </React.Fragment>
                );
              })}
            </div>
          )}

        {mayCancel && (cancelling
          ? (
            <AskLine
              label={t('ui.reasonPrompt')}
              hint={t('ui.reasonHint')}
              cta={t('ui.cancelCase')}
              busy={busy}
              onCancel={() => setCancelling(false)}
              onDone={(reason) => {
                if (reason.length < 5) return;
                setCancelling(false);
                act(
                  () => post(`/cases/${c.ref}/state`, { to: 'cancelled', reason }),
                  t('ui.caseCancelled'),
                );
              }}
            />
          )
          : (
            <div className="row">
              <button
                type="button"
                className="plain"
                disabled={busy}
                onClick={() => setCancelling(true)}
              >
                {t('ui.cancelCase')}
              </button>
            </div>
          )
        )}
      </div>
    </div>
  );
}
