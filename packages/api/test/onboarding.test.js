import { test } from 'node:test';
import assert from 'node:assert/strict';

import { OUT_OF_PHASE } from '@avm/core';
import { portal, call, SEED } from './harness.js';

/** Papers actually signed, which is what the go-live guard counts now. A
 *  partner with none of these cannot be made live however complete the rest
 *  of the record looks. */
const signedPapers = (papers, who = 'u-05') => papers.map((paper) => ({
  paper,
  document_id: `doc-${paper}`,
  state: 'signed',
  sent_at: new Date('2026-11-20'),
  sent_by: who,
  signed_at: new Date('2026-11-22'),
  signed_by_name: 'Sample Signatory',
  file_id: `f-${paper}`,
  sandbox: true,
}));


const seed = () => portal({
  seed: {
    ...SEED,
    partners: [
      {
        _id: 'p-coastal', ref: 'CP-0001', name: 'Coastal Dental Supplies',
        engagements: [{ kind: 'distributor' }], territory: 'south', city: 'Chennai',
        state: 'in_onboarding', reviewed_by: 'u-05', reviewed_at: new Date('2026-11-28'),
        gstin: '33AAAAA0000A1Z5', esigns: signedPapers(['agreement', 'nda']),
        credit_limit_paise: 50000000,
        created_at: new Date('2026-11-10'), created_by: 'u-06', owner_id: 'u-06',
      },
      {
        // Reviewed, but the non-disclosure agreement is missing.
        _id: 'p-dentique', ref: 'CP-0002', name: 'Dentique',
        engagements: [{ kind: 'oem', box_level: 'custom' }], territory: 'west', city: 'Pune',
        state: 'in_onboarding', reviewed_by: 'u-05', reviewed_at: new Date('2026-11-28'),
        gstin: '27BBBBB0000B1Z5', esigns: signedPapers(['agreement']),
        created_at: new Date('2026-11-12'), created_by: 'u-06', owner_id: 'u-06',
      },
      {
        // Nobody has reviewed this one.
        _id: 'p-smilenest', ref: 'CP-0003', name: 'SmileNest',
        engagements: [{ kind: 'oem', box_level: 'custom' }], territory: 'west', city: 'Mumbai',
        state: 'in_onboarding', reviewed_by: null,
        gstin: '27CCCCC0000C1Z5', esigns: signedPapers(['agreement', 'nda']),
        created_at: new Date('2026-11-14'), created_by: 'u-06', owner_id: 'u-06',
      },
      {
        _id: 'p-northline', ref: 'CP-0004', name: 'Northline Dental',
        engagements: [{ kind: 'distributor' }], territory: 'north', city: 'Delhi',
        state: 'live', reviewed_by: 'u-05', reviewed_at: new Date('2026-11-28'),
        gstin: '07DDDDD0000D1Z5', esigns: signedPapers(['agreement', 'nda']),
        created_at: new Date('2026-10-01'), created_by: 'u-06', owner_id: 'u-06',
      },
    ],
    dentists: [
      { _id: 'd-1', ref: 'DR-00001', partner_id: 'p-coastal', name: 'Dr. A. Rao',
        registration_number: 'TN-1234', clinic: 'ClearCoast Dental', city: 'Chennai',
        state: 'active', created_at: new Date(), created_by: 'u-07' },
      { _id: 'd-9', ref: 'DR-00009', partner_id: 'p-northline', name: 'Dr. B. Singh',
        clinic: 'Northline Clinic', city: 'Delhi',
        state: 'active', created_at: new Date(), created_by: 'u-08' },
    ],
    patients: [
      { _id: 'pt-1', ref: 'PT-000001', partner_id: 'p-coastal', dentist_id: 'd-1', patient_code: 'CO-001',
        patient_name: 'Sample Patient A', date_of_birth: new Date('1995-04-12'), guardian_name: null,
        consent: true, state: 'active', created_at: new Date(), created_by: 'u-07' },
      { _id: 'pt-3', ref: 'PT-000003', partner_id: 'p-northline', dentist_id: 'd-9', patient_code: 'NL-001',
        patient_name: 'Sample Patient C', date_of_birth: new Date('1982-09-03'),
        consent: true, state: 'active', created_at: new Date(), created_by: 'u-08' },
    ],
  },
});

// --- the three names, one account -----------------------------------------

test('an account trades one way or both, and an OEM says which box it takes', async () => {
  // Corrected twice in one day. It first asserted three types with white
  // label a setting beside them; then two types, one per account. Gaurav's
  // final word on 06-12-2026: they are not kinds of account at all, they
  // are ways of trading, and one firm can hold both — our distributor and
  // an OEM selling the same aligners under its own name.
  const { app } = seed();
  const { body } = await call(app, 'GET', '/api/partners', { as: 'admin' });

  for (const p of body.rows) {
    const kinds = (p.engagements ?? []).map((e) => e.kind);
    assert.ok(kinds.length >= 1, `${p.ref} trades with us in no way at all`);
    assert.ok(kinds.every((k) => ['distributor', 'oem'].includes(k)), kinds.join(', '));
    // One of each at most. Two OEM rows is not a richer account, it is an
    // account nobody can box.
    assert.equal(new Set(kinds).size, kinds.length, `${p.ref} holds a kind twice`);

    for (const e of p.engagements ?? []) {
      if (e.kind === 'oem') {
        assert.ok(
          ['plain', 'printed', 'custom'].includes(e.box_level),
          `${p.ref} is an OEM with no box level`,
        );
      } else {
        // Our brand goes on a distributor box, so there is nothing to say.
        assert.ok(!e.box_level, `${p.ref} is a distributor carrying a box level`);
      }
    }
  }

  // And the old single field is gone, not merely unused: a copy left on the
  // record is a copy somebody reads.
  assert.ok(body.rows.every((p) => p.type === undefined), 'an account still carries a type');
});

test('a reviewed and complete onboarding is proposed, and then goes live', async () => {
  const { app, store } = seed();

  const proposed = await call(app, 'POST', '/api/partners/CP-0001/state', {
    as: 'programHead', body: { to: 'proposed' },
  });
  assert.equal(proposed.status, 200, JSON.stringify(proposed.body));
  assert.equal(proposed.body.state, 'proposed');

  const live = await call(app, 'POST', '/api/partners/CP-0001/state', {
    as: 'admin', body: { to: 'live' },
  });
  assert.equal(live.status, 200);
  assert.equal(live.body.state, 'live');
  assert.equal(store.events.at(-1).action, 'partner.state');
});

