// A notice leaves the portal. Everything about it has to be true outside.
//
// Inside the portal a dentist may read their patient's name, because scope
// says so and every route checks. An email and a WhatsApp message travel out
// past all of that, and nothing follows them. So the rules here are not
// stylistic: a patient's name in an outbound message cannot be withdrawn,
// and the DPDP position the portal has taken would be broken by one careless
// template.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  LIFECYCLES, LOGINS,
  NOTICES, NOTICE_VARS, URGENCIES,
  channelsFor, noticesFor, varsFor,
} from '../src/index.js';

const ROLES = new Set(LOGINS.map((l) => l.key));

test('every notice is keyed on a move the lifecycle actually has', () => {
  const wrong = [];
  for (const key of Object.keys(NOTICES)) {
    const [entity, state] = key.split('.');
    const spec = LIFECYCLES[entity];
    if (!spec) { wrong.push(`${key}: no lifecycle named ${entity}`); continue; }
    if (!spec.states.includes(state)) { wrong.push(`${key}: no such state`); continue; }
    // And something has to be able to arrive at it, or the notice can never
    // fire. A notice on an unreachable state is a message nobody will ever
    // get, which looks exactly like a message that works.
    const reachable = (spec.moves ?? []).some((m) => m.to === state);
    if (!reachable && spec.start !== state) wrong.push(`${key}: nothing moves to this state`);
  }
  assert.deepEqual(wrong, [], wrong.join('\n  '));
});

test('every notice names a real role and a real urgency', () => {
  const wrong = [];
  for (const [key, list] of Object.entries(NOTICES)) {
    for (const n of list) {
      const [kind, name] = n.to.split(':');
      if (!['rel', 'role', 'self'].includes(kind)) wrong.push(`${key}: ${n.to}`);
      if (kind === 'role' && !ROLES.has(name)) wrong.push(`${key}: no role ${name}`);
      if (!URGENCIES.includes(n.urgency)) wrong.push(`${key}: urgency ${n.urgency}`);
      if (!n.say?.startsWith('notice.')) wrong.push(`${key}: ${n.say} is not a notice key`);
    }
  }
  assert.deepEqual(wrong, [], wrong.join('\n  '));
});

test('the person who made the move is not among those told', () => {
  // Not a thing this table can state, so it is stated as a shape: every
  // notice is addressed to somebody, and the api layer drops the actor. What
  // this checks is that no notice is addressed to nobody, which would be a
  // message quietly going nowhere.
  for (const [key, list] of Object.entries(NOTICES)) {
    assert.ok(list.length > 0, `${key} tells nobody`);
  }
});

test('a channel is earned, not assumed', () => {
  assert.deepEqual(channelsFor('news'), { bell: true, email: false, whatsapp: false });
  assert.deepEqual(channelsFor('action'), { bell: true, email: true, whatsapp: false });
  assert.deepEqual(channelsFor('urgent'), { bell: true, email: true, whatsapp: true });

  // Nothing is sendable that is not also visible in the portal. If this ever
  // goes false, somebody has been told something they cannot go and read.
  for (const u of URGENCIES) assert.equal(channelsFor(u).bell, true, u);
});

test('WhatsApp is kept for the few things worth interrupting somebody over', () => {
  const urgent = [];
  for (const [key, list] of Object.entries(NOTICES)) {
    for (const n of list) if (n.urgency === 'urgent') urgent.push(key);
  }
  // A channel used for everything is a channel people mute, after which it
  // carries nothing. The exact number will move as the portal grows; the
  // point of the check is that it cannot drift to "most of them" unnoticed.
  assert.ok(
    urgent.length <= Object.keys(NOTICES).length / 3,
    `${urgent.length} of ${Object.keys(NOTICES).length} notices send WhatsApp: ${[...new Set(urgent)].join(', ')}`,
  );
});

// --- the rule that cannot be got wrong ------------------------------------

test('a patient.s name can never reach a notice', () => {
  const forbidden = ['name', 'patient_name', 'dentist_name', 'guardian_name', 'email', 'phone', 'mobile'];
  for (const f of forbidden) {
    assert.ok(
      !NOTICE_VARS.includes(f),
      `${f} is on the notice allowlist — an outbound message would carry it past every scope check`,
    );
  }
});

