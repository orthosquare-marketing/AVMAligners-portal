// The two gates, end to end.
//
// Before 05-12-2026 a case went to production on the treating dentist's seal
// alone. That seal says the treatment is sound; it says nothing about whether
// anybody has paid for the trays. These tests are about the second gate: the
// channel partner releases named sets, which spends the block of aligners it
// bought, and the factory cannot start without it.
//
// The rest are the ways a block gets miscounted: the same sets released
// twice, a release past the end of the plan, another partner's case, a
// partner trying to top up its own account.

import test from 'node:test';
import assert from 'node:assert/strict';

import { portal, call, SEED } from './harness.js';

const PARTNERS = [
  { _id: 'p-coastal', ref: 'CP-0001', name: 'Coastal Dental Supplies',
    engagements: [{ kind: 'distributor' }], territory: 'south', city: 'Chennai',
    state: 'live', gstin: '33AAAAA0000A1Z5', credit_limit_paise: 0,
    created_at: new Date('2026-11-10'), created_by: 'u-06', owner_id: 'u-06' },
  { _id: 'p-northline', ref: 'CP-0002', name: 'Northline Dental',
    engagements: [{ kind: 'distributor' }], territory: 'west', city: 'Pune',
    state: 'live', gstin: '27BBBBB0000B1Z5', credit_limit_paise: 0,
    created_at: new Date('2026-11-05'), created_by: 'u-06', owner_id: 'u-06' },
];

const seeded = (extra = {}) => portal({
  seed: { ...SEED, partners: PARTNERS.map((p) => ({ ...p })), ...extra },
});

// Accounts sells a block. The ordinary way aligners arrive.
const buy = (app, body) => call(app, 'POST', '/api/aligner-credit', {
  as: 'accounts',
  // No rate typed. The price list decides, which is the point of it: 500
  // aligners fall in the ₹650 slab. A rate given here is a negotiated one
  // and has to be below the slab and carry a reason — see pricing.test.js.
  body: { partner_ref: 'CP-0001', kind: 'purchased', aligners: 500, ...body },
});

// The partner releases sets on its own case. AVM-2026-0869 is seeded at
// `approved` with a 40/40 plan behind it.
const releaseSets = (app, body, as = 'partnerA') => call(
  app, 'POST', '/api/cases/AVM-2026-0869/release',
  { as, body: { arch: 'both', set_from: 1, set_to: 20, ...body } },
);

const block = (app, as = 'accounts', ref = 'CP-0001') => call(
  app, 'GET', `/api/aligner-credit/${ref}`, { as },
);

// --- buying a block -------------------------------------------------------

test('Accounts sells a block and the balance is the sum of the rows', async () => {
  const { app } = seeded();

  const r = await buy(app);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.balance, 500);
  assert.equal(r.body.row.kind, 'purchased');
  assert.equal(r.body.row.aligners, 500);
  // Priced off the list, not typed: 500 is the ₹650 slab.
  assert.equal(r.body.row.rate_paise, 65000);
  // And the invoice for it is raised by the same act, so the block and the
  // bill cannot disagree about how many or at what rate.
  assert.ok(r.body.invoice, 'no invoice was raised for the block');
  assert.equal(r.body.invoice.quantity, 500);
  assert.equal(r.body.invoice.gross_paise, 32500000);   // ₹3,25,000
  assert.equal(r.body.invoice.tax_paise, 1625000);      // 18%
  assert.equal(r.body.invoice.total_paise, 34125000);   // ₹3,83,500
  assert.equal(r.body.row.invoice_ref, r.body.invoice.ref);
  assert.match(r.body.row.credit_ref, /^AC-\d{4}-\d{5}$/);

  await buy(app, { aligners: 100 });
  const seen = await block(app);
  assert.equal(seen.status, 200);
  assert.equal(seen.body.balance, 600);
  assert.equal(seen.body.bought, 600);
  assert.equal(seen.body.spent, 0);
  // The rows come back with the figure, so a partner disagreeing with the
  // balance has something to look at rather than a number to accept.
  assert.equal(seen.body.rows.length, 2);
});

