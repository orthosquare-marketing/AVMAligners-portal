import { test } from 'node:test';
import assert from 'node:assert/strict';

import { MODULES, OUT_OF_PHASE, LOGINS, REGISTERS } from '@avm/core';
import { portal, call, USERS } from './harness.js';

// End to end: a request goes in, a status and a sentence come out. No
// database, no secret, no services to start.

// --- the spine, served -----------------------------------------------------

test('GET /api/meta describes the whole system without a session', async () => {
  const { app } = portal();
  const { status, body } = await call(app, 'GET', '/api/meta');
  assert.equal(status, 200);
  // Counted from the spine, not written here. Every one of these numbers
  // has been wrong at least once in this file, and a test that is edited
  // whenever the system grows stops noticing when it shrinks.
  assert.equal(body.logins.length, LOGINS.length);
  assert.equal(body.modules.length, MODULES.length);
  assert.equal(body.registers.length, REGISTERS.length);
  assert.equal(body.product, 'AVMAligners');
  assert.equal(body.brand, 'AVMSmiles');
  assert.deepEqual(body.lifecycles.case.states.slice(0, 3), ['created', 'records_complete', 'in_planning']);
  // The undecided settings are named in the product, not buried in a
  // document. One is left since 07-12-2026 — the signing fee, which is a
  // charge passed on to the partner and so not ours to guess at.
  assert.ok(body.undecided.includes('signing_fee_paise'));
});

test('the menu is built from the spine, so no screen is offered that would be refused', async () => {
  const { app } = portal();

  const partner = (await call(app, 'GET', '/api/me', { as: 'partnerA' })).body;
  const areas = new Set(partner.menu.map((m) => m.area));
  assert.ok(areas.has('cases'));
  assert.ok(!areas.has('stock'), 'a partner was offered the stock room');
  assert.ok(!areas.has('quality'));
  assert.equal(partner.logins, undefined, 'a partner was told who else exists');

  const mgmt = (await call(app, 'GET', '/api/me', { as: 'management' })).body;
  // Management reads everything that is switched on — counted from the
  // phase list rather than written here as a number. The number was 19 and
  // became 22 when the money area came into phase 1, and a test that has to
  // be edited every time the phase moves is a test people edit without
  // reading.
  assert.equal(
    mgmt.menu.length, MODULES.length - OUT_OF_PHASE.modules.length,
    'Management reads everything in this phase',
  );
  assert.ok(mgmt.logins.length === LOGINS.length);
  for (const held of OUT_OF_PHASE.modules) {
    assert.ok(!mgmt.menu.some((m) => m.key === held), `${held} is not in phase 1`);
  }
  // And the ones that are on really are on.
  for (const key of ['M06', 'M22', 'M23']) {
    assert.ok(mgmt.menu.some((m) => m.key === key), `${key} should be in phase 1`);
  }
});

test('a module held back from this phase is refused, and says it is a decision', async () => {
  const { app } = portal();
  const r = await call(app, 'GET', '/api/stock', { as: 'super' });
  assert.equal(r.status, 503);
  assert.equal(r.body.code, 'OUT_OF_PHASE');
  // Not a 404 and not a 501: somebody reading this must not go hunting for a
  // fault that is a plan.
  assert.match(r.body.error, /phase 1/);
});

test('with the phase switch open, everything is there again', async () => {
  // What proves the modules are held back rather than lost.
  const { app } = portal({ outOfPhase: [] });
  const { body } = await call(app, 'GET', '/api/me', { as: 'management' });
  assert.equal(body.menu.length, MODULES.length);
  assert.equal((await call(app, 'GET', '/api/price-lists', { as: 'super' })).status, 200);
});

test('every module in the menu carries what a named gap would need', async () => {
  // Nothing is unbuilt today. When the next phase adds something, it appears
  // in the menu as a gap rather than being hidden, and this is what makes
  // sure the menu always carries the name and phase that needs.
  const { app } = portal({ outOfPhase: [] });
  const { body } = await call(app, 'GET', '/api/me', { as: 'management' });
  assert.equal(body.menu.length, MODULES.length);
  for (const m of body.menu) {
    assert.ok(m.name?.length > 0, `${m.key} has no name in the menu`);
    assert.ok(Number.isInteger(m.phase), `${m.key} has no phase in the menu`);
    assert.equal(typeof m.built, 'boolean');
  }
  assert.equal(body.menu.filter((m) => !m.built).length, 0);
});

test('no session, no records', async () => {
  const { app } = portal();
  assert.equal((await call(app, 'GET', '/api/me')).status, 401);
  assert.equal((await call(app, 'GET', '/api/cases')).status, 401);
});

