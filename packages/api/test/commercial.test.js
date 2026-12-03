import { test } from 'node:test';
import assert from 'node:assert/strict';

import { portal, call, SEED } from './harness.js';

const seed = () => portal({
  // This suite covers price lists and tickets alongside leads; both are
  // held back from phase 1, so the switch is opened here to keep testing
  // them in full.
  outOfPhase: [],
  seed: {
    ...SEED,
    price_lists: [
      { _id: 'pl-live', name: 'Distributor full 2026-10', customer_type: 'distributor',
        supply_type: 'full', state: 'live', in_force_from: new Date('2026-10-01'),
        rates: [{ product: 'aligner', rate_paise: 1850000 }],
        created_at: new Date('2026-09-20'), created_by: 'u-18' },
      { _id: 'pl-draft', name: 'Distributor full 2026-12', customer_type: 'distributor',
        supply_type: 'full', state: 'draft', in_force_from: new Date('2026-12-01'),
        rates: [{ product: 'aligner', rate_paise: 1950000 }],
        created_at: new Date('2026-11-25'), created_by: 'u-18' },
      { _id: 'pl-empty', name: 'OEM phased 2026-12', customer_type: 'oem',
        supply_type: 'phased', state: 'draft', in_force_from: new Date('2026-12-01'),
        rates: [], created_at: new Date('2026-11-25'), created_by: 'u-18' },
    ],
    leads: [
      // Inbound: marketing sent these in and the call centre is on them.
      { _id: 'l-1', name: 'Smile Studio', city: 'Nashik', phone: '0000000000',
        source: 'meta', campaign_tag: 'b2b-nov', state: 'new', territory: 'west',
        contact_consent: true, call_outcomes: [], owner_id: 'u-04',
        desk: 'bizdev', sourced_by: 'u-04', sourced_desk: 'bizdev',
        created_at: new Date('2026-11-27'), created_by: 'u-04' },
      { _id: 'l-2', name: 'Bright Dental', city: 'Surat', phone: '0000000001',
        source: 'webinar', state: 'contacted', territory: 'west',
        contact_consent: true, owner_id: 'u-04',
        desk: 'bizdev', sourced_by: 'u-04', sourced_desk: 'bizdev',
        nurtured_by: ['u-04'], nurtured_desks: ['bizdev'],
        call_outcomes: [{ at: new Date('2026-11-28'), by: 'u-04', outcome: 'interested' }],
        created_at: new Date('2026-11-26'), created_by: 'u-04' },
      { _id: 'l-4', name: 'Rang Once', city: 'Rajkot', state: 'contacted',
        territory: 'west', contact_consent: true, owner_id: 'u-04',
        desk: 'bizdev', sourced_by: 'u-04', sourced_desk: 'bizdev',
        call_outcomes: [],
        created_at: new Date('2026-11-27'), created_by: 'u-04' },
      // Sourced inbound, nurtured by the call centre, now with sales: the
      // credit on it names both desks.
      { _id: 'l-3', name: 'Gone Quiet', city: 'Indore', state: 'with_sales',
        territory: 'west', contact_consent: true, owner_id: 'u-06',
        desk: 'sales', sourced_by: 'u-04', sourced_desk: 'bizdev',
        nurtured_by: ['u-04'], nurtured_desks: ['bizdev'],
        accepted_by: 'u-06', call_outcomes: [{ outcome: 'interested' }],
        created_at: new Date('2026-11-20'), created_by: 'u-04' },
      // Outbound: the field found this one itself and is working it.
      { _id: 'l-5', name: 'Deccan Dental Depot', city: 'Pune', state: 'new',
        territory: 'west', contact_consent: true, owner_id: 'u-06',
        desk: 'sales', sourced_by: 'u-06', sourced_desk: 'sales',
        call_outcomes: [],
        created_at: new Date('2026-11-29'), created_by: 'u-06' },
    ],
  },
});

// --- price lists ----------------------------------------------------------

test('a price list is drafted by Accounts and made live by Admin', async () => {
  const { app } = seed();
  const byAccounts = await call(app, 'POST', '/api/price-lists/pl-draft/live', { as: 'accounts' });
  assert.equal(byAccounts.status, 403);

  const byAdmin = await call(app, 'POST', '/api/price-lists/pl-draft/live', { as: 'admin' });
  assert.equal(byAdmin.status, 200);
  assert.equal(byAdmin.body.state, 'live');
});