test('a partner cannot add to its own block', async () => {
  const { app } = seeded();
  const r = await call(app, 'POST', '/api/aligner-credit', {
    as: 'partnerA',
    body: { partner_ref: 'CP-0001', kind: 'purchased', aligners: 500 },
  });
  // Read on money, not create. Aligners arrive when the money has.
  assert.equal(r.status, 403);
});

test('a correction needs a reason; a purchase does not', async () => {
  const { app } = seeded();
  await buy(app);

  const bare = await call(app, 'POST', '/api/aligner-credit', {
    as: 'accounts',
    body: { partner_ref: 'CP-0001', kind: 'credited', aligners: 4 },
  });
  assert.equal(bare.status, 400);
  assert.match(bare.body.error, /reason/);

  const given = await call(app, 'POST', '/api/aligner-credit', {
    as: 'accounts',
    body: { partner_ref: 'CP-0001', kind: 'credited', aligners: 4, reason: 'Four trays remade after a print fault.' },
  });
  assert.equal(given.status, 201);
  assert.equal(given.body.balance, 504);
});

test('a write-off cannot take an account below nothing', async () => {
  const { app } = seeded();
  await buy(app, { aligners: 10 });

  const r = await call(app, 'POST', '/api/aligner-credit', {
    as: 'accounts',
    body: { partner_ref: 'CP-0001', kind: 'written_off', aligners: 40, reason: 'Block cancelled by agreement.' },
  });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /10 aligners/);
});

test('consumption cannot be keyed in by hand', async () => {
  // A debit with no case behind it is a figure nobody can explain to the
  // partner who paid for it. Sets are spent by releasing them on a case.
  const { app } = seeded();
  const r = await call(app, 'POST', '/api/aligner-credit', {
    as: 'accounts',
    body: { partner_ref: 'CP-0001', kind: 'consumed', aligners: 40 },
  });
  assert.equal(r.status, 400);
});

test('a block is filed against a partner that exists, and against the right one', async () => {
  const { app } = seeded();
  const nobody = await buy(app, { partner_ref: 'CP-9999' });
  assert.equal(nobody.status, 404);

  // Scope, not a check: a partner reading somebody else's block gets the
  // same answer as for a partner that does not exist.
  await buy(app, { partner_ref: 'CP-0002' });
  const theirs = await block(app, 'partnerA', 'CP-0002');
  assert.equal(theirs.status, 404);
});

test('the invoice a block raises is on that partner, and its lines add up', async () => {
  // This test used to check that an invoice reference *typed* onto a block
  // belonged to that partner. There is no typed reference any more: the
  // purchase raises its own invoice, so the two cannot name different
  // partners or disagree about the quantity. What is worth holding now is
  // that the invoice it raised is right.
  const { app, store } = seeded();

  const r = await buy(app);
  assert.equal(r.status, 201, JSON.stringify(r.body));

  const { rows: invoices } = await store.find('invoices', { ref: r.body.invoice.ref });
  assert.equal(invoices.length, 1);
  assert.equal(String(invoices[0].partner_id), 'p-coastal');
  assert.equal(invoices[0].state, 'raised');
  assert.equal(invoices[0].total_paise, 34125000);

  const { rows: lines } = await store.find('invoice_lines', { invoice_ref: r.body.invoice.ref });
  assert.equal(lines.length, 1);
  assert.equal(lines[0].quantity, 500);
  assert.equal(lines[0].rate_paise, 65000);
  assert.equal(lines[0].amount_paise, invoices[0].total_paise);
  // A block is bought against the account, not against a case, so the line
  // names none — and must not invent one.
  assert.equal(lines[0].case_ref, null);
});