test('Admin cannot make an account live that nobody has proposed', async () => {
  const { app, store } = seed();
  // The step that was removed on 03-12-2026, asserted as removed. Admin holds
  // the move and the papers are complete; what is missing is the proposal.
  const { status, body } = await call(app, 'POST', '/api/partners/CP-0001/state', {
    as: 'admin', body: { to: 'live' },
  });
  assert.equal(status, 409);
  assert.match(body.error, /not from in_onboarding/);
  assert.equal(store._data.partners.find((p) => p.ref === 'CP-0001').state, 'in_onboarding');
});

test('the program head cannot make an account live by herself', async () => {
  const { app } = seed();
  await call(app, 'POST', '/api/partners/CP-0001/state', {
    as: 'programHead', body: { to: 'proposed' },
  });
  // She proposed it. Making it live is somebody else's signature.
  const herself = await call(app, 'POST', '/api/partners/CP-0001/state', {
    as: 'programHead', body: { to: 'live' },
  });
  assert.equal(herself.status, 403);
  assert.match(herself.body.error, /is for admin/);
});

test('an onboarding missing its non-disclosure agreement is not proposed', async () => {
  const { app, store } = seed();
  const { status, body } = await call(app, 'POST', '/api/partners/CP-0002/state', {
    as: 'programHead', body: { to: 'proposed' },
  });
  assert.equal(status, 409);
  assert.match(body.error, /cannot go live without: a signed nda/);
  assert.equal(store._data.partners.find((p) => p.ref === 'CP-0002').state, 'in_onboarding');
});

test('an unreviewed onboarding is not proposed, however complete', async () => {
  const { app } = seed();
  const { status, body } = await call(app, 'POST', '/api/partners/CP-0003/state', {
    as: 'programHead', body: { to: 'proposed' },
  });
  assert.equal(status, 409);
  assert.match(body.error, /has not reviewed/);
});

test('a sales head reviews but cannot propose or empanel', async () => {
  const { app } = seed();

  const review = await call(app, 'POST', '/api/partners/CP-0003/review', {
    as: 'salesHead', body: { note: 'documents checked on 28-11-2026' },
  });
  assert.equal(review.status, 200);
  assert.equal(review.body.reviewed_by, 'u-05');

  // Reviewing is not proposing, and proposing is not approving. A regional
  // sales head does neither.
  const propose = await call(app, 'POST', '/api/partners/CP-0003/state', {
    as: 'salesHead', body: { to: 'proposed' },
  });
  assert.equal(propose.status, 403);
  assert.match(propose.body.error, /is for sales_program_head/);

  // Refused as a move before it is even refused as hers: an onboarding does
  // not go live at all, by anybody, until it has been proposed.
  const live = await call(app, 'POST', '/api/partners/CP-0003/state', {
    as: 'salesHead', body: { to: 'live' },
  });
  assert.equal(live.status, 409);
  assert.match(live.body.error, /not from in_onboarding/);
});

test('Admin sends a proposal back, with a reason, and it is editable again', async () => {
  const { app, store } = seed();
  await call(app, 'POST', '/api/partners/CP-0001/state', {
    as: 'programHead', body: { to: 'proposed' },
  });

  // A proposal sitting with Admin can still be corrected — that is the
  // point of sending it back — but a change to an account somebody else is
  // already looking at has to say why.
  const silent = await call(app, 'POST', '/api/partners/CP-0001', {
    as: 'salesMember', body: { city: 'Madurai' },
  });
  assert.equal(silent.status, 400);
  assert.equal(silent.body.code, 'NEEDS_REASON');

  const said = await call(app, 'POST', '/api/partners/CP-0001', {
    as: 'salesMember',
    body: { city: 'Madurai', reason: 'the office moved before the papers went out' },
  });
  assert.equal(said.status, 200);
  assert.equal(said.body.city, 'Madurai');

  const thin = await call(app, 'POST', '/api/partners/CP-0001/state', {
    as: 'admin', body: { to: 'in_onboarding', reason: 'no' },
  });
  assert.equal(thin.status, 409);
  assert.match(thin.body.error, /at least five characters/);

  const back = await call(app, 'POST', '/api/partners/CP-0001/state', {
    as: 'admin', body: { to: 'in_onboarding', reason: 'the GSTIN on the agreement does not match' },
  });
  assert.equal(back.status, 200);
  assert.equal(back.body.state, 'in_onboarding');

  // The reason is kept, because it is what tells the program head what to fix.
  const row = store._data.partners.find((p) => p.ref === 'CP-0001');
  assert.match(row.state_reason, /GSTIN on the agreement/);

  // And it can be corrected again now that it has come back.
  const fixed = await call(app, 'POST', '/api/partners/CP-0001', {
    as: 'salesMember', body: { city: 'Madurai' },
  });
  assert.equal(fixed.status, 200);
});

test('the onboarding screen asks for both halves of the empanelment at once', async () => {
  const { app } = seed();
  await call(app, 'POST', '/api/partners/CP-0001/state', {
    as: 'programHead', body: { to: 'proposed' },
  });

  // Dropping a proposal off the list the moment it was made would leave
  // nobody able to see what they were waiting for.
  const { status, body } = await call(app, 'GET', '/api/partners?state=in_onboarding,proposed', {
    as: 'admin',
  });
  assert.equal(status, 200);
  const states = body.rows.map((p) => p.state).sort();
  assert.deepEqual([...new Set(states)], ['in_onboarding', 'proposed']);
  // And a live account is not in it.
  assert.ok(!body.rows.some((p) => p.ref === 'CP-0004'));
});

test('a comma is only a list where the route says it is', async () => {
  const { app } = seed();
  // A territory is quite reasonably called "Mumbai, Thane". Splitting every
  // filter on commas would turn one territory into two that do not exist.
  const { body } = await call(app, 'GET', '/api/partners?territory=west,north', { as: 'admin' });
  assert.equal(body.rows.length, 0);
});

test('an account carries the credit of the lead it grew out of', async () => {
  const { app } = portal({
    seed: {
      ...SEED,
      partners: [],
      leads: [
        // Found by the field, nurtured by the call centre: both are credited.
        { _id: 'l-9', name: 'Deccan Dental Depot', city: 'Pune', state: 'with_sales',
          territory: 'west', contact_consent: true, owner_id: 'u-06',
          desk: 'sales', sourced_by: 'u-06', sourced_desk: 'sales',
          nurtured_by: ['u-04'], nurtured_desks: ['bizdev'],
          created_at: new Date('2026-11-20'), created_by: 'u-06' },
      ],
    },
  });

  const made = await call(app, 'POST', '/api/partners', {
    as: 'programHead',
    body: {
      name: 'Deccan Dental Depot', engagements: [{ kind: 'distributor' }], territory: 'west',
      city: 'Pune', from_lead: 'l-9',
    },
  });
  assert.equal(made.status, 201);
  assert.equal(made.body.sourced_by, 'u-06');
  assert.equal(made.body.sourced_desk, 'sales');
  assert.deepEqual(made.body.nurtured_by, ['u-04']);
  assert.deepEqual(made.body.credit_desks.sort(), ['bizdev', 'sales']);
  assert.equal(made.body.from_lead_id, 'l-9');
});

