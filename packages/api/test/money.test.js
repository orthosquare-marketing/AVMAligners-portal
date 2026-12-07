import { test } from 'node:test';
import assert from 'node:assert/strict';

import { SETTINGS } from '@avm/core';
import { portal, call, SEED } from './harness.js';

const seed = () => portal({
  outOfPhase: [],
  seed: {
    ...SEED,
    partners: [
      { _id: 'p-coastal', ref: 'CP-0001', name: 'Coastal Dental Supplies',
        engagements: [{ kind: 'distributor' }], supply_type_default: 'full', territory: 'south',
        state: 'live', created_at: new Date('2026-10-02'), created_by: 'u-06' },
      { _id: 'p-northline', ref: 'CP-0004', name: 'Northline Dental',
        engagements: [{ kind: 'distributor' }], supply_type_default: 'full', territory: 'north',
        state: 'live', created_at: new Date('2026-10-01'), created_by: 'u-06' },
    ],
    price_lists: [
      { _id: 'prl-1', name: 'Distributor full 2026-10', customer_type: 'distributor',
        supply_type: 'full', state: 'live', in_force_from: new Date('2026-10-01'),
        // ₹700 for one aligner, ₹675 from a hundred. The list said ₹18,500
        // for one "aligner" until 06-12-2026, which was a whole case
        // wearing the name of a unit.
        rates: [{
          product: 'aligner',
          rate_paise: 70000,
          slabs: [{ from: 100, rate_paise: 67500 }],
        }],
        created_at: new Date(), created_by: 'u-18' },
    ],
    plans: [
      { _id: 'pl-ok', case_id: 'c-869', partner_id: 'p-coastal', version: 1,
        state: 'approved', approval_id: 'ap-1', plan_file_id: 'f-plan-ok', upper_count: 18, lower_count: 16,
        created_at: new Date(), created_by: 'u-10' },
      { _id: 'pl-draft', case_id: 'c-884', partner_id: 'p-coastal', version: 1,
        state: 'draft', created_at: new Date(), created_by: 'u-10' },
    ],
    quality_results: [
      { _id: 'q-1', set_id: 'S-1', result: 'pass', case_id: 'c-869', batch_id: 'bt-1',
        at: new Date(), actor_id: 'u-15', actor_role: 'quality', created_by: 'u-15', release: 't' },
    ],
  },
});

// An invoice comes into being by selling aligners. There is no other way to
// raise one, and that is the point: the only thing we sell is the block.
//
// A hundred aligners at the ₹675 slab: ₹67,500 and ₹70,875 with GST.
const raise = async (app, aligners = 100) => {
  const r = await call(app, 'POST', '/api/aligner-credit', {
    as: 'accounts',
    body: { partner_ref: 'CP-0001', kind: 'purchased', aligners },
  });
  // Shaped like the old helper's answer, so the tests below read the same:
  // the invoice itself, not the credit row wrapped round it.
  if (r.status !== 201) return { status: r.status, body: r.body };
  const inv = await call(app, 'GET', `/api/invoices/${r.body.invoice.ref}`, { as: 'accounts' });
  return { status: 201, body: { ...inv.body, note: r.body.note } };
};

// --- invoices -------------------------------------------------------------

test('an invoice comes into being by selling aligners', async () => {
  // Two tests stood here until 06-12-2026: one that an invoice was raised
  // against an approved plan, and one that the same plan was not invoiced
  // twice. Both are gone with the route, because we do not sell cases. The
  // partner buys aligners; the case draws on the block. Invoicing the case
  // as well billed twice for the same trays.
  const { app } = seed();
  const r = await raise(app);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.match(r.body.ref, /^INV-\d{4}-\d{4}$/);
  assert.equal(r.body.total_paise, 7087500);    // ₹70,875
});

