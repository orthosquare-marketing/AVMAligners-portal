// A discount deeper than the programme head may give.
//
// Gaurav's case, 07-12-2026, in his own words: a channel partner is in
// communication with Namrata, gives a bigger order — three or four hundred
// aligners in one shot — and expects a special discount she is not eligible
// to give. She asks Management; Management says go ahead.
//
// "Namrata can give up to 7%." Everything below is that sentence, tested
// from both ends: what she can do alone, what she cannot, who answers, and
// what Accounts may bill once they have.

import test from 'node:test';
import assert from 'node:assert/strict';

import { SETTINGS } from '@avm/core';
import { portal, call, SEED } from './harness.js';

const LIMIT = SETTINGS.discount_limit_sales_head;

/** The partner doing the asking, and the price list behind the rate. */
const PARTNERS = [
  { _id: 'p-coastal', ref: 'CP-0001', name: 'Coastal Dental Supplies',
    engagements: [{ kind: 'distributor' }], territory: 'south', city: 'Chennai',
    state: 'live', gstin: '33AAAAA0000A1Z5', credit_limit_paise: 0,
    created_at: new Date('2026-11-10'), created_by: 'u-06', owner_id: 'u-06' },
];

const seeded = (extra = {}) => portal({
  seed: { ...SEED, partners: PARTNERS.map((p) => ({ ...p })), ...extra },
});

const ask = (app, body = {}) => call(app, 'POST', '/api/discount-requests', {
  as: 'programHead',
  body: {
    partner_ref: 'CP-0001',
    quantity: 400,
    rate_rupees: 600,
    list_rate_rupees: 650,
    reason: 'Four hundred in one order; they are asking for a rate to match it.',
    ...body,
  },
});

test('seven per cent is the line, and both sides of it are refused differently', async () => {
  const { app } = seeded();

  // ₹610 off ₹650 is 6.2% — hers to give, so there is nothing to ask for.
  // Refusing it here matters: a record saying Management approved what she
  // could have done alone makes the trail say something untrue.
  const inside = await ask(app, { rate_rupees: 610 });
  assert.equal(inside.status, 400, JSON.stringify(inside.body));
  assert.equal(inside.body.code, 'WITHIN_LIMIT');
  assert.match(inside.body.error, /7%/);

  // ₹600 off ₹650 is 7.7% — past her limit, so it is a real request.
  const outside = await ask(app, { rate_rupees: 600 });
  assert.equal(outside.status, 201, JSON.stringify(outside.body));
  assert.equal(outside.body.state, 'asked');
  assert.match(outside.body.ref, /^DSC-\d{4}-\d{3}$/);
  assert.equal(outside.body.rate_paise, 60000);
  assert.equal(outside.body.list_rate_paise, 65000);
});

test('the limit is read from the settings, not written into the test', () => {
  // If the number changes, the arithmetic above changes with it. This is
  // here so that a future reader can see the two are tied rather than
  // discovering it when the tests go red.
  assert.equal(LIMIT, 0.07);
  assert.ok(60000 < Math.ceil(65000 * (1 - LIMIT)), '₹600 should be past the limit');
  assert.ok(61000 >= Math.ceil(65000 * (1 - LIMIT)), '₹610 should be inside it');
});

test('Management answers it; nobody else can', async () => {
  const { app } = seeded();
  const made = await ask(app);
  const ref = made.body.ref;

  // Not the programme head, however senior: she is the one asking.
  const herself = await call(app, 'POST', `/api/discount-requests/${ref}/state`, {
    as: 'programHead', body: { to: 'approved' },
  });
  assert.equal(herself.status, 403, JSON.stringify(herself.body));

  const yes = await call(app, 'POST', `/api/discount-requests/${ref}/state`, {
    as: 'management', body: { to: 'approved' },
  });
  assert.equal(yes.status, 200, JSON.stringify(yes.body));
  assert.equal(yes.body.state, 'approved');
});

test('a no needs a reason and a yes does not', async () => {
  const { app } = seeded();
  const made = await ask(app);
  const ref = made.body.ref;

  const silent = await call(app, 'POST', `/api/discount-requests/${ref}/state`, {
    as: 'management', body: { to: 'declined' },
  });
  assert.equal(silent.status, 409, JSON.stringify(silent.body));

  const no = await call(app, 'POST', `/api/discount-requests/${ref}/state`, {
    as: 'management',
    body: { to: 'declined', reason: 'Margin at this volume is already thin; hold at 7%.' },
  });
  assert.equal(no.status, 200, JSON.stringify(no.body));
  assert.equal(no.body.state, 'declined');
  assert.match(no.body.state_reason, /hold at 7%/);
});