// --- scope, over the wire --------------------------------------------------

test('a partner sees its own cases and only its own', async () => {
  const { app } = portal();
  const { status, body } = await call(app, 'GET', '/api/cases', { as: 'partnerA' });
  assert.equal(status, 200);
  const refs = body.rows.map((r) => r.ref).sort();
  assert.deepEqual(refs, ['AVM-2026-0869', 'AVM-2026-0884', 'AVM-2026-0901']);
  assert.ok(!refs.includes('AVM-2026-0877'), 'Northline case leaked to Coastal');
  assert.equal(body.total, 3);
});

test('another partner case reads as absent, not as forbidden', async () => {
  const { app } = portal();
  // Coastal asks for Northline's case by its exact reference.
  const r = await call(app, 'GET', '/api/cases/AVM-2026-0877', { as: 'partnerA' });
  assert.equal(r.status, 404, '403 would confirm the case exists');
  assert.equal(r.body.error, 'Not found.');

  // And it is genuinely there, for the partner it belongs to.
  const theirs = await call(app, 'GET', '/api/cases/AVM-2026-0877', { as: 'partnerB' });
  assert.equal(theirs.status, 200);
  assert.equal(theirs.body.ref, 'AVM-2026-0877');
});

test('the two partners never see the same list', async () => {
  const { app } = portal();
  const a = (await call(app, 'GET', '/api/cases', { as: 'partnerA' })).body.rows.map((r) => r.ref);
  const b = (await call(app, 'GET', '/api/cases', { as: 'partnerB' })).body.rows.map((r) => r.ref);
  assert.equal(a.filter((r) => b.includes(r)).length, 0);
});

test('a filter in the query string cannot widen scope', async () => {
  const { app } = portal();
  const { body } = await call(app, 'GET', '/api/cases?partner_id=p-northline', { as: 'partnerA' });
  for (const row of body.rows) {
    assert.notEqual(row.ref, 'AVM-2026-0877');
  }
});

test('a role with no business in cases is refused with the rule own words', async () => {
  const { app } = portal();
  // Quality's scope does reach the cases collection — it has to know which
  // case a batch belongs to — but its access to the cases area is none. So the
  // honest answer is 403 with the reason, not 404: the records are not a
  // secret from Quality, the screen is simply not theirs.
  const { status, body } = await call(app, 'GET', '/api/cases', { as: 'quality' });
  assert.equal(status, 403);
  assert.match(body.error, /has no access to cases/);
});

// --- redaction, over the wire ---------------------------------------------

test('a partner sees its own case without our factory', async () => {
  const { app } = portal();
  const { body } = await call(app, 'GET', '/api/cases/AVM-2026-0884', { as: 'partnerA' });
  assert.equal(body.ref, 'AVM-2026-0884');
  assert.equal(body.patient_name, 'Sample Patient A');
  assert.equal(body.machine_id, '••••');
  // No cost to mask any more: a case has no price, because we sell
  // aligners and not cases. See `withAligners` in routes/cases.js.
  assert.equal(body.cost_paise, undefined);
});

test('Accounts sees the case reference and not the clinical content', async () => {
  const { app } = portal();
  const { body } = await call(app, 'GET', '/api/cases/AVM-2026-0884', { as: 'accounts' });
  assert.equal(body.ref, 'AVM-2026-0884');
  assert.equal(body.prescription, '••••');
  assert.equal(body.patient_name, '••••');
});

test('a case counts the aligners it has drawn from the block', async () => {
  // Not what it cost. The partner paid for a block of aligners and the case
  // spends from it, so the figure worth showing is how many have gone — and
  // it is counted from the same R13 rows the balance is read from, so the
  // two cannot drift apart.
  const { app } = portal();

  const many = await call(app, 'GET', '/api/cases', { as: 'partnerA' });
  const row = many.body.rows.find((c) => c.ref === 'AVM-2026-0884');
  assert.equal(typeof row.aligners_used, 'number');

  const one = await call(app, 'GET', '/api/cases/AVM-2026-0884', { as: 'partnerA' });
  assert.equal(one.body.aligners_used, row.aligners_used, 'the list and the record disagree');

  // Nothing released yet on this case is zero, not a dash: it is a real
  // answer, unlike the cost that was never written.
  assert.equal(row.aligners_used, 0);
});

test('the mask is in the list as well as the record', async () => {
  const { app } = portal();
  const { body } = await call(app, 'GET', '/api/cases', { as: 'partnerA' });
  for (const row of body.rows) {
    assert.ok(!Number.isFinite(row.cost_paise), 'a cost came back in the list');
  }
});