test('a negotiated rate is taken, below the slab and with a reason', async () => {
  const { app } = seeded();

  const bare = await buy(app, { rate_rupees: 600 });
  assert.equal(bare.status, 409);
  assert.match(bare.body.error, /reason/);

  const over = await buy(app, { rate_rupees: 690, reason: 'Agreed with the program head' });
  assert.equal(over.status, 409, 'a rate above the slab was accepted');

  // ₹610 against the ₹650 this quantity is priced at: inside the programme
  // head's own 7%. ₹600 would be 7.7% and is Management's to approve — see
  // the discount tests for that road.
  const ok = await buy(app, { rate_rupees: 610, reason: 'Opening order, agreed with the program head' });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  assert.equal(ok.body.row.rate_paise, 61000);
  assert.equal(ok.body.invoice.priced_by, 'negotiated');
  assert.equal(ok.body.invoice.list_rate_paise, 65000, 'the list rate is kept beside the one charged');
  // GST on what changes hands, not on the list figure.
  assert.equal(ok.body.invoice.gross_paise, 30500000);
  assert.equal(ok.body.invoice.tax_paise, 1525000);
});

test('a correction moves aligners and raises no invoice', async () => {
  // Billing a partner for our own remake would be the obvious way to get
  // this wrong.
  const { app, store } = seeded();
  const r = await call(app, 'POST', '/api/aligner-credit', {
    as: 'accounts',
    body: {
      partner_ref: 'CP-0001', kind: 'credited', aligners: 4,
      reason: 'Four trays remade after a print fault.',
    },
  });
  assert.equal(r.status, 201);
  assert.equal(r.body.invoice, null);
  assert.equal(r.body.row.invoice_ref, null);
  assert.equal(r.body.row.rate_paise, null);

  const { total } = await store.find('invoices', {});
  assert.equal(total, 0, 'a correction raised an invoice');
});

// --- the second gate ------------------------------------------------------

test('a sealed plan alone does not start production', async () => {
  const { app } = seeded();

  // The dentist has approved; nothing is released. This is the gap the gate
  // exists for, and before 05-12-2026 the factory could walk straight
  // through it.
  //
  // The case sits at `approved`, so the factory's move is refused for the
  // state it is in — the board says, correctly, that this is waiting on
  // somebody else. The guard behind it is checked in the next test.
  const wrongState = await call(app, 'POST', '/api/cases/AVM-2026-0869/state', {
    as: 'prodHead', body: { to: 'in_production' },
  });
  assert.equal(wrongState.status, 409);
  assert.equal(wrongState.body.code, 'WRONG_STATE');

  // And the stage itself cannot be entered by saying so. A partner with an
  // empty block is refused by the guard, not by the state.
  const byDecree = await call(app, 'POST', '/api/cases/AVM-2026-0869/state', {
    as: 'partnerA', body: { to: 'released' },
  });
  assert.equal(byDecree.status, 409);
  assert.equal(byDecree.body.code, 'GUARD');
  assert.match(byDecree.body.error, /has not released any sets/);
});

test('the stage cannot get ahead of the ledger', async () => {
  // The whole reason the release stayed a row and not a flag. Nobody can
  // put a case into `released` without a consumed row behind it, whatever
  // their role — so the board and the block cannot tell different stories.
  const { app } = seeded();
  await buy(app);

  for (const who of ['partnerA', 'admin', 'super']) {
    const r = await call(app, 'POST', '/api/cases/AVM-2026-0869/state', {
      as: who, body: { to: 'released' },
    });
    assert.notEqual(r.status, 200, `${who} moved a case to released with nothing released`);
  }

  // One real release, and the stage follows by itself.
  const rel = await releaseSets(app);
  assert.equal(rel.status, 201);
  assert.equal(rel.body.state, 'released');
});

