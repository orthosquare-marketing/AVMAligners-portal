// Stock: the material lots the factory works from, and the orders that buy
// them.
//
// A lot is the unit that matters here, not the item. "We have 500 sheets" is
// a number; "500 sheets from lot S-99118, received on the 26th, with its test
// certificate on file" is a thing somebody can stand behind. When a tray goes
// wrong a year later, the lot number is what turns the question into a list
// of the exact cases affected, so every screen here is built around the lot
// rather than around the quantity.
//
// Two rules the screens say out loud, because the server will refuse either
// way and a person should not have to find out by pressing a button:
//
//   - A lot is not released into use without its test certificate.
//   - Nothing is received against an order nobody approved.

import React, { useState } from 'react';

import { post } from '../api.js';
import { formatDate, formatMoney } from '../i18n/index.js';
import { t, words } from '../i18n/active.js';
import { Done, Field, Opened, Refusal, Search, Table, state, useBrowse, useRows } from '../common.jsx';

/** Moves the material-lot lifecycle allows, by role. */
const LOT_MOVES = {
  received: [
    { to: 'in_use', word: 'ui.releaseIntoUse', roles: ['inventory', 'super_admin'], needsCertificate: true },
    { to: 'on_hold', word: 'ui.holdTheLot', roles: ['quality', 'production_head', 'inventory', 'super_admin'], needsReason: true },
  ],
  in_use: [
    { to: 'low', word: 'ui.markLow', roles: ['inventory', 'super_admin'] },
    { to: 'exhausted', word: 'ui.markExhausted', roles: ['inventory', 'super_admin'] },
    { to: 'on_hold', word: 'ui.holdTheLot', roles: ['quality', 'production_head', 'inventory', 'super_admin'], needsReason: true },
  ],
  low: [
    { to: 'exhausted', word: 'ui.markExhausted', roles: ['inventory', 'super_admin'] },
    { to: 'on_hold', word: 'ui.holdTheLot', roles: ['quality', 'production_head', 'inventory', 'super_admin'], needsReason: true },
  ],
  on_hold: [
    { to: 'in_use', word: 'ui.releaseIntoUse', roles: ['quality', 'super_admin'], needsReason: true },
    { to: 'scrapped', word: 'ui.scrapIt', roles: ['quality', 'super_admin'], needsReason: true },
  ],
  exhausted: [],
  scrapped: [],
};

// ---------------------------------------------------------------------------
// M18 · Stock and material lots
// ---------------------------------------------------------------------------

