// The floor: print orders, batches and stations, machines and calibration.
//
// Seventeen of the designed screens between the production head's book and
// the operator's: the print-order queue, due to order, the schedule, floor
// live, batches, the operator's own station, running a batch, scanning
// through a station, and machines with their calibration.
//
// One rule runs through all of it and is the reason the factory exists in
// this shape: nothing is made without a sealed approval behind it. A print
// order names the plan it came from, and the server refuses to raise one
// against a plan that is not approved. The screen only ever offers plans
// that are, so the refusal is a backstop rather than the normal experience.
//
// The operator's screen is deliberately the smallest thing in the portal. A
// person at a machine with gloves on wants the batch in front of them, the
// station they are at, and one button. Everything else is somebody else's
// screen.

import React, { useEffect, useState } from 'react';

import { get, post } from '../api.js';
import { formatDate } from '../i18n/index.js';
import { t, words } from '../i18n/active.js';
import { canReach, FilterChip, Pager, Search, useBrowse, Done, Field, Opened, Refusal, Table, state, useRows } from '../common.jsx';

const ARCH = { upper: 'ui.upperArch', lower: 'ui.lowerArch', both: 'ui.bothArches' };

/**
 * Turns a record id into the reference printed on the papers. A person on
 * the floor knows AVM-2026-0884 and Trimmer 1; c-884 and m-t1 are the
 * database's own business and belong nowhere a person can see.
 */
/**
 * References for a list of ids, where this role may read that list.
 *
 * It used to ask regardless and lean on the refusal. That was right about
 * what to draw — nothing, never the database id — and wrong about the
 * asking: the operator, inventory, purchase and quality each got a 403 on
 * two screens apiece, logged in the browser every time, for a question
 * whose answer was known before it was asked.
 */
function useRefs(me, moduleKey, collection, limit = 200) {
  const { rows, refusal } = useRows(canReach(me, moduleKey) && `${collection}?limit=${limit}`);
  // A role that is not allowed these records shows nothing, rather than
  // falling back to the database id, which is not information to anyone and
  // is a leak from a book this person may not open.
  return (id) => {
    if (!id || refusal) return null;
    return rows?.find((r) => String(r._id) === String(id))?.ref ?? null;
  };
}
const KIND = { new: 'ui.newSet', refinement: 'ui.refinement', remake: 'ui.remake' };

/** Moves the print-order lifecycle allows, by role. */
const ORDER_MOVES = {
  raised: [{ to: 'scheduled', word: 'ui.schedule', roles: ['production_head', 'super_admin'] }],
  scheduled: [{ to: 'printing', word: 'ui.startPrinting', roles: ['production_head', 'operator', 'super_admin'] }],
  printing: [{ to: 'quality', word: 'ui.sendToQuality', roles: ['operator', 'super_admin'] }],
  quality: [],
  ready_to_pack: [],
};

const BATCH_MOVES = {
  open: [{
    to: 'printing', word: 'ui.startTheBatch', roles: ['operator', 'super_admin'],
    // The server refuses this until a lot is issued; the button says so first.
    needsMaterial: true,
  }],
  printing: [{ to: 'through_stations', word: 'ui.throughStations', roles: ['operator', 'super_admin'] }],
  through_stations: [],
  checked: [],
  held: [{ to: 'through_stations', word: 'ui.releaseHold', roles: ['production_head', 'super_admin'] }],
};

// ---------------------------------------------------------------------------
// M13 · Print orders
// ---------------------------------------------------------------------------

