// Dispatch: the box that is packed, and the consignment that carries it.
//
// Everything on these two screens exists to answer one question asked months
// later: "the partner says a tray was missing — what was actually in that
// box, and who had it when?" The pack photograph answers the first half and
// the tracking events answer the second, which is why a box does not close
// without the photograph and a consignment is a record rather than a note.
//
// The box is also where the factory's work stops being ours. After the
// hand-over the box is in somebody else's hands, so the screen stops
// offering moves that only the courier can really make, and logistics
// records what the courier reports instead of asserting it.

import React, { useState } from 'react';

import { get, post, uploadFile } from '../api.js';
import { formatDate, formatMoney } from '../i18n/index.js';
import { t } from '../i18n/active.js';
import { PACKAGING, PACKAGING_TYPES } from '@avm/core';
import { canReach, Done, Field, Opened, Refusal, Search, Table, state, useBrowse, useRows } from '../common.jsx';

/** Moves the box lifecycle allows, by role, with what each one needs. */
const BOX_MOVES = {
  building: [{
    to: 'closed', word: 'ui.closeTheBox', roles: ['dispatch', 'super_admin'],
    needsPhoto: true,
  }],
  closed: [{
    to: 'handed_over', word: 'ui.handOver', roles: ['dispatch', 'super_admin'],
    needsWaybill: true,
  }],
  handed_over: [{ to: 'in_transit', word: 'ui.inTransit', roles: ['logistics', 'super_admin'] }],
  in_transit: [
    { to: 'delivered', word: 'ui.delivered', roles: ['logistics', 'super_admin'], needsProof: true },
    { to: 'returned', word: 'ui.returned', roles: ['logistics', 'super_admin'], needsReason: true },
  ],
  delivered: [{ to: 'returned', word: 'ui.returned', roles: ['logistics', 'super_admin'], needsReason: true }],
  returned: [],
};

/** A case reference, never the id the database keeps for itself. */
function useCaseRefs(me) {
  // Inventory, the operator, purchase and quality all reach screens that
  // show a case reference, and none of them may read a case. Asking anyway
  // answered 403 on four screens apiece and left the column blank with no
  // explanation; not asking leaves it blank for the same reason, quietly.
  const { rows, refusal } = useRows(canReach(me, 'M10') && '/cases?limit=200');
  return (id) => {
    if (!id || refusal) return null;
    return rows?.find((c) => String(c._id) === String(id))?.ref ?? null;
  };
}

// ---------------------------------------------------------------------------
// M20 · Boxes and packing
// ---------------------------------------------------------------------------