// --- create ---------------------------------------------------------------

test('a case is created with a reference the portal allocates', async () => {
  const { app } = portal();
  const { status, body } = await call(app, 'POST', '/api/cases', {
    as: 'dentist',
    body: { patient_id: 'pt-1', dentist_id: 'd-1', supply_type: 'full', product: 'aligner', declaration: true },
  });
  assert.equal(status, 201);
  assert.match(body.ref, /^AVM-\d{4}-\d{4}$/);
  assert.equal(body.state, 'created');
});

test('a partner_id in the body is ignored — it comes from the session', async () => {
  const { app, store } = portal();
  const { body } = await call(app, 'POST', '/api/cases', {
    as: 'dentist',
    body: {
      patient_id: 'pt-1', dentist_id: 'd-1', supply_type: 'full', product: 'aligner',
      declaration: true,
      partner_id: 'p-northline',          // somebody filing against another partner
    },
  });
  const written = store._data.cases.find((c) => c.ref === body.ref);
  assert.equal(written.partner_id, 'p-coastal');
});

/**
 * The declaration, added 03-12-2026.
 *
 * The treating dentist is responsible for what is on the case. That holds
 * because the record shows they affirmed it — on a date, under their own
 * login — rather than because an agreement says so somewhere else.
 */
test('a case is not raised without the dentist affirming it', async () => {
  const { app, store } = portal();

  const bare = await call(app, 'POST', '/api/cases', {
    as: 'dentist',
    body: { patient_id: 'pt-1', supply_type: 'full', product: 'aligner' },
  });
  assert.equal(bare.status, 400);
  assert.match(bare.body.error, /correct and the patient has consented/i);

  const made = await call(app, 'POST', '/api/cases', {
    as: 'dentist',
    body: {
      patient_id: 'pt-1', supply_type: 'full', product: 'aligner', declaration: true,
    },
  });
  assert.equal(made.status, 201);

  const row = store._data.cases.find((c) => c.ref === made.body.ref);
  assert.equal(row.declared_by, 'u-22', 'the affirmation does not name who made it');
  assert.ok(row.declared_at, 'the affirmation has no time on it');
  // The tick itself is not kept: it was never the evidence.
  assert.ok(!('declaration' in row));
  // And where the patient was actually seen, defaulted from the chair.
  assert.equal(row.place_of_treatment, 'ClearCoast Dental');
});

test('a visiting consultant says where the patient was seen', async () => {
  const { app, store } = portal();
  const made = await call(app, 'POST', '/api/cases', {
    as: 'dentist',
    body: {
      patient_id: 'pt-1', supply_type: 'full', product: 'aligner', declaration: true,
      place_of_treatment: 'Sunrise Dental, Bengaluru',
    },
  });
  assert.equal(made.status, 201);
  const row = store._data.cases.find((c) => c.ref === made.body.ref);
  assert.equal(row.place_of_treatment, 'Sunrise Dental, Bengaluru');
});

test('a state in the body is ignored — the lifecycle decides', async () => {
  const { app, store } = portal();
  const { body } = await call(app, 'POST', '/api/cases', {
    as: 'dentist',
    body: {
      patient_id: 'pt-1', dentist_id: 'd-1', supply_type: 'full', product: 'aligner',
      declaration: true,
      state: 'approved',                  // skipping straight past planning
    },
  });
  assert.equal(store._data.cases.find((c) => c.ref === body.ref).state, 'created');
});

test('two cases created in the same second get different references', async () => {
  const { app } = portal();
  const mk = () => call(app, 'POST', '/api/cases', {
    as: 'dentist',
    body: { patient_id: 'pt-1', dentist_id: 'd-1', supply_type: 'full', product: 'aligner', declaration: true },
  });
  const [a, b] = await Promise.all([mk(), mk()]);
  assert.notEqual(a.body.ref, b.body.ref);
});

test('a body that is not right is refused in plain words', async () => {
  const { app } = portal();
  const { status, body } = await call(app, 'POST', '/api/cases', {
    as: 'dentist',
    body: { patient_id: 'pt-1', supply_type: 'sideways' },
  });
  assert.equal(status, 400);
  assert.equal(body.error, 'Some of that is not right.');
  const fields = body.details.map((d) => d.field).sort();
  assert.deepEqual(fields, ['product', 'supply_type']);
});

test('Management may read a case and may not create one', async () => {
  const { app } = portal();
  assert.equal((await call(app, 'GET', '/api/cases', { as: 'management' })).status, 200);
  const r = await call(app, 'POST', '/api/cases', {
    as: 'management',
    body: { patient_id: 'pt-1', dentist_id: 'd-1', supply_type: 'full', product: 'aligner', declaration: true },
  });
  assert.equal(r.status, 403);
  assert.match(r.body.error, /may only read cases/);
});