test('varsFor drops anything not on the allowlist, however it is handed in', () => {
  const vars = varsFor({
    _id: 'c1',
    ref: 'AVM-2026-0884',
    patient_code: 'PT-0007',
    patient_name: 'A real person',
    name: 'A real person',
    phone: '9820000000',
    email: 'someone@example.com',
    state_reason: 'Upper arch unclear',
  }, {
    // Even passed in deliberately by a caller, which is the realistic way
    // this mistake gets made.
    patient_name: 'A real person',
    days: 9,
  });

  assert.equal(vars.ref, 'AVM-2026-0884');
  assert.equal(vars.patient_code, 'PT-0007');
  assert.equal(vars.days, 9);
  assert.equal(vars.reason, 'Upper arch unclear');

  for (const k of ['patient_name', 'name', 'phone', 'email']) {
    assert.equal(vars[k], undefined, `${k} must not survive into a notice`);
  }
  assert.ok(
    Object.keys(vars).every((k) => NOTICE_VARS.includes(k)),
    `vars carried something off the allowlist: ${Object.keys(vars).join(', ')}`,
  );
});

test('every notice names the screen that deals with it', () => {
  // A line in the bell that cannot be opened tells you something happened
  // and leaves you to go and look for it. And the screen is per *recipient*:
  // a sealed plan sends the partner to their cases to order it and the
  // planner to their own queue, so one module for the whole notice would
  // send one of the two to the wrong place.
  const missing = [];
  for (const [key, list] of Object.entries(NOTICES)) {
    for (const n of list) {
      if (!n.module || !/^M\d\d$/.test(n.module)) missing.push(`${key} → ${n.say}`);
    }
  }
  assert.deepEqual(missing, [], `notices with nowhere to go: ${missing.join(', ')}`);
});

test('a plan.s reference is the case it belongs to', () => {
  // A plan carries no `ref` of its own; a dentist and a partner both call it
  // by the case. Without this a sealed-plan notice read "a plan has been
  // approved" and named no case at all.
  const out = noticesFor('plan', 'approved', {
    _id: 'pl-1', case_ref: 'AVM-2026-0869', partner_id: 'p1', planner_id: 'u-10',
  });
  assert.equal(out[0].ref, 'AVM-2026-0869');
  assert.equal(out[0].vars.ref, 'AVM-2026-0869');
});

test('a notice carries the reference, so the reader knows which case', () => {
  const out = noticesFor('plan', 'waiting_approval', {
    _id: 'pl1', ref: 'AVM-2026-0884', dentist_id: 'd-rao', patient_code: 'PT-0007',
  });

  assert.equal(out.length, 1);
  assert.equal(out[0].to, 'rel:dentist_id');
  assert.equal(out[0].urgency, 'action');
  assert.equal(out[0].say, 'notice.planWaiting');
  assert.equal(out[0].ref, 'AVM-2026-0884');
  assert.equal(out[0].channels.email, true);
  assert.equal(out[0].channels.whatsapp, false, 'a plan to approve is a working day, not an emergency');
});

test('the two handovers the portal was blindest to now speak', () => {
  // A plan sealed by the dentist: the partner must order it or nothing is
  // made, and before this they were never told.
  const sealed = noticesFor('plan', 'approved', {
    _id: 'pl1', ref: 'AVM-2026-0884', partner_id: 'p1', planner_id: 'u-pl',
  });
  const partner = sealed.find((n) => n.to === 'rel:partner_id');
  assert.ok(partner, 'the partner is told their dentist sealed a plan');
  assert.equal(partner.urgency, 'action');

  // A plan sent back: the planner's queue is now wrong and the reason is the
  // whole message.
  const back = noticesFor('plan', 'draft', {
    _id: 'pl1', ref: 'AVM-2026-0884', planner_id: 'u-pl', state_reason: 'Lower arch needs a rescan',
  });
  const planner = back.find((n) => n.to === 'rel:planner_id');
  assert.ok(planner);
  assert.equal(planner.vars.reason, 'Lower arch needs a rescan');
});

test('a move nobody needs to hear about raises nothing', () => {
  assert.deepEqual(noticesFor('batch', 'printing', { _id: 'b1' }), []);
  assert.deepEqual(noticesFor('case', 'in_planning', { _id: 'c1' }), []);
  assert.deepEqual(noticesFor('nothing', 'at_all', { _id: 'x' }), []);
});