export function PrintOrders({ me }) {
  const browse = useBrowse('/print-orders', { sort: 'needed_by', dir: 'asc' });
  const { rows, total, refusal, reload } = browse;
  const [raising, setRaising] = useState(false);
  const [note, setNote] = useState(null);
  const [acting, setActing] = useState(null);
  const [denied, setDenied] = useState(null);

  const caseRef = useRefs(me, 'M10', '/cases');

  const role = me?.me?.role;
  const held = me?.menu?.find((m) => m.key === 'M13')?.level ?? 0;
  const mayRaise = held >= 2;

  const act = async (fn, message) => {
    setActing(true);
    setDenied(null);
    setNote(null);
    try {
      await fn();
      setNote(message);
      reload();
    } catch (err) {
      setDenied(err.message);
    } finally {
      setActing(false);
    }
  };

  return (
    <>
      <h1>{t('module.M13')}</h1>
      <p className="sub">
        {total} {total === 1 ? t('ui.order') : t('ui.orders')} {t('ui.nothingWithoutSealedApproval')}
      </p>

      <Refusal>{refusal ?? denied}</Refusal>
      <Done>{note}</Done>

      <Search
        value={browse.q}
        onChange={browse.setQ}
        onClear={browse.clear}
        forgave={browse.forgave}
        hint={t('ui.searchOrdersOn')}
      />

      {mayRaise && !raising && (
        <div className="row mt">
          <button type="button" onClick={() => { setRaising(true); setNote(null); }}>
            {t('ui.raiseOrder')}
          </button>
        </div>
      )}

      {raising && (
        <RaiseOrder
          me={me}
          onDone={(message) => { setRaising(false); setNote(message); reload(); }}
          onCancel={() => setRaising(false)}
        />
      )}

      <div className="mt">
        <Table
          browse={browse}
          head={[
          { label: 'Case' }, { label: 'Arch' }, { label: 'Sets' }, { label: 'Type' },
          { label: 'Urgency' }, { label: 'Needed by', key: 'needed_by' }, { label: 'State', key: 'state' }, { label: 'Action' },
        ]}
        >
          {rows?.map((o) => {
            const moves = (ORDER_MOVES[o.state] ?? []).filter((m) => m.roles.includes(role));
            return (
              <tr key={o._id}>
                <td className="ref">{caseRef(o.case_id) ?? '—'}</td>
                <td>{t(ARCH[o.arch] ?? '', words(o.arch))}</td>
                <td className="num">{o.set_from}–{o.set_to}</td>
                <td>{t(KIND[o.type] ?? '', words(o.type))}</td>
                <td>
                  {o.urgency === 'urgent'
                    ? <b style={{ color: 'var(--red)' }}>{t('ui.urgent')}</b>
                    : <span className="muted">{t('ui.normal')}</span>}
                </td>
                <td>{o.needed_by ? formatDate(o.needed_by) : '—'}</td>
                <td>{state(o.state)}</td>
                <td>
                  {moves.map((m) => (
                    <button
                      key={m.to}
                      type="button"
                      className="plain small"
                      disabled={acting}
                      onClick={() => act(
                        () => post(`/print-orders/${o.ref ?? o._id}/state`, { to: m.to }),
                        t('ui.orderMoved'),
                      )}
                    >
                      {t(m.word)}
                    </button>
                  ))}
                </td>
              </tr>
            );
          })}
        </Table>
      </div>

      {rows && rows.length === 0 && !refusal && <div className="empty">{t('ui.noOrdersYet')}</div>}
    </>
  );
}

/**
 * Raising an order against an approved plan.
 *
 * Only approved plans are offered. The server refuses the rest, but a list
 * that offers a plan it will then refuse is a list that teaches people to
 * ignore what the screen says.
 */
