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
    // The two partner accounts behind the two partner logins. Added
    // 07-12-2026 with the rates route: until then this suite had none, and
    // the partner price test asked only for a status code.
    partners: [
      { _id: 'p-coastal', ref: 'CP-0001', name: 'Coastal Dental Supplies',
        customer_type: 'distributor', supply_type_default: 'full',
        territory: 'West', state: 'live',
        created_at: new Date('2026-08-01'), created_by: 'u-18' },
      { _id: 'p-northline', ref: 'CP-0004', name: 'Northline Dental',
        customer_type: 'distributor', supply_type_default: 'full',
        territory: 'West', state: 'live',
        created_at: new Date('2026-08-01'), created_by: 'u-18' },
    ],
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
        supply_type: 'phased', box_level: 'custom', state: 'draft',
        in_force_from: new Date('2026-12-01'),
        rates: [], created_at: new Date('2026-11-25'), created_by: 'u-18' },
      // The three OEM box ways, live together. Gaurav's premium of
      // 06-12-2026 prices them differently, so each is its own list — and
      // these are here to prove that making one of them live leaves the
      // other two alone.
      { _id: 'pl-oem-plain', name: 'OEM plain full 2026-10', customer_type: 'oem',
        supply_type: 'full', box_level: 'plain', state: 'live',
        in_force_from: new Date('2026-10-01'),
        rates: [{ product: 'aligner', rate_paise: 77000 }],
        created_at: new Date('2026-09-20'), created_by: 'u-18' },
      { _id: 'pl-oem-printed', name: 'OEM printed full 2026-10', customer_type: 'oem',
        supply_type: 'full', box_level: 'printed', state: 'live',
        in_force_from: new Date('2026-10-01'),
        rates: [{ product: 'aligner', rate_paise: 80500 }],
        created_at: new Date('2026-09-20'), created_by: 'u-18' },
      { _id: 'pl-oem-printed-next', name: 'OEM printed full 2026-12', customer_type: 'oem',
        supply_type: 'full', box_level: 'printed', state: 'draft',
        in_force_from: new Date('2026-12-01'),
        rates: [{ product: 'aligner', rate_paise: 82000 }],
        created_at: new Date('2026-11-25'), created_by: 'u-18' },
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

test('a price list is drafted by Accounts and made live by Management', async () => {
  // Rewritten 07-12-2026. It used to be one move, made by Admin: a draft went
  // straight to live, which meant every rate every partner is charged could
  // be changed by one person who does not set prices. Gaurav, asked whether a
  // price list needs Management's word the way a discount does: "that has to
  // be there."
  const { app } = seed();

  // Nobody reaches live from draft any more, not even Management: the list
  // has to be sent up first, so that there is a moment where somebody said
  // "this is finished" and a record of who.
  const skip = await call(app, 'POST', '/api/price-lists/pl-draft/live', { as: 'management' });
  assert.equal(skip.status, 409, JSON.stringify(skip.body));

  const sent = await call(app, 'POST', '/api/price-lists/pl-draft/submit', { as: 'accounts' });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.equal(sent.body.state, 'submitted');

  // Accounts wrote it; Accounts cannot wave it through.
  const byAccounts = await call(app, 'POST', '/api/price-lists/pl-draft/live', { as: 'accounts' });
  assert.equal(byAccounts.status, 403);

  const byManagement = await call(app, 'POST', '/api/price-lists/pl-draft/live', { as: 'management' });
  assert.equal(byManagement.status, 200, JSON.stringify(byManagement.body));
  assert.equal(byManagement.body.state, 'live');
});

test('Management can send a price list back, and the reason is compulsory', async () => {
  const { app } = seed();
  await call(app, 'POST', '/api/price-lists/pl-draft/submit', { as: 'accounts' });

  const silent = await call(app, 'POST', '/api/price-lists/pl-draft/send-back', {
    as: 'management', body: {},
  });
  assert.equal(silent.status, 400, 'a decline with no sentence is not a decline');

  const back = await call(app, 'POST', '/api/price-lists/pl-draft/send-back', {
    as: 'management',
    body: { reason: 'the retainer rate is below what the lab charges us' },
  });
  assert.equal(back.status, 200, JSON.stringify(back.body));
  assert.equal(back.body.state, 'draft', 'back to Accounts to fix, not thrown away');
});