export function Stock({ me }) {
  const lots = useBrowse('/lots', { sort: 'created_at', dir: 'desc' });
  const items = useRows('/stock?limit=100');
  const [note, setNote] = useState(null);
  const [denied, setDenied] = useState(null);
  const [busy, setBusy] = useState(false);
  const [moving, setMoving] = useState(null);
  const [adding, setAdding] = useState(false);

  const role = me?.me?.role;
  const held = me?.menu?.find((m) => m.key === 'M18')?.level ?? 0;
  const mayAdd = held >= 2;

  const act = async (fn, message) => {
    setBusy(true);
    setDenied(null);
    setNote(null);
    try {
      await fn();
      setNote(message);
      lots.reload();
      items.reload();
      setMoving(null);
    } catch (err) {
      setDenied(err.message);
    } finally {
      setBusy(false);
    }
  };

  // What the floor is about to run out of. First on the screen, because it is
  // the only thing here that is about to stop production.
  const low = (items.rows ?? []).filter((i) => (i.on_hand ?? 0) <= (i.reorder_level ?? 0));

  return (
    <>
      <h1>{t('module.M18')}</h1>
      <p className="sub">
        {lots.total} {lots.total === 1 ? t('ui.lot') : t('ui.lots')} {t('ui.lotsExplained')}
      </p>

      <Refusal>{lots.refusal ?? items.refusal ?? denied}</Refusal>

      <Search
        value={lots.q}
        onChange={lots.setQ}
        onClear={lots.clear}
        forgave={lots.forgave}
        hint={t('ui.searchLotsOn')}
      />
      <Done>{note}</Done>

      {low.length > 0 && (
        <div className="step mt">
          <h3 style={{ color: 'var(--red)' }}>{t('ui.runningLow')}</h3>
          <Table head={[{ label: 'Item' }, { label: 'On hand' }, { label: 'Reorder at' }]}>
            {low.map((i) => (
              <tr key={i._id}>
                <td>{i.name}</td>
                <td className="num"><b style={{ color: 'var(--red)' }}>{i.on_hand ?? 0} {i.unit}</b></td>
                <td className="num">{i.reorder_level} {i.unit}</td>
              </tr>
            ))}
          </Table>
        </div>
      )}

      {mayAdd && !adding && (
        <div className="row mt">
          <button type="button" onClick={() => { setAdding(true); setNote(null); }}>
            {t('ui.addStockItem')}
          </button>
        </div>
      )}

      {adding && (
        <AddStockItem
          onDone={(message) => { setAdding(false); setNote(message); items.reload(); }}
          onCancel={() => setAdding(false)}
        />
      )}

      <div className="mt">
        <Table
          browse={lots}
          head={[
            { label: 'Lot', key: 'ref' }, { label: 'Item', key: 'item' },
            { label: 'Supplier' },
            { label: 'Received' }, { label: 'Left' }, { label: 'Certificate' },
            { label: 'State', key: 'state' }, { label: 'Action' },
          ]}
        >
          {lots.rows?.map((l) => {
            const moves = (LOT_MOVES[l.state] ?? []).filter((m) => m.roles.includes(role));
            return (
              <tr key={l._id}>
                <td className="ref">{l.ref}</td>
                <td>{l.item}</td>
                <td>{l.supplier ?? '—'}</td>
                <td>{l.received_at ? formatDate(l.received_at) : '—'}</td>
                <td className="num">{l.quantity_left} {l.unit}</td>
                <td>
                  {l.test_certificate
                    ? l.test_certificate
                    : <b style={{ color: 'var(--red)' }}>{t('ui.noCertificate')}</b>}
                </td>
                <td>{state(l.state)}</td>
                <td>
                  {moves.map((m) => {
                    const blocked = m.needsCertificate && !l.test_certificate;
                    return (
                      <button
                        key={m.to}
                        type="button"
                        className="plain small"
                        disabled={busy || blocked}
                        title={blocked ? t('ui.noCertificateYet') : undefined}
                        onClick={() => (m.needsReason
                          ? setMoving({ ref: l.ref, to: m.to, word: m.word, reason: '' })
                          : act(
                            () => post(`/lots/${l.ref}/state`, { to: m.to }),
                            t('ui.lotMoved'),
                          ))}
                      >
                        {t(m.word)}
                      </button>
                    );
                  })}
                </td>
              </tr>
            );
          })}
        </Table>
      </div>

      {lots.rows && lots.rows.length === 0 && !lots.refusal && (
        <div className="empty">{t('ui.noLotsYet')}</div>
      )}

      {/* A move that changes what the floor may use needs its reason on the
          record. The server refuses without one; this is where it is given. */}
      {moving && (
        <Opened what={moving.ref}>
          <div className="panel mt">
          <h2>{t(moving.word)} — {moving.ref}</h2>
          <Field label={t('col.reason')} htmlFor="l-reason" hint={t('ui.lotReasonHint')}>
            <input
              id="l-reason" value={moving.reason}
              onChange={(e) => setMoving({ ...moving, reason: e.target.value })}
            />
          </Field>
          <div className="row">
            <button
              type="button"
              disabled={busy || moving.reason.trim().length < 5}
              onClick={() => act(
                () => post(`/lots/${moving.ref}/state`, { to: moving.to, reason: moving.reason.trim() }),
                t('ui.lotMoved'),
              )}
            >
              {t(moving.word)}
            </button>
            <button type="button" className="plain" onClick={() => setMoving(null)}>
              {t('ui.cancel')}
            </button>
          </div>
        </div>
        </Opened>
      )}
    </>
  );
}