test('the line keeps the rate and the list it was billed from', async () => {
  const { app, store } = seed();
  const { body } = await raise(app);

  const line = store._data.invoice_lines.at(-1);
  assert.equal(line.quantity, 100);
  assert.equal(line.rate_paise, 67500);         // the hundred slab
  assert.equal(line.price_list_id, 'prl-1');
  assert.ok(line.price_list_in_force_from);
  assert.equal(line.tax_paise, 337500);
  assert.equal(line.amount_paise, 7087500);
  assert.equal(body.total_paise, 7087500);

  // Change the price list afterwards. The invoice does not move. This is
  // the whole reason the rate is copied onto the line rather than looked
  // up: a price agreed in December must still explain a December invoice
  // when somebody reads it in March.
  store._data.price_lists[0].rates[0].rate_paise = 9999999;
  store._data.price_lists[0].rates[0].slabs = [];
  const again = await call(app, 'GET', `/api/invoices/${body.ref}`, { as: 'accounts' });
  assert.equal(again.body.total_paise, 7087500);
  assert.equal(again.body.lines[0].rate_paise, 67500);
});

test('aligners with no live price list are refused, not guessed at', async () => {
  // Quoting ₹700 because it is the usual price would be inventing a rate
  // nobody approved for this partner.
  const { app, store } = seed();
  store._data.price_lists[0].state = 'superseded';

  const r = await call(app, 'POST', '/api/aligner-credit', {
    as: 'accounts',
    body: { partner_ref: 'CP-0001', kind: 'purchased', aligners: 100 },
  });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /no live price list/);
});