test('Management holds read on sales and not write, and that is the point', async () => {
  // The move is made with `authorizeMove`, which asks for read on the
  // record's own area and lets the lifecycle decide. Without it this whole
  // road would need Management to be given write on sales, which would also
  // hand them the leads, the territories and the offers.
  const { app } = seeded();
  const made = await ask(app);

  // They can read it...
  const seen = await call(app, 'GET', '/api/discount-requests', { as: 'management' });
  assert.equal(seen.status, 200);
  assert.ok(seen.body.rows.some((d) => d.ref === made.body.ref));

  // ...and cannot raise one.
  const theirs = await call(app, 'POST', '/api/discount-requests', {
    as: 'management',
    body: {
      partner_ref: 'CP-0001', quantity: 400, rate_rupees: 600, list_rate_rupees: 650,
      reason: 'Management should not be the one asking for this.',
    },
  });
  assert.equal(theirs.status, 403, JSON.stringify(theirs.body));
});

test('the desks never see this screen at all', async () => {
  const { app } = seeded();
  // Hiding a module refuses its routes as well, which is the only version of
  // hidden worth having. A member cannot give a discount, and a head's own
  // leads are priced off the same list as everybody's.
  for (const as of ['bizdev', 'bizdevHead', 'salesHead', 'salesMember', 'marketing']) {
    const r = await call(app, 'GET', '/api/discount-requests', { as });
    assert.equal(r.status, 404, `${as} can open the discount approvals`);
  }
});

// --- and then Accounts bills it -------------------------------------------

/** Accounts sells the block, the way they do every day. */
const sell = (app, body) => call(app, 'POST', '/api/aligner-credit', {
  as: 'accounts',
  body: { partner_ref: 'CP-0001', kind: 'purchased', aligners: 400, ...body },
});

test('Accounts cannot bill the deep rate until Management has said yes', async () => {
  const { app } = seeded();

  // No approval in hand. The refusal names the limit and says whose
  // decision it is, because "refused" on its own sends somebody hunting.
  const early = await sell(app, {
    rate_rupees: 600, reason: 'Four hundred in one order, rate agreed with the partner',
  });
  assert.equal(early.status, 409, JSON.stringify(early.body));
  assert.match(early.body.error, /Management's to approve/);

  // She asks; Management says go ahead.
  const asked = await ask(app);
  const yes = await call(app, 'POST', `/api/discount-requests/${asked.body.ref}/state`, {
    as: 'management', body: { to: 'approved' },
  });
  assert.equal(yes.status, 200, JSON.stringify(yes.body));

  // Now the same sale goes through, at the rate that was approved, and
  // Accounts never had to go and find the approval: the sale reads it the
  // way it already reads a running offer.
  const billed = await sell(app, {
    rate_rupees: 600, reason: 'Four hundred in one order, rate agreed with the partner',
  });
  assert.equal(billed.status, 201, JSON.stringify(billed.body));
  assert.equal(billed.body.row.rate_paise, 60000);
  assert.equal(billed.body.invoice.priced_by, 'negotiated');
});

test('an approval is spent once, and the second sale is refused again', async () => {
  const { app, store } = seeded();
  const asked = await ask(app);
  await call(app, 'POST', `/api/discount-requests/${asked.body.ref}/state`, {
    as: 'management', body: { to: 'approved' },
  });

  const first = await sell(app, { rate_rupees: 600, reason: 'The order that was approved' });
  assert.equal(first.status, 201, JSON.stringify(first.body));

  // The record says which invoice used it, so an approval cannot quietly
  // become a standing rate.
  const spent = store._data.discount_requests.find((d) => d.ref === asked.body.ref);
  assert.equal(spent.spent_on_ref, first.body.invoice.ref,
    'the approval does not say which invoice used it');

  const again = await sell(app, { rate_rupees: 600, reason: 'Another four hundred, same rate' });
  assert.equal(again.status, 409, 'an approval was used twice');
  assert.match(again.body.error, /Management's to approve/);
});

test('an approval covers the order it was asked for, not a bigger one', async () => {
  const { app } = seeded();
  const asked = await ask(app, { quantity: 400 });
  await call(app, 'POST', `/api/discount-requests/${asked.body.ref}/state`, {
    as: 'management', body: { to: 'approved' },
  });

  // Six hundred at a rate approved for four hundred is a different deal, and
  // the one most likely to be tried: the partner rings back and asks for
  // more at the same price.
  const bigger = await call(app, 'POST', '/api/aligner-credit', {
    as: 'accounts',
    body: {
      partner_ref: 'CP-0001', kind: 'purchased', aligners: 600,
      rate_rupees: 600, reason: 'They came back for six hundred at the same rate',
    },
  });
  assert.equal(bigger.status, 409, 'a bigger order rode in on a smaller approval');
});

test('a declined request buys nothing', async () => {
  const { app } = seeded();
  const asked = await ask(app);
  await call(app, 'POST', `/api/discount-requests/${asked.body.ref}/state`, {
    as: 'management',
    body: { to: 'declined', reason: 'Margin at this volume is already thin; hold at 7%.' },
  });

  const r = await sell(app, { rate_rupees: 600, reason: 'Four hundred in one order' });
  assert.equal(r.status, 409, 'a declined request let the sale through');
});