/** A new item in the store. It has no lifecycle: it is a shelf, not a batch. */
function AddStockItem({ onDone, onCancel }) {
  const [form, setForm] = useState({ code: '', name: '', unit: '', reorder_level: '' });
  const [refusal, setRefusal] = useState(null);
  const [busy, setBusy] = useState(false);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const ready = form.code.trim() && form.name.trim().length >= 2 && form.unit.trim()
    && form.reorder_level !== '';

  return (
    <form
      className="panel mt"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setRefusal(null);
        try {
          await post('/stock', {
            code: form.code.trim(),
            name: form.name.trim(),
            unit: form.unit.trim(),
            reorder_level: Number(form.reorder_level),
          });
          onDone(t('ui.stockItemAdded'));
        } catch (err) {
          setRefusal(err.message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>{t('ui.addStockItem')}</h2>
      <p className="sub">{t('ui.addStockItemExplained')}</p>

      <Refusal>{refusal}</Refusal>

      <div className="formrow">
        <Field label={t('col.code')} htmlFor="s-code" hint={t('ui.stockCodeHint')}>
          <input id="s-code" required value={form.code} onChange={set('code')} />
        </Field>
        <Field label={t('col.unit')} htmlFor="s-unit">
          <input id="s-unit" required value={form.unit} onChange={set('unit')} />
        </Field>
      </div>

      <Field label={t('col.name')} htmlFor="s-name">
        <input id="s-name" required value={form.name} onChange={set('name')} />
      </Field>

      <Field label={t('col.reorder_level')} htmlFor="s-reorder" hint={t('ui.reorderHint')}>
        <input
          id="s-reorder" type="number" min="0" step="1" required
          value={form.reorder_level} onChange={set('reorder_level')}
        />
      </Field>

      <div className="row">
        <button type="submit" disabled={busy || !ready}>{t('ui.addIt')}</button>
        <button type="button" className="plain" onClick={onCancel}>{t('ui.cancel')}</button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// M19 · Purchase
// ---------------------------------------------------------------------------

export function Purchase({ me }) {
  const browse = useBrowse('/purchase-orders', { sort: 'created_at', dir: 'desc' });
  const { rows, total, refusal, reload } = browse;
  const [raising, setRaising] = useState(false);
  const [receiving, setReceiving] = useState(null);
  const [note, setNote] = useState(null);
  const [denied, setDenied] = useState(null);
  const [busy, setBusy] = useState(false);

  const held = me?.menu?.find((m) => m.key === 'M19')?.level ?? 0;
  const mayRaise = held >= 2;
  // Approving needs full access to stock, which is what the server asks for.
  // Naming roles here instead would be a second list to keep in step with
  // the grid, and the grid is the one that decides.
  const mayApprove = held >= 3;

  const approve = async (po) => {
    setBusy(true);
    setDenied(null);
    setNote(null);
    try {
      await post(`/purchase-orders/${po.ref}/approve`, {});
      setNote(t('ui.orderApproved'));
      reload();
    } catch (err) {
      setDenied(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <h1>{t('module.M19')}</h1>
      <p className="sub">
        {total} {total === 1 ? t('ui.purchaseOrder') : t('ui.purchaseOrders')} {t('ui.purchaseExplained')}
      </p>

      <Refusal>{refusal ?? denied}</Refusal>

      <Search
        value={browse.q}
        onChange={browse.setQ}
        onClear={browse.clear}
        forgave={browse.forgave}
        hint={t('ui.searchPurchaseOn')}
      />
      <Done>{note}</Done>

      {mayRaise && !raising && (
        <div className="row mt">
          <button type="button" onClick={() => { setRaising(true); setNote(null); }}>
            {t('ui.raisePurchaseOrder')}
          </button>
        </div>
      )}

      {raising && (
        <RaisePurchaseOrder
          onDone={(message) => { setRaising(false); setNote(message); reload(); }}
          onCancel={() => setRaising(false)}
        />
      )}

      <div className="mt">
        <Table
          browse={browse}
          head={[
            { label: 'Order', key: 'ref' }, { label: 'Vendor' }, { label: 'Lines' },
            { label: 'Total' }, { label: 'Wanted by', key: 'delivery_date' },
            { label: 'State', key: 'state' }, { label: 'Action' },
          ]}
        >
          {rows?.map((p) => (
            <tr key={p._id}>
              <td className="ref">{p.ref}</td>
              <td>{p.vendor_name}</td>
              <td className="num">{p.lines?.length ?? 0}</td>
              <td className="num">{formatMoney(p.total_paise)}</td>
              <td>{p.delivery_date ? formatDate(p.delivery_date) : '—'}</td>
              <td>{state(p.state)}</td>
              <td>
                {p.state === 'draft' && mayApprove && (
                  <button type="button" className="plain small" disabled={busy} onClick={() => approve(p)}>
                    {t('ui.approveIt')}
                  </button>
                )}
                {p.state !== 'draft' && (
                  <button
                    type="button" className="plain small"
                    onClick={() => setReceiving(receiving === p.ref ? null : p.ref)}
                  >
                    {receiving === p.ref ? t('ui.close') : t('ui.receiveStock')}
                  </button>
                )}
                {p.state === 'draft' && !mayApprove && (
                  <span className="hint">{t('ui.waitingOnApproval')}</span>
                )}
              </td>
            </tr>
          ))}
        </Table>
      </div>

      {rows && rows.length === 0 && !refusal && <div className="empty">{t('ui.noPurchaseOrdersYet')}</div>}

      {receiving && (
        <ReceiveStock
          po={rows.find((p) => p.ref === receiving)}
          onDone={(message) => { setReceiving(null); setNote(message); reload(); }}
          onCancel={() => setReceiving(null)}
        />
      )}
    </>
  );
}

/** Raising an order. Rupees in, paise stored — the screen never shows paise. */
function RaisePurchaseOrder({ onDone, onCancel }) {
  const items = useRows('/stock?limit=100');
  const [vendor, setVendor] = useState('');
  const [delivery, setDelivery] = useState('');
  const [tax, setTax] = useState('');
  const [lines, setLines] = useState([{ item: '', quantity: '', unit: '', rupees_each: '' }]);
  const [refusal, setRefusal] = useState(null);
  const [busy, setBusy] = useState(false);

  const setLine = (i, k) => (e) => {
    const next = [...lines];
    next[i] = { ...next[i], [k]: e.target.value };
    // Choosing a known item fills in its unit, because the unit belongs to
    // the item and retyping it is how two spellings of "sheet" get in.
    if (k === 'item') {
      const known = (items.rows ?? []).find((s) => s.code === e.target.value);
      if (known) next[i].unit = known.unit;
    }
    setLines(next);
  };

  const filled = lines.filter((l) => l.item.trim() && Number(l.quantity) > 0 && l.unit.trim());
  const ready = vendor.trim().length >= 2 && filled.length > 0;
  const totalRupees = filled.reduce((sum, l) => sum + Number(l.quantity) * Number(l.rupees_each || 0), 0)
    + Number(tax || 0);

  return (
    <form
      className="panel mt"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setRefusal(null);
        try {
          const out = await post('/purchase-orders', {
            vendor_name: vendor.trim(),
            lines: filled.map((l) => ({
              item: l.item.trim(),
              quantity: Number(l.quantity),
              unit: l.unit.trim(),
              rupees_each: Number(l.rupees_each || 0),
            })),
            tax_rupees: Number(tax || 0),
            delivery_date: delivery || null,
          });
          onDone(`${out.ref ?? ''} ${t('ui.purchaseOrderRaised')}`.trim());
        } catch (err) {
          setRefusal(err.message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>{t('ui.raisePurchaseOrder')}</h2>
      <p className="sub">{t('ui.raisePurchaseExplained')}</p>

      <Refusal>{refusal}</Refusal>

      <div className="formrow">
        <Field label={t('col.vendor')} htmlFor="p-vendor">
          <input id="p-vendor" required value={vendor} onChange={(e) => setVendor(e.target.value)} />
        </Field>
        <Field label={t('col.wanted_by')} htmlFor="p-delivery">
          <input id="p-delivery" type="date" value={delivery} onChange={(e) => setDelivery(e.target.value)} />
        </Field>
      </div>

      <h3>{t('ui.whatIsBeingBought')}</h3>
      {lines.map((l, i) => (
        <div className="formrow" key={i}>
          <Field label={t('col.item')} htmlFor={`p-item-${i}`}>
            <input
              id={`p-item-${i}`} list="stock-codes"
              value={l.item} onChange={setLine(i, 'item')}
            />
          </Field>
          <Field label={t('col.quantity')} htmlFor={`p-qty-${i}`}>
            <input
              id={`p-qty-${i}`} type="number" min="1" step="1"
              value={l.quantity} onChange={setLine(i, 'quantity')}
            />
          </Field>
          <Field label={t('col.unit')} htmlFor={`p-unit-${i}`}>
            <input id={`p-unit-${i}`} value={l.unit} onChange={setLine(i, 'unit')} />
          </Field>
          <Field label={t('col.rate')} htmlFor={`p-rate-${i}`}>
            <input
              id={`p-rate-${i}`} type="number" min="0" step="1"
              value={l.rupees_each} onChange={setLine(i, 'rupees_each')}
            />
          </Field>
        </div>
      ))}
      <datalist id="stock-codes">
        {(items.rows ?? []).map((s) => <option key={s._id} value={s.code}>{s.name}</option>)}
      </datalist>

      <div className="row">
        <button
          type="button" className="plain"
          onClick={() => setLines([...lines, { item: '', quantity: '', unit: '', rupees_each: '' }])}
        >
          {t('ui.addALine')}
        </button>
      </div>

      <div className="formrow mt">
        <Field label={t('col.tax')} htmlFor="p-tax">
          <input id="p-tax" type="number" min="0" step="1" value={tax} onChange={(e) => setTax(e.target.value)} />
        </Field>
        <Field label={t('col.total')} htmlFor="p-total">
          <input id="p-total" readOnly value={formatMoney(Math.round(totalRupees * 100))} />
        </Field>
      </div>

      <div className="row">
        <button type="submit" disabled={busy || !ready}>{t('ui.raiseIt')}</button>
        <button type="button" className="plain" onClick={onCancel}>{t('ui.cancel')}</button>
      </div>
    </form>
  );
}

/**
 * Receiving against an order.
 *
 * This is where a lot is born, and where its test certificate is either
 * recorded or not. Without one the lot is received but cannot be released
 * into use, which the screen says here rather than leaving it to be
 * discovered on the floor three days later.
 */
function ReceiveStock({ po, onDone, onCancel }) {
  const [form, setForm] = useState({
    item: '', lot_number: '', quantity: '', unit: '',
    condition: 'good', test_certificate: '', expiry: '',
  });
  const [refusal, setRefusal] = useState(null);
  const [busy, setBusy] = useState(false);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const ready = form.item.trim() && form.lot_number.trim()
    && Number(form.quantity) > 0 && form.unit.trim();

  return (
    <form
      className="panel mt"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setRefusal(null);
        try {
          await post(`/purchase-orders/${po.ref}/receive`, {
            item: form.item.trim(),
            lot_number: form.lot_number.trim(),
            quantity: Number(form.quantity),
            unit: form.unit.trim(),
            condition: form.condition,
            test_certificate: form.test_certificate.trim() || null,
            expiry: form.expiry || null,
          });
          onDone(t('ui.stockReceived'));
        } catch (err) {
          setRefusal(err.message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>{t('ui.receiveStock')} — {po?.ref}</h2>
      <p className="sub">{t('ui.receiveExplained')}</p>

      <Refusal>{refusal}</Refusal>

      <div className="formrow">
        <Field label={t('col.item')} htmlFor="r-item">
          <input id="r-item" required list="po-items" value={form.item} onChange={set('item')} />
        </Field>
        <Field label={t('col.lot_number')} htmlFor="r-lot" hint={t('ui.lotNumberHint')}>
          <input id="r-lot" required value={form.lot_number} onChange={set('lot_number')} />
        </Field>
      </div>
      <datalist id="po-items">
        {(po?.lines ?? []).map((l, i) => <option key={i} value={l.item} />)}
      </datalist>

      <div className="formrow">
        <Field label={t('col.quantity')} htmlFor="r-qty">
          <input id="r-qty" type="number" min="1" step="1" required value={form.quantity} onChange={set('quantity')} />
        </Field>
        <Field label={t('col.unit')} htmlFor="r-unit">
          <input id="r-unit" required value={form.unit} onChange={set('unit')} />
        </Field>
        <Field label={t('col.condition')} htmlFor="r-condition">
          <select id="r-condition" value={form.condition} onChange={set('condition')}>
            <option value="good">{t('ui.conditionGood')}</option>
            <option value="damaged">{t('ui.conditionDamaged')}</option>
            <option value="short">{t('ui.conditionShort')}</option>
            <option value="rejected">{t('ui.conditionRejected')}</option>
          </select>
        </Field>
      </div>

      <div className="formrow">
        <Field
          label={t('col.test_certificate')}
          htmlFor="r-cert"
          hint={t('ui.certificateHint')}
        >
          <input id="r-cert" value={form.test_certificate} onChange={set('test_certificate')} />
        </Field>
        <Field label={t('col.expiry')} htmlFor="r-expiry">
          <input id="r-expiry" type="date" value={form.expiry} onChange={set('expiry')} />
        </Field>
      </div>

      {!form.test_certificate.trim() && (
        <p className="hint">{t('ui.noCertificateWarning')}</p>
      )}

      <div className="row">
        <button type="submit" disabled={busy || !ready}>{t('ui.recordTheReceipt')}</button>
        <button type="button" className="plain" onClick={onCancel}>{t('ui.cancel')}</button>
      </div>
    </form>
  );
}