test('the partner releases sets, and then production may start', async () => {
  const { app, store } = seeded();
  await buy(app);

  const rel = await releaseSets(app);
  assert.equal(rel.status, 201, JSON.stringify(rel.body));
  assert.equal(rel.body.aligners, 40);       // 20 sets, both arches
  assert.equal(rel.body.balance, 460);
  assert.equal(rel.body.row.case_ref, 'AVM-2026-0869');
  assert.equal(rel.body.row.kind, 'consumed');

  // The stage moved with the release, so the factory's move starts there.
  assert.equal(rel.body.state, 'released');

  const go = await call(app, 'POST', '/api/cases/AVM-2026-0869/state', {
    as: 'prodHead', body: { to: 'in_production' },
  });
  assert.equal(go.status, 200, JSON.stringify(go.body));
  assert.equal(go.body.state, 'in_production');

  // The release is in the trail under the case, by the person who made it.
  const trail = store.events.filter((e) => e.action === 'case.sets_released').at(-1);
  assert.equal(trail.entity_ref, 'AVM-2026-0869');
  assert.equal(trail.after.aligners, 40);
});

test('a release with an empty block is refused, and leaves nothing behind', async () => {
  const { app, store } = seeded();

  const r = await releaseSets(app);
  assert.equal(r.status, 409);
  assert.match(r.body.error, /0 aligners left/);
  assert.match(r.body.error, /short by 40/);

  assert.equal(store._data.aligner_credits.length, 0, 'a refused release wrote a row');
});

test('a part of a plan goes now and the rest later', async () => {
  // The case from the meeting: a forty-set plan, twenty ordered first.
  const { app } = seeded();
  await buy(app);

  assert.equal((await releaseSets(app, { set_from: 1, set_to: 20 })).status, 201);

  const rest = await releaseSets(app, { set_from: 21, set_to: 40 });
  assert.equal(rest.status, 201);
  assert.equal(rest.body.balance, 420);

  const seen = await block(app);
  assert.equal(seen.body.spent, 80);
  assert.equal(seen.body.balance, 420);
});

test('the same sets are not released twice', async () => {
  const { app, store } = seeded();
  await buy(app);
  await releaseSets(app, { set_from: 1, set_to: 20 });

  const again = await releaseSets(app, { set_from: 15, set_to: 25 });
  assert.equal(again.status, 409);
  assert.match(again.body.error, /sets 1 to 20/);

  // One release, one debit. A partner who refreshed the page is not charged
  // for forty trays they will never receive.
  const debits = store._data.aligner_credits.filter((x) => x.kind === 'consumed');
  assert.equal(debits.length, 1);
});

test('a release cannot run past the end of the plan', async () => {
  const { app } = seeded();
  await buy(app);

  const r = await releaseSets(app, { set_from: 38, set_to: 44 });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /set 44 does not exist/);
});

test('a single-arch release spends one tray a set, not two', async () => {
  const { app } = seeded();
  await buy(app);

  const r = await releaseSets(app, { arch: 'upper', set_from: 1, set_to: 20 });
  assert.equal(r.status, 201);
  assert.equal(r.body.aligners, 20);
  assert.equal(r.body.balance, 480);
});

test('a case nobody has approved releases nothing', async () => {
  const { app } = seeded();
  await buy(app);

  // AVM-2026-0884 is at `created`.
  const r = await call(app, 'POST', '/api/cases/AVM-2026-0884/release', {
    as: 'partnerA', body: { arch: 'both', set_from: 1, set_to: 4 },
  });
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'WRONG_STATE');
});

test('another partner cannot release sets on this case', async () => {
  const { app } = seeded();
  await buy(app);

  const r = await releaseSets(app, {}, 'partnerB');
  // Out of scope reads as absent, so the case's existence is not confirmed.
  assert.equal(r.status, 404);
});

test('a dentist cannot release sets, and a partner cannot seal a plan', async () => {
  const { app } = seeded();
  await buy(app);

  // The two halves of the decision, each refused to the other party. A
  // dentist cannot commit the partner's money.
  const byDentist = await releaseSets(app, {}, 'dentist');
  assert.notEqual(byDentist.status, 201);

  // And the partner cannot approve the plan: the seal needs Full on approval,
  // which the grid gives the dentist and not them.
  const byPartner = await call(app, 'POST', '/api/cases/AVM-2026-0877/state', {
    as: 'partnerB', body: { to: 'approved' },
  });
  assert.notEqual(byPartner.status, 200);
});