export function Boxes({ me }) {
  // Searchable and sortable: the server has had `boxes: ['ref', 'waybill']`
  // in SEARCHABLE all along and this screen never offered the box.
  const browse = useBrowse('/boxes', { sort: 'created_at', dir: 'desc' });
  const { rows, total, refusal, reload } = browse;
  // Accounts reads boxes to answer a billing question and may not read a
  // consignment. The column it fills simply stays empty.
  const consignments = useRows(canReach(me, 'M21') && '/consignments?limit=200');
  const caseRef = useCaseRefs(me);
  const [building, setBuilding] = useState(false);
  const [open, setOpen] = useState(null);
  const [note, setNote] = useState(null);

  const role = me?.me?.role;
  const held = me?.menu?.find((m) => m.key === 'M20')?.level ?? 0;
  const mayBuild = held >= 2;

  // A box is handed over by making a consignment for it, so the waybill a
  // move asks for lives on the consignment rather than on the box.
  const waybillFor = (box) => consignments.rows
    ?.find((c) => String(c.box_id) === String(box._id))?.waybill ?? null;

  return (
    <>
      <h1>{t('module.M20')}</h1>
      <p className="sub">
        {total} {total === 1 ? t('ui.box') : t('ui.boxes')} {t('ui.boxesExplained')}
      </p>

      <Refusal>{refusal}</Refusal>
      <Done>{note}</Done>

      {mayBuild && !building && (
        <div className="row mt">
          <button type="button" onClick={() => { setBuilding(true); setNote(null); }}>
            {t('ui.startABox')}
          </button>
        </div>
      )}

      <Search
        value={browse.q}
        onChange={browse.setQ}
        onClear={browse.clear}
        forgave={browse.forgave}
        hint={t('ui.searchBoxesOn')}
      />

      {building && (
        <StartBox
          me={me}
          onDone={(message) => { setBuilding(false); setNote(message); reload(); }}
          onCancel={() => setBuilding(false)}
        />
      )}

      <div className="mt">
        <Table
          browse={browse}
          head={[
            { label: 'Box', key: 'ref' }, { label: 'Case' }, { label: 'Sets' },
            { label: 'Packaging' }, { label: 'Photo' },
            { label: 'State', key: 'state' }, { label: 'Action' },
          ]}
        >
          {rows?.map((b) => (
            <tr key={b._id}>
              <td className="ref">{b.ref}</td>
              <td className="ref">{caseRef(b.case_id) ?? '—'}</td>
              <td className="num">{b.set_from}–{b.set_to}</td>
              <td>{b.packaging_type}</td>
              <td>
                {/* Was `b.pack_photo` — the file's database id, printed in a
                  * column for a person to read, which this portal does not
                  * do anywhere else and should not have done here. What a
                  * dispatcher wants to know is whether the photograph was
                  * taken. */}
                {b.pack_photo
                  ? t('ui.photoTakenShort')
                  : <b style={{ color: 'var(--red)' }}>{t('ui.noPhoto')}</b>}
              </td>
              <td>{state(b.state)}</td>
              <td>
                <button
                  type="button" className="plain small"
                  onClick={() => setOpen(open === b._id ? null : b._id)}
                >
                  {open === b._id ? t('ui.close') : t('ui.open')}
                </button>
              </td>
            </tr>
          ))}
        </Table>
      </div>

      {rows && rows.length === 0 && !refusal && <div className="empty">{t('ui.noBoxesYet')}</div>}

      {open && (
        <Opened what={open}>
          <OneBox
            box={rows.find((b) => b._id === open)}
            role={role}
            caseRef={caseRef}
            waybill={waybillFor(rows.find((b) => b._id === open) ?? {})}
            onChanged={(message) => { setNote(message); reload(); consignments.reload(); }}
            onClose={() => setOpen(null)}
          />
        </Opened>
      )}
    </>
  );
}