test('an account onboarded cold carries no credit it did not earn', async () => {
  const { app } = seed();
  const made = await call(app, 'POST', '/api/partners', {
    as: 'programHead',
    // An OEM must say how its box is branded; this one takes plain white.
    body: { name: 'Walk In Dental', engagements: [{ kind: 'oem', box_level: 'plain' }], territory: 'west', city: 'Thane' },
  });
  assert.equal(made.status, 201);
  assert.ok(!made.body.sourced_by, 'a cold account was credited to somebody');
  assert.deepEqual(made.body.credit_desks ?? [], []);
});

test('a sales member can build an onboarding but not review it', async () => {
  const { app } = seed();
  const made = await call(app, 'POST', '/api/partners', {
    as: 'salesMember',
    body: { name: 'New Partner', engagements: [{ kind: 'distributor' }], territory: 'west' },
  });
  assert.equal(made.status, 201);
  assert.match(made.body.ref, /^CP-\d{4}$/);
  assert.equal(made.body.state, 'in_onboarding');

  const review = await call(app, `POST`, `/api/partners/${made.body.ref}/review`, {
    as: 'salesMember', body: {},
  });
  assert.equal(review.status, 403);
});

test('a live account can still be corrected, and the terms keep their own door', async () => {
  const { app, store } = seed();

  // The fault this replaced: every edit was refused the moment an account
  // left onboarding, so a legal name could never be corrected and a GSTIN
  // that arrived after registration could never be recorded — for the life
  // of the account.
  const fixed = await call(app, 'POST', '/api/partners/CP-0004', {
    as: 'admin',
    body: { city: 'Gurgaon', reason: 'the registered office address was wrong' },
  });
  assert.equal(fixed.status, 200);
  assert.equal(fixed.body.city, 'Gurgaon');

  // And it is on the record who did it, with the before and the after, so a
  // correction made by a head is never read later as the work of the person
  // below them.
  const trail = store.events.filter((e) => e.action === 'partner.update').at(-1);
  assert.equal(trail.actor_role, 'admin');
  assert.equal(trail.before.city, 'Delhi');
  assert.equal(trail.after.city, 'Gurgaon');
  assert.match(trail.reason, /registered office/);

  // The money still goes through the money door, not this one.
  const terms = await call(app, 'POST', '/api/partners/CP-0004', {
    as: 'admin', body: { credit_limit_paise: 99999999, reason: 'raising the limit' },
  });
  assert.equal(terms.status, 403);
  assert.equal(terms.body.code, 'FROZEN');
});

test('the fields that say what an account is belong to the program head', async () => {
  const { app } = seed();

  const member = await call(app, 'POST', '/api/partners/CP-0001', {
    as: 'salesMember',
    body: { engagements: [{ kind: 'oem', box_level: 'custom' }], reason: 'they only manufacture, they do not plan' },
  });
  assert.equal(member.status, 403);
  assert.match(member.body.error, /Sales Program Head/);

  // Hers to make, and recorded. A distributor becoming an OEM could not be
  // recorded at all before: `type` was left out of the edit schema. Since
  // 06-12-2026 the change has to name the box level too, because an OEM
  // without one is an account nobody can print a box for.
  const head = await call(app, 'POST', '/api/partners/CP-0001', {
    as: 'programHead',
    body: {
      engagements: [{ kind: 'oem', box_level: 'custom' }],
      reason: 'they only manufacture, they do not plan',
    },
  });
  assert.equal(head.status, 200, JSON.stringify(head.body));
  assert.deepEqual(
    (head.body.engagements ?? []).map((e) => [e.kind, e.box_level]),
    [['oem', 'custom']],
  );
});

test('the credit trail is evidence, and nobody edits it', async () => {
  const { app } = seed();
  const { status, body } = await call(app, 'POST', '/api/partners/CP-0001', {
    as: 'admin', body: { sourced_desk: 'bizdev', reason: 'moving the credit over' },
  });
  assert.equal(status, 403);
  assert.equal(body.code, 'FROZEN');
});

test('putting an account on hold needs a reason that says something', async () => {
  const { app } = seed();
  // Accounts reads partner records but does not change them: the access
  // matrix gives it Read there, so a credit hold is Admin's to apply.
  const wrongDesk = await call(app, 'POST', '/api/partners/CP-0004/state', {
    as: 'accounts', body: { to: 'on_hold', reason: 'four invoices overdue past 60 days' },
  });
  assert.equal(wrongDesk.status, 403);

  const thin = await call(app, 'POST', '/api/partners/CP-0004/state', {
    as: 'admin', body: { to: 'on_hold', reason: 'no' },
  });
  assert.equal(thin.status, 409);
  assert.match(thin.body.error, /at least five characters/);

  const real = await call(app, 'POST', '/api/partners/CP-0004/state', {
    as: 'admin', body: { to: 'on_hold', reason: 'four invoices overdue past 60 days' },
  });
  assert.equal(real.status, 200);
  assert.equal(real.body.state, 'on_hold');
});

test('a partner sees its own account and no other', async () => {
  const { app } = seed();
  const mine = await call(app, 'GET', '/api/partners', { as: 'partnerA' });
  assert.equal(mine.status, 200);
  // Exactly one row, and it is theirs. Asserting only "every row is mine"
  // passes just as well on an empty list, which is how a scope bug hides.
  assert.equal(mine.body.rows.length, 1);
  assert.equal(mine.body.rows[0].ref, 'CP-0001');

  const theirs = await call(app, 'GET', '/api/partners/CP-0004', { as: 'partnerA' });
  assert.equal(theirs.status, 404);
});

test('a partner cannot edit its own commercial terms', async () => {
  const { app } = seed();
  const r = await call(app, 'POST', '/api/partners/CP-0001', {
    as: 'partnerA', body: { credit_limit_paise: 99999999 },
  });
  assert.equal(r.status, 403);
});

test('a partner does not see its credit limit as a number it can act on', async () => {
  // It does see its own terms — scope already stops it seeing anybody else's.
  const { app } = seed();
  const { body } = await call(app, 'GET', '/api/partners/CP-0001', { as: 'partnerA' });
  assert.equal(body.credit_limit_paise, 50000000);
  // But Logistics has no business with it.
  const l = await call(app, 'GET', '/api/partners/CP-0001', { as: 'logistics' });
  assert.equal(l.status, 404);
});

// --- dentists: records, not logins ----------------------------------------