test('making a list live supersedes the one it replaces, in the same step', async () => {
  const { app, store } = seed();
  await call(app, 'POST', '/api/price-lists/pl-draft/submit', { as: 'accounts' });
  const { body } = await call(app, 'POST', '/api/price-lists/pl-draft/live', { as: 'management' });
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

test('making one OEM box way live leaves the other two alone', async () => {
  // The bug this was written against: the supersede step matched on customer
  // and supply type only, so publishing the printed list would have
  // superseded the plain and custom ones with it — two thirds of the OEM
  // book going dark, with nothing on any screen to say why, and every sale
  // to those partners refused with "there is no live price list".
  const { app, store } = seed();
  await call(app, 'POST', '/api/price-lists/pl-oem-printed-next/submit', { as: 'accounts' });
  const { status, body } = await call(app, 'POST', '/api/price-lists/pl-oem-printed-next/live', { as: 'management' });
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.superseded, 1, 'only the printed list it replaces');

  const byId = (id) => store._data.price_lists.find((p) => p._id === id);
  assert.equal(byId('pl-oem-printed').state, 'superseded');
  assert.equal(byId('pl-oem-plain').state, 'live', 'the plain box still has a price');
  assert.equal(byId('pl-live').state, 'live', 'and so does the distributor book');
});

test('an OEM price list has to name its box way, and a distributor one must not', async () => {
  const { app } = seed();
  const rates = [{ product: 'aligner', rupees: 805 }];

  const vague = await call(app, 'POST', '/api/price-lists', {
    as: 'accounts',
    body: {
      name: 'OEM full 2027', customer_type: 'oem', supply_type: 'full',
      in_force_from: '2027-01-01', rates,
    },
  });
  assert.equal(vague.status, 400);
  assert.match(vague.body.error, /plain, printed or custom/);

  const wrong = await call(app, 'POST', '/api/price-lists', {
    as: 'accounts',
    body: {
      name: 'Distributor full 2027', customer_type: 'distributor', supply_type: 'full',
      box_level: 'plain', in_force_from: '2027-01-01', rates,
    },
  });
  assert.equal(wrong.status, 400);
  assert.match(wrong.body.error, /our own box/);

  const ok = await call(app, 'POST', '/api/price-lists', {
    as: 'accounts',
    body: {
      name: 'OEM printed full 2027', customer_type: 'oem', supply_type: 'full',
      box_level: 'printed', in_force_from: '2027-01-01', rates,
    },
  });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.box_level, 'printed');
});

test('an empty price list cannot even be sent up', async () => {
  // The guard moved forward with the approval step, and that is the right
  // place for it: a list that cannot go live should not reach Management's
  // queue at all. Asking somebody to approve something the portal will then
  // refuse is how an approval queue stops being read.
  const { app } = seed();
  const sent = await call(app, 'POST', '/api/price-lists/pl-empty/submit', { as: 'accounts' });
  assert.equal(sent.status, 409);
  assert.match(sent.body.error, /no rates/);

  const live = await call(app, 'POST', '/api/price-lists/pl-empty/live', { as: 'management' });
  assert.equal(live.status, 409);
});