// --- state, the only way anything moves -----------------------------------

test('a case moves when it should, and the trail records it', async () => {
  const { app, store } = portal();
  const { status, body } = await call(app, 'POST', '/api/cases/AVM-2026-0884/state', {
    as: 'dentist',
    body: { to: 'records_complete' },
  });
  assert.equal(status, 200);
  assert.equal(body.state, 'records_complete');

  const event = store.events.at(-1);
  assert.equal(event.action, 'case.state');
  assert.equal(event.before, 'created');
  assert.equal(event.after, 'records_complete');
  assert.equal(event.actor_id, 'u-22');
  assert.equal(event.release, '0.1.0-test');
});

test('the case with no prescription sheet is refused, and told why', async () => {
  const { app } = portal();
  const { status, body } = await call(app, 'POST', '/api/cases/AVM-2026-0901/state', {
    as: 'dentist',
    body: { to: 'records_complete' },
  });
  assert.equal(status, 409);
  assert.match(body.error, /no chief concern/);
});

test('a move this role does not make is 403, not 409', async () => {
  const { app } = portal();
  // The dentist sealed this plan. Releasing it for production is the
  // partner's act and starting production is the factory's, and neither
  // becomes the dentist's because they signed the clinical half.
  const { status, body } = await call(app, 'POST', '/api/cases/AVM-2026-0869/state', {
    as: 'dentist',
    body: { to: 'released' },
  });
  assert.equal(status, 403);
  assert.match(body.error, /is for partner/);
});

test('a state the entity never has is refused', async () => {
  const { app } = portal();
  const { status, body } = await call(app, 'POST', '/api/cases/AVM-2026-0884/state', {
    as: 'dentist',
    body: { to: 'shipped' },
  });
  assert.equal(status, 409);
  assert.match(body.error, /never in a state called shipped/);
});

test('a move on another partner case reads as absent', async () => {
  const { app, store } = portal();
  const before = store._data.cases.find((c) => c.ref === 'AVM-2026-0877').state;
  const { status } = await call(app, 'POST', '/api/cases/AVM-2026-0877/state', {
    as: 'dentist',
    body: { to: 'approved' },
  });
  assert.equal(status, 404);
  assert.equal(store._data.cases.find((c) => c.ref === 'AVM-2026-0877').state, before);
});

test('a refused move writes nothing and leaves no audit event', async () => {
  const { app, store } = portal();
  const n = store.events.length;
  await call(app, 'POST', '/api/cases/AVM-2026-0901/state', {
    as: 'dentist', body: { to: 'records_complete' },
  });
  assert.equal(store._data.cases.find((c) => c.ref === 'AVM-2026-0901').state, 'created');
  assert.equal(store.events.length, n, 'a refusal wrote an audit event');
});

test('saying nothing about which state is a 400, not a guess', async () => {
  const { app } = portal();
  const { status } = await call(app, 'POST', '/api/cases/AVM-2026-0884/state', {
    as: 'dentist', body: {},
  });
  assert.equal(status, 400);
});

// --- the edges ------------------------------------------------------------

test('an unknown api path is a JSON 404, never a page', async () => {
  const { app } = portal();
  const { status, body } = await call(app, 'GET', '/api/nothing-here');
  assert.equal(status, 404);
  assert.equal(body.error, 'No such endpoint.');
});

test('a bad token is 401 and not a crash', async () => {
  const { app } = portal();
  const { status } = await call(app, 'GET', '/api/cases', { as: 'not-a-user' });
  assert.equal(status, 401);
});

test('health says which store it is running on', async () => {
  const { app } = portal();
  const { body } = await call(app, 'GET', '/api/health');
  assert.equal(body.status, 'ok');
  assert.equal(body.store, 'memory');
  assert.equal(body.release, '0.1.0-test');
});

// --- the audit trail, read back -------------------------------------------

test('the audit trail records what happened and who did it', async () => {
  const { app } = portal();
  await call(app, 'POST', '/api/cases/AVM-2026-0884/state', {
    as: 'dentist', body: { to: 'records_complete' },
  });

  const { status, body } = await call(app, 'GET', '/api/audit', { as: 'admin' });
  assert.equal(status, 200);
  const e = body.rows.find((x) => x.action === 'case.state');
  assert.ok(e, 'the state change is not in the trail');
  assert.equal(e.actor_id, 'u-22');
  assert.equal(e.release, '0.1.0-test');
});