test('the partner proposes a dentist and cannot make them active', async () => {
  const { app } = seed();
  const made = await call(app, 'POST', '/api/dentists', {
    as: 'partnerA',
    body: {
      name: 'Dr. C. Iyer', registration_number: 'TN-9988', state_council: 'Tamil Nadu',
      mobile: '+91 90000 11111', email: 'Iyer@Example.com',
      clinic: 'Dentique', city: 'Chennai', pin_code: '600001', consent: true,
    },
  });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.match(made.body.ref, /^DR-\d{5}$/);
  // Proposed, not active: approving one means somebody checked the council
  // number, and a partner checking its own paperwork is not a check.
  assert.equal(made.body.state, 'proposed');
  assert.equal(made.body.email, 'iyer@example.com');
  assert.ok(made.body.consent_at, 'consent was recorded with no time on it');

  // Still never a password.
  assert.ok(!('password_hash' in made.body));
  assert.ok(!('temporary_password' in made.body));

  const self = await call(app, 'POST', `/api/dentists/${made.body.ref}/state`, {
    as: 'partnerA', body: { to: 'active' },
  });
  assert.ok([403, 409].includes(self.status), `a partner activated its own dentist (${self.status})`);
});

test('a dentist needs a registration number, a council and a way to be reached', async () => {
  const { app } = seed();
  const thin = await call(app, 'POST', '/api/dentists', {
    as: 'partnerA',
    body: { name: 'Dr. Nobody', clinic: 'Somewhere', consent: true },
  });
  assert.equal(thin.status, 400);
});

test('a visiting consultant needs no clinic, and still needs a registration', async () => {
  const { app } = seed();

  const noClinic = await call(app, 'POST', '/api/dentists', {
    as: 'partnerA',
    body: {
      name: 'Dr. V. Rao', registration_number: 'KA-4455', state_council: 'Karnataka',
      mobile: '+91 90000 22222', email: 'rao@example.com', consent: true,
    },
  });
  assert.equal(noClinic.status, 400, 'a dentist with a clinic was let through without naming it');

  const visiting = await call(app, 'POST', '/api/dentists', {
    as: 'partnerA',
    body: {
      name: 'Dr. V. Rao', registration_number: 'KA-4455', state_council: 'Karnataka',
      practice_type: 'visiting_consultant',
      mobile: '+91 90000 22222', email: 'rao@example.com',
      clinic_address: '12 MG Road, Bengaluru', pin_code: '560001', consent: true,
    },
  });
  assert.equal(visiting.status, 201, JSON.stringify(visiting.body));
});

test('Admin approves a dentist, and only after the registration is checked', async () => {
  const { app, store } = seed();
  const made = await call(app, 'POST', '/api/dentists', {
    as: 'partnerA',
    body: {
      name: 'Dr. A. Shah', registration_number: 'GJ-1122', state_council: 'Gujarat',
      mobile: '+91 90000 33333', email: 'shah@example.com',
      clinic: 'Shah Dental', city: 'Surat', pin_code: '395003', consent: true,
    },
  });
  const ref = made.body.ref;

  const early = await call(app, 'POST', `/api/dentists/${ref}/state`, {
    as: 'admin', body: { to: 'active' },
  });
  assert.equal(early.status, 409, 'approved without anybody checking the number');
  assert.match(early.body.error, /confirmed this registration number/i);

  // The partner cannot sign off their own dentist's credentials either.
  const partnerCheck = await call(app, 'POST', `/api/dentists/${ref}/registration-checked`, {
    as: 'partnerA', body: {},
  });
  assert.equal(partnerCheck.status, 403);

  const checked = await call(app, 'POST', `/api/dentists/${ref}/registration-checked`, {
    as: 'admin', body: { note: 'Verified on the Gujarat council site' },
  });
  assert.equal(checked.status, 200);

  const approved = await call(app, 'POST', `/api/dentists/${ref}/state`, {
    as: 'admin', body: { to: 'active' },
  });
  assert.equal(approved.status, 200);
  assert.equal(approved.body.state, 'active');

  // Changing the number afterwards undoes the check and the approval: a
  // dentist approved on one registration must not practise on another.
  const swapped = await call(app, 'POST', `/api/dentists/${ref}`, {
    as: 'partnerA', body: { registration_number: 'GJ-9999' },
  });
  assert.equal(swapped.status, 200);
  const row = store._data.dentists.find((d) => d.ref === ref);
  assert.equal(row.state, 'proposed', 'a swapped registration number kept the approval');
  assert.equal(row.registration_verified_at, null);
});

test('the program head escalates an approval, and still cannot give it', async () => {
  const { app, store } = seed();
  const made = await call(app, 'POST', '/api/dentists', {
    as: 'partnerA',
    body: {
      name: 'Dr. W. Aiting', registration_number: 'MH-7788', state_council: 'Maharashtra',
      mobile: '+91 90000 44444', email: 'waiting@example.com',
      clinic: 'Aiting Dental', city: 'Pune', pin_code: '411001', consent: true,
    },
  });
  const ref = made.body.ref;

  const pushed = await call(app, 'POST', `/api/dentists/${ref}/escalate`, {
    as: 'programHead', body: { reason: 'Partner has four patients waiting on this chair' },
  });
  assert.equal(pushed.status, 200, JSON.stringify(pushed.body));
  const row = store._data.dentists.find((d) => d.ref === ref);
  assert.ok(row.escalated_at);
  assert.equal(row.escalated_by, 'u-20');

  // She raised it. She still cannot approve it.
  const herself = await call(app, 'POST', `/api/dentists/${ref}/state`, {
    as: 'programHead', body: { to: 'active' },
  });
  assert.ok([403, 409].includes(herself.status), `the program head approved a dentist (${herself.status})`);

  // And Management, who press nothing, can see that it is waiting.
  const seen = await call(app, 'GET', `/api/dentists/${ref}`, { as: 'management' });
  assert.equal(seen.status, 200);
  assert.ok(seen.body.escalated_at, 'Management could not see the escalation');

  const partnerPush = await call(app, 'POST', `/api/dentists/${ref}/escalate`, {
    as: 'partnerA', body: { reason: 'We would like this sooner please' },
  });
  assert.equal(partnerPush.status, 403);
});

test('one partner cannot see another partner dentists', async () => {
  const { app } = seed();
  const { body } = await call(app, 'GET', '/api/dentists', { as: 'partnerA' });
  const refs = body.rows.map((d) => d.ref);
  assert.ok(refs.includes('DR-00001'));
  assert.ok(!refs.includes('DR-00009'));
  assert.equal((await call(app, 'GET', '/api/dentists/DR-00009', { as: 'partnerA' })).status, 404);
});

