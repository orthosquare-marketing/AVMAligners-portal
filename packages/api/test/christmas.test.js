// The Christmas offer, end to end.
//
// Gaurav, 07-12-2026: "there is a Christmas season and the marketing team
// comes up with an offer — buy 300 aligners for ₹1,75,000 plus get a 3D
// scanner free. To execute this offer the marketing team needs to configure
// something in our portal so people willing can directly place this order
// and get the benefit of it."
//
// And, asked what happens when the scanners run out: "offer should close when
// this scanner runs out."
//
// So: Marketing configures it, a partner orders it themselves, the invoice
// raises itself, and the last scanner closes the offer. Nobody in Accounts
// stands in the middle unless a person was needed.

import test from 'node:test';
import assert from 'node:assert/strict';

import { portal, call, SEED } from './harness.js';

const PARTNERS = [
  { _id: 'p-coastal', ref: 'CP-0001', name: 'Coastal Dental Supplies',
    engagements: [{ kind: 'distributor' }], territory: 'south', city: 'Chennai',
    // A real limit, since 07-12-2026: an account orders on its own word only
    // up to its credit limit, and zero means it cannot self-serve at all. The
    // fifty-case run found this door taking a hundred thousand aligners with
    // nothing asking whether the account could have them.
    state: 'live', gstin: '33AAAAA0000A1Z5', credit_limit_paise: 50000000,
    created_at: new Date('2026-11-10'), created_by: 'u-06', owner_id: 'u-06' },
];

const seeded = (extra = {}) => portal({
  seed: { ...SEED, partners: PARTNERS.map((p) => ({ ...p })), ...extra },
});

/** Marketing sets it up, the way they would on their own screen. */
const configure = (app, over = {}) => call(app, 'POST', '/api/offers', {
  as: 'marketing',
  body: {
    name: 'Christmas: 300 aligners with a scanner',
    kind: 'bundle',
    bundle_quantity: 300,
    bundle_rupees: 175000,
    gift_item: '3D scanner',
    gift_held: 2,
    runs_from: '2026-12-01',
    runs_to: '2026-12-31',
    customer_types: ['distributor'],
    ...over,
  },
});

/**
 * Marketing send it up and Management let it out.
 *
 * Two moves since 07-12-2026, when Gaurav said an offer has to be approved by
 * Management as well: "marketing is putting any kind of offer, na, that offer
 * has to be approved as well by management." An offer is a discount given to
 * everybody at once, so it is guarded at least as well as Namrata asking 8%
 * off one order.
 */
const publish = async (app, ref) => {
  const up = await call(app, 'POST', `/api/offers/${ref}/state`, {
    as: 'marketing', body: { to: 'submitted' },
  });
  if (up.status >= 400) return up;
  return call(app, 'POST', `/api/offers/${ref}/state`, {
    as: 'management', body: { to: 'live' },
  });
};

/** The partner orders it themselves. */
const order = (app, body = {}, as = 'partnerA') => call(app, 'POST', '/api/aligner-credit/order', {
  as, body: { partner_ref: 'CP-0001', kind: 'purchased', aligners: 300, ...body },
});

test('Marketing configures it and publishes it', async () => {
  const { app } = seeded();
  const made = await configure(app);
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.equal(made.body.kind, 'bundle');
  assert.equal(made.body.state, 'draft');

  const up = await publish(app, made.body.ref);
  assert.equal(up.status, 200, JSON.stringify(up.body));
  assert.equal(up.body.state, 'live');
});

test('an offer promising a scanner must say how many are held', async () => {
  const { app } = seeded();
  const made = await configure(app, { gift_held: null });
  // Either refused outright, or refused when it is published — what must not
  // happen is an offer going live that cannot close itself.
  if (made.status === 201) {
    const up = await publish(app, made.body.ref);
    assert.equal(up.status, 409, 'an offer with a gift and no count went live');
  } else {
    assert.equal(made.status, 400, JSON.stringify(made.body));
  }
});

test('the partner orders it, and the invoice raises itself', async () => {
  const { app } = seeded();
  const made = await configure(app);
  await publish(app, made.body.ref);

  const bought = await order(app);
  assert.equal(bought.status, 201, JSON.stringify(bought.body));

  // The price on the poster, not a rounded rate multiplied back up.
  assert.equal(bought.body.invoice.gross_paise, 17500000);
  assert.equal(bought.body.invoice.tax_paise, 3150000);
  assert.equal(bought.body.invoice.total_paise, 20650000);
  assert.equal(bought.body.invoice.priced_by, 'offer');

  // And the aligners are on the account.
  assert.equal(bought.body.row.aligners, 300);
});