test('no due date is invented while the payment terms are undecided', async () => {
  const { app } = seed();
  const { body } = await raise(app);
  assert.equal(body.due_date, null);
  assert.match(body.note, /neither this partner's terms nor a house default/);
});

// Until 06-12-2026 this test asserted the opposite: that an invoice could
// not be filed without an e-invoice number. That demand applied to every
// invoice, and the entity that issues them is below the ₹5 crore threshold
// where e-invoicing begins, so there was no number to obtain and **nothing
// could be sent or paid**. Gaurav: "No, no, we are not above 5 crores."
//
// SETTINGS.einvoicing now carries that decision. The guard's demanding half
// is proved in packages/core/test/guards.test.js by passing the flag, so
// flipping the setting the day turnover crosses the threshold restores a gate
// that is known to work rather than one nobody has fired since.
test('an invoice files with no e-invoice number, because e-invoicing does not apply to us', async () => {
  const { app } = seed();
  const { body } = await raise(app);
  const r = await call(app, 'POST', `/api/invoices/${body.ref}/state`, {
    as: 'accounts', body: { to: 'filed' },
  });
  assert.equal(r.status, 200);
  assert.equal(r.body.state, 'filed');
});

test('filing says it goes out as an ordinary GST tax invoice', async () => {
  const { app } = seed();
  const { body } = await raise(app);
  const r = await call(app, 'POST', `/api/invoices/${body.ref}/file`, {
    as: 'accounts', body: {},
  });
  assert.equal(r.status, 200);
  assert.equal(r.body.state, 'filed');
  assert.match(r.body.note, /ordinary GST tax invoice/);
});

test('a number entered anyway is kept on the invoice', async () => {
  // Somebody may obtain one voluntarily, or the entity may cross the
  // threshold mid-year. Accepting it and dropping it would be worse than
  // refusing it.
  const { app } = seed();
  const { body } = await raise(app);
  const r = await call(app, 'POST', `/api/invoices/${body.ref}/file`, {
    as: 'accounts', body: { einvoice_number: '112026000441' },
  });
  assert.equal(r.status, 200);
  assert.equal(r.body.einvoice_number, '112026000441');
});

test('a cancelled invoice names its replacement', async () => {
  const { app } = seed();
  const { body } = await raise(app);
  const thin = await call(app, 'POST', `/api/invoices/${body.ref}/state`, {
    as: 'accounts', body: { to: 'cancelled', reason: 'wrong price list applied' },
  });
  assert.equal(thin.status, 409);
  assert.match(thin.body.error, /names the invoice that replaces it/);

  const full = await call(app, 'POST', `/api/invoices/${body.ref}/state`, {
    as: 'accounts', body: { to: 'cancelled', reason: 'wrong price list applied', replacement_ref: 'INV-2026-0442' },
  });
  assert.equal(full.status, 200);
  assert.equal(full.body.replaced_by, 'INV-2026-0442');
});

test('a cancelled invoice stops counting as billed', async () => {
  // The statement summed every line this partner had, whatever became of
  // the invoice behind it. So cancelling one left its money against the
  // partner for good, and their closing balance stayed wrong with nothing
  // on screen to say why.
  const { app } = seed();
  const inv = (await raise(app)).body;

  const before = await call(app, 'GET', '/api/statements/p-coastal', { as: 'accounts' });
  assert.equal(before.body.billed_paise, 7087500 + 1850000);
  assert.ok(before.body.invoices.some((i) => i.ref === inv.ref));

  await call(app, 'POST', `/api/invoices/${inv.ref}/state`, {
    as: 'accounts',
    body: { to: 'cancelled', reason: 'raised against the wrong account', replacement_ref: 'INV-2026-0999' },
  });

  const after = await call(app, 'GET', '/api/statements/p-coastal', { as: 'accounts' });
  assert.equal(after.body.billed_paise, 1850000, 'the cancelled invoice is still billed');
  assert.ok(!after.body.invoices.some((i) => i.ref === inv.ref), 'it is still listed');
  // And the account still reconciles against what is left.
  assert.equal(
    after.body.closing_paise,
    after.body.opening_paise + after.body.billed_paise - after.body.received_paise,
  );

  // The lines themselves are untouched. R09 is append-only and a line is
  // the evidence of what was billed on the day; what changed is the
  // reading, not the record.
  const still = await call(app, 'GET', `/api/invoices/${inv.ref}`, { as: 'accounts' });
  assert.equal(still.body.state, 'cancelled');
  assert.ok(still.body.lines.length > 0, 'the lines were removed');
});

// --- payments -------------------------------------------------------------

test('money received is matched and the invoice follows', async () => {
  const { app, store } = seed();
  const inv = (await raise(app)).body;
  await call(app, 'POST', `/api/invoices/${inv.ref}/file`, {
    as: 'accounts', body: { einvoice_number: '112026000441' },
  });
  await call(app, 'POST', `/api/invoices/${inv.ref}/state`, { as: 'accounts', body: { to: 'sent' } });

  const r = await call(app, 'POST', '/api/payments', {
    as: 'accounts',
    body: {
      partner_id: 'p-coastal', method: 'neft', reference: 'NEFT99',
      rupees: 70875, received_at: '2026-11-30', matched_to: [inv.ref],
    },
  });
  assert.equal(r.status, 201);
  assert.match(r.body.receipt_ref, /^RCP-\d{4}-\d{4}$/);
  assert.equal(r.body.unapplied_paise, 0);

  assert.equal(store._data.invoices.find((i) => i.ref === inv.ref).state, 'paid');
  assert.equal(store._data.receipts.at(-1).amount_paise, 7087500);
});

test('part payment leaves the invoice part paid', async () => {
  const { app, store } = seed();
  const inv = (await raise(app)).body;
  await call(app, 'POST', `/api/invoices/${inv.ref}/file`, {
    as: 'accounts', body: { einvoice_number: '112026000442' },
  });
  await call(app, 'POST', `/api/invoices/${inv.ref}/state`, { as: 'accounts', body: { to: 'sent' } });

  await call(app, 'POST', '/api/payments', {
    as: 'accounts',
    body: { partner_id: 'p-coastal', method: 'upi', rupees: 10000, received_at: '2026-11-30', matched_to: [inv.ref] },
  });
  const row = store._data.invoices.find((i) => i.ref === inv.ref);
  assert.equal(row.state, 'part_paid');
  assert.equal(row.paid_paise, 1000000);
});

test('money against an invoice that was never sent is recorded, not forced', async () => {
  // It happens — a partner pays off a quotation. The money is recorded and
  // the invoice stays where the lifecycle says it is, rather than being
  // shoved into a state it cannot legally reach.
  const { app, store } = seed();
  const inv = (await raise(app)).body;
  await call(app, 'POST', '/api/payments', {
    as: 'accounts',
    body: { partner_id: 'p-coastal', method: 'upi', rupees: 10000, received_at: '2026-11-30', matched_to: [inv.ref] },
  });
  const row = store._data.invoices.find((i) => i.ref === inv.ref);
  assert.equal(row.state, 'raised');
  assert.equal(row.paid_paise, 1000000);

  // And the statement still reconciles, because it is worked out from the
  // registers and does not care what state the invoice is in.
  const { body } = await call(app, 'GET', '/api/statements/p-coastal', { as: 'accounts' });
  assert.equal(body.closing_paise, body.billed_paise - body.received_paise);
});

test('money cannot be matched to more than an invoice is owed', async () => {
  const { app } = seed();
  const inv = (await raise(app)).body;
  const r = await call(app, 'POST', '/api/payments', {
    as: 'accounts',
    body: { partner_id: 'p-coastal', method: 'neft', rupees: 100000, received_at: '2026-11-30', matched_to: [inv.ref] },
  });
  assert.equal(r.status, 201);
  // The excess sits on the account rather than being forced onto the invoice.
  assert.equal(r.body.unapplied_paise, 10000000 - 7087500);
  assert.match(r.body.note, /unapplied/);
});

test('a wrong match is reversed by a new row, and the original stays', async () => {
  const { app, store } = seed();
  const inv = (await raise(app)).body;
  const pay = await call(app, 'POST', '/api/payments', {
    as: 'accounts',
    body: { partner_id: 'p-coastal', method: 'neft', rupees: 21830, received_at: '2026-11-30', matched_to: [inv.ref] },
  });
  const original = pay.body.receipt_ref;

  const r = await call(app, 'POST', `/api/payments/${original}/reverse`, {
    as: 'accounts', body: { reason: 'matched to the wrong partner' },
  });
  assert.equal(r.status, 200);
  assert.ok(r.body.reversal_ref);
  assert.notEqual(r.body.reversal_ref, original);

  // Two rows in the register. The first is untouched.
  const rows = store._data.receipts;
  assert.equal(rows.length, 2);
  assert.equal(rows[0].receipt_ref, original);
  assert.equal(rows[0].amount_paise, 2183000);
  assert.equal(rows[1].reverses, original);
  assert.equal(rows[1].amount_paise, -2183000);
  assert.match(rows[1].correction_reason, /wrong partner/);

  // And the invoice is owed again.
  assert.equal(store._data.invoices.find((i) => i.ref === inv.ref).paid_paise, 0);
});

test('a reversal cannot be reversed twice', async () => {
  const { app } = seed();
  const inv = (await raise(app)).body;
  const pay = await call(app, 'POST', '/api/payments', {
    as: 'accounts',
    body: { partner_id: 'p-coastal', method: 'neft', rupees: 21830, received_at: '2026-11-30', matched_to: [inv.ref] },
  });
  await call(app, 'POST', `/api/payments/${pay.body.receipt_ref}/reverse`, {
    as: 'accounts', body: { reason: 'matched to the wrong partner' },
  });
  const again = await call(app, 'POST', `/api/payments/${pay.body.receipt_ref}/reverse`, {
    as: 'accounts', body: { reason: 'trying again' },
  });
  assert.equal(again.status, 409);
});

test('the lines an invoice hands back add up to its total', async () => {
  const { app } = seed();
  const inv = (await raise(app)).body;

  const { status, body } = await call(app, 'GET', `/api/invoices/${inv.ref}`, { as: 'accounts' });
  assert.equal(status, 200);
  assert.ok(body.lines.length > 0, 'an invoice came back with no lines');

  // The screen sums these and says so loudly when they disagree with the
  // total. This is the same sum, held against the same figure, on the way
  // out of the route — because on 06-12-2026 a channel partner on the live
  // portal read INV-2026-9444 as ₹19,700 above six lines adding to
  // ₹1,14,600, and nothing anywhere had noticed.
  const lines = body.lines.reduce((n, l) => n + l.amount_paise, 0);
  assert.equal(lines, body.total_paise, 'the lines do not add up to the total');

  // And one line per request, not one per request per read: asking twice
  // must not grow the invoice.
  const again = await call(app, 'GET', `/api/invoices/${inv.ref}`, { as: 'accounts' });
  assert.equal(again.body.lines.length, body.lines.length);
});

// --- statements -----------------------------------------------------------

test('a statement is worked out from the registers and reconciles', async () => {
  const { app } = seed();
  const inv = (await raise(app)).body;
  await call(app, 'POST', '/api/payments', {
    as: 'accounts',
    body: { partner_id: 'p-coastal', method: 'neft', rupees: 10000, received_at: '2026-11-30', matched_to: [inv.ref] },
  });

  const { status, body } = await call(app, 'GET', '/api/statements/p-coastal', { as: 'accounts' });
  assert.equal(status, 200);
  assert.equal(body.worked_out_from, 'registers');
  assert.equal(body.opening_paise, 0);
  // One block of a hundred aligners at the ₹675 slab: ₹70,875 with GST.
  // Plus the ₹18,500 line the harness carries from before.
  assert.equal(body.billed_paise, 7087500 + 1850000);
  assert.equal(body.received_paise, 1000000);
  // Opening + billed − received = closing. It cannot be anything else,
  // because nothing is stored for it to disagree with.
  assert.equal(body.closing_paise, body.opening_paise + body.billed_paise - body.received_paise);
  assert.equal(body.closing_paise, 7087500 + 1850000 - 1000000);
});

test('a reversal shows on the statement rather than vanishing', async () => {
  const { app } = seed();
  const inv = (await raise(app)).body;
  const pay = await call(app, 'POST', '/api/payments', {
    as: 'accounts',
    body: { partner_id: 'p-coastal', method: 'neft', rupees: 21830, received_at: '2026-11-30', matched_to: [inv.ref] },
  });
  await call(app, 'POST', `/api/payments/${pay.body.receipt_ref}/reverse`, {
    as: 'accounts', body: { reason: 'matched to the wrong partner' },
  });

  const { body } = await call(app, 'GET', '/api/statements/p-coastal', { as: 'accounts' });
  assert.equal(body.receipts.length, 2);
  assert.ok(body.receipts.some((x) => x.reverses));
  // Net nil received, and the invoice is owed in full again — alongside the
  // ₹18,500 line the harness already carried (see the test above).
  assert.equal(body.received_paise, 0);
  assert.equal(body.closing_paise, 7087500 + 1850000);
});

test('a partner reads its own statement and no other', async () => {
  const { app } = seed();
  await raise(app);
  const mine = await call(app, 'GET', '/api/statements/p-coastal', { as: 'partnerA' });
  assert.equal(mine.status, 200);
  assert.equal(mine.body.partner.ref, 'CP-0001');

  const theirs = await call(app, 'GET', '/api/statements/p-northline', { as: 'partnerA' });
  assert.equal(theirs.status, 404);
});

test('Logistics has no business with a statement', async () => {
  const { app } = seed();
  const r = await call(app, 'GET', '/api/statements/p-coastal', { as: 'logistics' });
  assert.ok(r.status === 403 || r.status === 404);
});

test('an invoice line is in a register, so nothing can rewrite the billing', async () => {
  const { app, store } = seed();
  const inv = (await raise(app)).body;
  // There is no route that edits an invoice line.
  const r = await call(app, 'POST', `/api/invoice-lines/${inv.ref}`, {
    as: 'accounts', body: { rate_paise: 1 },
  });
  assert.equal(r.status, 404);
  assert.equal(store._data.invoice_lines[0].rate_paise, 1850000);
});

// --- the commercial terms on an account -----------------------------------
//
// Added 05-12-2026, when the money area came into phase 1 and it turned out
// that neither of the two numbers an invoice needs could be entered
// anywhere: the partner edit route never carried them, and the house
// defaults are spine constants nobody had decided.

test('a partner\'s own terms beat the house default, not the other way round', async () => {
  // The fault this replaces was invisible: the default has never been set,
  // so a global null fell through and the partner appeared to win. The day
  // somebody decided a default, every negotiated term would have stopped
  // working silently.
  const theirs = 45;
  const house = SETTINGS.payment_terms_days;
  // The house default is now 0 — due on receipt, since no credit is extended
  // to any partner. That is exactly the case this test was written for: a
  // falsy default is the one most likely to be swallowed by a `||`, and a
  // partner who negotiated 45 days would silently be billed on receipt.
  assert.equal(house, 0, 'this test is about what happens when both exist');
  assert.equal({ payment_terms_days: theirs }.payment_terms_days ?? house, 45,
    'a nullish check is required here — `||` would give the house default');

  // Read the way the invoice route reads it.
  const pick = (partner, settings) => partner.payment_terms_days ?? settings.payment_terms_days;
  assert.equal(pick({ payment_terms_days: theirs }, { payment_terms_days: 30 }), 45);
  assert.equal(pick({ payment_terms_days: null }, { payment_terms_days: 30 }), 30);
  assert.equal(pick({}, { payment_terms_days: 0 }), 0);
  assert.equal(pick({ payment_terms_days: 0 }, { payment_terms_days: 30 }), 0,
    'a partner put on due-on-receipt terms must not inherit the house 30');
});

test('terms are set, in rupees, with a reason, and both sides go in the trail', async () => {
  const { app, store } = seed();

  const r = await call(app, 'POST', '/api/partners/CP-0001/terms', {
    as: 'accounts',
    body: { credit_limit_rupees: 500000, payment_terms_days: 45, reason: 'Agreed at empanelment' },
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));

  const p = store._data.partners.find((x) => x.ref === 'CP-0001');
  assert.equal(p.credit_limit_paise, 50000000, 'rupees were not converted once at the edge');
  assert.equal(p.payment_terms_days, 45);

  const row = store.events.filter((e) => e.action === 'partner.terms').at(-1);
  assert.equal(row.reason, 'Agreed at empanelment');
  assert.equal(row.after.credit_limit_paise, 50000000);
  assert.ok('credit_limit_paise' in row.before, 'the trail does not say what it was before');
});

test('terms are money, not sales', async () => {
  const { app } = seed();
  const body = { payment_terms_days: 30, reason: 'Trying it on' };

  // Whoever won the account does not decide what it may owe.
  for (const who of ['salesHead', 'salesMember', 'programHead', 'partnerA']) {
    const r = await call(app, 'POST', '/api/partners/CP-0001/terms', { as: who, body });
    // 403 and not 404: the account is one they can see, and the refusal is
    // about the money area rather than about reach. A 404 here would mean
    // something else had gone wrong and the test would still pass.
    assert.equal(r.status, 403, `${who} set the commercial terms`);
    assert.match(r.body.error, /money/);
  }
});

test('a change of terms has to say why, and say what changed', async () => {
  const { app } = seed();

  const noReason = await call(app, 'POST', '/api/partners/CP-0001/terms', {
    as: 'accounts', body: { payment_terms_days: 30 },
  });
  assert.equal(noReason.status, 400);

  const nothing = await call(app, 'POST', '/api/partners/CP-0001/terms', {
    as: 'accounts', body: { reason: 'No number here' },
  });
  assert.equal(nothing.status, 400);
});
