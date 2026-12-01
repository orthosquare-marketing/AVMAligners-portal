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

import { get, post } from '../api.js';
import { formatDate, formatMoney } from '../i18n/index.js';
import { t } from '../i18n/active.js';
import { useRows, Table, Field, Refusal, Done, state, MASK } from '../common.jsx';

const SUPPLY = { full: 'ui.fullSupply', phased: 'ui.phasedSupply' };

const money = (paise) => (paise === MASK || paise == null ? '—' : formatMoney(paise));

/** What the case lifecycle allows, by who is asking. */
const MOVES = {
  created: [{ to: 'records_complete', word: 'ui.recordsComplete', roles: ['partner'] }],
  records_complete: [{ to: 'in_planning', word: 'ui.sendToPlanning', roles: ['planner', 'admin', 'super_admin'] }],
  in_planning: [],
  approved: [{ to: 'in_production', word: 'ui.startProduction', roles: ['production_head', 'super_admin'] }],
  in_production: [],
  dispatched: [{ to: 'in_treatment', word: 'ui.treatmentStarted', roles: ['partner', 'logistics', 'super_admin'] }],
  in_treatment: [{ to: 'closed', word: 'ui.closeCase', roles: ['partner', 'admin', 'super_admin'] }],
};

const CANCELLABLE = ['created', 'records_complete', 'in_planning'];

// ---------------------------------------------------------------------------
// M10 · Cases and records
// ---------------------------------------------------------------------------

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
    return p ? `${p.patient_code} — ${p.patient_name}` : (c.patient_id ?? '—');
  };

  const role = me?.me?.role;
  const held = me?.menu?.find((m) => m.key === 'M10')?.level ?? 0;
  // Only a partner can open a case: the record is filed against their
  // account, and a case with nobody behind it has nowhere to go.
  const mayOpen = held >= 2 && Boolean(me?.me?.partner_id);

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
        <OneCase
          theCase={rows.find((c) => c._id === open)}
          patientName={nameOf(rows.find((c) => c._id === open) ?? {})}
          role={role}
          onChanged={(message) => { setNote(message); reload(); }}
          onClose={() => setOpen(null)}
        />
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
function NewCase({ onDone, onCancel }) {
  const patients = useRows('/patients?limit=200');
  const dentists = useRows('/dentists?limit=200');

  const [step, setStep] = useState(1);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState(null);

  const [patientId, setPatientId] = useState('');
  const [dentistId, setDentistId] = useState('');
  const [newPatient, setNewPatient] = useState(null);
  const [newDentist, setNewDentist] = useState(null);
  const [form, setForm] = useState({
    supply_type: 'full', product: 'aligner', prescription: '', records: '', needed_by: '',
  });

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
        ...(newPatient.patient_age === '' ? {} : { patient_age: Number(newPatient.patient_age) }),
        guardian_name: newPatient.guardian_name?.trim() || null,
        consent: Boolean(newPatient.consent),
      };
      const dentistBody = newDentist && {
        name: newDentist.name.trim(),
        registration_number: newDentist.registration_number?.trim() || undefined,
        clinic: newDentist.clinic?.trim() || undefined,
        city: newDentist.city?.trim() || undefined,
      };

      const p = patientId || (await post('/patients', patientBody))._id;
      const d = dentistId || (await post('/dentists', dentistBody))._id;

      const records = form.records.split(',').map((s) => s.trim()).filter(Boolean);
      const out = await post('/cases', {
        patient_id: String(p),
        dentist_id: String(d),
        supply_type: form.supply_type,
        product: form.product.trim(),
        prescription: form.prescription.trim() || null,
        records,
        needed_by: form.needed_by || null,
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
                setNewPatient({ patient_code: '', patient_name: '', patient_age: '', guardian_name: '', consent: false });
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

        {newPatient && <NewPatientFields value={newPatient} onChange={setNewPatient} />}

        <Field label={t('ui.dentist')} htmlFor="c-dentist">
          <select
            id="c-dentist"
            value={newDentist ? 'new' : dentistId}
            onChange={(e) => {
              if (e.target.value === 'new') {
                setDentistId('');
                setNewDentist({ name: '', registration_number: '', clinic: '', city: '' });
              } else { setNewDentist(null); setDentistId(e.target.value); }
            }}
          >
            <option value="">{t('ui.chooseDentist')}</option>
            <option value="new">{t('ui.aNewDentist')}</option>
            {dentists.rows?.map((d) => (
              <option key={d._id} value={d._id}>{d.name}{d.clinic ? ` — ${d.clinic}` : ''}</option>
            ))}
          </select>
        </Field>

        {newDentist && (
          <>
            <Field label={t('col.name')} htmlFor="c-dname">
              <input
                id="c-dname" required minLength={2} value={newDentist.name}
                onChange={(e) => setNewDentist({ ...newDentist, name: e.target.value })}
              />
            </Field>
            <div className="formrow">
              <Field label={t('col.clinic')} htmlFor="c-dclinic">
                <input
                  id="c-dclinic" value={newDentist.clinic}
                  onChange={(e) => setNewDentist({ ...newDentist, clinic: e.target.value })}
                />
              </Field>
              <Field label={t('col.city')} htmlFor="c-dcity">
                <input
                  id="c-dcity" value={newDentist.city}
                  onChange={(e) => setNewDentist({ ...newDentist, city: e.target.value })}
                />
              </Field>
            </div>
          </>
        )}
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
        <Field label={t('col.prescription')} htmlFor="c-rx" hint={t('ui.prescriptionHint')}>
          <input id="c-rx" value={form.prescription} onChange={set('prescription')} />
        </Field>
        <Field label={t('col.needed_by')} htmlFor="c-needed" hint={t('ui.neededByHint')}>
          <input id="c-needed" type="date" value={form.needed_by} onChange={set('needed_by')} />
        </Field>
      </div>

      {/* 3 · the records */}
      <div className="step mt">
        <h3>{t('ui.stepRecords')}</h3>
        <Field label={t('col.records')} htmlFor="c-records" hint={t('ui.recordsHint')}>
          <input id="c-records" value={form.records} onChange={set('records')} />
        </Field>
        <p className="hint">{t('ui.recordsCanFollow')}</p>
      </div>

      <Refusal>{refusal}</Refusal>

      <div className="row mt">
        <button type="submit" disabled={busy}>{busy ? t('ui.saving') : t('ui.openTheCase')}</button>
        <button type="button" className="plain" onClick={onCancel}>{t('ui.cancel')}</button>
      </div>
    </form>
  );
}