test('an account cannot write its own rate, or correct its own block', async () => {
  const { app } = seeded();
  const made = await configure(app);
  await publish(app, made.body.ref);

  const cheeky = await order(app, { rate_rupees: 400 });
  assert.equal(cheeky.status, 403, JSON.stringify(cheeky.body));
  assert.match(cheeky.body.error, /Accounts/);

  const gift = await order(app, { kind: 'credited', aligners: 50, reason: 'A gift to myself' });
  assert.equal(gift.status, 403, JSON.stringify(gift.body));
});

test('and cannot order onto somebody else\'s account', async () => {
  const { app } = seeded({
    partners: [...PARTNERS, {
      _id: 'p-northline', ref: 'CP-0002', name: 'Northline Dental',
      engagements: [{ kind: 'distributor' }], territory: 'west', city: 'Pune',
      state: 'live', gstin: '27BBBBB0000B1Z5', credit_limit_paise: 50000000,
      created_at: new Date('2026-11-05'), created_by: 'u-06', owner_id: 'u-06' },
    ],
  });
  const made = await configure(app);
  await publish(app, made.body.ref);

  const r = await order(app, { partner_ref: 'CP-0002' });
  assert.equal(r.status, 404, 'a partner ordered onto another account');
});

test('the last scanner closes the offer', async () => {
  const { app, store } = seeded();
  const made = await configure(app, { gift_held: 2 });
  await publish(app, made.body.ref);

  const first = await order(app);
  assert.equal(first.status, 201, JSON.stringify(first.body));
  let offer = store._data.offers.find((o) => o.ref === made.body.ref);
  assert.equal(offer.state, 'live', 'the offer closed with a scanner still in the store');

  const second = await order(app);
  assert.equal(second.status, 201, JSON.stringify(second.body));
  offer = store._data.offers.find((o) => o.ref === made.body.ref);
  assert.equal(offer.state, 'ended', 'the last scanner did not close the offer');
  assert.match(offer.ended_reason, /3D scanner/);

  // And the next order is priced without it, rather than promising a scanner
  // that is not there.
  const third = await order(app);
  if (third.status === 201) {
    assert.notEqual(third.body.invoice.gross_paise, 17500000,
      'the bundle price was given after the scanners ran out');
  }
});

// --- what an account may take on its own word -----------------------------
//
// Found by the fifty-case run on 07-12-2026, and it was the worst thing in
// the portal at that moment: a partner ordered a hundred thousand aligners
// through this door, an invoice was raised for ₹63 lakh, and nothing anywhere
// asked whether they could have them. The door was new — the one the
// Christmas offer needed — and it had been built with every guard about
// *price* and none about *size*.
//
// Two of Gaurav's rules settle it and point the same way. No rupee credit is
// extended to any distributor, however large: money in first, goods drawn
// down after. And, on 07-12-2026: "if credit limit is crossed then the order
// is never placed; first they have to refill the credit, and then only the
// order can be placed."

test('an account cannot order past its own credit limit', async () => {
  const { app, store } = seeded();
  const before = store._data.aligner_credits.length;

  const huge = await order(app, { aligners: 100000 });
  assert.equal(huge.status, 409, JSON.stringify(huge.body));
  assert.equal(huge.body.code, 'OVER_CREDIT_LIMIT');
  // The refusal names both figures. A cap a partner cannot see is a cap they
  // will hit again tomorrow.
  assert.match(huge.body.error, /₹/);
  assert.match(huge.body.error, /credit limit/i);

  // And nothing was written: no ledger row, no invoice, no gift promised.
  assert.equal(store._data.aligner_credits.length, before,
    'a refused order left a block behind');
});

test('an account with no credit limit cannot order at all', async () => {
  const { app, store } = seeded();
  const partner = store._data.partners.find((p) => p.ref === 'CP-0001');
  partner.credit_limit_paise = null;

  const r = await order(app, { aligners: 300 });
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.code, 'NO_CREDIT_LIMIT');
  // It says what happens next, rather than only saying no.
  assert.match(r.body.error, /Accounts will raise it/i);
});

test('Accounts can still raise the order the partner could not', async () => {
  // The cap is on the account's own word, not on the sale. Accounts have a
  // person in the loop and are not stopped by it — otherwise a large order
  // would have no path at all, and the portal would be refusing business.
  const { app } = seeded();
  const partner = { partner_ref: 'CP-0001', kind: 'purchased', aligners: 100000 };
  const r = await call(app, 'POST', '/api/aligner-credit', { as: 'accounts', body: partner });
  assert.ok(r.status < 400, `Accounts were stopped too: ${r.status} ${JSON.stringify(r.body)}`);
});