test('what happened to one record, oldest first', async () => {
  const { app } = portal();
  await call(app, 'POST', '/api/cases/AVM-2026-0884/state', {
    as: 'dentist', body: { to: 'records_complete' },
  });
  const { body } = await call(app, 'GET', '/api/audit/case/AVM-2026-0884', { as: 'admin' });
  assert.equal(body.ref, 'AVM-2026-0884');
  assert.ok(body.events.length >= 1);
  assert.equal(body.events[0].entity, 'case');
});

test('only the roles with access to the access area read the trail', async () => {
  const { app } = portal();
  for (const who of ['partnerA', 'accounts', 'quality', 'salesHead', 'operator']) {
    const r = await call(app, 'GET', '/api/audit', { as: who });
    assert.ok(r.status === 403 || r.status === 404, `${who} read the audit trail`);
  }
  assert.equal((await call(app, 'GET', '/api/audit', { as: 'management' })).status, 200);
});

test('there is no route that writes to the audit trail', async () => {
  const { app } = portal();
  const r = await call(app, 'POST', '/api/audit', {
    as: 'super', body: { action: 'invented', entity: 'case' },
  });
  assert.ok(r.status === 404 || r.status === 405);
});

// --- the chain: a record is not born alone --------------------------------
//
// Added 05-12-2026 after an audit found that a patient belonged to a partner
// and to no clinician, and that a case took its patient id on trust. Both
// were invisible: every test passed, because nothing asked.

test('a case cannot name a patient who does not exist', async () => {
  const { app } = portal();
  const { status } = await call(app, 'POST', '/api/cases', {
    as: 'dentist',
    body: { patient_id: 'pt-nobody', supply_type: 'full', product: 'aligner', declaration: true },
  });
  assert.equal(status, 404);
});

test('a case cannot name a patient on another dentist\'s chair', async () => {
  const { app } = portal();
  // pt-3 is Northline's, on d-9's chair. The signed-in dentist is d-1.
  const { status } = await call(app, 'POST', '/api/cases', {
    as: 'dentist',
    body: { patient_id: 'pt-3', supply_type: 'full', product: 'aligner', declaration: true },
  });
  // Not 403: saying "not yours" would confirm the patient exists.
  assert.equal(status, 404);
});

test('a patient a dentist adds is admitted to their own chair', async () => {
  const { app, store } = portal();
  const { status, body } = await call(app, 'POST', '/api/patients', {
    as: 'dentist',
    body: {
      patient_code: 'CO-777', patient_name: 'Sample Patient Z',
      consent: true, consent_method: 'in_person',
    },
  });
  assert.equal(status, 201);
  const row = store._data.patients.find((p) => p.ref === body.ref);
  assert.equal(row.dentist_id, 'd-1');
  assert.equal(row.partner_id, 'p-coastal');     // from the chair, not the token
});

test('a partner adding a patient has to name one of its own dentists', async () => {
  const { app } = portal();
  const none = await call(app, 'POST', '/api/patients', {
    as: 'partnerA',
    body: {
      patient_code: 'CO-778', patient_name: 'Sample Patient Y',
      consent: true, consent_method: 'in_person',
    },
  });
  assert.equal(none.status, 400);
  assert.match(none.body.error, /Name the treating dentist/);

  // Another partner's dentist is not refused, it is not found.
  const theirs = await call(app, 'POST', '/api/patients', {
    as: 'partnerA',
    body: {
      dentist_id: 'd-9', patient_code: 'CO-779', patient_name: 'Sample Patient X',
      consent: true, consent_method: 'in_person',
    },
  });
  assert.equal(theirs.status, 404);
});

test('every patient in the sample harness has a chair', async () => {
  const { store } = portal();
  for (const p of store._data.patients) {
    assert.ok(p.dentist_id, `${p.ref} has no dentist`);
    const chair = store._data.dentists.find((d) => d._id === p.dentist_id);
    assert.ok(chair, `${p.ref} names a dentist that does not exist`);
    assert.equal(chair.partner_id, p.partner_id,
      `${p.ref} and its dentist disagree about the partner`);
  }
});

test('every case agrees with its patient about the chair and the partner', async () => {
  const { store } = portal();
  for (const c of store._data.cases) {
    const p = store._data.patients.find((x) => x._id === c.patient_id);
    assert.ok(p, `${c.ref} names a patient that does not exist`);
    assert.equal(p.dentist_id, c.dentist_id, `${c.ref} and its patient disagree about the dentist`);
    assert.equal(p.partner_id, c.partner_id, `${c.ref} and its patient disagree about the partner`);
  }
});