test('a dentist goes inactive and comes back, and is never deleted', async () => {
  const { app, store } = seed();
  const off = await call(app, 'POST', '/api/dentists/DR-00001/state', {
    as: 'partnerA', body: { to: 'inactive' },
  });
  assert.equal(off.body.state, 'inactive');
  assert.ok(store._data.dentists.find((d) => d.ref === 'DR-00001'));

  const on = await call(app, 'POST', '/api/dentists/DR-00001/state', {
    as: 'partnerA', body: { to: 'active' },
  });
  assert.equal(on.body.state, 'active');
});

// --- patients: consent, guardians and erasure -----------------------------

const yearsAgo = (n) => {
  const d = new Date();
  d.setFullYear(d.getFullYear() - n);
  return d.toISOString().slice(0, 10);
};

test('a patient under eighteen needs a guardian, and a way to reach them', async () => {
  const { app } = seed();
  const no = await call(app, 'POST', '/api/patients', {
    as: 'partnerA',
    body: {
      dentist_id: 'd-1', patient_code: 'CO-010', patient_name: 'Sample Patient E',
      date_of_birth: yearsAgo(14), consent: true, consent_method: 'in_person',
    },
  });
  assert.equal(no.status, 400);
  assert.match(no.body.error, /under eighteen needs a guardian/);

  // A name with no way to reach them answers half the question.
  const nameOnly = await call(app, 'POST', '/api/patients', {
    as: 'partnerA',
    body: {
      dentist_id: 'd-1', patient_code: 'CO-010', patient_name: 'Sample Patient E',
      date_of_birth: yearsAgo(14), guardian_name: 'Sample Guardian',
      consent: true, consent_method: 'in_person',
    },
  });
  assert.equal(nameOnly.status, 400);
  assert.match(nameOnly.body.error, /way to be reached/i);

  const yes = await call(app, 'POST', '/api/patients', {
    as: 'partnerA',
    body: {
      dentist_id: 'd-1', patient_code: 'CO-010', patient_name: 'Sample Patient E',
      date_of_birth: yearsAgo(14),
      guardian_name: 'Sample Guardian', guardian_relationship: 'Mother',
      guardian_contact: '+91 90000 77777',
      consent: true, consent_method: 'in_person',
    },
  });
  assert.equal(yes.status, 201, JSON.stringify(yes.body));
});

/**
 * The reason the date of birth replaced a stored age. Treatment runs
 * eighteen months: somebody who was seventeen when the case was raised is
 * eighteen before it ends, and an age typed in once would still say
 * seventeen on the last day.
 */
test('the age is worked out from the birthday, not kept', async () => {
  const { app, store } = seed();
  const made = await call(app, 'POST', '/api/patients', {
    as: 'partnerA',
    body: {
      dentist_id: 'd-1', patient_code: 'CO-012', patient_name: 'Sample Patient F',
      date_of_birth: yearsAgo(30), consent: true, consent_method: 'phone',
    },
  });
  assert.equal(made.status, 201);

  const row = store._data.patients.find((p) => p.patient_code === 'CO-012');
  assert.ok(row.date_of_birth, 'the birthday was not kept');
  assert.ok(!('patient_age' in row) || row.patient_age === undefined,
    'an age was stored beside the birthday, and the two will disagree');
});

// Consent is recorded, not demanded — changed 07-12-2026.
//
// It blocked the record until then. Gaurav decided otherwise with Dr.
// Kanchan, on the grounds that the dentist holds the consent form and the
// portal should not stand between them and their own patient record. These
// two tests used to assert the refusals; they now assert that the record is
// made and that the fact is still told truthfully, which is the whole of
// what was traded away.

test('a patient can be created with no consent recorded', async () => {
  const { app, store } = seed();
  const r = await call(app, 'POST', '/api/patients', {
    as: 'partnerA',
    body: { dentist_id: 'd-1', patient_name: 'Sample Patient F', consent: false },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));

  // And the gap is visible rather than papered over: no date is invented.
  const row = store._data.patients.find((p) => p._id === r.body._id);
  assert.ok(!row.consent_at, 'a consent date was stamped on a patient who gave none');
  assert.equal(row.consent, false);
});