test('the factory never sees what a block cost', async () => {
  const { app } = seeded();
  await buy(app);
  // Production has no letter in money at all, so the block is not theirs to
  // read — and the rate is commercial even for those who can read the rows.
  const r = await block(app, 'prodHead');
  assert.equal(r.status, 404);
});

test('a partner reads its own block, rate and all', async () => {
  const { app } = seeded();
  await buy(app);

  const r = await block(app, 'partnerA');
  assert.equal(r.status, 200);
  assert.equal(r.body.balance, 500);
  // Its own terms are its own business; scope stops it seeing anybody else's.
  // ₹650, the five-hundred slab, which is what it was actually charged.
  assert.equal(r.body.rows[0].rate_paise, 65000);
});

test('with the module out of phase every route says so', async () => {
  const { app } = portal({
    seed: { ...SEED, partners: PARTNERS.map((p) => ({ ...p })) },
    outOfPhase: ['M26'],
  });

  assert.equal((await buy(app)).status, 503);
  assert.equal((await block(app)).status, 503);
});

// --- what an OEM pays -----------------------------------------------------
//
// Gaurav, 06-12-2026: "OEM prices have to be a little bit on a higher side."
// Ten per cent on a plain white box, fifteen on a printed one, and the
// printed rate again on a custom one — whose branding is charged separately,
// "custom branding is different issue".
//
// The box way lives on the account's OEM engagement, so the till reads it
// from there. These are the tests that the right list is found: a wrong one
// is not a visible error, it is an invoice at the wrong price.

const oemPartner = (boxLevel) => ({
  _id: 'p-oem', ref: 'CP-0009', name: 'Dentique Clinics',
  engagements: [{ kind: 'oem', box_level: boxLevel }],
  supply_type_default: 'full',
  territory: 'west', city: 'Pune', state: 'live', gstin: '27CCCCC0000C1Z5',
  credit_limit_paise: 0,
  created_at: new Date('2026-11-05'), created_by: 'u-06', owner_id: 'u-06',
});

const buyAsOem = (app, aligners = 100) => call(app, 'POST', '/api/aligner-credit', {
  as: 'accounts',
  body: { partner_ref: 'CP-0009', kind: 'purchased', aligners },
});

test('an OEM on a plain box pays ₹770 an aligner', async () => {
  const { app } = portal({
    seed: { ...SEED, partners: [...PARTNERS, oemPartner('plain')] },
  });
  const r = await buyAsOem(app);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.row.rate_paise, 77000);
  assert.equal(r.body.invoice.rate_paise, 77000, "and the invoice agrees");
});

test('an OEM on a printed box pays ₹805, not the plain rate', async () => {
  // The whole reason the box way is part of the lookup. Before 06-12-2026
  // one OEM list priced every box way, so this partner and the one above
  // would have been billed the same figure for different boxes.
  const { app } = portal({
    seed: { ...SEED, partners: [...PARTNERS, oemPartner('printed')] },
  });
  const r = await buyAsOem(app);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.row.rate_paise, 80500);
  assert.equal(r.body.invoice.rate_paise, 80500, "and the invoice agrees");
});