/** A patient who is not on file yet. Consent and the guardian are the point. */
function NewPatientFields({ value, onChange }) {
  const minor = value.patient_age !== '' && Number(value.patient_age) < 18;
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

      <Field label={t('col.age')} htmlFor="c-page">
        <input id="c-page" type="number" min="0" max="120" value={value.patient_age} onChange={set('patient_age')} />
      </Field>

      {minor && (
        <Field label={t('col.guardian')} htmlFor="c-guardian" hint={t('ui.guardianNeeded')}>
          <input id="c-guardian" required value={value.guardian_name} onChange={set('guardian_name')} />
        </Field>
      )}

      <div className="field check">
        <label htmlFor="c-consent">
          <input id="c-consent" type="checkbox" checked={value.consent} onChange={set('consent')} />
          {' '}{t('ui.consentRecorded')}
        </label>
        <p className="hint">{t('ui.consentExplained')}</p>
      </div>
    </>
  );
}

/** One case: what it is, where it has got to, and what may happen next. */
function OneCase({ theCase, patientName, role, onChanged, onClose }) {
  const [c, setC] = useState(theCase);
  const [refusal, setRefusal] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { setC(theCase); }, [theCase?._id]);

  const moves = (MOVES[c?.state] ?? []).filter((m) => m.roles.includes(role));
  const mayCancel = CANCELLABLE.includes(c?.state)
    && ['partner', 'admin', 'super_admin'].includes(role);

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
        <div><dt>{t('col.prescription')}</dt><dd>{c?.prescription ?? <span className="muted">{t('ui.notYet')}</span>}</dd></div>
        <div><dt>{t('col.records')}</dt><dd>{(c?.records ?? []).length || <span className="muted">{t('ui.notYet')}</span>}</dd></div>
        <div><dt>{t('col.needed_by')}</dt><dd>{c?.needed_by ? formatDate(c.needed_by) : '—'}</dd></div>
        <div><dt>{t('col.plan')}</dt><dd>{c?.plan_id ?? <span className="muted">{t('ui.notYet')}</span>}</dd></div>
      </dl>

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
          onSave={(body) => act(
            () => post('/dentists', body),
            t('ui.dentistAdded'),
            dentists.reload,
          ).then(() => setAdding(false))}
          onCancel={() => setAdding(false)}
        />
      )}

      <Table head={[
        { label: 'Name' }, { label: 'Clinic' }, { label: 'City' },
        { label: 'State' }, { label: 'Action' },
      ]}>
        {dentists.rows?.map((d) => (
          <tr key={d._id}>
            <td><b>{d.name}</b></td>
            <td>{d.clinic ?? '—'}</td>
            <td>{d.city ?? '—'}</td>
            <td>{state(d.state)}</td>
            <td>
              {mayWork && (
                <button
                  type="button"
                  className="plain small"
                  disabled={busy}
                  onClick={() => act(
                    () => post(`/dentists/${d._id}/state`, {
                      to: d.state === 'active' ? 'inactive' : 'active',
                    }),
                    t('ui.dentistUpdated'),
                    dentists.reload,
                  )}
                >
                  {d.state === 'active' ? t('ui.makeInactive') : t('ui.makeActive')}
                </button>
              )}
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
            <td className="num">{p.patient_age ?? '—'}</td>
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

function AddDentist({ busy, onSave, onCancel }) {
  const [form, setForm] = useState({ name: '', registration_number: '', clinic: '', city: '' });
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  return (
    <form
      className="panel mt"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({
          name: form.name.trim(),
          registration_number: form.registration_number.trim() || undefined,
          clinic: form.clinic.trim() || undefined,
          city: form.city.trim() || undefined,
        });
      }}
    >
      <h3>{t('ui.addDentist')}</h3>
      <Field label={t('col.name')} htmlFor="d-name">
        <input id="d-name" required minLength={2} value={form.name} onChange={set('name')} />
      </Field>
      <div className="formrow">
        <Field label={t('col.registration')} htmlFor="d-reg">
          <input id="d-reg" value={form.registration_number} onChange={set('registration_number')} />
        </Field>
        <Field label={t('col.clinic')} htmlFor="d-clinic">
          <input id="d-clinic" value={form.clinic} onChange={set('clinic')} />
        </Field>
      </div>
      <Field label={t('col.city')} htmlFor="d-city">
        <input id="d-city" value={form.city} onChange={set('city')} />
      </Field>
      <div className="row mt">
        <button type="submit" disabled={busy}>{busy ? t('ui.saving') : t('ui.save')}</button>
        <button type="button" className="plain" onClick={onCancel}>{t('ui.cancel')}</button>
      </div>
    </form>
  );
}
