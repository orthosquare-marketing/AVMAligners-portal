// The head of the factory.
//
// Added 05-12-2026. Manthan runs inventory, production, manufacturing,
// quality, dispatch and purchase. The nearest role before this was
// Production — Head, which reads quality, stock and dispatch without being
// able to act in any of them: the letters said he could look and the moves
// said somebody else had to press.
//
// Two things are worth holding still. The first is that his reach stops at
// the factory door — no partner, no money, no leads. The second is that the
// quality letter is Full, which is a decision and not an oversight, so it is
// written down here with the reason rather than discovered later by an
// auditor.

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  can, ACCESS, ACCESS_GRID, AREAS, LIFECYCLES, byKey, CODES,
} from '../src/index.js';

const head = { id: 'u-24', role: 'factory_head', level: 65 };

test('the factory head exists, above the stage heads he runs', () => {
  const role = byKey.factory_head;
  assert.ok(role, 'there is no factory head');
  assert.equal(role.scope, 'stage');
  assert.ok(role.level > byKey.production_head.level, 'the head does not outrank production');
  assert.ok(role.level > byKey.quality.level);
  assert.ok(role.level < byKey.management.level, 'the factory head outranks Management');
});

test('he may act in all four factory areas', () => {
  for (const area of ['production', 'quality', 'stock', 'dispatch']) {
    assert.equal(ACCESS_GRID.factory_head[area], ACCESS.FULL, `${area} is not his to run`);
    assert.equal(can(head, area, 'approve').ok, true, `he cannot approve in ${area}`);
  }
});

test('and reads the clinical record without being able to touch it', () => {
  // He has to know what a case is and that its plan was sealed. He is not a
  // clinician and the seal is not his.
  assert.equal(can(head, 'cases', 'read').ok, true);
  assert.equal(can(head, 'cases', 'update').ok, false);
  assert.equal(can(head, 'approval', 'read').ok, true);
  assert.equal(can(head, 'approval', 'approve').ok, false);
});

test('his reach stops at the factory door', () => {
  // A factory head has no more business in anybody's money or in the
  // partner book than an operator does. Scope would stop him anyway; the
  // grid stops him first, which is the cheaper of the two to read.
  for (const area of ['access', 'partners', 'leads', 'sales', 'money', 'support']) {
    assert.equal(ACCESS_GRID.factory_head[area], ACCESS.NONE, `${area} is not the factory's`);
    assert.equal(can(head, area, 'read').ok, false, `he can read ${area}`);
  }
});

test('the access area cannot be reached by him at any level', () => {
  const r = can(head, 'access', 'read');
  assert.equal(r.ok, false);
  assert.ok([CODES.NO_ACCESS, CODES.RESERVED].includes(r.code), r.code);
});

test('every move the floor makes, the head can make too', () => {
  // The point of the role. A head whose letters say Full and whose lifecycle
  // says somebody else has to press is a head in name only — which is what
  // Production — Head was for quality, stock and dispatch.
  const floor = ['production_head', 'operator', 'quality', 'inventory', 'dispatch'];
  const factoryEntities = ['print_order', 'batch', 'material_lot', 'box', 'nonconformance'];

  const missing = [];
  for (const entity of factoryEntities) {
    for (const move of LIFECYCLES[entity].moves) {
      const by = move.by ?? [];
      // Only the moves the floor roles make. A move reserved to Admin or to
      // Logistics is not the factory head's to take over.
      if (!by.some((r) => floor.includes(r))) continue;
      if (!by.includes('factory_head')) {
        missing.push(`${entity}: ${move.from.join('|')} -> ${move.to}`);
      }
    }
  }
  assert.deepEqual(missing, [], `the factory head cannot make: ${missing.join('; ')}`);
});

test('he starts production on a case, and can dispatch it', () => {
  const moves = LIFECYCLES.case.moves.filter((m) => (m.by ?? []).includes('factory_head'));
  const tos = moves.map((m) => m.to);
  assert.ok(tos.includes('in_production'), 'the factory head cannot start production');
  assert.ok(tos.includes('dispatched'), 'the factory head cannot dispatch');
  // And nothing clinical or commercial came along with it.
  for (const m of moves) {
    assert.ok(!['approved', 'closed', 'cancelled'].includes(m.to),
      `the factory head was given the case move to ${m.to}`);
  }
});

test('starting production still needs both gates', () => {
  // Being the head of the factory is not a way around the dentist's seal or
  // the channel partner's release.
  const start = LIFECYCLES.case.moves.find(
    (m) => m.to === 'in_production' && (m.by ?? []).includes('factory_head'),
  );
  assert.deepEqual([...(start.needs ?? [])].sort(), ['partner_released', 'plan_approved']);
});

test('the grid row is twelve letters, like every other', () => {
  assert.equal(Object.keys(ACCESS_GRID.factory_head).length, AREAS.length);
});