test('rupees typed by a person become paise once, at the edge', async () => {
  const { app, store } = seed();
  const { status, body } = await call(app, 'POST', '/api/price-lists', {
    as: 'accounts',
    body: {
      name: 'Channel partner full 2027-01', customer_type: 'distributor',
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

test('a partner reads its own rates, from its own account', async () => {
  // This test asked only for a 200 from `/api/price-lists` until 07-12-2026,
  // and got one for months while the screen behind it was empty every single
  // time: a partner's scope fragment asks for `partner_id`, and a price list
  // has never carried one. A test that cannot tell an empty answer from a
  // right one is the reason nobody noticed.
  const { app } = seed();
  const mine = await call(app, 'GET', '/api/partners/CP-0001/rates', { as: 'partnerA' });
  assert.equal(mine.status, 200);
  assert.ok(mine.body.rates?.length, 'a partner is shown no rates at all');
  const aligner = mine.body.rates.find((x) => x.product === 'aligner');
  assert.ok(aligner?.priced, 'the aligner rate is not priced for this account');
  assert.ok(aligner.rate_paise > 0, 'the aligner rate came back as nothing');
});

test('a partner cannot read another account\'s rates', async () => {
  const { app } = seed();
  const theirs = await call(app, 'GET', '/api/partners/CP-0004/rates', { as: 'partnerA' });
  // Out of scope is 404 in this portal, never 403.
  assert.equal(theirs.status, 404);
});

test('the price list collection itself is not a partner\'s to browse', async () => {
  // One list serves every partner of the same shape, so browsing the
  // collection would show a partner what other kinds of partner are charged.
  const { app } = seed();
  const r = await call(app, 'GET', '/api/price-lists', { as: 'partnerA' });
  assert.ok([403, 404].includes(r.status), `partner got ${r.status} browsing price lists`);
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
    body: { name: 'Warm Lead', city: 'Pune', contact_consent: true, consent_method: 'phone' },
  });
  assert.equal(yes.status, 201);
  assert.equal(yes.body.state, 'new');
});

// --- what a lead records -------------------------------------------------
// Decided 03-12-2026. The ad form knows more than a name and a city, and all
// of it is worth keeping: the click ids are what let a partner who signed be
// reported back to the platform that found them.

test('a lead keeps what the campaign knew about it', async () => {
  const { app, store } = seed();
  const r = await call(app, 'POST', '/api/leads', {
    as: 'bizdev',
    body: {
      name: 'Pin Dental', city: 'Surat', pin_code: '395003',
      email: 'OWNER@Example.COM ',
      source: 'meta_paid', campaign_tag: 'b2b-dec',
      utm: { source: 'facebook', medium: 'paid_social', campaign: 'distributor-dec' },
      gclid: 'Cj0KCQiA', fbclid: 'IwAR2x',
      contact_consent: true, consent_method: 'web_form', consent_version: 'v2',
    },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));

  const row = store._data.leads.find((l) => l._id === r.body._id);
  assert.equal(row.pin_code, '395003');
  assert.equal(row.email, 'owner@example.com', 'the email was not tidied to one form');
  assert.equal(row.utm.campaign, 'distributor-dec');
  assert.equal(row.gclid, 'Cj0KCQiA');
  assert.equal(row.fbclid, 'IwAR2x');
  assert.equal(row.consent_method, 'web_form');
  assert.equal(row.consent_version, 'v2');
  assert.ok(row.consent_at, 'consent was recorded with no time on it');
});

test('consent needs to say how it was given, and the time is not the caller\'s to set', async () => {
  const { app, store } = seed();

  const tickOnly = await call(app, 'POST', '/api/leads', {
    as: 'bizdev',
    body: { name: 'Tick Only', contact_consent: true },
  });
  assert.equal(tickOnly.status, 400);
  assert.match(tickOnly.body.error, /how consent was given/i);

  // A consent timestamp somebody else can set is not a consent timestamp.
  const before = Date.now();
  const r = await call(app, 'POST', '/api/leads', {
    as: 'bizdev',
    body: {
      name: 'Backdated', contact_consent: true, consent_method: 'phone',
      consent_at: new Date('2020-01-01'),
    },
  });
  assert.equal(r.status, 201);
  const row = store._data.leads.find((l) => l._id === r.body._id);
  assert.ok(new Date(row.consent_at).getTime() >= before,
    'the lead kept a consent time the caller supplied');
});

test('a pin code that is not a pin code is refused', async () => {
  const { app } = seed();
  for (const bad of ['1234', '0123456', 'abcdef', '012345']) {
    const r = await call(app, 'POST', '/api/leads', {
      as: 'bizdev',
      body: { name: `Bad Pin ${bad}`, pin_code: bad, contact_consent: true, consent_method: 'phone' },
    });
    assert.equal(r.status, 400, `${bad} was accepted as a pin code`);
  }
});

test('the source is one of the list, and "other" has to say what it was', async () => {
  const { app } = seed();

  const invented = await call(app, 'POST', '/api/leads', {
    as: 'bizdev',
    body: { name: 'Freehand', source: 'facebook ad', contact_consent: true, consent_method: 'phone' },
  });
  assert.equal(invented.status, 400, 'a free-text source was accepted');

  const bare = await call(app, 'POST', '/api/leads', {
    as: 'bizdev',
    body: { name: 'Bare Other', source: 'other', contact_consent: true, consent_method: 'phone' },
  });
  assert.equal(bare.status, 400);
  assert.match(bare.body.error, /where this one came from/i);

  const said = await call(app, 'POST', '/api/leads', {
    as: 'bizdev',
    body: {
      name: 'Said Other', source: 'other', source_note: 'IDA conference stall',
      contact_consent: true, consent_method: 'phone',
    },
  });
  assert.equal(said.status, 201);
  assert.equal(said.body.source_note, 'IDA conference stall');
});

test('the call fills in what the form could not ask for', async () => {
  const { app, store } = seed();
  const r = await call(app, 'POST', '/api/leads/l-2', {
    as: 'bizdev',
    body: {
      firm_name: 'Bright Dental Supplies LLP', state_name: 'Gujarat',
      business_type: 'distributor', visit_needed: true, email: 'office@example.com',
    },
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));

  const row = store._data.leads.find((l) => l._id === 'l-2');
  assert.equal(row.firm_name, 'Bright Dental Supplies LLP');
  assert.equal(row.business_type, 'distributor');
  assert.equal(row.visit_needed, true);

  // Consent is recorded once and is not edited afterwards.
  const consent = await call(app, 'POST', '/api/leads/l-2', {
    as: 'bizdev', body: { contact_consent: false },
  });
  assert.equal(consent.status, 400, 'consent was editable after the fact');
});

test('the other desk cannot edit a lead it can only see', async () => {
  const { app } = seed();
  // l-3 went to sales, and the Business Development head still sees it
  // because the desk nurtured it and shares the credit. Seeing is not
  // working: the edit is refused by the desk rule, not by scope.
  const r = await call(app, 'POST', '/api/leads/l-3', {
    as: 'bizdevHead', body: { firm_name: 'Not Mine To Touch' },
  });
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'OTHER_DESK');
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

/**
 * The road where the distributor needs a visit. Decided 03-12-2026: the
 * decision to send one is the program head's, so sales can no longer reach
 * across and take an inbound lead by accepting it.
 */
test('a qualified lead reaches sales only through the program head', async () => {
  const { app } = seed();
  const q = await call(app, 'POST', '/api/leads/l-2/state', { as: 'bizdev', body: { to: 'qualified' } });
  assert.equal(q.status, 200);

  // Sales cannot pull it across itself.
  const early = await call(app, 'POST', '/api/leads/l-2/accept', { as: 'salesHead' });
  assert.equal(early.status, 409);
  assert.equal(early.body.code, 'OTHER_DESK');
  assert.match(early.body.error, /Sales Program Head/);

  const moved = await call(app, 'POST', '/api/leads/l-2/transfer', {
    as: 'programHead', body: { to_desk: 'sales', reason: 'wants a visit before signing' },
  });
  assert.equal(moved.status, 200);

  // Now the ordinary sales road: taken by name, then moved.
  const accept = await call(app, 'POST', '/api/leads/l-2/accept', { as: 'salesHead' });
  assert.equal(accept.status, 200);

  const handed = await call(app, 'POST', '/api/leads/l-2/state', {
    as: 'salesHead', body: { to: 'with_sales' },
  });
  assert.equal(handed.status, 200);
  assert.equal(handed.body.state, 'with_sales');
});

/**
 * The road where no visit is needed. The caller finishes it themselves and
 * opens the account; nobody on the sales desk is involved at all.
 */
test('Business Development closes a lead itself and raises the account', async () => {
  const { app, store } = seed();
  await call(app, 'POST', '/api/leads/l-2/state', { as: 'bizdev', body: { to: 'qualified' } });

  const won = await call(app, 'POST', '/api/leads/l-2/state', { as: 'bizdev', body: { to: 'won' } });
  assert.equal(won.status, 200);
  assert.equal(won.body.state, 'won');

  // And it is still on their screen afterwards, which is the one moment
  // they have a reason to look at it.
  const mine = await call(app, 'GET', '/api/leads', { as: 'bizdev' });
  assert.ok(mine.body.rows.map((l) => l._id).includes('l-2'));

  const account = await call(app, 'POST', '/api/partners', {
    as: 'bizdev',
    body: {
      name: 'Bright Dental', engagements: [{ kind: 'distributor' }], territory: 'west',
      city: 'Surat', from_lead: 'l-2',
    },
  });
  assert.equal(account.status, 201);
  assert.equal(account.body.state, 'in_onboarding');
  // The credit from the lead travels onto the account.
  assert.equal(account.body.sourced_desk, 'bizdev');

  // What they may not do is finish it.
  const live = await call(app, 'POST', `/api/partners/${account.body.ref}/state`, {
    as: 'bizdev', body: { to: 'live' },
  });
  assert.ok([403, 409].includes(live.status), `a caller made an account live (${live.status})`);
  const row = store._data.partners.find((p) => p.ref === account.body.ref);
  assert.equal(row.state, 'in_onboarding');
});

test('a lead a caller never rang cannot be won', async () => {
  const { app } = seed();
  // l-4 is contacted with no call outcomes on it at all.
  await call(app, 'POST', '/api/leads/l-4/state', { as: 'bizdev', body: { to: 'qualified' } });
  const won = await call(app, 'POST', '/api/leads/l-4/state', { as: 'bizdev', body: { to: 'won' } });
  assert.equal(won.status, 409);
});

test('a caller still sees the lead they sourced after it crosses to sales', async () => {
  // The other half of Gaurav's 07-12-2026 decision, through a real request.
  // l-3 is with sales; whether the caller sees it now turns on whether they
  // brought it in or were given it, not on which desk is working it.
  const { app, store } = seed();
  const withSales = store._data.leads.find((l) => l._id === 'l-3');
  assert.equal(withSales.desk, 'sales', 'l-3 is no longer the lead this test needs');
  withSales.sourced_by = 'u-04';          // the call centre brought it in

  const { body } = await call(app, 'GET', '/api/leads', { as: 'bizdev' });
  const ids = body.rows.map((l) => l._id);
  assert.ok(ids.includes('l-1'));
  assert.ok(ids.includes('l-2'));
  assert.ok(ids.includes('l-3'),
    'the caller lost sight of a lead they sourced the moment it crossed');

  // And a lead on the other desk that this caller had nothing to do with is
  // still none of their business — the rule is about credit, not about
  // opening the field's whole book.
  const theirs = store._data.leads.find((l) => l._id === 'l-5');
  if (theirs) {
    assert.ok(!ids.includes('l-5'),
      'the call centre can see a sales lead it never touched');
  }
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

test('a head\'s book is their members\' books, counted and not copied', async () => {
  const { app } = seed();

  // Asked for on 04-12-2026: a head's figures have to come from the records
  // their people hold, not from a second list kept beside them. That is
  // already how it works, and this is the test that says so — a head reads
  // by territory, a member by ownership, and the one is built out of the
  // other with nothing in between to drift.
  const head = await call(app, 'GET', '/api/leads', { as: 'salesHead' });
  const member = await call(app, 'GET', '/api/leads', { as: 'salesMember' });
  assert.equal(head.status, 200);

  const his = new Set(head.body.rows.map((l) => l._id));
  for (const lead of member.body.rows) {
    assert.ok(his.has(lead._id),
      `the member holds ${lead._id} and the head cannot see it`);
  }
  assert.ok(head.body.rows.length >= member.body.rows.length);

  // And the head's reach is the territories on the records themselves. A
  // lead outside them is not theirs to read, however it is owned — which is
  // the half that stops "derive it from the members" turning into "show the
  // head everything".
  const outside = await call(app, 'POST', '/api/leads', {
    as: 'bizdev',
    body: {
      name: 'Far Dental', city: 'Guwahati', territory: 'east',
      phone: '+91 90000 44444', pin_code: '781001', source: 'website',
      contact_consent: true, consent_method: 'web_form',
    },
  });
  assert.equal(outside.status, 201, JSON.stringify(outside.body));

  const far = String(outside.body._id);
  assert.ok(far && far !== 'undefined', 'the new lead came back without an id');
  assert.equal(outside.body.territory, 'east');

  const after = await call(app, 'GET', '/api/leads', { as: 'salesHead' });
  assert.ok(!after.body.rows.some((l) => String(l._id) === far),
    'a head read a lead outside every territory they hold');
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
    body: { name: 'Meta Enquiry', city: 'Nagpur', contact_consent: true, consent_method: 'web_form' },
  });
  assert.equal(inbound.status, 201);
  assert.equal(inbound.body.desk, 'bizdev');
  assert.equal(inbound.body.sourced_by, 'u-04');

  const outbound = await call(app, 'POST', '/api/leads', {
    as: 'salesMember',
    body: { name: 'Depot Found On The Road', city: 'Kolhapur', contact_consent: true, consent_method: 'in_person' },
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

test('taking a lead already on the sales desk puts the taker\'s name on it', async () => {
  const { app, store } = seed();
  await call(app, 'POST', '/api/leads/l-2/state', { as: 'bizdev', body: { to: 'qualified' } });
  await call(app, 'POST', '/api/leads/l-2/transfer', {
    as: 'programHead', body: { to_desk: 'sales', reason: 'needs a visit' },
  });
  const accept = await call(app, 'POST', '/api/leads/l-2/accept', { as: 'salesHead' });
  assert.equal(accept.status, 200);

  const row = store._data.leads.find((l) => l._id === 'l-2');
  assert.equal(row.desk, 'sales');
  assert.equal(row.accepted_by, 'u-05');
  assert.equal(row.owner_id, 'u-05');
  // The call centre keeps its share of the credit for having nurtured it.
  assert.deepEqual(row.nurtured_desks, ['bizdev']);
});

// --- handing a lead to somebody by name ------------------------------------

test('the head hands a lead to a caller, and the caller cannot hand it on', async () => {
  const { app, store } = seed();

  const given = await call(app, 'POST', '/api/leads/l-1/assign', {
    as: 'bizdevHead', body: { owner_id: 'u-04' },
  });
  assert.equal(given.status, 200);
  const row = store._data.leads.find((l) => l._id === 'l-1');
  assert.equal(row.owner_id, 'u-04');
  assert.equal(row.assigned_by, 'u-21');
  assert.ok(row.assigned_at, 'nothing recorded when it was given');

  // A caller may not push their own lead sideways onto somebody else.
  const sideways = await call(app, 'POST', '/api/leads/l-1/assign', {
    as: 'bizdev', body: { owner_id: 'u-21' },
  });
  assert.equal(sideways.status, 403);
  assert.equal(sideways.body.code, 'NOT_YOURS_TO_ASSIGN');
});

test('the program head hands leads on either desk', async () => {
  const { app } = seed();
  assert.equal((await call(app, 'POST', '/api/leads/l-1/assign', {
    as: 'programHead', body: { owner_id: 'u-04' },
  })).status, 200);
  assert.equal((await call(app, 'POST', '/api/leads/l-3/assign', {
    as: 'programHead', body: { owner_id: 'u-06' },
  })).status, 200);
});

test('a lead is never handed to somebody on the other desk', async () => {
  const { app } = seed();
  // u-06 is on the sales desk; l-1 is on Business Development's.
  const wrong = await call(app, 'POST', '/api/leads/l-1/assign', {
    as: 'bizdevHead', body: { owner_id: 'u-06' },
  });
  assert.equal(wrong.status, 409);
  assert.equal(wrong.body.code, 'OTHER_DESK');
});

test('the desk roster is for whoever may hand work out, and nobody else', async () => {
  const { app } = seed();
  const head = await call(app, 'GET', '/api/leads/desk-members?desk=bizdev', { as: 'bizdevHead' });
  assert.equal(head.status, 200);
  const roles = head.body.members.map((m) => m.role);
  assert.ok(roles.every((r) => ['bizdev', 'bizdev_head'].includes(r)),
    'somebody off the desk was offered as an owner');

  const caller = await call(app, 'GET', '/api/leads/desk-members?desk=bizdev', { as: 'bizdev' });
  assert.equal(caller.status, 403);
});

// --- offers ----------------------------------------------------------------
//
// Gaurav, 06-12-2026: "if there are clear offers going on, on our portal...
// then that discount can be automatically added", and "running offers can be
// configured by marketing team". There is no marketing login, so drafting is
// open to the sales area and publishing is the program head's — the same
// authority that negotiates bulk discounts.

const OFFER = {
  name: 'December push',
  kind: 'percent',
  percent: 10,
  runs_from: '2026-12-01',
  runs_to: '2026-12-31',
};

test('a sales member may draft an offer and only Marketing may run one', async () => {
  // Rewritten 07-12-2026. Running an offer was the program head's for a day,
  // because there was no Marketing login to give it to. Gaurav, asked which
  // it should be: "Marketing has its own login." So there is one, and this
  // move is theirs.
  const { app } = seed();
  const made = await call(app, 'POST', '/api/offers', { as: 'salesMember', body: OFFER });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.match(made.body.ref, /^OF-2026-\d{3}$/);
  assert.equal(made.body.state, 'draft');

  // Sending it up is Marketing's, and theirs alone.
  for (const who of ['salesMember', 'salesHead', 'programHead', 'accounts']) {
    const no = await call(app, 'POST', `/api/offers/${made.body.ref}/state`, {
      as: who, body: { to: 'submitted' },
    });
    assert.ok(no.status === 403 || no.status === 404, `${who} got ${no.status}`);
  }

  const sent = await call(app, 'POST', `/api/offers/${made.body.ref}/state`, {
    as: 'marketing', body: { to: 'submitted' },
  });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.equal(sent.body.state, 'submitted');

  // And letting it out is Management's, since 07-12-2026 — not Marketing's
  // own, because an offer is a discount given to everybody at once. Marketing
  // approving their own offer would make the step a formality.
  const byMarketing = await call(app, 'POST', `/api/offers/${made.body.ref}/state`, {
    as: 'marketing', body: { to: 'live' },
  });
  assert.equal(byMarketing.status, 403, JSON.stringify(byMarketing.body));

  const byManagement = await call(app, 'POST', `/api/offers/${made.body.ref}/state`, {
    as: 'management', body: { to: 'live' },
  });
  assert.equal(byManagement.status, 200, JSON.stringify(byManagement.body));
  assert.equal(byManagement.body.state, 'live');
});

test('the program head can still stop a running offer', async () => {
  // She owns the commercial side and should not have to find somebody to
  // turn a running discount off.
  const { app } = seed();
  const made = await call(app, 'POST', '/api/offers', { as: 'marketing', body: OFFER });
  await call(app, 'POST', `/api/offers/${made.body.ref}/state`, {
    as: 'marketing', body: { to: 'submitted' },
  });
  await call(app, 'POST', `/api/offers/${made.body.ref}/state`, {
    as: 'management', body: { to: 'live' },
  });
  const r = await call(app, 'POST', `/api/offers/${made.body.ref}/state`, {
    as: 'programHead',
    body: { to: 'ended', reason: 'the margin on this cannot hold another week' },
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.state, 'ended');
});

test('Marketing has its two screens, and the territories beside them are refused', async () => {
  // The sales area holds three modules. Marketing holds Write on the area
  // for the offers it runs and the lead sources it connects, and is refused
  // the third — the targets — by name: off the menu *and* off the routes,
  // because a hidden screen whose routes still answer is not hidden.
  const { app } = seed();
  const me = await call(app, 'GET', '/api/me', { as: 'marketing' });
  assert.equal(me.status, 200);
  const keys = (me.body.menu ?? []).map((m) => m.key).sort();
  assert.deepEqual(keys, ['M28', 'M29'], `Marketing's menu is ${keys.join(', ')}`);

  const offers = await call(app, 'GET', '/api/offers', { as: 'marketing' });
  assert.equal(offers.status, 200);

  const territories = await call(app, 'GET', '/api/territories', { as: 'marketing' });
  assert.equal(territories.status, 404, 'the targets are the program head\'s');
});

test('Marketing is nowhere near the money or the access area', async () => {
  const { app } = seed();
  for (const path of ['/api/invoices', '/api/price-lists', '/api/users', '/api/partners', '/api/leads']) {
    const r = await call(app, 'GET', path, { as: 'marketing' });
    assert.ok(r.status === 403 || r.status === 404, `${path} answered ${r.status}`);
  }
});

test('an offer with no end date is refused while somebody is still looking at the form', async () => {
  const { app } = seed();
  const r = await call(app, 'POST', '/api/offers', {
    as: 'programHead', body: { ...OFFER, runs_to: null },
  });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /needs a date it ends/);
});

test('rupees typed for an amount offer become paise once', async () => {
  const { app } = seed();
  const r = await call(app, 'POST', '/api/offers', {
    as: 'programHead',
    body: {
      ...OFFER, kind: 'per_unit', percent: null, off_rupees: 35,
    },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.off_paise, 3500);
  assert.equal(r.body.percent, null, 'and a percentage is not left lying beside it');
});

test('ending an offer early needs a reason', async () => {
  const { app } = seed();
  const made = await call(app, 'POST', '/api/offers', { as: 'marketing', body: OFFER });
  await call(app, 'POST', `/api/offers/${made.body.ref}/state`, {
    as: 'marketing', body: { to: 'live' },
  });

  const thin = await call(app, 'POST', `/api/offers/${made.body.ref}/state`, {
    as: 'marketing', body: { to: 'ended' },
  });
  assert.equal(thin.status, 409);

  const full = await call(app, 'POST', `/api/offers/${made.body.ref}/state`, {
    as: 'marketing', body: { to: 'ended', reason: 'the stock it was clearing has gone' },
  });
  assert.equal(full.status, 200);
  assert.equal(full.body.state, 'ended');
  assert.match(full.body.ended_reason, /stock it was clearing/);
});

// The caller hears the distributor ask for a visit; the decision is the
// programme head's, out of `qualified`. The signal only works if it reaches
// her list without her opening every lead, so the field has to survive the
// list route, not only the record.
test('a visit asked for on the call reaches the programme head on her list', async () => {
  const { app } = seed();
  const said = await call(app, 'POST', '/api/leads/l-2', {
    as: 'bizdev', body: { visit_needed: true },
  });
  assert.equal(said.status, 200, JSON.stringify(said.body));

  const hers = await call(app, 'GET', '/api/leads', { as: 'programHead' });
  assert.equal(hers.status, 200);
  const seen = hers.body.rows.find((l) => l._id === 'l-2');
  assert.ok(seen, 'the programme head cannot see the lead at all');
  assert.equal(seen.visit_needed, true, 'the visit signal is dropped on the way to her list');
});