function RaiseOrder({ me, onDone, onCancel }) {
  const plans = useRows('/plans?state=approved&limit=100');
  const caseRef = useRefs(me, 'M10', '/cases');
  const [form, setForm] = useState({
    plan_id: '', arch: 'both', set_from: 1, set_to: 10, type: 'new',
    urgency: 'normal', needed_by: '',
  });
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState(null);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const plan = plans.rows?.find((p) => String(p._id) === form.plan_id);

  return (
    <form
      className="panel mt"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setRefusal(null);
        try {
          const out = await post('/print-orders', {
            case_id: String(plan.case_id),
            plan_id: String(plan._id),
            arch: form.arch,
            set_from: Number(form.set_from),
            set_to: Number(form.set_to),
            type: form.type,
            urgency: form.urgency,
            needed_by: form.needed_by || null,
          });
          onDone(`${out.ref ?? ''} ${t('ui.orderRaised')}`.trim());
        } catch (err) {
          setRefusal(err.message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>{t('ui.raiseOrder')}</h2>
      <p className="sub">{t('ui.raiseOrderExplained')}</p>

      <Field label={t('ui.approvedPlan')} htmlFor="o-plan">
        <select id="o-plan" required value={form.plan_id} onChange={set('plan_id')}>
          <option value="">{t('ui.chooseApprovedPlan')}</option>
          {plans.rows?.map((p) => (
            <option key={p._id} value={p._id}>
              {caseRef(p.case_id) ?? p.case_id} · {t('ui.version')} {p.version ?? 1} · {p.upper_count ?? '—'}/{p.lower_count ?? '—'}
            </option>
          ))}
        </select>
      </Field>

      {plans.rows && plans.rows.length === 0 && (
        <p className="hint">{t('ui.noApprovedPlans')}</p>
      )}

      <div className="formrow">
        <Field label={t('col.arch')} htmlFor="o-arch">
          <select id="o-arch" value={form.arch} onChange={set('arch')}>
            <option value="both">{t('ui.bothArches')}</option>
            <option value="upper">{t('ui.upperArch')}</option>
            <option value="lower">{t('ui.lowerArch')}</option>
          </select>
        </Field>
        <Field label={t('col.type')} htmlFor="o-type">
          <select id="o-type" value={form.type} onChange={set('type')}>
            <option value="new">{t('ui.newSet')}</option>
            <option value="refinement">{t('ui.refinement')}</option>
            <option value="remake">{t('ui.remake')}</option>
          </select>
        </Field>
      </div>

      <div className="formrow">
        <Field label={t('ui.setFrom')} htmlFor="o-from">
          <input id="o-from" type="number" min="1" value={form.set_from} onChange={set('set_from')} />
        </Field>
        <Field label={t('ui.setTo')} htmlFor="o-to">
          <input id="o-to" type="number" min="1" value={form.set_to} onChange={set('set_to')} />
        </Field>
      </div>

      <div className="formrow">
        <Field label={t('col.urgency')} htmlFor="o-urgency">
          <select id="o-urgency" value={form.urgency} onChange={set('urgency')}>
            <option value="normal">{t('ui.normal')}</option>
            <option value="urgent">{t('ui.urgent')}</option>
          </select>
        </Field>
        <Field label={t('col.needed_by')} htmlFor="o-needed">
          <input id="o-needed" type="date" value={form.needed_by} onChange={set('needed_by')} />
        </Field>
      </div>

      <Refusal>{refusal}</Refusal>

      <div className="row mt">
        <button type="submit" disabled={busy || !form.plan_id}>
          {busy ? t('ui.saving') : t('ui.raiseOrder')}
        </button>
        <button type="button" className="plain" onClick={onCancel}>{t('ui.cancel')}</button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// M14 · Batches and stations
// ---------------------------------------------------------------------------

export function Batches({ me }) {
  const browse = useBrowse('/batches', { sort: 'created_at', dir: 'desc' });
  const { rows, total, refusal, reload } = browse;
  const [opening, setOpening] = useState(false);
  const [open, setOpen] = useState(null);
  const [note, setNote] = useState(null);

  const machineRef = useRefs(me, 'M15', '/machines');
  const caseRef = useRefs(me, 'M10', '/cases');

  const role = me?.me?.role;
  const held = me?.menu?.find((m) => m.key === 'M14')?.level ?? 0;
  const mayOpen = held >= 2;

  // An operator is at one station and wants their own work first.
  const stations = me?.me?.stations ?? [];
  const mine = stations.length
    ? rows?.filter((b) => stations.includes(b.station))
    : rows;

  return (
    <>
      <h1>{t('module.M14')}</h1>
      <p className="sub">
        {total} {total === 1 ? t('ui.batch') : t('ui.batches')}
        {stations.length ? ` · ${t('ui.yourStation')} ${stations.join(', ')}` : ''}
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

      {mayOpen && !opening && (
        <div className="row mt">
          <button type="button" onClick={() => { setOpening(true); setNote(null); }}>
            {t('ui.openBatch')}
          </button>
        </div>
      )}

      {opening && (
        <OpenBatch
          me={me}
          stations={stations}
          onDone={(message) => { setOpening(false); setNote(message); reload(); }}
          onCancel={() => setOpening(false)}
        />
      )}

      <div className="mt">
        <Table
          browse={browse}
          head={[
          { label: 'Batch', key: 'ref' }, { label: 'Case' }, { label: 'Station' }, { label: 'Machine' },
          { label: 'Models', num: true }, { label: 'Rejects', num: true },
          { label: 'State', key: 'state' }, { label: 'Action' },
        ]}
        >
          {mine?.map((b) => (
            <tr key={b._id}>
              <td className="ref">{b.ref}</td>
              {/* Which case this batch is for: the question a production head
                  is asked all day, and the one thing this list did not
                  answer until 07-12-2026 — the panel behind it always did,
                  and the print orders list beside it always did. `caseRef`
                  is empty for a role whose scope reaches no case, so Quality
                  and the Operator see a dash rather than a reference they may
                  not read. */}
              <td className="ref">{caseRef(b.case_id) ?? '—'}</td>
              <td>{b.station}</td>
              <td>{machineRef(b.machine_id) ?? '—'}</td>
              <td className="num">{b.models_count ?? '—'}</td>
              <td className="num">{b.reject_count ?? 0}</td>
              <td>{state(b.state)}</td>
              <td>
                <button
                  type="button"
                  className="plain small"
                  onClick={() => setOpen(open === b._id ? null : b._id)}
                >
                  {open === b._id ? t('ui.close') : t('ui.open')}
                </button>
              </td>
            </tr>
          ))}
        </Table>
      </div>

      {mine && mine.length === 0 && !refusal && <div className="empty">{t('ui.noBatchesYet')}</div>}

      {open && (
        <Opened what={open}>
          <OneBatch
            batch={mine.find((b) => b._id === open)}
            role={role}
            machineRef={machineRef}
            caseRef={caseRef}
            onChanged={(message) => { setNote(message); reload(); }}
            onClose={() => setOpen(null)}
          />
        </Opened>
      )}
    </>
  );
}

function OpenBatch({ me, stations, onDone, onCancel }) {
  const orders = useRows('/print-orders?state=scheduled&limit=100');
  const machines = useRows(canReach(me, 'M15') && '/machines?limit=100');
  const [form, setForm] = useState({
    print_order_id: '', machine_id: '', station: stations[0] ?? '', models_count: '',
  });
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState(null);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const order = orders.rows?.find((o) => String(o._id) === form.print_order_id);

  return (
    <form
      className="panel mt"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setRefusal(null);
        try {
          const out = await post('/batches', {
            machine_id: form.machine_id,
            station: form.station.trim(),
            print_order_id: String(form.print_order_id),
            case_id: order?.case_id ? String(order.case_id) : null,
            models_count: form.models_count === '' ? undefined : Number(form.models_count),
            lot_ids: [],
          });
          onDone(`${out.ref ?? ''} ${t('ui.batchOpened')}`.trim());
        } catch (err) {
          setRefusal(err.message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>{t('ui.openBatch')}</h2>
      <p className="sub">{t('ui.batchExplained')}</p>

      <Field label={t('ui.printOrder')} htmlFor="b-order">
        <select id="b-order" required value={form.print_order_id} onChange={set('print_order_id')}>
          <option value="">{t('ui.chooseScheduledOrder')}</option>
          {orders.rows?.map((o) => (
            <option key={o._id} value={o._id}>
              {o.ref ?? o.case_id} · {t(ARCH[o.arch] ?? '', o.arch)} · {o.set_from}–{o.set_to}
            </option>
          ))}
        </select>
      </Field>
      {orders.rows && orders.rows.length === 0 && <p className="hint">{t('ui.noScheduledOrders')}</p>}

      <div className="formrow">
        <Field label={t('col.machine')} htmlFor="b-machine">
          <select id="b-machine" required value={form.machine_id} onChange={set('machine_id')}>
            <option value="">{t('ui.chooseMachine')}</option>
            {machines.rows?.map((m) => (
              <option key={m._id} value={m.ref}>{m.ref} — {words(m.type)}</option>
            ))}
          </select>
        </Field>
        <Field label={t('col.station')} htmlFor="b-station">
          <input id="b-station" required value={form.station} onChange={set('station')} />
        </Field>
      </div>

      <Field label={t('col.models')} htmlFor="b-models">
        <input id="b-models" type="number" min="0" value={form.models_count} onChange={set('models_count')} />
      </Field>

      <Refusal>{refusal}</Refusal>

      <div className="row mt">
        <button type="submit" disabled={busy}>{busy ? t('ui.saving') : t('ui.openBatch')}</button>
        <button type="button" className="plain" onClick={onCancel}>{t('ui.cancel')}</button>
      </div>
    </form>
  );
}

/** One batch: move it on, scan a set through a station, or hold it. */
function OneBatch({ batch, role, machineRef, caseRef, onChanged, onClose }) {
  const [b, setB] = useState(batch);
  const [refusal, setRefusal] = useState(null);
  const [busy, setBusy] = useState(false);
  const [scan, setScan] = useState({ set_id: '', station: batch?.station ?? '' });
  const [holding, setHolding] = useState(null);

  // A print order carries no reference of its own in the spine, so the batch
  // names the work the way the floor says it: which sets, which arch.
  const orders = useRows('/print-orders?limit=200');
  const order = orders.rows?.find((o) => String(o._id) === String(b?.print_order_id));
  const lots = useRows('/lots?limit=200');
  const lotRefs = (b?.lot_ids ?? [])
    .map((id) => lots.rows?.find((l) => String(l._id) === String(id))?.ref)
    .filter(Boolean);

  useEffect(() => {
    setB(batch);
    setScan({ set_id: '', station: batch?.station ?? '' });
    setHolding(null);
  }, [batch?._id]);

  const moves = (BATCH_MOVES[b?.state] ?? []).filter((m) => m.roles.includes(role));
  const mayHold = ['quality', 'production_head', 'super_admin'].includes(role)
    && ['open', 'printing', 'through_stations', 'checked'].includes(b?.state);
  // Issuing material is a stock write, which only inventory holds. The
  // production head and the operator see the reason the batch is waiting,
  // not a button the server would refuse.
  const mayIssue = ['inventory', 'super_admin'].includes(role)
    && ['open', 'printing', 'through_stations'].includes(b?.state);
  const mayScan = ['operator', 'production_head', 'super_admin'].includes(role)
    && ['printing', 'through_stations'].includes(b?.state);

  const act = async (fn, message) => {
    setBusy(true);
    setRefusal(null);
    try {
      const out = await fn();
      if (out && out._id) setB(out);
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
            {b?.station}
            {machineRef(b?.machine_id) ? ` · ${machineRef(b.machine_id)}` : ''}
            {' · '}{t(`state.${b?.state}`)}
          </p>
        </div>
        <button type="button" className="plain small" onClick={onClose}>{t('ui.close')}</button>
      </div>

      <Refusal>{refusal}</Refusal>

      <dl className="facts">
        <div>
          <dt>{t('col.print_order')}</dt>
          <dd>
            {order
              ? `${t('col.sets')} ${order.set_from}–${order.set_to} · ${t(ARCH[order.arch] ?? '', words(order.arch))}`
              : '—'}
          </dd>
        </div>
        {caseRef(b?.case_id) && (
          <div><dt>{t('col.case')}</dt><dd>{caseRef(b.case_id)}</dd></div>
        )}
        <div><dt>{t('col.models')}</dt><dd>{b?.models_count ?? '—'}</dd></div>
        <div><dt>{t('col.rejects')}</dt><dd>{b?.reject_count ?? 0}</dd></div>
        <div><dt>{t('col.started')}</dt><dd>{b?.started_at ? formatDate(b.started_at) : '—'}</dd></div>
      </dl>

      {/* Scanning a set through a station. This is the operator's whole job
          on this screen, so it is the first thing on it and nothing else
          competes with it. */}
      {mayScan && (
        <div className="step mt">
          <h3>{t('ui.scanThrough')}</h3>
          <div className="formrow">
            <Field label={t('col.set')} htmlFor="s-set">
              <input
                id="s-set" value={scan.set_id}
                onChange={(e) => setScan({ ...scan, set_id: e.target.value })}
              />
            </Field>
            <Field label={t('col.station')} htmlFor="s-station">
              <input
                id="s-station" value={scan.station}
                onChange={(e) => setScan({ ...scan, station: e.target.value })}
              />
            </Field>
          </div>
          <div className="row">
            <button
              type="button"
              disabled={busy || !scan.set_id.trim() || !scan.station.trim()}
              onClick={() => act(
                () => post(`/batches/${b.ref}/scan`, {
                  set_id: scan.set_id.trim(),
                  station: scan.station.trim(),
                  finished_at: new Date().toISOString(),
                }),
                t('ui.scanned'),
              ).then(() => setScan({ ...scan, set_id: '' }))}
            >
              {t('ui.recordTheScan')}
            </button>
          </div>
          <p className="hint">{t('ui.scanExplained')}</p>
        </div>
      )}

      {/* Material. The batch cannot print until a lot is issued against it,
          because the lot number is the only thing that makes a recall
          possible later. Inventory does this; the floor sees why it waits. */}
      {mayIssue && (
        <IssueMaterial
          lots={lots}
          lotRefs={lotRefs}
          busy={busy}
          onIssue={(body) => act(() => post(`/batches/${b.ref}/issue`, body), t('ui.materialIssued'))}
        />
      )}

      <div className="step mt">
        <h3>{t('ui.whatNext')}</h3>
        {moves.length === 0 && !mayHold && <p className="hint">{t('ui.waitingOnSomebodyElse')}</p>}
        <div className="row">
          {moves.map((m) => {
            const blocked = m.needsMaterial && !(b?.lot_ids?.length > 0);
            return (
              <button
                key={m.to}
                type="button"
                disabled={busy || blocked}
                title={blocked ? t('ui.noMaterialIssued') : undefined}
                onClick={() => act(
                  () => post(`/batches/${b.ref}/state`, { to: m.to }),
                  t('ui.batchMoved'),
                )}
              >
                {t(m.word)}
              </button>
            );
          })}
          {mayHold && b?.state !== 'held' && !holding && (
            <button type="button" className="plain" disabled={busy} onClick={() => setHolding('')}>
              {t('ui.holdTheBatch')}
            </button>
          )}
        </div>
        {moves.some((m) => m.needsMaterial) && !(b?.lot_ids?.length > 0) && (
          <p className="hint">{t('ui.noMaterialIssued')}</p>
        )}

        {holding !== null && (
          <div className="mt">
            <Field label={t('ui.holdReasonPrompt')} htmlFor="b-hold">
              <input id="b-hold" value={holding} onChange={(e) => setHolding(e.target.value)} />
            </Field>
            <div className="row">
              <button
                type="button"
                disabled={busy || holding.trim().length < 5}
                onClick={() => act(
                  () => post(`/batches/${b.ref}/state`, { to: 'held', reason: holding.trim() }),
                  t('ui.batchHeld'),
                ).then(() => setHolding(null))}
              >
                {t('ui.holdTheBatch')}
              </button>
              <button type="button" className="plain" onClick={() => setHolding(null)}>
                {t('ui.cancel')}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** Issuing a material lot into a batch. One row in R05, which is what turns
 *  "a lot went bad" into a list of the exact cases affected. */
function IssueMaterial({ lots, lotRefs, busy, onIssue }) {
  const usable = (lots.rows ?? []).filter((l) => ['in_use', 'low'].includes(l.state));
  const [form, setForm] = useState({ lot_id: '', quantity: '' });
  const lot = usable.find((l) => String(l._id) === form.lot_id);

  return (
    <div className="step mt">
      <h3>{t('ui.issueMaterial')}</h3>
      <p className="hint">{t('ui.issueMaterialExplained')}</p>

      {lotRefs.length > 0 && (
        <p className="sub">{t('ui.lotsInThisBatch')} {lotRefs.join(', ')}</p>
      )}

      {usable.length === 0 ? (
        <p className="hint">{t('ui.noUsableLots')}</p>
      ) : (
        <>
          <div className="formrow">
            <Field label={t('col.lot')} htmlFor="i-lot">
              <select
                id="i-lot" value={form.lot_id}
                onChange={(e) => setForm({ ...form, lot_id: e.target.value })}
              >
                <option value="">{t('ui.chooseLot')}</option>
                {usable.map((l) => (
                  <option key={l._id} value={String(l._id)}>
                    {l.ref} — {l.item} ({l.quantity_left} {l.unit})
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t('col.quantity')} htmlFor="i-qty">
              <input
                id="i-qty" type="number" min="1" step="1"
                value={form.quantity}
                onChange={(e) => setForm({ ...form, quantity: e.target.value })}
              />
              {lot && <span className="hint">{lot.quantity_left} {lot.unit} {t('ui.leftInLot')}</span>}
            </Field>
          </div>
          <div className="row">
            <button
              type="button"
              disabled={busy || !lot || !(Number(form.quantity) > 0)}
              onClick={() => onIssue({
                lot_id: form.lot_id,
                quantity: Number(form.quantity),
                unit: lot.unit,
              })}
            >
              {t('ui.issueIt')}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// M15 · Machines and calibration
// ---------------------------------------------------------------------------

export function Machines({ me }) {
  const browse = useBrowse('/machines', { sort: 'ref', dir: 'asc' });
  const { rows, total, refusal, reload } = browse;
  const [adding, setAdding] = useState(false);
  const [calibrating, setCalibrating] = useState(null);
  const [note, setNote] = useState(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);

  // Adding a machine and signing off a calibration are both approvals in the
  // production area: the production head's, not an operator's.
  const held = me?.menu?.find((m) => m.key === 'M15')?.level ?? 0;
  const mayManage = held >= 3;

  const today = new Date();
  const dueSoon = (m) => m.calibration_due
    && new Date(m.calibration_due) <= new Date(today.getTime() + 14 * 86400000);
  const overdue = (m) => m.calibration_due && new Date(m.calibration_due) < today;

  const act = async (fn, message) => {
    setBusy(true);
    setProblem(null);
    try {
      await fn();
      setNote(message);
      reload();
      return true;
    } catch (err) {
      setProblem(err.message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <h1>{t('module.M15')}</h1>
      <p className="sub">
        {total} {total === 1 ? t('ui.machine') : t('ui.machines')} {t('ui.calibrationExplained')}
      </p>

      <Refusal>{refusal || problem}</Refusal>
      <Done>{note}</Done>

      <Search
        value={browse.q}
        onChange={browse.setQ}
        onClear={browse.clear}
        forgave={browse.forgave}
        hint={t('ui.searchMachinesOn')}
      />

      {mayManage && !adding && (
        <div className="row mt">
          <button type="button" onClick={() => { setAdding(true); setNote(null); }}>
            {t('ui.addMachine')}
          </button>
        </div>
      )}

      {adding && (
        <AddMachine
          busy={busy}
          onSave={(body) => act(() => post('/machines', body), t('ui.machineAdded'))
            .then((ok) => { if (ok) setAdding(false); })}
          onCancel={() => setAdding(false)}
        />
      )}

      <div className="mt">
        <Table
          browse={browse}
          head={[
          { label: 'Machine', key: 'ref' }, { label: 'Type', key: 'type' }, { label: 'Station' },
          { label: 'Software' }, { label: 'Calibration due' }, { label: 'State', key: 'state' },
          { label: 'Action' },
        ]}
        >
          {rows?.map((m) => (
            <tr key={m._id}>
              <td className="ref">{m.ref}</td>
              <td>{words(m.type)}</td>
              <td>{m.station}</td>
              <td>{m.software_version ?? '—'}</td>
              <td>
                {!m.calibration_due
                  ? <span className="muted">{t('ui.notYet')}</span>
                  : overdue(m)
                    ? <b style={{ color: 'var(--red)' }}>{formatDate(m.calibration_due)}</b>
                    : dueSoon(m)
                      ? <b>{formatDate(m.calibration_due)}</b>
                      : formatDate(m.calibration_due)}
              </td>
              <td>{state(m.state)}</td>
              <td>
                {mayManage && (
                  <button
                    type="button"
                    className="plain small"
                    onClick={() => setCalibrating(calibrating === m.ref ? null : m.ref)}
                  >
                    {calibrating === m.ref ? t('ui.close') : t('ui.calibrate')}
                  </button>
                )}
              </td>
            </tr>
          ))}
        </Table>
      </div>

      {rows && rows.length === 0 && !refusal && <div className="empty">{t('ui.noMachinesYet')}</div>}

      {calibrating && (
        <Calibrate
          machine={rows.find((m) => m.ref === calibrating)}
          busy={busy}
          onSave={(body) => act(
            () => post(`/machines/${calibrating}/calibrate`, body),
            t('ui.calibrationRecorded'),
          ).then((ok) => { if (ok) setCalibrating(null); })}
          onCancel={() => setCalibrating(null)}
        />
      )}
    </>
  );
}

function AddMachine({ busy, onSave, onCancel }) {
  const [form, setForm] = useState({ ref: '', type: 'printer', station: '', software_version: '' });
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  return (
    <form
      className="panel mt"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({
          ref: form.ref.trim(),
          type: form.type,
          station: form.station.trim(),
          software_version: form.software_version.trim() || null,
        });
      }}
    >
      <h2>{t('ui.addMachine')}</h2>
      <div className="formrow">
        <Field label={t('col.machine')} htmlFor="m-ref" hint={t('ui.machineRefHint')}>
          <input id="m-ref" required minLength={2} value={form.ref} onChange={set('ref')} />
        </Field>
        <Field label={t('col.type')} htmlFor="m-type">
          <select id="m-type" value={form.type} onChange={set('type')}>
            <option value="printer">{t('ui.printer')}</option>
            <option value="former">{t('ui.former')}</option>
            <option value="trimmer">{t('ui.trimmer')}</option>
            <option value="cure">{t('ui.cure')}</option>
          </select>
        </Field>
      </div>
      <div className="formrow">
        <Field label={t('col.station')} htmlFor="m-station">
          <input id="m-station" required value={form.station} onChange={set('station')} />
        </Field>
        <Field label={t('col.software')} htmlFor="m-sw" hint={t('ui.softwareHint')}>
          <input id="m-sw" value={form.software_version} onChange={set('software_version')} />
        </Field>
      </div>
      <div className="row mt">
        <button type="submit" disabled={busy}>{busy ? t('ui.saving') : t('ui.save')}</button>
        <button type="button" className="plain" onClick={onCancel}>{t('ui.cancel')}</button>
      </div>
    </form>
  );
}

function Calibrate({ machine, busy, onSave, onCancel }) {
  const iso = (d) => d.toISOString().slice(0, 10);
  const [form, setForm] = useState({
    calibrated_on: iso(new Date()),
    next_due: iso(new Date(Date.now() + 180 * 86400000)),
    software_version: machine?.software_version ?? '',
    note: '',
  });
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  return (
    <form
      className="panel mt"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({
          calibrated_on: form.calibrated_on,
          next_due: form.next_due,
          software_version: form.software_version.trim() || null,
          note: form.note.trim() || undefined,
        });
      }}
    >
      <h2>{t('ui.calibrate')} — {machine?.ref}</h2>
      <p className="sub">{t('ui.calibrationIsEvidence')}</p>
      <div className="formrow">
        <Field label={t('col.calibrated_on')} htmlFor="cal-on">
          <input id="cal-on" type="date" required value={form.calibrated_on} onChange={set('calibrated_on')} />
        </Field>
        <Field label={t('col.next_due')} htmlFor="cal-due">
          <input id="cal-due" type="date" required value={form.next_due} onChange={set('next_due')} />
        </Field>
      </div>
      <Field label={t('col.software')} htmlFor="cal-sw">
        <input id="cal-sw" value={form.software_version} onChange={set('software_version')} />
      </Field>
      <Field label={t('col.note')} htmlFor="cal-note">
        <input id="cal-note" value={form.note} onChange={set('note')} />
      </Field>
      <div className="row mt">
        <button type="submit" disabled={busy}>{busy ? t('ui.saving') : t('ui.recordCalibration')}</button>
        <button type="button" className="plain" onClick={onCancel}>{t('ui.cancel')}</button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// M30 · The factory floor
// ---------------------------------------------------------------------------
//
// Manthan's board. One row per case the factory is holding, one column per
// department, and the seven-day clock beside it. Nothing on it can be
// pressed: every department moves its own records on its own screen, where
// the guards live. This only answers "where is everything, and what is late",
// which was the one question six screens could not answer between them.
//
// Late work first, because a board sorted by reference is a board nobody
// reads twice.

const DEPARTMENTS = ['printing', 'production', 'quality', 'packing', 'dispatch'];

export function FactoryFloor({ me, drill }) {
  // Not '/api/factory-floor': the client already carries the prefix, and
  // '/api/api/...' answers 404 with nothing thrown — a board that draws
  // itself empty and reports success.
  const { rows, refusal } = useRows('/factory-floor');

  // Counted, not carried: the board says how many are late by looking at the
  // rows it just drew.
  const late = (rows ?? []).filter((r) => r.late);
  const sorted = [...(rows ?? [])].sort((a, b) => {
    if (a.late !== b.late) return a.late ? -1 : 1;
    return (b.days_in_factory ?? -1) - (a.days_in_factory ?? -1);
  });

  return (
    <section>
      <h1>{t('module.M30')}</h1>
      <p className="sub">{t('ui.floorIsAReadingScreen')}</p>

      <Refusal>{refusal}</Refusal>

      {rows && (
        <div className="tiles mt">
          <div className="tile">
            <div className="tilelabel">{t('ui.inTheFactory')}</div>
            <div className="tilevalue">{rows.length}</div>
          </div>
          <div className={`tile${late.length ? ' warn' : ''}`}>
            <div className="tilelabel">{t('ui.pastSevenDays')}</div>
            <div className="tilevalue">{late.length}</div>
            <div className="tilenote">{t('ui.sevenDayPromise')}</div>
          </div>
        </div>
      )}

      <div className="mt">
        <Table head={[
          { label: t('col.case') }, { label: t('col.state') }, { label: t('ui.withWhom') },
          { label: t('ui.daysIn') }, { label: t('col.needed_by') },
          ...DEPARTMENTS.map((d) => ({ label: t(`dept.${d}`) })),
        ]}
        >
          {sorted.map((r) => (
            <tr key={r.ref} style={r.late ? { background: 'var(--red-pale)' } : undefined}>
              <td>
                {/* The case is its reference, never an id. Those who may read
                    the case itself can hop to it; those who may not see the
                    reference and nothing more. */}
                {canReach(me, 'M10')
                  ? (
                    <button
                      type="button" className="plain small"
                      onClick={() => drill?.('M10', { case: { ref: r.ref, name: r.ref } })}
                    >
                      {r.ref}
                    </button>
                  )
                  : <b>{r.ref}</b>}
              </td>
              <td>{state(r.state)}</td>
              <td>{r.holder ? t(`dept.${r.holder}`) : <span className="sub">—</span>}</td>
              <td className="num">
                {r.days_in_factory === null ? '—' : r.days_in_factory}
                {r.late && <> · <b style={{ color: 'var(--red)' }}>{t('ui.late')}</b></>}
              </td>
              <td>{r.needed_by ? formatDate(r.needed_by) : '—'}</td>
              {DEPARTMENTS.map((d) => (
                <td key={d}>
                  {r.departments?.[d]?.state
                    ? (
                      <>
                        {state(r.departments[d].state)}
                        {r.departments[d].count > 1 && <span className="sub"> ×{r.departments[d].count}</span>}
                      </>
                    )
                    : <span className="sub">{t('ui.notYet')}</span>}
                </td>
              ))}
            </tr>
          ))}
        </Table>
      </div>

      {rows && rows.length === 0 && !refusal && <div className="empty">{t('ui.factoryIsEmpty')}</div>}
    </section>
  );
}
