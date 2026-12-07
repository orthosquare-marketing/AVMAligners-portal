// Money: the price list an invoice is priced from, the invoices themselves,
// and the statement a partner is sent.
//
// Three rules shape these screens, and all three are about not having two
// numbers that can disagree:
//
//   - A rate is never typed onto an invoice. It comes from the live price
//     list for that partner's type and supply type, so the invoice can be
//     explained in March by pointing at the list that was live in November.
//   - An invoice is raised from an approved plan, once. The second attempt
//     is refused and names the invoice that already exists.
//   - A statement is worked out from the registers every time it is asked
//     for. Nothing is stored, so there is no closing balance that can
//     disagree with the rows it came from.
//
// Every figure a person sees here is whole rupees, grouped the Indian way.
// Paise exist in the database and nowhere on the screen.

import React, { useState } from 'react';

import { get, post } from '../api.js';
import { formatDate, formatMoney } from '../i18n/index.js';
import { t, words } from '../i18n/active.js';
import { canReach, Done, Field, Opened, Refusal, Search, Table, state, useBrowse, useRows, WhoseTurn } from '../common.jsx';
import { PRODUCTS, PRODUCT_KEYS, UNPRICED_PAISE, SETTINGS } from '@avm/core';

/** Moves the invoice lifecycle allows, by role. */
const CANCEL = {
  to: 'cancelled', word: 'ui.cancelIt', cancels: true,
  roles: ['accounts', 'admin', 'super_admin'],
};

/**
 * Moves the invoice lifecycle allows, by role.
 *
 * Cancelling was missing from every one of these rows until 06-12-2026, and
 * from every other screen too: the lifecycle allowed it, the route was built
 * and tested, and no person could reach it. A wrongly-raised invoice simply
 * stayed on the account for ever. Found when Gaurav asked for two damaged
 * invoices to be cancelled and there was nothing to press.
 */
const INVOICE_MOVES = {
  raised: [
    { to: 'filed', word: 'ui.fileIt', roles: ['accounts', 'super_admin'], needsEinvoice: true },
    CANCEL,
  ],
  filed: [{ to: 'sent', word: 'ui.sendIt', roles: ['accounts', 'super_admin'] }, CANCEL],
  sent: [{ to: 'overdue', word: 'ui.markOverdue', roles: ['accounts', 'super_admin'] }, CANCEL],
  part_paid: [{ to: 'overdue', word: 'ui.markOverdue', roles: ['accounts', 'super_admin'] }],
  overdue: [],
  paid: [],
  cancelled: [],
};

/** What an invoice still owes: what it is for, less what has been paid
 *  against it. Kept in one place so no screen works it out differently. */
const owed = (invoice) => (invoice?.total_paise ?? 0) - (invoice?.paid_paise ?? 0);

/** What the lines on an invoice actually add up to.
 *
 *  Counted rather than trusted, after 06-12-2026: INV-2026-9444 showed a
 *  total of ₹19,700 above six lines adding to ₹1,14,600, and the screen
 *  printed both without a word. The cause was a re-seed appending lines to
 *  invoices it recreated under the same reference, which is a demo-data
 *  fault — but a money document whose lines contradict its total is a thing
 *  a partner must never be asked to pay on faith, whatever caused it. So the
 *  sum is taken here and the two are held against each other on screen. */
const linesTotal = (invoice) =>
  (invoice?.lines ?? []).reduce((sum, l) => sum + (l?.amount_paise ?? 0), 0);

// ---------------------------------------------------------------------------
// M06 · Price lists
// ---------------------------------------------------------------------------

/**
 * What this account is charged — the partner's own half of M06.
 *
 * 07-12-2026. A channel partner opening Price lists got an empty table and
 * a sentence about how a live list is never edited. Their scope asked for
 * price lists carrying their `partner_id`, and no price list has ever
 * carried one, so the screen had been empty since it was built. Their rates
 * come from their own account instead, which knows the customer type, the
 * supply type and the box way that pick the list.
 *
 * A product with no price yet says so rather than showing the ₹1 placeholder
 * as though somebody had decided it.
 */
function MyRates({ me }) {
  const [out, setOut] = useState(null);
  const [refusal, setRefusal] = useState(null);

  // Their own account, found the way the account screen finds it: the
  // partner list scoped to a partner holds exactly one row, their own.
  React.useEffect(() => {
    let dropped = false;
    get('/partners?limit=1')
      .then((r) => {
        const mine = (r.rows ?? [])[0];
        if (dropped) return null;
        if (!mine?.ref) { setOut({ list: null }); return null; }
        return get(`/partners/${mine.ref}/rates`).then((x) => { if (!dropped) setOut(x); });
      })
      .catch((e) => { if (!dropped) setRefusal(e.message); });
    return () => { dropped = true; };
  }, []);

  return (
    <section>
      <h1>{t('ui.yourRates')}</h1>
      <p className="sub">{t('ui.yourRatesExplained')}</p>
      <Refusal>{refusal}</Refusal>
      {out?.list
        ? (
          <>
            <p className="hint">
              {out.list.name}
              {out.list.in_force_from ? ` · ${t('ui.inForceFrom')} ${formatDate(out.list.in_force_from)}` : ''}
            </p>
            <Table head={[{ label: t('col.product') }, { label: t('col.rate') }]}>
              {(out.rates ?? []).map((r) => (
                <tr key={r.product}>
                  <td>{t(`product.${r.product}`, r.product)}</td>
                  <td className="num">
                    {r.priced
                      ? formatMoney(r.rate_paise)
                      : <span className="muted">{t('ui.notPricedYet')}</span>}
                  </td>
                </tr>
              ))}
            </Table>
          </>
        )
        : <p className="hint">{out?.note ?? t('ui.noLiveListYet')}</p>}
    </section>
  );
}

export function PriceLists({ me }) {
  // A partner is shown their own rates; everybody else, the lists.
  if (me?.me?.role === 'partner') return <MyRates me={me} />;
  return <AllPriceLists me={me} />;
}