/** Starting a box against a case. */
function StartBox({ me, onDone, onCancel }) {
  const cases = useRows(canReach(me, 'M10') && '/cases?limit=200');
  const [form, setForm] = useState({ case_id: '', set_from: '', set_to: '', packaging_type: 'standard' });
  const [refusal, setRefusal] = useState(null);
  const [busy, setBusy] = useState(false);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const ready = form.case_id && Number(form.set_from) > 0 && Number(form.set_to) > 0
    && Number(form.set_to) >= Number(form.set_from);

  return (
    <form
      className="panel mt"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setRefusal(null);
        try {
          const out = await post('/boxes', {
            case_id: String(form.case_id),
            set_from: Number(form.set_from),
            set_to: Number(form.set_to),
            packaging_type: form.packaging_type,
          });
          onDone(`${out.ref ?? ''} ${t('ui.boxStarted')}`.trim());
        } catch (err) {
          setRefusal(err.message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>{t('ui.startABox')}</h2>
      <p className="sub">{t('ui.startABoxExplained')}</p>

      <Refusal>{refusal}</Refusal>

      <Field label={t('col.case')} htmlFor="b-case">
        <select id="b-case" required value={form.case_id} onChange={set('case_id')}>
          <option value="">{t('ui.chooseCase')}</option>
          {(cases.rows ?? []).map((c) => (
            <option key={c._id} value={String(c._id)}>{c.ref}</option>
          ))}
        </select>
      </Field>

      <div className="formrow">
        <Field label={t('ui.setFrom')} htmlFor="b-from">
          <input id="b-from" type="number" min="1" step="1" required value={form.set_from} onChange={set('set_from')} />
        </Field>
        <Field label={t('ui.setTo')} htmlFor="b-to">
          <input id="b-to" type="number" min="1" step="1" required value={form.set_to} onChange={set('set_to')} />
        </Field>
        {/* Chosen, not typed. It was a free-text box, and the sample data
            already held 'carton' and 'standard' for the same thing. The
            courier's freight is priced on the size behind this choice. */}
        <Field label={t('col.packaging')} htmlFor="b-packaging">
          <select id="b-packaging" required value={form.packaging_type} onChange={set('packaging_type')}>
            {PACKAGING_TYPES.map((k) => (
              <option key={k} value={k}>{PACKAGING[k].name}</option>
            ))}
          </select>
        </Field>
      </div>

      <div className="row">
        <button type="submit" disabled={busy || !ready}>{t('ui.startIt')}</button>
        <button type="button" className="plain" onClick={onCancel}>{t('ui.cancel')}</button>
      </div>
    </form>
  );
}

/**
 * One box: record the pack, close it, hand it over.
 *
 * The pack photograph is the thing. It is the only evidence of what was in
 * the box when it left, so the closing move is disabled until it is on the
 * record, with the reason beside it.
 */
function OneBox({ box, role, caseRef, waybill, onChanged, onClose }) {
  const [b, setB] = useState(box);
  const [refusal, setRefusal] = useState(null);
  const [busy, setBusy] = useState(false);
  const [pack, setPack] = useState({ pack_photo: '', weight_grams: '' });
  const [taken, setTaken] = useState(null);
  const [next, setNext] = useState([]);
  const [handing, setHanding] = useState(false);
  const [reason, setReason] = useState(null);

  // What the server says can be done with this box next, and why not where
  // it cannot. Asked rather than worked out here: two of the three
  // conditions are counted from records this screen cannot see.
  const reload = React.useCallback(() => {
    if (!box?.ref) return;
    get(`/boxes/${box.ref}`).then((full) => { setB(full); setNext(full.next ?? []); })
      .catch((e) => setRefusal(e.message));
  }, [box?.ref]);

  React.useEffect(() => {
    setB(box);
    setPack({ pack_photo: box?.pack_photo ?? '', weight_grams: box?.weight_grams ?? '' });
    setTaken(box?.pack_photo ? { name: t('ui.photoOnRecord') } : null);
    reload();
    setHanding(false);
    setReason(null);
  }, [box?._id]);

  const moves = (BOX_MOVES[b?.state] ?? []).filter((m) => m.roles.includes(role));
  const mayPack = b?.state === 'building' && ['dispatch', 'super_admin'].includes(role);

  const act = async (fn, message) => {
    setBusy(true);
    setRefusal(null);
    try {
      const out = await fn();
      if (out && out._id) setB(out);
      reload();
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
          <h2>{b?.ref}</h2>
          <p className="sub">
            {caseRef(b?.case_id) ?? '—'} · {t('col.sets')} {b?.set_from}–{b?.set_to} · {t(`state.${b?.state}`)}
          </p>
        </div>
        <button type="button" className="plain small" onClick={onClose}>{t('ui.close')}</button>
      </div>

      <Refusal>{refusal}</Refusal>

      <dl className="facts">
        <div><dt>{t('col.packaging')}</dt><dd>{b?.packaging_type ?? '—'}</dd></div>
        <div><dt>{t('col.weight')}</dt><dd>{b?.weight_grams ? `${b.weight_grams} g` : '—'}</dd></div>
        {waybill && <div><dt>{t('col.waybill')}</dt><dd>{waybill}</dd></div>}
      </dl>

      {mayPack && (
        <div className="step mt">
          <h3>{t('ui.recordThePack')}</h3>
          <p className="hint">{t('ui.packPhotoExplained')}</p>
          {/* The photograph itself, taken or chosen here.
            *
            * Until 07-12-2026 this was a text box, and what it asked for —
            * without saying so — was the id of a file already in the store.
            * Nobody packing a box has one. The route has always been right:
            * it checks the id against a real `pack_photo` file belonging to
            * this box, and the closing guard counts the photographs that
            * exist rather than reading a field. So the server would have
            * refused anything typed, and the screen offered nothing else —
            * the same shape as the agreement that no screen could upload.
            *
            * `capture` asks a phone for its camera directly, which is where
            * this photograph is taken.
            */}
          <div className="formrow">
            <Field label={t('col.pack_photo')} htmlFor="b-photo">
              {taken
                ? <p className="hint">{t('ui.photoTaken')} {taken.name}</p>
                : (
                  <input
                    id="b-photo"
                    type="file"
                    accept="image/jpeg,image/png,image/heic"
                    capture="environment"
                    disabled={busy}
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      await act(async () => {
                        const up = await uploadFile(
                          `/files?kind=pack_photo&of=${encodeURIComponent(b?._id ?? '')}`,
                          file,
                        );
                        setPack((q) => ({ ...q, pack_photo: up._id }));
                        setTaken({ name: file.name });
                      });
                      e.target.value = '';
                    }}
                  />
                )}
            </Field>
            <Field label={t('col.weight')} htmlFor="b-weight">
              <input
                id="b-weight" type="number" min="1" step="1" value={pack.weight_grams}
                onChange={(e) => setPack({ ...pack, weight_grams: e.target.value })}
              />
            </Field>
          </div>
          <div className="row">
            <button
              type="button"
              disabled={busy || !pack.pack_photo.trim()}
              onClick={() => act(
                () => post(`/boxes/${b.ref}/pack`, {
                  pack_photo: pack.pack_photo.trim(),
                  weight_grams: pack.weight_grams === '' ? null : Number(pack.weight_grams),
                }),
                t('ui.packRecorded'),
              )}
            >
              {t('ui.save')}
            </button>
          </div>
        </div>
      )}

      {handing && (
        <HandOver
          box={b}
          onDone={(message) => { setHanding(false); onChanged(message); }}
          onCancel={() => setHanding(false)}
        />
      )}

      <div className="step mt">
        <h3>{t('ui.whatNext')}</h3>
        {moves.length === 0 && <p className="hint">{t('ui.waitingOnSomebodyElse')}</p>}
        <div className="row">
          {moves.map((m) => {
            // Until 07-12-2026 this was two conditions checked here — a
            // photograph and a waybill — and the third, that quality has
            // passed every set, was unknown to the screen. So "Close the
            // box" was drawn, pressed, and refused with a 409. The server
            // now says which moves are open and why not, and this draws
            // exactly that.
            const said = next.find((x) => x.to === m.to);
            const blocked = said ? !said.ok : ((m.needsPhoto && !b?.pack_photo) || (m.needsWaybill && !waybill));
            return (
              <button
                key={m.to}
                type="button"
                disabled={busy || blocked}
                title={said?.reason ?? undefined}
                onClick={() => (m.needsReason
                  ? setReason('')
                  : act(
                    () => post(`/boxes/${b.ref}/state`, { to: m.to }),
                    t('ui.boxMoved'),
                  ))}
              >
                {t(m.word)}
              </button>
            );
          })}
          {/* Handing over means making the consignment, which is what carries
              the waybill the move then asks for. */}
          {b?.state === 'closed' && !waybill && ['dispatch', 'super_admin'].includes(role) && !handing && (
            <button type="button" onClick={() => setHanding(true)}>
              {t('ui.makeConsignment')}
            </button>
          )}
        </div>
        {/* The server's own words for every move it would refuse. A title
          * attribute is not a reason beside the control: it is a reason you
          * have to go looking for with a mouse, and on a phone there is no
          * mouse. */}
        {next.filter((x) => !x.ok && x.reason).map((x) => (
          <p className="hint" key={x.to}>{x.reason}</p>
        ))}
        {!next.length && moves.some((m) => m.needsPhoto) && !b?.pack_photo && (
          <p className="hint">{t('ui.noPhotoYet')}</p>
        )}
        {!next.length && moves.some((m) => m.needsWaybill) && !waybill && (
          <p className="hint">{t('ui.noWaybillYet')}</p>
        )}

        {reason !== null && (
          <div className="mt">
            <Field label={t('col.reason')} htmlFor="b-reason" hint={t('ui.returnReasonHint')}>
              <input id="b-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
            </Field>
            <div className="row">
              <button
                type="button"
                disabled={busy || reason.trim().length < 5}
                onClick={() => act(
                  () => post(`/boxes/${b.ref}/state`, { to: 'returned', reason: reason.trim() }),
                  t('ui.boxMoved'),
                ).then(() => setReason(null))}
              >
                {t('ui.returned')}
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

/** Handing a closed box to a courier. This is what makes the consignment. */
function HandOver({ box, onDone, onCancel }) {
  const [form, setForm] = useState({ courier: '', waybill: '', received_by: '' });
  const [refusal, setRefusal] = useState(null);
  const [busy, setBusy] = useState(false);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const ready = form.courier.trim().length >= 2 && form.waybill.trim().length >= 3;

  return (
    <form
      className="panel mt"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setRefusal(null);
        try {
          const out = await post('/consignments', {
            box_ref: box.ref,
            courier: form.courier.trim(),
            waybill: form.waybill.trim(),
            received_by: form.received_by.trim() || null,
          });
          onDone(`${out.ref ?? ''} ${t('ui.consignmentMade')}`.trim());
        } catch (err) {
          setRefusal(err.message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>{t('ui.makeConsignment')} — {box?.ref}</h2>
      <p className="sub">{t('ui.handOverExplained')}</p>

      <Refusal>{refusal}</Refusal>

      <div className="formrow">
        <Field label={t('col.courier')} htmlFor="c-courier">
          <input id="c-courier" required value={form.courier} onChange={set('courier')} />
        </Field>
        <Field label={t('col.waybill')} htmlFor="c-waybill" hint={t('ui.waybillHint')}>
          <input id="c-waybill" required value={form.waybill} onChange={set('waybill')} />
        </Field>
        <Field label={t('col.received_by')} htmlFor="c-received">
          <input id="c-received" value={form.received_by} onChange={set('received_by')} />
        </Field>
      </div>

      <div className="row">
        <button type="submit" disabled={busy || !ready}>{t('ui.handItOver')}</button>
        <button type="button" className="plain" onClick={onCancel}>{t('ui.cancel')}</button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// M21 · Consignments
// ---------------------------------------------------------------------------

export function Consignments({ me }) {
  const browse = useBrowse('/consignments', { sort: 'created_at', dir: 'desc' });
  const { rows, total, refusal, reload } = browse;
  const caseRef = useCaseRefs(me);
  const [open, setOpen] = useState(null);
  const [note, setNote] = useState(null);

  const role = me?.me?.role;
  const held = me?.menu?.find((m) => m.key === 'M21')?.level ?? 0;

  return (
    <>
      <h1>{t('module.M21')}</h1>
      <p className="sub">
        {total} {total === 1 ? t('ui.consignment') : t('ui.consignments')} {t('ui.consignmentsExplained')}
      </p>

      <Refusal>{refusal}</Refusal>
      <Done>{note}</Done>

      <Search
        value={browse.q}
        onChange={browse.setQ}
        onClear={browse.clear}
        forgave={browse.forgave}
        hint={t('ui.searchConsignmentsOn')}
      />

      <div className="mt">
        <Table
          browse={browse}
          head={[
            { label: 'Consignment', key: 'ref' }, { label: 'Case' },
            { label: 'Courier', key: 'courier' },
            { label: 'Waybill' }, { label: 'Picked up' }, { label: 'Delivered' },
            { label: 'Action' },
          ]}
        >
          {rows?.map((c) => (
            <tr key={c._id}>
              <td className="ref">{c.ref}</td>
              <td className="ref">{caseRef(c.case_id) ?? '—'}</td>
              <td>{c.courier}</td>
              <td className="ref">{c.waybill}</td>
              <td>{c.picked_up_at ? formatDate(c.picked_up_at) : '—'}</td>
              <td>
                {c.delivered_at
                  ? formatDate(c.delivered_at)
                  : <span className="hint">{t('ui.stillOut')}</span>}
              </td>
              <td>
                <button
                  type="button" className="plain small"
                  onClick={() => setOpen(open === c.ref ? null : c.ref)}
                >
                  {open === c.ref ? t('ui.close') : t('ui.open')}
                </button>
              </td>
            </tr>
          ))}
        </Table>
      </div>

      {rows && rows.length === 0 && !refusal && (
        <div className="empty">{t('ui.noConsignmentsYet')}</div>
      )}

      {open && (
        <Opened what={open}>
          <OneConsignment
            consignment={rows.find((c) => c.ref === open)}
            role={role}
            mayWrite={held >= 2}
            onChanged={(message) => { setNote(message); reload(); }}
            onClose={() => setOpen(null)}
          />
        </Opened>
      )}
    </>
  );
}

/**
 * One consignment, with what the courier has reported about it.
 *
 * Logistics records what the courier says; it does not assert where the box
 * is. Each event carries the courier's own time, which is usually not the
 * time somebody got round to typing it in, and the two being different is
 * exactly what makes a claim arguable later.
 */
function OneConsignment({ consignment, role, mayWrite, onChanged, onClose }) {
  const c = consignment;
  // One consignment answers with its own fields and its events together, not
  // with a list, so this reads it directly rather than through useRows.
  const [events, setEvents] = useState(null);
  const [refusal, setRefusal] = useState(null);

  const reload = React.useCallback(() => {
    if (!c?.ref) return;
    get(`/consignments/${c.ref}`)
      .then((out) => setEvents(out.events ?? []))
      .catch((err) => setRefusal(err.message));
  }, [c?.ref]);

  React.useEffect(() => { reload(); }, [reload]);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ status: '', location: '', courier_at: '', proof_of_delivery: '' });
  const [claim, setClaim] = useState(null);
  // What the courier billed, in rupees. Typed rather than guessed: "actual
  // courier cost" means the figure on their bill.
  const [charge, setCharge] = useState('');

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const ready = form.status.trim().length >= 2 && form.courier_at;

  const act = async (fn, message) => {
    setBusy(true);
    setRefusal(null);
    try {
      await fn();
      onChanged(message);
      reload?.();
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
            {c?.courier} · {c?.waybill}
            {c?.claim_ref ? ` · ${t('ui.claimOn')} ${c.claim_ref}` : ''}
          </p>
        </div>
        <button type="button" className="plain small" onClick={onClose}>{t('ui.close')}</button>
      </div>

      <Refusal>{refusal}</Refusal>

      {/* Who pays the courier on this one, and what it came to. Gaurav's rule
          of 06-12-2026: ours at ₹5,000 or more, the partner's actual courier
          cost below that. Shown because it is decided at hand-over and read
          off the record afterwards — nobody should have to work out which
          half a parcel fell into. */}
      <div className="step mt">
        <h3>{t('ui.freight')}</h3>
        <p className="hint">
          {c?.freight_borne_by === 'us' && t('ui.freightOurs')}
          {c?.freight_borne_by === 'partner' && t('ui.freightTheirs')}
          {!c?.freight_borne_by && t('ui.freightUndecided')}
        </p>
        <dl className="facts">
          <dt>{t('col.goodsValue')}</dt>
          <dd>{c?.goods_value_paise ? formatMoney(c.goods_value_paise) : '—'}</dd>
          <dt>{t('col.courierCharge')}</dt>
          <dd>
            {c?.courier_charge_paise
              ? formatMoney(c.courier_charge_paise)
              : <span className="hint">{t('ui.notBilledYet')}</span>}
          </dd>
          {c?.freight_invoice_ref && (
            <>
              <dt>{t('col.invoice')}</dt>
              <dd className="ref">{c.freight_invoice_ref}</dd>
            </>
          )}
        </dl>

        {mayWrite && !c?.courier_charge_paise && (
          <div className="row">
            <Field label={t('col.courierCharge')} htmlFor="e-charge" hint={t('ui.courierChargeHint')}>
              <input
                id="e-charge" type="number" min="1" step="1"
                value={charge} onChange={(e) => setCharge(e.target.value)}
              />
            </Field>
            <button
              type="button"
              disabled={busy || !(Number(charge) > 0)}
              onClick={() => act(
                () => post(`/consignments/${c.ref}/courier-charge`, { rupees: Number(charge) }),
                t('ui.courierChargeRecorded'),
              ).then(() => setCharge(''))}
            >
              {t('ui.recordIt')}
            </button>
          </div>
        )}
      </div>

      {mayWrite && (
        <div className="step mt">
          <h3>{t('ui.recordACourierEvent')}</h3>
          <p className="hint">{t('ui.courierEventExplained')}</p>
          <div className="formrow">
            <Field label={t('col.status')} htmlFor="e-status">
              <input id="e-status" value={form.status} onChange={set('status')} placeholder={t('ui.statusPlaceholder')} />
            </Field>
            <Field label={t('col.location')} htmlFor="e-location">
              <input id="e-location" value={form.location} onChange={set('location')} />
            </Field>
            <Field label={t('col.courier_time')} htmlFor="e-at" hint={t('ui.courierTimeHint')}>
              <input id="e-at" type="date" value={form.courier_at} onChange={set('courier_at')} />
            </Field>
          </div>
          <Field label={t('col.proof')} htmlFor="e-proof" hint={t('ui.proofHint')}>
            <input id="e-proof" value={form.proof_of_delivery} onChange={set('proof_of_delivery')} />
          </Field>
          <div className="row">
            <button
              type="button"
              disabled={busy || !ready}
              onClick={() => act(
                () => post(`/consignments/${c.ref}/event`, {
                  status: form.status.trim(),
                  location: form.location.trim() || null,
                  courier_at: form.courier_at,
                  proof_of_delivery: form.proof_of_delivery.trim() || null,
                }),
                t('ui.eventRecorded'),
              ).then(() => setForm({ status: '', location: '', courier_at: '', proof_of_delivery: '' }))}
            >
              {t('ui.recordIt')}
            </button>
            {claim === null && (
              <button type="button" className="plain" onClick={() => setClaim({ claim_ref: '', reason: '' })}>
                {t('ui.raiseAClaim')}
              </button>
            )}
          </div>
        </div>
      )}

      {claim && (
        <div className="step mt">
          <h3>{t('ui.raiseAClaim')}</h3>
          <p className="hint">{t('ui.claimExplained')}</p>
          <div className="formrow">
            <Field label={t('col.claim_ref')} htmlFor="e-claim">
              <input
                id="e-claim" value={claim.claim_ref}
                onChange={(e) => setClaim({ ...claim, claim_ref: e.target.value })}
              />
            </Field>
            <Field label={t('col.reason')} htmlFor="e-claim-reason">
              <input
                id="e-claim-reason" value={claim.reason}
                onChange={(e) => setClaim({ ...claim, reason: e.target.value })}
              />
            </Field>
          </div>
          <div className="row">
            <button
              type="button"
              disabled={busy || !claim.claim_ref.trim() || claim.reason.trim().length < 5}
              onClick={() => act(
                () => post(`/consignments/${c.ref}/claim`, {
                  claim_ref: claim.claim_ref.trim(),
                  reason: claim.reason.trim(),
                }),
                t('ui.claimRaised'),
              ).then(() => setClaim(null))}
            >
              {t('ui.raiseIt')}
            </button>
            <button type="button" className="plain" onClick={() => setClaim(null)}>
              {t('ui.cancel')}
            </button>
          </div>
        </div>
      )}

      <div className="step mt">
        <h3>{t('ui.whatTheCourierSaid')}</h3>
        <Table head={[
          { label: 'Courier time' }, { label: 'Status' }, { label: 'Where' }, { label: 'Proof' },
        ]}>
          {(events ?? []).map((e) => (
            <tr key={e._id}>
              <td>{e.courier_at ? formatDate(e.courier_at) : '—'}</td>
              <td>{e.status}</td>
              <td>{e.location ?? '—'}</td>
              <td>{e.proof_of_delivery ?? '—'}</td>
            </tr>
          ))}
        </Table>
        {(!events || events.length === 0) && <p className="hint">{t('ui.nothingFromTheCourierYet')}</p>}
      </div>
    </div>
  );
}