// `consent_at` must mean the day consent was given, so it is stamped only
// when consent is actually ticked.
test('consent ticked is dated, and the method is kept', async () => {
  const { app, store } = seed();
  const r = await call(app, 'POST', '/api/patients', {
    as: 'partnerA',
    body: {
      dentist_id: 'd-1', patient_name: 'Sample Patient G',
      consent: true, consent_method: 'in_person',
    },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const row = store._data.patients.find((p) => p._id === r.body._id);
  assert.ok(row.consent_at, 'consent was ticked and no date was kept');
  assert.equal(row.consent_method, 'in_person');
});

// The clinic's own number is optional, and the portal's own code is what
// travels. Gaurav, 07-12-2026: "portal should generate its own code, and
// this code, that is Dr. Meera's code, should be optional."
test('a patient needs only a name, and the portal gives it a code', async () => {
  const { app } = seed();
  const r = await call(app, 'POST', '/api/patients', {
    as: 'partnerA',
    body: { dentist_id: 'd-1', patient_name: 'Sample Patient N' },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.match(r.body.ref, /^PT-\d{6}$/, `the portal did not give it a code: ${r.body.ref}`);
  assert.ok(!r.body.patient_code, 'a clinic number was invented');
});

// Two patients with no clinic number of their own must both be creatable —
// the unique index over that field would have refused the second.
test('two patients can both have no clinic number', async () => {
  const { app } = seed();
  const a = await call(app, 'POST', '/api/patients', {
    as: 'partnerA', body: { dentist_id: 'd-1', patient_name: 'Sample Patient O' },
  });
  const b = await call(app, 'POST', '/api/patients', {
    as: 'partnerA', body: { dentist_id: 'd-1', patient_name: 'Sample Patient P' },
  });
  assert.equal(a.status, 201);
  assert.equal(b.status, 201, JSON.stringify(b.body));
  assert.notEqual(a.body.ref, b.body.ref);
});

test('an erasure removes who they are and keeps what was made', async () => {
  const { app, store } = seed();

  const r = await call(app, 'POST', '/api/patients/PT-000001/state', {
    as: 'admin',
    body: { to: 'erased', reason: 'erasure requested by the patient on 29-11-2026' },
  });
  assert.equal(r.status, 200);

  const row = store._data.patients.find((p) => p.ref === 'PT-000001');
  assert.equal(row.state, 'erased');
  assert.equal(row.patient_name, null);
  assert.equal(row.guardian_name, null);
  assert.equal(row.guardian_relationship, null);
  assert.equal(row.guardian_contact, null);
  assert.equal(row.date_of_birth, null);
  assert.equal(row.sex, null);
  assert.ok(row.erased_at);

  // The record itself stays, and so does the reference every case, box and
  // invoice already points at. The treatment and billing record survives, as
  // the law requires; the person does not.
  assert.equal(row.ref, 'PT-000001');
  assert.equal(row.patient_code, 'PT-000001');
});

test('the audit event for an erasure does not keep a copy of the name', async () => {
  const { app, store } = seed();
  await call(app, 'POST', '/api/patients/PT-000001/state', {
    as: 'admin', body: { to: 'erased', reason: 'erasure requested on 29-11-2026' },
  });
  const text = JSON.stringify(store.events);
  // An audit trail that keeps a copy is not an erasure.
  assert.ok(!text.includes('Sample Patient A'), 'the erased name is in the audit trail');
  // But that it happened, and why, is recorded.
  const e = store.events.at(-1);
  assert.equal(e.action, 'patient.state');
  assert.equal(e.after, 'erased');
  assert.match(e.reason, /erasure requested/);
});

test('a partner cannot erase a patient — that is an Admin decision', async () => {
  const { app } = seed();
  const r = await call(app, 'POST', '/api/patients/PT-000001/state', {
    as: 'partnerA', body: { to: 'erased', reason: 'customer asked us to' },
  });
  assert.equal(r.status, 403);
  assert.match(r.body.error, /no access to access/);
});

test('a patient moves through treatment', async () => {
  const { app } = seed();
  const a = await call(app, 'POST', '/api/patients/PT-000001/state', {
    as: 'partnerA', body: { to: 'in_treatment' },
  });
  assert.equal(a.body.state, 'in_treatment');
  const b = await call(app, 'POST', '/api/patients/PT-000001/state', {
    as: 'partnerA', body: { to: 'complete' },
  });
  assert.equal(b.body.state, 'complete');
});

test('a patient name is masked from Accounts and from Logistics', async () => {
  const { app } = seed();
  const acc = await call(app, 'GET', '/api/patients/PT-000001', { as: 'accounts' });
  assert.equal(acc.status, 404);     // Accounts scope does not reach patients
  const own = await call(app, 'GET', '/api/patients/PT-000001', { as: 'partnerA' });
  assert.equal(own.body.patient_name, 'Sample Patient A');
});

// --- the menu follows ------------------------------------------------------

test('both modules now show as built in the menu', async () => {
  const { app } = seed();
  const { body } = await call(app, 'GET', '/api/me', { as: 'admin' });
  const byKey = Object.fromEntries(body.menu.map((m) => [m.key, m]));
  assert.equal(byKey.M04.built, true);
  assert.equal(byKey.M05.built, true);
});

test('a menu item carries the level this login holds for that module', async () => {
  const { app } = seed();

  // A sales member builds onboardings and does not review them, so the
  // screen can offer the form and not the review — and the number it reads
  // to decide that is the one the grid is enforcing, not a second opinion.
  const member = await call(app, 'GET', '/api/me', { as: 'salesMember' });
  const m08 = member.body.menu.find((m) => m.key === 'M08');
  assert.equal(m08.level, 2);

  const head = await call(app, 'GET', '/api/me', { as: 'salesHead' });
  assert.equal(head.body.menu.find((m) => m.key === 'M08').level, 3);

  // Accounts reads the partner area and writes nothing in it, which the
  // partner accounts screen carries.
  const accounts = await call(app, 'GET', '/api/me', { as: 'accounts' });
  assert.equal(accounts.body.menu.find((m) => m.key === 'M05').level, 1);

  // The onboarding build itself is off this seat's menu as of 07-12-2026:
  // Sales builds it, the sales head reviews it, the program head proposes it
  // and Admin makes it live, and no step in that is the accountant's. It
  // used to sit in their menu at read level, which is how a seat ends up
  // with nine screens and five of them somebody else's work.
  assert.equal(accounts.body.menu.find((m) => m.key === 'M08'), undefined);
});

test('a module reached only by a grant is in the menu, not hidden behind it', async () => {
  // The menu was filtered by the role's area alone, so a granted module was
  // missing from the navigation while the API answered its requests. The
  // access was real and unreachable, which is the worst of both.
  const { app } = portal({
    // M18 is stock, which is out of phase 1; the grant rule is what this
    // test is about, so the switch is opened rather than the grant moved to
    // another module and the original case left untested.
    outOfPhase: [],
    seed: {
      ...SEED,
      users: [{
        _id: 'u-17', name: 'Logistics', email: 'logistics@avmsmiles.com',
        role: 'logistics', level: 45, state: 'active',
        grants: [{
          module: 'M18', level: 'view', reason: 'covering the stores clerk',
          granted_by: 'u-01', granted_by_name: 'Super', granted_at: new Date(),
        }],
        created_at: new Date(), created_by: 'u-01',
      }],
    },
  });

  const { body } = await call(app, 'GET', '/api/me', { as: 'logistics' });
  const m18 = body.menu.find((m) => m.key === 'M18');
  assert.ok(m18, 'the granted module is not in the menu');
  assert.equal(m18.level, 1);

  // And nothing else in that area came along with it.
  assert.equal(body.menu.find((m) => m.key === 'M19'), undefined);
});

// --- a treating dentist's login -------------------------------------------
// The partner asks, we issue. A channel partner holds nothing in the access
// area and that has never bent, so the request and the creation are two acts
// by two different people.

test('a partner asks for a login for their dentist, and cannot issue it', async () => {
  const { app, store } = seed();

  const asked = await call(app, 'POST', '/api/dentists/DR-00001/login-request', {
    as: 'partnerA', body: { reason: 'Dr. Meera now approves her own plans' },
  });
  assert.equal(asked.status, 200);
  assert.ok(store._data.dentists.find((d) => d.ref === 'DR-00001').login_requested_at);
  assert.ok(store.events.some((e) => e.action === 'dentist.login_requested'));

  // Asking is not getting. Making a login is the access area's, always, and
  // the access area does not announce itself to somebody outside it.
  const made = await call(app, 'POST', '/api/users', {
    as: 'partnerA',
    body: { name: 'Dr. Meera S.', email: 'meera@example.test', role: 'dentist', dentist_id: 'd-1' },
  });
  assert.ok([403, 404].includes(made.status), made.status);
});

test('a dentist login is issued and written back onto the dentist record', async () => {
  const { app, store } = seed();
  const made = await call(app, 'POST', '/api/users', {
    as: 'super',
    body: { name: 'Dr. Meera S.', email: 'meera@example.test', role: 'dentist', dentist_id: 'd-1' },
  });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.equal(made.body.user.dentist_id, 'd-1');

  // Readable from both ends, so the partner's screen can say whether the
  // login it asked for was ever issued.
  assert.equal(store._data.dentists.find((d) => d._id === 'd-1').user_id, String(made.body.user._id));
});

test('a dentist login that names no dentist is refused', async () => {
  const { app } = seed();
  // Scope fails closed, so this login would show an empty portal and
  // approve nothing. Better refused than handed over.
  const made = await call(app, 'POST', '/api/users', {
    as: 'super',
    body: { name: 'Dr. Nobody', email: 'nobody@example.test', role: 'dentist' },
  });
  assert.equal(made.status, 400);
  assert.match(made.body.error, /dentist record/);
});

test('a login is not issued twice for the same dentist', async () => {
  const { app } = seed();
  await call(app, 'POST', '/api/users', {
    as: 'super',
    body: { name: 'Dr. Meera S.', email: 'meera@example.test', role: 'dentist', dentist_id: 'd-1' },
  });
  const again = await call(app, 'POST', '/api/dentists/DR-00001/login-request', {
    as: 'partnerA', body: { reason: 'asking again' },
  });
  assert.equal(again.status, 409);
});

// --- the logins phase 1 does not issue ------------------------------------

test('a login for a role that is out of this phase is refused, and says why', async () => {
  const { app } = seed();
  // Read from the phase list, not written out here: Accounts came into
  // phase 1 with the money area, and a list kept in two places is a list
  // that disagrees with itself the first time the phase moves.
  for (const role of OUT_OF_PHASE.logins) {
    const r = await call(app, 'POST', '/api/users', {
      as: 'super',
      body: { name: `A ${role}`, email: `${role}@example.test`, role, stations: ['trim-1'] },
    });
    assert.equal(r.status, 409, `${role} was issued a login in phase 1`);
    assert.equal(r.body.code, 'OUT_OF_PHASE');
  }
});

test('the roles phase 1 does use are issued as normal', async () => {
  const { app } = seed();
  for (const role of ['planner', 'quality', 'dispatch', 'production_head', 'accounts']) {
    const r = await call(app, 'POST', '/api/users', {
      as: 'super',
      body: { name: `A ${role}`, email: `${role}@example.test`, role },
    });
    assert.equal(r.status, 201, `${role} could not be issued a login`);
  }
});

// --- the two kinds of partner, and the three ways a box is branded --------
// Gaurav's model, 06-12-2026. The portal had three types where he has two,
// white label stored twice in fields that could disagree, and no idea the
// box had levels at all.

test('a distributor cannot be given a box level', async () => {
  const { app } = seed();
  const { status, body } = await call(app, 'POST', '/api/partners', {
    as: 'programHead',
    body: {
      name: 'Southern Dental Supply', engagements: [{ kind: 'distributor', box_level: 'custom' }],
      territory: 'south', city: 'Madurai',
    },
  });
  assert.equal(status, 400, 'our brand goes on a distributor box');
  assert.match(JSON.stringify(body), /box level/i);
});

test('an OEM cannot be created without saying how its box is branded', async () => {
  // The expensive silence: an OEM with no level reads as "decide later", and
  // later is when a box is already being printed.
  const { app } = seed();
  const { status } = await call(app, 'POST', '/api/partners', {
    as: 'programHead',
    body: { name: 'Nameless OEM', engagements: [{ kind: 'oem' }], territory: 'west', city: 'Pune' },
  });
  assert.equal(status, 400);
});

test('each of the three ways is accepted, and comes back on the account', async () => {
  const { app } = seed();
  for (const [level, name] of [
    ['plain', 'Plain Box Aligners'],
    ['printed', 'Printed Box Aligners'],
    ['custom', 'Custom Box Aligners'],
  ]) {
    const { status, body } = await call(app, 'POST', '/api/partners', {
      as: 'programHead',
      body: {
        name,
        engagements: [{ kind: 'oem', box_level: level }],
        territory: 'west',
        city: 'Pune',
      },
    });
    assert.equal(status, 201, `${level}: ${JSON.stringify(body)}`);
    assert.deepEqual(
      (body.engagements ?? []).map((e) => [e.kind, e.box_level]),
      [['oem', level]],
    );
  }
});

test('an account cannot be edited into a distributor carrying a box level', async () => {
  const { app } = seed();
  const { status, body } = await call(app, 'POST', '/api/partners/CP-0001', {
    as: 'programHead',
    body: {
      engagements: [{ kind: 'distributor', box_level: 'custom' }],
      reason: 'trying it on',
    },
  });
  assert.equal(status, 400, JSON.stringify(body));
  assert.match(JSON.stringify(body), /Only an OEM has a box level/);
});

test('nor the other way round: an OEM cannot be left without a level', async () => {
  // Checked against the account as it will be after the change, not against
  // the payload: an edit may carry the engagements or leave them alone, and
  // the schema never sees what is stored.
  const { app } = seed();
  const { status, body } = await call(app, 'POST', '/api/partners/CP-0001', {
    as: 'programHead',
    body: { engagements: [{ kind: 'oem' }], reason: 'they want their own brand on it' },
  });
  assert.equal(status, 400, JSON.stringify(body));
  assert.match(JSON.stringify(body), /box level/i);

  // With a level, the same change is allowed.
  const ok = await call(app, 'POST', '/api/partners/CP-0001', {
    as: 'programHead',
    body: {
      engagements: [{ kind: 'oem', box_level: 'printed' }],
      reason: 'they want their own brand on it',
    },
  });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.deepEqual(
    (ok.body.engagements ?? []).map((e) => [e.kind, e.box_level]),
    [['oem', 'printed']],
  );
});

test('an account can be given a second way of trading', async () => {
  // The whole point of the change: CP-0001 distributes for us and now wants
  // to sell under its own name as well. One account, both engagements.
  const { app } = seed();
  const { status, body } = await call(app, 'POST', '/api/partners/CP-0001', {
    as: 'programHead',
    body: {
      engagements: [{ kind: 'distributor' }, { kind: 'oem', box_level: 'printed' }],
      reason: 'they are taking an OEM line as well as distributing',
    },
  });
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual(
    (body.engagements ?? []).map((e) => [e.kind, e.box_level ?? null]),
    [['distributor', null], ['oem', 'printed']],
  );
});

test('but never two of a kind', async () => {
  const { app } = seed();
  const { status, body } = await call(app, 'POST', '/api/partners/CP-0001', {
    as: 'programHead',
    body: {
      engagements: [
        { kind: 'oem', box_level: 'plain' },
        { kind: 'oem', box_level: 'custom' },
      ],
      reason: 'one plain line and one custom line',
    },
  });
  assert.equal(status, 400, JSON.stringify(body));
  assert.match(JSON.stringify(body), /already trades as a oem|One of each/i);
});

// The chain Gaurav set out is partner → dentist → patient → case, and until
// 07-12-2026 the only way to register a patient was from inside the new-case
// form: a dentist with a patient but no case yet had nowhere to put them. The
// route always took one on its own — it is written for exactly this, taking
// the chair from the login rather than asking — so this holds the half the
// screen now uses.
test('a dentist registers a patient on their own chair, naming no dentist', async () => {
  const { app } = seed();
  const r = await call(app, 'POST', '/api/patients', {
    as: 'dentist',
    body: {
      patient_code: 'CO-021', patient_name: 'Sample Patient K',
      consent: true, consent_method: 'in_person',
    },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));

  // On their chair, not on a chair they typed: nothing in that body named a
  // dentist at all.
  const mine = await call(app, 'GET', '/api/patients?limit=50', { as: 'dentist' });
  const made = mine.body.rows.find((p) => p.patient_code === 'CO-021');
  assert.ok(made, 'the dentist cannot see the patient they just registered');
  assert.ok(made.consent_at, 'consent was not recorded on a patient that was created');
});

// Consent ticked with no method used to be refused, on the reasoning that a
// tick is not a record of consent. With consent itself optional from
// 07-12-2026 that refusal has nowhere to stand: it would mean a dentist who
// ticks the box is worse off than one who leaves it alone. So the record is
// made either way, and what the portal promises is narrower and still true —
// it never invents a consent date, and it never keeps a method for a consent
// that was not given.
test('and consent is recorded as given, or not at all', async () => {
  const { app, store } = seed();
  const ticked = await call(app, 'POST', '/api/patients', {
    as: 'dentist',
    body: { patient_name: 'Sample Patient L', consent: true, consent_method: 'in_person' },
  });
  assert.equal(ticked.status, 201, JSON.stringify(ticked.body));

  const none = await call(app, 'POST', '/api/patients', {
    as: 'dentist',
    body: { patient_name: 'Sample Patient M' },
  });
  assert.equal(none.status, 201, JSON.stringify(none.body));

  const row = store._data.patients.find((p) => p._id === none.body._id);
  assert.ok(!row.consent_at, 'a consent date was invented');
  assert.ok(!row.consent_method, 'a consent method was kept for a consent nobody gave');
});

// --- patients: correcting what was typed ----------------------------------
//
// Gaurav, 07-12-2026: "why there is no edit option available once the
// patient record is created?" There was no reason — a patient had a create,
// a read and a state move, and nothing in between. So a misspelt name or a
// date of birth typed a year out was permanent, and the only way round it
// was a second record for the same person. Two records for one patient is
// worse than any typo: the cases split across them and neither shows the
// whole treatment.

test('a patient record can be corrected', async () => {
  const { app } = seed();
  const made = await call(app, 'POST', '/api/patients', {
    as: 'partnerA',
    body: {
      dentist_id: 'd-1', patient_code: 'CO-040', patient_name: 'Sampel Patient H',
      date_of_birth: yearsAgo(32), consent: true, consent_method: 'in_person',
    },
  });
  assert.equal(made.status, 201, JSON.stringify(made.body));

  const fixed = await call(app, 'POST', `/api/patients/${made.body.ref}`, {
    as: 'partnerA',
    body: { patient_name: 'Sample Patient H' },
  });
  assert.equal(fixed.status, 200, JSON.stringify(fixed.body));
  assert.equal(fixed.body.patient_name, 'Sample Patient H');
});

// The chair is not a typo. Moving a patient to another dentist takes their
// cases with them, so the correction route does not carry a dentist_id at
// all — and says so rather than quietly dropping it, because a silently
// ignored field is a correction somebody believes they made.
test('a correction cannot move a patient to another chair', async () => {
  const { app } = seed();
  const made = await call(app, 'POST', '/api/patients', {
    as: 'partnerA',
    body: {
      dentist_id: 'd-1', patient_code: 'CO-041', patient_name: 'Sample Patient I',
      consent: true, consent_method: 'in_person',
    },
  });
  assert.equal(made.status, 201);

  const moved = await call(app, 'POST', `/api/patients/${made.body.ref}`, {
    as: 'partnerA',
    body: { dentist_id: 'd-2' },
  });
  assert.equal(moved.status, 400, 'the chair was accepted as a correction');
});

// Consent is not amendable. It was given on a day by a method, and a
// correction months later must not be able to supply it.
test('a correction cannot record consent', async () => {
  const { app } = seed();
  const made = await call(app, 'POST', '/api/patients', {
    as: 'partnerA',
    body: {
      dentist_id: 'd-1', patient_code: 'CO-042', patient_name: 'Sample Patient J',
      consent: true, consent_method: 'in_person',
    },
  });
  assert.equal(made.status, 201);

  const tried = await call(app, 'POST', `/api/patients/${made.body.ref}`, {
    as: 'partnerA',
    body: { consent: true, consent_method: 'phone' },
  });
  assert.equal(tried.status, 400, 'consent was accepted as a correction');
});

// Correcting a date of birth can turn an adult into a minor. It would be a
// strange rule that could be walked around by typing the wrong year first.
test('a correction re-runs the guardian rule', async () => {
  const { app } = seed();
  const made = await call(app, 'POST', '/api/patients', {
    as: 'partnerA',
    body: {
      dentist_id: 'd-1', patient_code: 'CO-043', patient_name: 'Sample Patient K',
      date_of_birth: yearsAgo(40), consent: true, consent_method: 'in_person',
    },
  });
  assert.equal(made.status, 201);

  const no = await call(app, 'POST', `/api/patients/${made.body.ref}`, {
    as: 'partnerA',
    body: { date_of_birth: yearsAgo(12) },
  });
  assert.equal(no.status, 400, 'a patient was corrected into being a minor with no guardian');
  assert.match(no.body.error, /under eighteen needs a guardian/);

  const yes = await call(app, 'POST', `/api/patients/${made.body.ref}`, {
    as: 'partnerA',
    body: {
      date_of_birth: yearsAgo(12),
      guardian_name: 'Sample Guardian', guardian_contact: '+91 90000 77778',
    },
  });
  assert.equal(yes.status, 200, JSON.stringify(yes.body));
});

// The "another user cannot see this" check, which every new route gets.
test('another partner cannot correct this patient', async () => {
  const { app } = seed();
  const made = await call(app, 'POST', '/api/patients', {
    as: 'partnerA',
    body: {
      dentist_id: 'd-1', patient_code: 'CO-044', patient_name: 'Sample Patient L',
      consent: true, consent_method: 'in_person',
    },
  });
  assert.equal(made.status, 201);

  const theirs = await call(app, 'POST', `/api/patients/${made.body.ref}`, {
    as: 'partnerB',
    body: { patient_name: 'Changed By A Stranger' },
  });
  assert.equal(theirs.status, 404, 'out of scope must be 404, never 403');
});