function AllPriceLists({ me }) {
  const { rows, total, refusal, reload } = useRows('/price-lists?limit=100');
  const [adding, setAdding] = useState(false);
  // What a list actually charges, which the table never showed — it printed
  // "Rates: 1" and left the figure itself somewhere nobody could reach.
  // Gaurav, 06-12-2026: "I need a page where I can actually edit these
  // prices."
  const [open, setOpen] = useState(null);
  // A live list is never edited, so editing means starting the next one from
  // this one and changing the numbers. The old list stays exactly as it was,
  // which is what lets an invoice raised in December still be explained in
  // March.
  const [copyOf, setCopyOf] = useState(null);
  const [note, setNote] = useState(null);
  const [denied, setDenied] = useState(null);
  const [busy, setBusy] = useState(false);

  const held = me?.menu?.find((m) => m.key === 'M06')?.level ?? 0;
  const mayAdd = held >= 2;
  const mayPublish = held >= 3;

  const publish = async (list) => {
    setBusy(true);
    setDenied(null);
    setNote(null);
    try {
      await post(`/price-lists/${list._id}/live`, {});
      setNote(t('ui.priceListLive'));
      reload();
    } catch (err) {
      setDenied(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <h1>{t('module.M06')}</h1>
      <p className="sub">
        {total} {total === 1 ? t('ui.priceList') : t('ui.priceLists')} {t('ui.priceListsExplained')}
      </p>

      <Refusal>{refusal ?? denied}</Refusal>
      <Done>{note}</Done>

      {mayAdd && !adding && (
        <div className="row mt">
          <button type="button" onClick={() => { setAdding(true); setNote(null); }}>
            {t('ui.addPriceList')}
          </button>
        </div>
      )}

      {adding && (
        <AddPriceList
          startFrom={copyOf}
          onDone={(message) => {
            setAdding(false); setCopyOf(null); setNote(message); reload();
          }}
          onCancel={() => { setAdding(false); setCopyOf(null); }}
        />
      )}

      <div className="mt">
        <Table head={[
          { label: 'Name' }, { label: 'Customer' }, { label: 'Box' }, { label: 'Supply' },
          { label: 'In force from' }, { label: 'Rates' }, { label: 'State' }, { label: 'Action' },
        ]}>
          {rows?.map((p) => (
            <tr key={p._id}>
              <td>{p.name}</td>
              <td>{t(`ui.customer_${p.customer_type}`, p.customer_type)}</td>
              {/* Which box way an OEM list prices. A distributor's names
                  none: our box carries our brand. */}
              <td>
                {p.box_level
                  ? boxWord(p.box_level)
                  : <span className="hint">{t('ui.ourOwnBox')}</span>}
              </td>
              <td>{t(`ui.supply_${p.supply_type}`, p.supply_type)}</td>
              <td>{p.in_force_from ? formatDate(p.in_force_from) : '—'}</td>
              <td className="num">{p.rates?.length ?? 0}</td>
              <td>{state(p.state)}</td>
              <td>
                <button
                  type="button"
                  className="plain small"
                  onClick={() => setOpen(open === p._id ? null : p._id)}
                >
                  {open === p._id ? t('ui.close') : t('ui.seeTheRates')}
                </button>
                {p.state === 'draft' && mayPublish && (
                  <button type="button" className="plain small" disabled={busy} onClick={() => publish(p)}>
                    {t('ui.makeItLive')}
                  </button>
                )}
                {/* Which list the bills actually come off. The state column
                    says "live"; this says what live means. */}
                {p.state === 'live' && <span className="hint">{t('ui.pricingFromThis')}</span>}
              </td>
            </tr>
          ))}
        </Table>
      </div>

      {open && (() => {
        const list = rows?.find((p) => p._id === open);
        if (!list) return null;
        const by = Object.fromEntries((list.rates ?? []).map((r) => [r.product, r]));
        return (
          <div className="panel mt">
            <div className="panelhead">
              <div>
                <h2>{list.name}</h2>
                <p className="sub">
                  {t(`ui.customer_${list.customer_type}`, list.customer_type)}
                  {list.box_level && ` · ${boxWord(list.box_level)}`}
                  {' · '}
                  {t(`ui.supply_${list.supply_type}`, list.supply_type)}
                  {' · '}
                  {state(list.state)}
                </p>
              </div>
              <button type="button" className="plain small" onClick={() => setOpen(null)}>
                {t('ui.close')}
              </button>
            </div>

            <Table head={[{ label: 'Product' }, { label: 'Unit' }, { label: 'Rate' }]}>
              {PRODUCT_KEYS.map((product) => {
                const rate = by[product];
                const unpriced = rate && rate.rate_paise === UNPRICED_PAISE;
                return (
                  <tr key={product}>
                    <td>{t(`product.${product}`, words(product))}</td>
                    <td className="hint">{PRODUCTS[product]?.unit}</td>
                    <td className="num">
                      {!rate && <span className="hint">{t('ui.notOnThisList')}</span>}
                      {/* One rupee is nobody's price. It is the placeholder
                          Gaurav asked for, and it says so rather than
                          looking like a decision — which is exactly how
                          ₹18,500 an aligner survived unquestioned. */}
                      {rate && unpriced && <span className="alert">{t('ui.notPricedYet')}</span>}
                      {rate && !unpriced && formatMoney(rate.rate_paise)}
                    </td>
                  </tr>
                );
              })}
            </Table>

            {mayAdd && (
              <div className="row mt">
                <button
                  type="button"
                  onClick={() => { setCopyOf(list); setAdding(true); setOpen(null); setNote(null); }}
                >
                  {t('ui.startNextFromThis')}
                </button>
                <span className="hint">{t('ui.liveListNeverEdited')}</span>
              </div>
            )}
          </div>
        );
      })()}

      {rows && rows.length === 0 && !refusal && <div className="empty">{t('ui.noPriceListsYet')}</div>}
    </>
  );
}

/**
 * The short word for a box way, for a table cell.
 *
 * The long labels (`ui.boxPlain` and friends) say what each way *is*, which
 * belongs beside a choice and not inside a column. One mapping rather than
 * two, so the table and the panel cannot end up calling the same thing
 * different names.
 */
const BOX_WORD = {
  plain: 'ui.boxShortPlain',
  printed: 'ui.boxShortPrinted',
  custom: 'ui.boxShortCustom',
};
const boxWord = (level) => (level ? t(BOX_WORD[level] ?? '', level) : null);

/** A new price list, in rupees. One live list per customer, supply and box way. */
function AddPriceList({ startFrom = null, onDone, onCancel }) {
  const [form, setForm] = useState({
    name: startFrom ? `${startFrom.name} — revised` : '',
    customer_type: startFrom?.customer_type ?? 'distributor',
    supply_type: startFrom?.supply_type ?? 'full',
    // Which box way this OEM list prices. Carried forward when the next list
    // starts from this one, because a revised printed-box list is still a
    // printed-box list.
    box_level: startFrom?.box_level ?? 'plain',
    in_force_from: '',
  });
  // Every product the portal knows, each with a box for its rate. A list
  // rather than rows you add by hand, because a price list that quietly
  // omits `retainer` is a retainer nobody can sell, and nothing would say
  // so until somebody tried.
  const [rates, setRates] = useState(() => {
    const by = Object.fromEntries((startFrom?.rates ?? []).map((r) => [r.product, r]));
    return PRODUCT_KEYS.map((product) => ({
      product,
      // Carried across so the next list starts from what the last one
      // charged and only the changed numbers are retyped. A rate nobody has
      // decided comes across blank rather than as one rupee, so it is
      // decided or left out, never inherited by accident.
      rupees: by[product] && by[product].rate_paise !== UNPRICED_PAISE
        ? String(Math.round(by[product].rate_paise / 100))
        : '',
    }));
  });
  const [refusal, setRefusal] = useState(null);
  const [busy, setBusy] = useState(false);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const setRate = (i, k) => (e) => {
    const next = [...rates];
    next[i] = { ...next[i], [k]: e.target.value };
    setRates(next);
  };
  const filled = rates.filter((r) => r.product.trim() && r.rupees !== '');
  const ready = form.name.trim().length >= 2 && form.in_force_from && filled.length > 0;

  return (
    <form
      className="panel mt"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setRefusal(null);
        try {
          await post('/price-lists', {
            name: form.name.trim(),
            customer_type: form.customer_type,
            supply_type: form.supply_type,
            // Sent only for an OEM. The server refuses a distributor list
            // that names a box way, so sending one would be asking for a
            // refusal the person cannot act on.
            box_level: form.customer_type === 'oem' ? form.box_level : null,
            in_force_from: form.in_force_from,
            rates: filled.map((r) => ({ product: r.product.trim(), rupees: Number(r.rupees) })),
          });
          onDone(t('ui.priceListAdded'));
        } catch (err) {
          setRefusal(err.message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>{t('ui.addPriceList')}</h2>
      <p className="sub">{t('ui.addPriceListExplained')}</p>

      <Refusal>{refusal}</Refusal>

      <Field label={t('col.name')} htmlFor="pl-name">
        <input id="pl-name" required value={form.name} onChange={set('name')} />
      </Field>

      <div className="formrow">
        <Field label={t('col.customer_type')} htmlFor="pl-customer">
          <select id="pl-customer" value={form.customer_type} onChange={set('customer_type')}>
            {/* No `channel_partner`: it is not a way of trading any more, and
                the model refuses it outright — so the option was an
                immediate refusal with no explanation on screen. */}
            <option value="distributor">{t('ui.customer_distributor')}</option>
            <option value="oem">{t('ui.customer_oem')}</option>
          </select>
        </Field>
        <Field label={t('col.supply_type')} htmlFor="pl-supply">
          <select id="pl-supply" value={form.supply_type} onChange={set('supply_type')}>
            <option value="full">{t('ui.supply_full')}</option>
            <option value="phased">{t('ui.supply_phased')}</option>
          </select>
        </Field>
        {/* Only for an OEM, because only an OEM has a box way to choose.
            Shown rather than left to be refused: the three ways are three
            prices and a list that names none is one the till never finds. */}
        {form.customer_type === 'oem' && (
          <Field label={t('col.boxLevel')} htmlFor="pl-box">
            <select id="pl-box" value={form.box_level} onChange={set('box_level')}>
              <option value="plain">{t('ui.boxPlain')}</option>
              <option value="printed">{t('ui.boxPrinted')}</option>
              <option value="custom">{t('ui.boxCustom')}</option>
            </select>
          </Field>
        )}
        <Field label={t('col.in_force_from')} htmlFor="pl-from">
          <input id="pl-from" type="date" required value={form.in_force_from} onChange={set('in_force_from')} />
        </Field>
      </div>

      <h3>{t('ui.theRates')}</h3>
      {rates.map((r, i) => (
        <div className="formrow" key={r.product}>
          <Field label={t('col.product')}>
            <p className="hint">
              <b>{t(`product.${r.product}`, words(r.product))}</b>
              {' · '}
              {PRODUCTS[r.product]?.unit}
            </p>
          </Field>
          <Field label={t('col.rate')} htmlFor={`pl-rate-${i}`}>
            <input
              id={`pl-rate-${i}`} type="number" min="0" step="1"
              value={r.rupees} onChange={setRate(i, 'rupees')}
            />
          </Field>
        </div>
      ))}

      <div className="row">
        <button type="button" className="plain" onClick={() => setRates([...rates, { product: '', rupees: '' }])}>
          {t('ui.addALine')}
        </button>
      </div>

      <div className="row mt">
        <button type="submit" disabled={busy || !ready}>{t('ui.addIt')}</button>
        <button type="button" className="plain" onClick={onCancel}>{t('ui.cancel')}</button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// M22 · Invoices and payments
// ---------------------------------------------------------------------------

export function Invoices({ me }) {
  // Searchable and sortable, as every list in this portal is meant to be.
  // Four screen files — this one, dispatch, stock and access — were still on
  // `useRows`, which fetches a page and nothing else: no search box, no sort
  // arrows, no typo tolerance. Gaurav noticed on 07-12-2026. The server has
  // had `invoices: ['ref']` in SEARCHABLE and a sortable list all along.
  const browse = useBrowse('/invoices', { sort: 'created_at', dir: 'desc' });
  const { rows, total, refusal } = browse;
  const reload = browse.reload;
  const [raising, setRaising] = useState(false);
  const [paying, setPaying] = useState(false);
  const [open, setOpen] = useState(null);
  const [note, setNote] = useState(null);

  const role = me?.me?.role;
  // A channel partner's list is all their own, so it says whose nowhere.
  const mine = role === 'partner';
  const held = me?.menu?.find((m) => m.key === 'M22')?.level ?? 0;
  const mayRaise = held >= 2;

  return (
    <>
      <h1>{t('module.M22')}</h1>
      <p className="sub">
        {total} {total === 1 ? t('ui.invoice') : t('ui.invoices')} {t('ui.invoicesExplained')}
      </p>

      <Refusal>{refusal}</Refusal>
      <Done>{note}</Done>

      {mayRaise && !raising && !paying && (
        <div className="row mt">
          <button type="button" onClick={() => { setRaising(true); setNote(null); }}>
            {t('ui.sellAligners')}
          </button>
          <button type="button" className="plain" onClick={() => { setPaying(true); setNote(null); }}>
            {t('ui.recordAPayment')}
          </button>
        </div>
      )}

      <Search
        value={browse.q}
        onChange={browse.setQ}
        onClear={browse.clear}
        forgave={browse.forgave}
        hint={t('ui.searchInvoicesOn')}
      />

      {raising && (
        <SellAligners
          onDone={(message) => { setRaising(false); setNote(message); reload(); }}
          onCancel={() => setRaising(false)}
        />
      )}

      {paying && (
        <RecordPayment
          invoices={rows ?? []}
          onDone={(message) => { setPaying(false); setNote(message); reload(); }}
          onCancel={() => setPaying(false)}
        />
      )}

      <div className="mt">
        {/* Whose invoice it is, and when it is due — both already in the
          * answer and neither on the screen until 07-12-2026. An accountant
          * looking at "INV-2026-0441 · ₹4,13,000 · Raised" could not tell
          * who owed it without opening it, which is the first thing they
          * need and the last thing the row said. A partner's own list
          * leaves the column out: it is all theirs. */}
        <Table
          browse={browse}
          head={[
            { label: 'Invoice', key: 'ref' },
            ...(mine ? [] : [{ label: 'Channel partner' }]),
            { label: 'Aligners', num: true }, { label: 'Raised', key: 'created_at' },
            { label: 'Due' },
            { label: 'Total' }, { label: 'Outstanding' }, { label: 'State', key: 'state' },
            { label: 'Action' },
          ]}
        >
          {rows?.map((i) => (
            <tr key={i._id}>
              <td className="ref">{i.ref}</td>
              {!mine && <td>{i.partner?.name ?? '—'}</td>}
              {/* Not a case. An invoice is for a block of aligners bought
                  against the account, which is the only thing we sell —
                  this column read CASE and showed a dash on every row. */}
              <td className="num">{i.aligners ?? '—'}</td>
              <td>{i.created_at ? formatDate(i.created_at) : '—'}</td>
              {/* Late is said in words beside the date, not left to be
                * worked out from it. */}
              <td>
                {i.due_date
                  ? (
                    <>
                      {formatDate(i.due_date)}
                      {owed(i) > 0 && new Date(i.due_date) < new Date()
                        && <b className="late"> · {t('ui.late')}</b>}
                    </>
                  )
                  : (
                    /* Not missing: deliberate. An invoice gets a due date
                     * only once payment terms are agreed for the account,
                     * and nobody has agreed any — so a dash here reads as a
                     * gap in the data when it is a decision nobody has
                     * taken. Until somebody does, nothing can be overdue. */
                    <span className="muted">{t('ui.termsNotAgreed')}</span>
                  )}
              </td>
              <td className="num">{formatMoney(i.total_paise)}</td>
              <td className="num">
                {owed(i) > 0
                  ? <b>{formatMoney(owed(i))}</b>
                  : <span className="hint">{t('ui.nothingOwing')}</span>}
              </td>
              <td>{state(i.state)}</td>
              <td>
                <button
                  type="button" className="plain small"
                  onClick={() => setOpen(open === i.ref ? null : i.ref)}
                >
                  {open === i.ref ? t('ui.close') : t('ui.open')}
                </button>
              </td>
            </tr>
          ))}
        </Table>
      </div>

      {rows && rows.length === 0 && !refusal && <div className="empty">{t('ui.noInvoicesYet')}</div>}

      {open && (
        <Opened what={open}>
          <OneInvoice
            invoice={rows.find((i) => i.ref === open)}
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
 * Raising one.
 *
 * No rate is typed here. The server prices every line from the live price
 * list for this partner's type and supply type, so what the screen asks for
 * is what is being supplied, not what it costs.
 */
/**
 * Selling a block of aligners, which is the only thing that raises an
 * invoice.
 *
 * This form used to choose an approved plan and bill the case behind it, at
 * a price list that charged ₹18,500 for one "aligner". Gaurav set out what
 * we actually sell on 06-12-2026: one aligner is one arch, two make a set,
 * the unit is ₹700 + GST, and partners buy them by the hundred. A case is
 * never sold — the partner has already paid for the aligners it draws on.
 *
 * So the form asks the two things that decide the money: which account, and
 * how many. The rate comes off the live price list by quantity and is shown
 * before anything is pressed, because a price somebody reads only after
 * raising the invoice is a price they cannot check.
 *
 * A rate can be negotiated below the slab with a reason. It cannot be set
 * above it: that is not a negotiation, and the server refuses it too.
 */
function SellAligners({ onDone, onCancel }) {
  const partners = useRows('/partners?limit=200');
  const [partnerRef, setPartnerRef] = useState('');
  const [aligners, setAligners] = useState('100');
  const [negotiating, setNegotiating] = useState(false);
  const [rate, setRate] = useState('');
  const [reason, setReason] = useState('');
  const [refusal, setRefusal] = useState(null);
  const [busy, setBusy] = useState(false);

  const live = (partners.rows ?? []).filter((p) => p.state === 'live');
  const count = Number(aligners);
  const ready = partnerRef && Number.isInteger(count) && count > 0
    && (!negotiating || (Number(rate) > 0 && reason.trim().length >= 5));

  return (
    <form
      className="panel mt"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setRefusal(null);
        try {
          const out = await post('/aligner-credit', {
            partner_ref: partnerRef,
            kind: 'purchased',
            aligners: count,
            ...(negotiating ? { rate_rupees: Number(rate), reason: reason.trim() } : {}),
          });
          onDone(`${out.invoice?.ref ?? ''} · ${t('ui.alignersSold').replace('{n}', count)}`.trim());
        } catch (err) {
          setRefusal(err.message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>{t('ui.sellAligners')}</h2>
      <p className="sub">{t('ui.sellAlignersExplained')}</p>
      {/* This form sells at the price list's own rate and has no rate box, on
          purpose — it is the ordinary sale. An accountant who has just been
          told Management approved a rate would otherwise look for somewhere
          to type it and find nothing, so the screen says where it goes. */}
      <p className="hint">{t('ui.negotiatedRateGoesOnTheBlock')}</p>

      <Refusal>{refusal ?? partners.refusal}</Refusal>

      <div className="formrow">
        <Field label={t('col.channel_partner')} htmlFor="s-partner">
          <select id="s-partner" required value={partnerRef} onChange={(e) => setPartnerRef(e.target.value)}>
            <option value="">{t('ui.chooseAPartner')}</option>
            {live.map((p) => (
              <option key={p.ref} value={p.ref}>{p.ref} · {p.name}</option>
            ))}
          </select>
        </Field>
        <Field label={t('col.aligners')} htmlFor="s-count">
          <input
            id="s-count" type="number" min="1" step="1" required
            value={aligners} onChange={(e) => setAligners(e.target.value)}
          />
        </Field>
      </div>
      {/* Said in the unit people think in, because the number typed above is
          the one that is billed and the one people get wrong. */}
      {count > 0 && (
        <p className="hint">
          {t('ui.whichIsSets').replace('{n}', Math.floor(count / 2))}
          {count % 2 === 1 ? ` ${t('ui.andOneSingleArch')}` : ''}
        </p>
      )}

      <div className="row">
        <button type="button" className="plain" onClick={() => setNegotiating(!negotiating)}>
          {negotiating ? t('ui.useTheList') : t('ui.negotiateTheRate')}
        </button>
      </div>

      {negotiating && (
        <div className="formrow">
          <Field label={t('ui.ratePerAligner')} htmlFor="s-rate">
            <input
              id="s-rate" type="number" min="0" step="1"
              value={rate} onChange={(e) => setRate(e.target.value)}
            />
          </Field>
          <Field label={t('col.reason')} htmlFor="s-reason">
            <input id="s-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        </div>
      )}

      <p className="hint mt">
        {negotiating ? t('ui.belowTheListOnly') : t('ui.ratesComeFromTheList')}
      </p>

      <div className="row">
        <button type="submit" disabled={busy || !ready}>{t('ui.sellThem')}</button>
        <button type="button" className="plain" onClick={onCancel}>{t('ui.cancel')}</button>
      </div>
    </form>
  );
}

/** Money in, matched against what it pays for. */
function RecordPayment({ invoices, onDone, onCancel }) {
  const partners = useRows('/partners?limit=200');
  const [form, setForm] = useState({
    partner_id: '', method: 'neft', reference: '', rupees: '', received_at: '',
  });
  const [matched, setMatched] = useState([]);
  const [refusal, setRefusal] = useState(null);
  const [busy, setBusy] = useState(false);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const owing = invoices.filter((i) => String(i.partner_id) === form.partner_id && owed(i) > 0);
  const ready = form.partner_id && Number(form.rupees) > 0 && form.received_at;

  return (
    <form
      className="panel mt"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setRefusal(null);
        try {
          await post('/payments', {
            partner_id: String(form.partner_id),
            method: form.method,
            reference: form.reference.trim() || null,
            rupees: Number(form.rupees),
            received_at: form.received_at,
            matched_to: matched,
          });
          onDone(t('ui.paymentRecorded'));
        } catch (err) {
          setRefusal(err.message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>{t('ui.recordAPayment')}</h2>
      <p className="sub">{t('ui.paymentExplained')}</p>

      <Refusal>{refusal}</Refusal>

      <div className="formrow">
        <Field label={t('col.partner')} htmlFor="p-partner">
          <select id="p-partner" required value={form.partner_id} onChange={set('partner_id')}>
            <option value="">{t('ui.choosePartner')}</option>
            {(partners.rows ?? []).map((p) => (
              <option key={p._id} value={String(p._id)}>{p.name}</option>
            ))}
          </select>
        </Field>
        <Field label={t('col.method')} htmlFor="p-method">
          <select id="p-method" value={form.method} onChange={set('method')}>
            {['neft', 'rtgs', 'upi', 'cheque', 'cash', 'razorpay', 'adjustment'].map((m) => (
              <option key={m} value={m}>{t(`ui.method_${m}`, m)}</option>
            ))}
          </select>
        </Field>
      </div>

      <div className="formrow">
        <Field label={t('col.amount')} htmlFor="p-amount">
          <input id="p-amount" type="number" min="1" step="1" required value={form.rupees} onChange={set('rupees')} />
        </Field>
        <Field label={t('col.received_at')} htmlFor="p-at">
          <input id="p-at" type="date" required value={form.received_at} onChange={set('received_at')} />
        </Field>
        <Field label={t('col.reference')} htmlFor="p-ref" hint={t('ui.bankReferenceHint')}>
          <input id="p-ref" value={form.reference} onChange={set('reference')} />
        </Field>
      </div>

      {form.partner_id && (
        <div className="step">
          <h3>{t('ui.whatItPaysFor')}</h3>
          {owing.length === 0 ? (
            <p className="hint">{t('ui.nothingOwingFromThem')}</p>
          ) : owing.map((i) => (
            <label className="check" key={i.ref}>
              <input
                type="checkbox"
                checked={matched.includes(i.ref)}
                onChange={(e) => setMatched(e.target.checked
                  ? [...matched, i.ref]
                  : matched.filter((r) => r !== i.ref))}
              />
              <span>{i.ref} — {formatMoney(owed(i))} {t('ui.owing')}</span>
            </label>
          ))}
          <p className="hint">{t('ui.matchingExplained')}</p>
        </div>
      )}

      <div className="row">
        <button type="submit" disabled={busy || !ready}>{t('ui.recordIt')}</button>
        <button type="button" className="plain" onClick={onCancel}>{t('ui.cancel')}</button>
      </div>
    </form>
  );
}

/** One invoice: its lines, what it is owed, and the moves it allows. */
function OneInvoice({ invoice, role, me, onChanged, onClose }) {
  const i = invoice;
  const [full, setFull] = useState(null);
  const [refusal, setRefusal] = useState(null);
  const [busy, setBusy] = useState(false);
  const [einvoice, setEinvoice] = useState('');
  // Cancelling asks two things and will not proceed without both: why, and
  // what takes its place. "Nothing" is one of the answers, ticked on purpose
  // rather than reached by leaving a box empty.
  const [cancelling, setCancelling] = useState(false);
  const [why, setWhy] = useState('');
  const [replacedBy, setReplacedBy] = useState('');
  const [nothingReplaces, setNothingReplaces] = useState(false);

  const reload = React.useCallback(() => {
    if (!i?.ref) return;
    get(`/invoices/${i.ref}`).then(setFull).catch((err) => setRefusal(err.message));
  }, [i?.ref]);

  React.useEffect(() => { reload(); setEinvoice(''); }, [reload]);

  const shown = full ?? i;
  const moves = (INVOICE_MOVES[shown?.state] ?? []).filter((m) => m.roles.includes(role));

  // The lines against the total. `full` carries the lines; the row in the
  // list does not, so until the fetch lands there is nothing to compare and
  // nothing is claimed.
  const lines = linesTotal(full);
  const mismatch = Boolean(full?.lines?.length) && lines !== (full?.total_paise ?? 0);

  // Who may pay: whoever owes it. The route authorises this on money:read
  // and scope decides which invoices that reaches, so the control is drawn
  // for the state and the balance, not for a list of roles.
  const canPay = owed(shown) > 0
    && !['paid', 'cancelled'].includes(shown?.state)
    && (shown?.state !== 'raised' && shown?.state !== 'filed');

  const payNow = () => act(async () => {
    const link = await post(`/invoices/${shown.ref}/pay-link`, {});
    // Opened rather than fetched into the page: the payment happens at
    // Razorpay, under their name, and a card number must never pass through
    // a screen of ours.
    if (link?.url) window.open(link.url, '_blank', 'noopener');
  }, t('ui.payPageOpen'));

  /** Returns whether it worked, so a caller only clears a form on success —
   *  a refusal that wiped what you typed would be a second thing to fix. */
  const act = async (fn, message) => {
    setBusy(true);
    setRefusal(null);
    try {
      await fn();
      onChanged(message);
      reload();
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
          <h2>{shown?.ref}</h2>
          <p className="sub">
            {t(`state.${shown?.state}`)}
            {shown?.einvoice_number ? ` · ${shown.einvoice_number}` : ''}
          </p>
        </div>
        <button type="button" className="plain small" onClick={onClose}>{t('ui.close')}</button>
      </div>

      <Refusal>{refusal}</Refusal>

      <dl className="facts">
        <div><dt>{t('col.total')}</dt><dd>{formatMoney(shown?.total_paise)}</dd></div>
        <div><dt>{t('col.tax')}</dt><dd>{formatMoney(shown?.tax_paise)}</dd></div>
        <div><dt>{t('col.outstanding')}</dt><dd>{formatMoney(owed(shown))}</dd></div>
        <div><dt>{t('col.due')}</dt><dd>{shown?.due_date ? formatDate(shown.due_date) : '—'}</dd></div>
      </dl>

      <div className="step mt">
        <h3>{t('ui.whatIsOnIt')}</h3>
        {mismatch && (
          <p className="alert">
            {t('ui.linesDoNotAdd')
              .replace('{lines}', formatMoney(lines))
              .replace('{total}', formatMoney(shown?.total_paise ?? 0))}
          </p>
        )}
        <Table head={[
          { label: 'Product' }, { label: 'Quantity' }, { label: 'Rate' },
          { label: 'Discount' }, { label: 'Amount' },
        ]}>
          {(shown?.lines ?? []).map((l, n) => (
            <tr key={n}>
              <td>{l.product}</td>
              <td className="num">{l.quantity}</td>
              <td className="num">{formatMoney(l.rate_paise)}</td>
              <td className="num">{formatMoney(l.discount_paise ?? 0)}</td>
              <td className="num">{formatMoney(l.amount_paise)}</td>
            </tr>
          ))}
        </Table>
        {full?.lines?.length > 0 && (
          <p className={mismatch ? 'alert' : 'hint'}>
            {t('ui.linesAddUpTo')} {formatMoney(lines)}
          </p>
        )}
        {shown?.price_list_name && (
          <p className="hint">{t('ui.pricedFrom')} {shown.price_list_name}</p>
        )}
      </div>

      {moves.some((m) => m.needsEinvoice) && (
        <div className="step mt">
          <h3>{t('ui.fileIt')}</h3>
          {/* Only where e-invoicing applies to the billing entity. Below the
              ₹5 crore threshold there is no number to obtain, and until
              06-12-2026 the screen demanded one anyway — so nothing could be
              sent or paid. An empty box with no way to fill it is worse than
              no box: it reads as our mistake rather than as not applicable. */}
          {SETTINGS.einvoicing ? (
            <>
              <p className="hint">{t('ui.einvoiceExplained')}</p>
              <Field label={t('col.einvoice')} htmlFor="i-einvoice">
                <input id="i-einvoice" value={einvoice} onChange={(e) => setEinvoice(e.target.value)} />
              </Field>
            </>
          ) : (
            <p className="hint">{t('ui.einvoiceNotApplicable')}</p>
          )}
          <div className="row">
            <button
              type="button"
              disabled={busy || (SETTINGS.einvoicing && einvoice.trim().length < 6)}
              onClick={() => act(
                () => post(
                  `/invoices/${shown.ref}/file`,
                  einvoice.trim() ? { einvoice_number: einvoice.trim() } : {},
                ),
                t('ui.invoiceFiled'),
              )}
            >
              {t('ui.fileIt')}
            </button>
          </div>
        </div>
      )}

      <div className="step mt">
        <h3>{t('ui.whatNext')}</h3>
        {/* Read off the invoice's own state, not off whether this role has a
            button. At `sent` the only thing anybody is waiting for is the
            payment, and the payer has no state move — so the old inference
            told the one person who owed the money that it was somebody
            else's turn. The control that discharges the turn sits under the
            sentence that asks for it. */}
        <WhoseTurn
          entity="invoice"
          row={shown}
          me={me}
          extra={canPay ? (
            <div className="row">
              <button type="button" disabled={busy || mismatch} onClick={payNow}>
                {t('ui.payNow')} — {formatMoney(owed(shown))}
              </button>
              {mismatch && <span className="hint">{t('ui.linesDoNotAdd')
                .replace('{lines}', formatMoney(lines))
                .replace('{total}', formatMoney(shown?.total_paise ?? 0))}</span>}
            </div>
          ) : null}
        />
        <div className="row">
          {moves.filter((m) => !m.needsEinvoice && !m.cancels).map((m) => (
            <button
              key={m.to}
              type="button"
              disabled={busy}
              onClick={() => act(
                () => post(`/invoices/${shown.ref}/state`, { to: m.to }),
                t('ui.invoiceMoved'),
              )}
            >
              {t(m.word)}
            </button>
          ))}
          {moves.some((m) => m.cancels) && !cancelling && (
            <button type="button" className="plain" onClick={() => setCancelling(true)}>
              {t('ui.cancelIt')}
            </button>
          )}
        </div>

        {cancelling && (
          <div className="step mt">
            <h3>{t('ui.cancelIt')}</h3>
            <p className="hint">{t('ui.cancelExplained')}</p>

            <Field label={t('ui.whyChanging')} htmlFor="i-why">
              <input
                id="i-why" required minLength={5}
                value={why} onChange={(e) => setWhy(e.target.value)}
              />
            </Field>

            {/* What takes its place. Either a reference, or the tick — and
                the tick blanks the reference, because an invoice cannot both
                be replaced and not be. */}
            <Field label={t('ui.replacedBy')} htmlFor="i-replacement" hint={t('ui.replacedByHint')}>
              <input
                id="i-replacement"
                value={replacedBy}
                disabled={nothingReplaces}
                onChange={(e) => setReplacedBy(e.target.value)}
              />
            </Field>

            <label className="check">
              <input
                type="checkbox"
                checked={nothingReplaces}
                onChange={(e) => {
                  setNothingReplaces(e.target.checked);
                  if (e.target.checked) setReplacedBy('');
                }}
              />
              {t('ui.nothingReplacesThis')}
            </label>

            <div className="row mt">
              <button
                type="button"
                disabled={busy
                  || why.trim().length < 5
                  || (!nothingReplaces && replacedBy.trim().length < 3)}
                onClick={() => act(
                  () => post(`/invoices/${shown.ref}/state`, {
                    to: 'cancelled',
                    reason: why.trim(),
                    replacement_ref: nothingReplaces ? undefined : replacedBy.trim(),
                    no_replacement: nothingReplaces,
                  }),
                  t('ui.invoiceCancelled'),
                ).then((ok) => {
                  if (!ok) return;
                  setCancelling(false);
                  setWhy('');
                  setReplacedBy('');
                  setNothingReplaces(false);
                })}
              >
                {t('ui.cancelIt')}
              </button>
              <button type="button" className="plain" onClick={() => setCancelling(false)}>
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
// M23 · Statements
// ---------------------------------------------------------------------------

export function Statements({ me }) {
  const partners = useRows('/partners?limit=200');
  const mine = me?.me?.partner_id ?? null;
  const [partnerId, setPartnerId] = useState(mine ?? '');
  const [range, setRange] = useState({ from: '', to: '' });
  const [statement, setStatement] = useState(null);
  const [refusal, setRefusal] = useState(null);
  const [busy, setBusy] = useState(false);

  const show = async () => {
    setBusy(true);
    setRefusal(null);
    try {
      const query = [
        range.from ? `from=${range.from}` : null,
        range.to ? `to=${range.to}` : null,
      ].filter(Boolean).join('&');
      setStatement(await get(`/statements/${partnerId}${query ? `?${query}` : ''}`));
    } catch (err) {
      setRefusal(err.message);
      setStatement(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <h1>{t('module.M23')}</h1>
      <p className="sub">{t('ui.statementsExplained')}</p>

      <Refusal>{refusal ?? partners.refusal}</Refusal>

      <div className="panel mt">
        <div className="formrow">
          {!mine && (
            <Field label={t('col.partner')} htmlFor="s-partner">
              <select id="s-partner" value={partnerId} onChange={(e) => setPartnerId(e.target.value)}>
                <option value="">{t('ui.choosePartner')}</option>
                {(partners.rows ?? []).map((p) => (
                  <option key={p._id} value={String(p._id)}>{p.name}</option>
                ))}
              </select>
            </Field>
          )}
          <Field label={t('ui.fromDate')} htmlFor="s-from">
            <input id="s-from" type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} />
          </Field>
          <Field label={t('ui.toDate')} htmlFor="s-to">
            <input id="s-to" type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} />
          </Field>
        </div>
        <div className="row">
          <button type="button" disabled={busy || !partnerId} onClick={show}>
            {t('ui.showTheStatement')}
          </button>
        </div>
      </div>

      {statement && (
        <>
          <div className="panel mt">
            <h2>{statement.partner?.name}</h2>
            <p className="sub">
              {formatDate(statement.from)} — {formatDate(statement.to)}
            </p>
            <dl className="facts">
              <div><dt>{t('col.opening')}</dt><dd>{formatMoney(statement.opening_paise)}</dd></div>
              <div><dt>{t('col.billed')}</dt><dd>{formatMoney(statement.billed_paise)}</dd></div>
              <div><dt>{t('col.received')}</dt><dd>{formatMoney(statement.received_paise)}</dd></div>
              <div>
                <dt>{t('col.closing')}</dt>
                <dd><b>{formatMoney(statement.closing_paise)}</b></dd>
              </div>
            </dl>
            <p className="hint">{t('ui.workedOutFromRegisters')}</p>
          </div>

          <div className="step mt">
            <h3>{t('ui.invoicesInThisPeriod')}</h3>
            <Table head={[
              { label: 'Invoice' }, { label: 'Aligners', num: true },
              { label: 'When' }, { label: 'Amount' },
            ]}>
              {(statement.invoices ?? []).map((inv) => (
                <tr key={inv.ref}>
                  <td className="ref">{inv.ref}</td>
                  <td className="num">{inv.aligners || '—'}</td>
                  <td>{inv.at ? formatDate(inv.at) : '—'}</td>
                  <td className="num">{formatMoney(inv.amount_paise)}</td>
                </tr>
              ))}
            </Table>
            {(statement.invoices ?? []).length === 0 && <p className="hint">{t('ui.nothingBilled')}</p>}
          </div>

          <div className="step mt">
            <h3>{t('ui.receiptsInThisPeriod')}</h3>
            <Table head={[{ label: 'Receipt' }, { label: 'When' }, { label: 'Method' }, { label: 'Amount' }]}>
              {(statement.receipts ?? []).map((rc) => (
                <tr key={rc.ref}>
                  <td className="ref">{rc.ref}</td>
                  <td>{rc.at ? formatDate(rc.at) : '—'}</td>
                  <td>{t(`ui.method_${rc.method}`, rc.method)}</td>
                  <td className="num">
                    {formatMoney(rc.amount_paise)}
                    {rc.reverses ? ` · ${t('ui.reverses')} ${rc.reverses}` : ''}
                  </td>
                </tr>
              ))}
            </Table>
            {(statement.receipts ?? []).length === 0 && <p className="hint">{t('ui.nothingReceived')}</p>}
          </div>
        </>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// M26 · Aligner credit
// ---------------------------------------------------------------------------
//
// The partner's block: what it bought, what it has spent, what is left. Both
// the figure and the rows behind it, always, because a balance a partner is
// asked to take on trust is a balance there is nothing to look at together
// when it disagrees with their own count.
//
// Accounts and Admin sell a block. A partner reads its own and the control to
// add to it is not shown, because the server would refuse it — and a control
// that would be refused is a control that should not be on the screen.

export function AlignerCredit({ me }) {
  const partners = useRows('/partners?limit=200');
  const mine = me?.me?.partner_id ?? null;
  const [partnerRef, setPartnerRef] = useState('');
  const [block, setBlock] = useState(null);
  const [refusal, setRefusal] = useState(null);
  const [done, setDone] = useState(null);
  const [busy, setBusy] = useState(false);
  const [buying, setBuying] = useState({ kind: 'purchased', aligners: '', rate_rupees: '', reason: '' });

  // A partner has exactly one block, so its own reference is the only
  // choice there is and the screen opens on it rather than asking.
  const ownRef = mine
    ? (partners.rows ?? []).find((p) => String(p._id) === String(mine))?.ref ?? null
    : null;
  const ref = mine ? ownRef : partnerRef;

  const mayBuy = ['accounts', 'admin', 'super_admin'].includes(me?.me?.role);
  // A correction always needs a reason — it changes what a partner is owed.
  // So does a rate typed on a purchase, since 06-12-2026: leaving the rate
  // blank takes the price list's own figure for that quantity, and typing
  // one is a negotiation, which has to be explicable later. The server
  // refuses either without a reason, so the form asks for it rather than
  // letting somebody fill the whole thing in and be told no.
  const negotiating = buying.kind === 'purchased' && buying.rate_rupees !== '';
  const needsReason = buying.kind === 'credited' || buying.kind === 'written_off'
    || negotiating;

  const show = async (which = ref) => {
    if (!which) return;
    setBusy(true);
    setRefusal(null);
    try {
      setBlock(await get(`/aligner-credit/${which}`));
    } catch (err) {
      setRefusal(err.message);
      setBlock(null);
    } finally {
      setBusy(false);
    }
  };

  // A partner's own block, as soon as its reference is known.
  React.useEffect(() => { if (mine && ownRef && !block) show(ownRef); }, [ownRef]);

  const buy = async () => {
    setBusy(true);
    setRefusal(null);
    setDone(null);
    try {
      const body = {
        partner_ref: ref,
        kind: buying.kind,
        aligners: Number(buying.aligners),
      };
      if (buying.rate_rupees !== '') body.rate_rupees = Number(buying.rate_rupees);
      if (buying.reason) body.reason = buying.reason;
      const out = await post('/aligner-credit', body);
      setDone(`${t('ui.blockFiled')} ${out.balance}`);
      setBuying({ kind: 'purchased', aligners: '', rate_rupees: '', reason: '' });
      await show();
    } catch (err) {
      setRefusal(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <h1>{t('module.M26')}</h1>
      <p className="sub">{t('ui.alignerCreditExplained')}</p>

      <Refusal>{refusal ?? partners.refusal}</Refusal>
      <Done>{done}</Done>

      {!mine && (
        <div className="panel mt">
          <div className="formrow">
            <Field label={t('col.partner')} htmlFor="ac-partner">
              <select
                id="ac-partner"
                value={partnerRef}
                onChange={(e) => { setPartnerRef(e.target.value); setBlock(null); }}
              >
                <option value="">{t('ui.choosePartner')}</option>
                {(partners.rows ?? []).map((p) => (
                  <option key={p._id} value={p.ref}>{p.name}</option>
                ))}
              </select>
            </Field>
          </div>
          <div className="row">
            <button type="button" disabled={busy || !partnerRef} onClick={() => show()}>
              {t('ui.showTheBlock')}
            </button>
          </div>
        </div>
      )}

      {block && (
        <>
          <div className="panel mt">
            <h2>{block.partner_name}</h2>
            <dl className="facts">
              <div><dt>{t('col.bought')}</dt><dd>{block.bought}</dd></div>
              <div><dt>{t('col.spent')}</dt><dd>{block.spent}</dd></div>
              <div>
                <dt>{t('col.leftInBlock')}</dt>
                <dd><b>{block.balance}</b></dd>
              </div>
            </dl>
            <p className="hint">{t('ui.balanceIsTheRows')}</p>
          </div>

          {mayBuy && (
            <div className="step mt">
              <h3>{t('ui.fileABlock')}</h3>
              <div className="formrow">
                <Field label={t('col.what')} htmlFor="ac-kind">
                  <select
                    id="ac-kind"
                    value={buying.kind}
                    onChange={(e) => setBuying({ ...buying, kind: e.target.value })}
                  >
                    <option value="purchased">{t('ui.credit_purchased')}</option>
                    <option value="credited">{t('ui.credit_credited')}</option>
                    <option value="written_off">{t('ui.credit_written_off')}</option>
                  </select>
                </Field>
                <Field label={t('col.aligners')} htmlFor="ac-many">
                  <input
                    id="ac-many" type="number" min="1" value={buying.aligners}
                    onChange={(e) => setBuying({ ...buying, aligners: e.target.value })}
                  />
                </Field>
                {buying.kind === 'purchased' && (
                  <Field label={t('col.ratePerAligner')} htmlFor="ac-rate">
                    <input
                      id="ac-rate" type="number" min="0" value={buying.rate_rupees}
                      placeholder={t('ui.fromThePriceList')}
                      onChange={(e) => setBuying({ ...buying, rate_rupees: e.target.value })}
                    />
                  </Field>
                )}
              </div>
              {buying.kind === 'purchased' && (
                <p className="hint">
                  {negotiating ? t('ui.belowTheListOnly') : t('ui.blankTakesTheList')}
                </p>
              )}
              {needsReason && (
                <div className="formrow">
                  <Field label={t('col.reason')} htmlFor="ac-why">
                    <input
                      id="ac-why" value={buying.reason}
                      onChange={(e) => setBuying({ ...buying, reason: e.target.value })}
                    />
                  </Field>
                </div>
              )}
              <div className="row">
                <button
                  type="button"
                  disabled={busy || !Number(buying.aligners) || (needsReason && buying.reason.trim().length < 5)}
                  onClick={buy}
                >
                  {t('ui.fileTheRow')}
                </button>
                {needsReason && buying.reason.trim().length < 5 && (
                  <span className="hint">{t('ui.correctionNeedsReason')}</span>
                )}
              </div>
            </div>
          )}

          <div className="step mt">
            <h3>{t('ui.everyRowBehindIt')}</h3>
            <Table head={[
              { label: 'Row' }, { label: 'When' }, { label: 'What' },
              { label: 'Case' }, { label: 'Sets' }, { label: 'Aligners' },
            ]}
            >
              {(block.rows ?? []).map((row) => (
                <tr key={row.credit_ref}>
                  <td className="ref">{row.credit_ref}</td>
                  <td>{row.at ? formatDate(row.at) : '—'}</td>
                  <td>
                    {t(`ui.credit_${row.kind}`, row.kind)}
                    {row.rate_paise ? ` · ${formatMoney(row.rate_paise)}` : ''}
                  </td>
                  <td className="ref">{row.case_ref ?? '—'}</td>
                  <td>
                    {row.set_from
                      ? `${row.set_from}–${row.set_to} · ${t(`ui.arch_${row.arch}`, row.arch)}`
                      : '—'}
                  </td>
                  <td className="num">
                    {row.kind === 'consumed' || row.kind === 'written_off' ? '−' : '+'}
                    {row.aligners}
                  </td>
                </tr>
              ))}
            </Table>
            {(block.rows ?? []).length === 0 && <p className="hint">{t('ui.noBlockYet')}</p>}
          </div>
        </>
      )}
    </>
  );
}