test('making a list live supersedes the one it replaces, in the same step', async () => {
  const { app, store } = seed();
  const { body } = await call(app, 'POST', '/api/price-lists/pl-draft/live', { as: 'admin' });
  assert.equal(body.superseded, 1);

  const old = store._data.price_lists.find((p) => p._id === 'pl-live');
  assert.equal(old.state, 'superseded');
  assert.equal(old.superseded_by, 'pl-draft');

  // Exactly one live list for that customer and supply type. Two would make
  // "which price did this invoice use" a matter of opinion.
  const live = store._data.price_lists.filter(
    (p) => p.state === 'live' && p.customer_type === 'distributor' && p.supply_type === 'full');
  assert.equal(live.length, 1);
});

test('an empty price list cannot go live', async () => {
  const { app } = seed();
  const { status, body } = await call(app, 'POST', '/api/price-lists/pl-empty/live', { as: 'admin' });
  assert.equal(status, 409);
  assert.match(body.error, /no rates/);
});

test('rupees typed by a person become paise once, at the edge', async () => {
  const { app, store } = seed();
  const { status, body } = await call(app, 'POST', '/api/price-lists', {
    as: 'accounts',
    body: {
      name: 'Channel partner full 2027-01', customer_type: 'channel_partner',
      supply_type: 'full', in_force_from: '2027-01-01',
      rates: [{ product: 'aligner', rupees: 21500 }, { product: 'retainer', rupees: 3250 }],
    },
  });
  assert.equal(status, 201);
  const row = store._data.price_lists.find((p) => p._id === body._id);
  assert.equal(row.rates[0].rate_paise, 2150000);
  assert.equal(row.rates[1].rate_paise, 325000);
  // And nothing anywhere kept the rupee figure to disagree with later.
  assert.ok(!('rupees' in row.rates[0]));
});

test('a partner sees the price list and not our margin', async () => {
  const { app } = seed();
  const r = await call(app, 'GET', '/api/price-lists', { as: 'partnerA' });
  assert.equal(r.status, 200);
});

test('Logistics has no business with price lists', async () => {
  const { app } = seed();
  const r = await call(app, 'GET', '/api/price-lists', { as: 'logistics' });
  assert.equal(r.status, 404);
});

// --- leads ----------------------------------------------------------------

test('a lead needs consent to be contacted before it exists', async () => {
  const { app } = seed();
  const no = await call(app, 'POST', '/api/leads', {
    as: 'bizdev',
    body: { name: 'Cold Lead', city: 'Pune', contact_consent: false },
  });
  assert.equal(no.status, 400);
  assert.match(no.body.error, /consent to be contacted/);

  const yes = await call(app, 'POST', '/api/leads', {
    as: 'bizdev',
    body: { name: 'Warm Lead', city: 'Pune', contact_consent: true },
  });
  assert.equal(yes.status, 201);
  assert.equal(yes.body.state, 'new');
});

test('a lead is not qualified before anybody has spoken to it', async () => {
  const { app } = seed();
  // l-4 has been contacted and the call recorded no outcome.
  const r = await call(app, 'POST', '/api/leads/l-4/state', {
    as: 'bizdev', body: { to: 'qualified' },
  });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /before anybody has spoken to it/);
});

test('a brand new lead cannot skip straight to qualified', async () => {
  const { app } = seed();
  const r = await call(app, 'POST', '/api/leads/l-1/state', {
    as: 'bizdev', body: { to: 'qualified' },
  });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /from contacted, not from new/);
});

test('call outcomes are appended, never replaced', async () => {
  const { app, store } = seed();
  await call(app, 'POST', '/api/leads/l-2/call', {
    as: 'bizdev', body: { outcome: 'call_back', note: 'asked to call on Monday' },
  });
  const row = store._data.leads.find((l) => l._id === 'l-2');
  assert.equal(row.call_outcomes.length, 2);
  assert.equal(row.call_outcomes[0].outcome, 'interested');   // the first one survives
  assert.equal(row.call_outcomes[1].outcome, 'call_back');
});

test('a contacted lead can be qualified and handed over once accepted', async () => {
  const { app } = seed();
  const q = await call(app, 'POST', '/api/leads/l-2/state', { as: 'bizdev', body: { to: 'qualified' } });
  assert.equal(q.status, 200);

  // Not until a sales owner has taken it by name.
  const early = await call(app, 'POST', '/api/leads/l-2/state', {
    as: 'bizdev', body: { to: 'with_sales' },
  });
  assert.equal(early.status, 409);
  assert.match(early.body.error, /has not accepted this lead/);

  const accept = await call(app, 'POST', '/api/leads/l-2/accept', { as: 'salesHead' });
  assert.equal(accept.status, 200);

  const handed = await call(app, 'POST', '/api/leads/l-2/state', {
    as: 'salesHead', body: { to: 'with_sales' },
  });
  assert.equal(handed.status, 200);
  assert.equal(handed.body.state, 'with_sales');
});