test('a distributor still pays ₹700', async () => {
  const { app } = seeded();
  const r = await call(app, 'POST', '/api/aligner-credit', {
    as: 'accounts',
    body: { partner_ref: 'CP-0001', kind: 'purchased', aligners: 10 },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.row.rate_paise, 70000);
});

test('an OEM with no box way set is refused in words, not priced wrongly', async () => {
  // Wrong by default is the one thing a till must never be. Charging the
  // plain rate because nothing said otherwise would undercharge a custom
  // partner by ₹35 an aligner and nobody would notice for months.
  const { app } = portal({
    seed: { ...SEED, partners: [...PARTNERS, oemPartner(null)] },
  });
  const r = await buyAsOem(app);
  assert.equal(r.status, 400);
  assert.match(r.body.error, /no box way set/);
});

test('an OEM box way with no live list says which list is missing', async () => {
  const { app } = portal({
    seed: { ...SEED, partners: [...PARTNERS, oemPartner('custom')] },
  });
  const r = await buyAsOem(app);
  assert.equal(r.status, 409);
  assert.match(r.body.error, /custom box/);
});

// --- an offer applied at the till -----------------------------------------
//
// The whole point of an offer, in Gaurav's words: "then that discount can be
// automatically added." Automatic means nobody types it, nobody remembers
// it, and the invoice explains itself afterwards.

const liveOffer = (over = {}) => ({
  _id: 'of-1', ref: 'OF-2026-001', name: 'December push', state: 'live',
  kind: 'percent', percent: 10, off_paise: 0,
  runs_from: new Date('2026-01-01'), runs_to: new Date('2027-12-31'),
  min_quantity: null, partner_ids: [], customer_types: [], box_levels: [], products: [],
  created_at: new Date(), created_by: 'u-20',
  ...over,
});

test('a running offer comes off the sale without anybody asking', async () => {
  const { app, store } = portal({
    seed: { ...SEED, partners: PARTNERS.map((p) => ({ ...p })), offers: [liveOffer()] },
  });
  const r = await call(app, 'POST', '/api/aligner-credit', {
    as: 'accounts', body: { partner_ref: 'CP-0001', kind: 'purchased', aligners: 10 },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.row.rate_paise, 63000, '₹630 — ten per cent off ₹700');

  // And the line says why, naming the offer. "Why is this ₹630" is the
  // question somebody asks in March.
  const line = store._data.invoice_lines.at(-1);
  assert.match(line.description, /offer: December push/);
  assert.equal(line.offer_ref, 'OF-2026-001');
  assert.equal(line.discount_paise, 70000, '₹7 an aligner on ten of them');
});

test('a draft offer takes nothing off', async () => {
  // The state is the whole safety rail: an offer being drafted must never
  // reach a bill.
  const { app } = portal({
    seed: {
      ...SEED, partners: PARTNERS.map((p) => ({ ...p })),
      offers: [liveOffer({ state: 'draft' })],
    },
  });
  const r = await call(app, 'POST', '/api/aligner-credit', {
    as: 'accounts', body: { partner_ref: 'CP-0001', kind: 'purchased', aligners: 10 },
  });
  assert.equal(r.body.row.rate_paise, 70000);
});

test('an offer for another partner takes nothing off this one', async () => {
  const { app } = portal({
    seed: {
      ...SEED, partners: PARTNERS.map((p) => ({ ...p })),
      offers: [liveOffer({ partner_ids: ['p-northline'] })],
    },
  });
  const r = await call(app, 'POST', '/api/aligner-credit', {
    as: 'accounts', body: { partner_ref: 'CP-0001', kind: 'purchased', aligners: 10 },
  });
  assert.equal(r.body.row.rate_paise, 70000);
});

test('an offer below its minimum quantity takes nothing off', async () => {
  const { app } = portal({
    seed: {
      ...SEED, partners: PARTNERS.map((p) => ({ ...p })),
      offers: [liveOffer({ min_quantity: 100 })],
    },
  });
  const small = await call(app, 'POST', '/api/aligner-credit', {
    as: 'accounts', body: { partner_ref: 'CP-0001', kind: 'purchased', aligners: 10 },
  });
  assert.equal(small.body.row.rate_paise, 70000);

  const big = await call(app, 'POST', '/api/aligner-credit', {
    as: 'accounts', body: { partner_ref: 'CP-0001', kind: 'purchased', aligners: 100 },
  });
  // ₹675 at the slab. Ten per cent of that is ₹67.50, and the discount is
  // rounded to the rupee — ₹68 — because a price list quotes whole rupees
  // and ₹607.50 an aligner is a figure nobody reads down a telephone.
  assert.equal(big.body.row.rate_paise, 60700, '₹607');
});
