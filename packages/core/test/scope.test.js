import { test } from 'node:test';
import assert from 'node:assert/strict';

import { scopeFor, scopedQuery, isDenied, LOGIN_KEYS } from '../src/index.js';
import { USERS } from './fixtures.js';

// The check CLAUDE.md asks for on every record type: another user cannot see
// this. Here it is at the level the rest of the system inherits it from.

test('a partner sees only its own records', () => {
  const q = scopeFor(USERS.partnerA, 'cases');
  assert.deepEqual(q, { partner_id: 'p-coastal' });
});

test('one partner cannot reach another partner records', () => {
  const a = scopedQuery(USERS.partnerA, 'cases', { _id: 'c-877' });  // Northline case
  // The id is in the query, but so is the partner, so it cannot match.
  assert.equal(a.partner_id, 'p-coastal');
  assert.equal(a._id, 'c-877');

  const b = scopedQuery(USERS.partnerB, 'cases', { _id: 'c-884' });  // Coastal case
  assert.equal(b.partner_id, 'p-northline');
});

test('a filter cannot widen scope', () => {
  // Somebody passes partner_id in the filter, hoping to look elsewhere.
  const q = scopedQuery(USERS.partnerA, 'cases', { partner_id: 'p-northline' });
  assert.equal(q.partner_id, 'p-coastal', 'scope must win');
});

test('a partner cannot reach the factory collections at all', () => {
  for (const c of ['batches', 'machines', 'material_lots', 'purchase_orders']) {
    assert.ok(isDenied(scopeFor(USERS.partnerA, c)), `${c} was reachable`);
  }
});

test('scope fails closed when the user is missing what it needs', () => {
  assert.ok(isDenied(scopeFor(USERS.partnerNoAccount, 'cases')));
  assert.ok(isDenied(scopeFor(USERS.salesHeadNoTerritory, 'partners')));
  assert.ok(isDenied(scopeFor(null, 'cases')));
  assert.ok(isDenied(scopeFor({ role: 'marketing' }, 'cases')));
});

test('no role falls back to everything by accident', () => {
  // Only the three 'all' roles may ever produce an empty fragment on a
  // partner-owned collection.
  const open = LOGIN_KEYS.filter((role) => {
    const q = scopeFor({ role, id: 'x', partner_id: 'p', territories: ['t'], stations: ['s'] }, 'partners');
    return !isDenied(q) && Object.keys(q).length === 0;
  });
  assert.deepEqual(open.sort(), ['accounts', 'admin', 'management', 'super_admin', 'support']);
});

test('a sales head sees their territories, a member sees only their own', () => {
  assert.deepEqual(scopeFor(USERS.salesHead, 'partners'), {
    territory: { $in: ['west', 'south'] },
  });
  assert.deepEqual(scopeFor(USERS.salesMember, 'partners'), { owner_id: 'u-06' });
});

test('Business Development loses sight of a lead once it is with sales', () => {
  const q = scopeFor(USERS.bizdev, 'leads');
  assert.deepEqual(q.state.$in, ['new', 'contacted', 'qualified']);
  assert.ok(!q.state.$in.includes('with_sales'));
  assert.ok(isDenied(scopeFor(USERS.bizdev, 'cases')));
});

test('the orthodontist sees the approval queue, not the planner drafts', () => {
  const q = scopeFor(USERS.orthodontist, 'plans');
  const states = q.$or.map((c) => c.state).filter(Boolean);
  assert.ok(states.includes('waiting_approval'));
  assert.ok(!states.includes('draft'));
});

test('an operator sees only their own station', () => {
  assert.deepEqual(scopeFor(USERS.operator, 'batches'), { station: { $in: ['trim-1'] } });
});

test('Accounts cannot reach the factory, Support cannot reach money records', () => {
  assert.ok(isDenied(scopeFor(USERS.accounts, 'batches')));
  assert.ok(isDenied(scopeFor(USERS.accounts, 'material_lots')));
  assert.ok(isDenied(scopeFor(USERS.support, 'invoices')));
});

test('Super Admin, Admin and Management see everything', () => {
  for (const u of [USERS.super, USERS.admin, USERS.management]) {
    assert.deepEqual(scopeFor(u, 'cases'), {});
    assert.deepEqual(scopeFor(u, 'batches'), {});
  }
});