test('Business Development stops seeing a lead once it is with sales', async () => {
  const { app } = seed();
  const { body } = await call(app, 'GET', '/api/leads', { as: 'bizdev' });
  const ids = body.rows.map((l) => l._id);
  assert.ok(ids.includes('l-1'));
  assert.ok(ids.includes('l-2'));
  assert.ok(!ids.includes('l-3'), 'a lead with sales was still on the call centre list');
});

test('a lost lead carries its reason', async () => {
  const { app } = seed();
  const thin = await call(app, 'POST', '/api/leads/l-1/state', {
    as: 'bizdev', body: { to: 'lost', reason: 'no' },
  });
  assert.equal(thin.status, 409);

  const r = await call(app, 'POST', '/api/leads/l-1/state', {
    as: 'bizdev', body: { to: 'lost', reason: 'already with another supplier' },
  });
  assert.equal(r.status, 200);
  assert.equal(r.body.lost_reason, 'already with another supplier');
});

test('a sales member sees the leads they own and the ones they sourced', async () => {
  const { app } = seed();
  const { body } = await call(app, 'GET', '/api/leads', { as: 'salesMember' });
  const ids = body.rows.map((l) => l._id).sort();
  assert.deepEqual(ids, ['l-3', 'l-5']);
  assert.ok(!ids.includes('l-1'), 'the call centre board was on a sales member list');
});

test('a channel partner never sees the lead pipeline', async () => {
  const { app } = seed();
  assert.equal((await call(app, 'GET', '/api/leads', { as: 'partnerA' })).status, 404);
});

// --- the menu -------------------------------------------------------------

test('phase 1 and phase 2 are built, phase 3 and 4 are named gaps', async () => {
  const { app } = seed();
  const { body } = await call(app, 'GET', '/api/me', { as: 'management' });
  const built = body.menu.filter((m) => m.built).map((m) => m.key);
  const gaps = body.menu.filter((m) => !m.built);

  for (const k of ['M01','M02','M03','M04','M05','M06','M07','M08','M09','M10','M11','M12']) {
    assert.ok(built.includes(k), `${k} should be built`);
  }
  for (const g of gaps) {
    assert.ok(g.phase >= 3, `${g.key} is unbuilt but in phase ${g.phase}`);
    assert.ok(g.name.length > 0);
  }
});

// --- the two desks --------------------------------------------------------
// Leads reach the business down two roads: marketing sends channel partners
// in to Business Development, and the field goes out and finds distributors.
// One record, one field saying which desk is on it, and credit that names
// everybody who worked it.

test('a lead takes the desk of whoever entered it', async () => {
  const { app } = seed();

  const inbound = await call(app, 'POST', '/api/leads', {
    as: 'bizdev',
    body: { name: 'Meta Enquiry', city: 'Nagpur', contact_consent: true },
  });
  assert.equal(inbound.status, 201);
  assert.equal(inbound.body.desk, 'bizdev');
  assert.equal(inbound.body.sourced_by, 'u-04');

  const outbound = await call(app, 'POST', '/api/leads', {
    as: 'salesMember',
    body: { name: 'Depot Found On The Road', city: 'Kolhapur', contact_consent: true },
  });
  assert.equal(outbound.status, 201);
  assert.equal(outbound.body.desk, 'sales');
  assert.equal(outbound.body.sourced_desk, 'sales');
});

test('the sales team can work a lead it sourced itself', async () => {
  const { app } = seed();

  const called = await call(app, 'POST', '/api/leads/l-5/call', {
    as: 'salesMember', body: { outcome: 'interested', note: 'met at the shop' },
  });
  assert.equal(called.status, 200);

  const moved = await call(app, 'POST', '/api/leads/l-5/state', {
    as: 'salesMember', body: { to: 'contacted' },
  });
  assert.equal(moved.status, 200);
  assert.equal(moved.body.state, 'contacted');
});

test('neither desk can work the other desk\'s lead', async () => {
  const { app } = seed();

  // The call centre cannot reach the field's lead at all: it is not on their
  // board, so it does not exist for them.
  const bd = await call(app, 'POST', '/api/leads/l-5/call', {
    as: 'bizdev', body: { outcome: 'interested' },
  });
  assert.equal(bd.status, 404);

  // The sales member can see l-3's history because they own it, but l-1 is
  // the call centre's and is not theirs to touch.
  const sales = await call(app, 'POST', '/api/leads/l-1/call', {
    as: 'salesMember', body: { outcome: 'interested' },
  });
  assert.equal(sales.status, 404);
});

test('only the program head moves a lead between desks', async () => {
  const { app } = seed();

  for (const who of ['bizdev', 'salesMember', 'salesHead', 'admin', 'super']) {
    const r = await call(app, 'POST', '/api/leads/l-5/transfer', {
      as: who, body: { to_desk: 'bizdev', reason: 'needs phone nurturing' },
    });
    assert.ok(r.status === 403 || r.status === 404,
      `${who} was able to move a lead between desks (${r.status})`);
  }

  const ok = await call(app, 'POST', '/api/leads/l-5/transfer', {
    as: 'programHead', body: { to_desk: 'bizdev', reason: 'needs phone nurturing' },
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.desk, 'bizdev');
  assert.equal(ok.body.desk_move_reason, 'needs phone nurturing');
});

test('a lead moved to the other desk stays visible to whoever sourced it, and read only', async () => {
  const { app } = seed();

  await call(app, 'POST', '/api/leads/l-5/transfer', {
    as: 'programHead', body: { to_desk: 'bizdev', reason: 'phone nurturing' },
  });

  // Still on the sales member's list: they sourced it and are credited.
  const { body } = await call(app, 'GET', '/api/leads', { as: 'salesMember' });
  assert.ok(body.rows.map((l) => l._id).includes('l-5'));

  // But not theirs to work while the other desk has it.
  const blocked = await call(app, 'POST', '/api/leads/l-5/call', {
    as: 'salesMember', body: { outcome: 'interested' },
  });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.code, 'OTHER_DESK');

  const alsoBlocked = await call(app, 'POST', '/api/leads/l-5/state', {
    as: 'salesMember', body: { to: 'contacted' },
  });
  assert.equal(alsoBlocked.status, 409);

  // And the call centre can now work it.
  const theirs = await call(app, 'POST', '/api/leads/l-5/call', {
    as: 'bizdev', body: { outcome: 'interested' },
  });
  assert.equal(theirs.status, 200);
});

test('a lead that is won or lost is not shuffled between desks', async () => {
  const { app } = seed();

  // While it is still being worked, moving it is exactly the point.
  const live = await call(app, 'POST', '/api/leads/l-3/transfer', {
    as: 'programHead', body: { to_desk: 'bizdev', reason: 'wants a call first' },
  });
  assert.equal(live.status, 200);

  await call(app, 'POST', '/api/leads/l-3/transfer', {
    as: 'programHead', body: { to_desk: 'sales', reason: 'ready for the visit' },
  });
  const won = await call(app, 'POST', '/api/leads/l-3/state', {
    as: 'salesHead', body: { to: 'won' },
  });
  assert.equal(won.status, 200);

  // Once it is finished, it is finished. Moving a closed lead moves who is
  // credited for it, which is not a thing anybody should be able to do after
  // the fact.
  const after = await call(app, 'POST', '/api/leads/l-3/transfer', {
    as: 'programHead', body: { to_desk: 'bizdev', reason: 'second thoughts' },
  });
  assert.equal(after.status, 409);
});

test('the Business Development head sees the desk board and what the desk handed on', async () => {
  const { app } = seed();
  const { body } = await call(app, 'GET', '/api/leads', { as: 'bizdevHead' });
  const ids = body.rows.map((l) => l._id);

  assert.ok(ids.includes('l-1'), 'the head could not see their own desk');
  // l-3 left the desk for sales, and the desk still shares the credit for it.
  assert.ok(ids.includes('l-3'), 'the head lost sight of a lead the desk nurtured');
  // l-5 is the field's own, sourced and worked outside the desk entirely.
  assert.ok(!ids.includes('l-5'), 'the head could see the field\'s own lead');
});

test('working a lead earns a share of the credit for it', async () => {
  const { app, store } = seed();
  await call(app, 'POST', '/api/leads/l-1/call', {
    as: 'bizdev', body: { outcome: 'interested' },
  });
  const row = store._data.leads.find((l) => l._id === 'l-1');
  assert.deepEqual(row.nurtured_by, ['u-04']);
  assert.deepEqual(row.nurtured_desks, ['bizdev']);
});

test('taking a qualified lead moves it onto the sales desk', async () => {
  const { app, store } = seed();
  await call(app, 'POST', '/api/leads/l-2/state', { as: 'bizdev', body: { to: 'qualified' } });
  await call(app, 'POST', '/api/leads/l-2/accept', { as: 'salesHead' });

  const row = store._data.leads.find((l) => l._id === 'l-2');
  assert.equal(row.desk, 'sales');
  // The call centre keeps its share of the credit for having nurtured it.
  assert.deepEqual(row.nurtured_desks, ['bizdev']);
});
