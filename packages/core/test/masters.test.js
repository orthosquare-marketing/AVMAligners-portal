// Who owns the masters.
//
// Gaurav, 07-12-2026: "I want admin or super admin to have complete control
// over the masters." The obvious way to do that would have been to give the
// Admin row Full on every area — and that would also have given an
// administrator write on a patient's clinical record and the verb that seals
// a treatment plan. The seal is the treating dentist's in law. So the masters
// became a book of their own, appended thirteenth, and this file holds the
// three things that can quietly stop being true afterwards:
//
//   1. that Admin and Super Admin really do reach every master, including one
//      added next month by somebody who never reads this file;
//   2. that Management still presses nothing, because their say over money is
//      an approval in a lifecycle and not a write letter;
//   3. that every owner named in MASTERS is a role that exists and can reach
//      the area — an owner who cannot open the screen is a list with nobody
//      keeping it.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  MASTERS, MASTER_KEYS, MASTER_FULL, mayWriteMaster, masterOwners,
  ACCESS_GRID, ACCESS, AREAS, JOURNEY, LOGIN_KEYS,
} from '../src/constants.js';

test('the masters are a book of their own, appended and not inserted', () => {
  assert.ok(AREAS.includes('masters'));
  // Appended, because the position of an area is the position of its letter
  // in every row: inserting one shifts every role's permissions by a column.
  assert.equal(AREAS[AREAS.length - 1], 'masters');
  // And in the menu, beside administration, because a list is set up once and
  // read a thousand times.
  assert.ok(JOURNEY.includes('masters'));
  assert.deepEqual([...JOURNEY].sort(), [...AREAS].sort());
});

test('Admin and Super Admin reach every master, including one added later', () => {
  for (const role of MASTER_FULL) {
    assert.equal(ACCESS_GRID[role].masters, ACCESS.FULL,
      `${role} must hold the masters area Full`);
    for (const key of MASTER_KEYS) {
      assert.ok(mayWriteMaster(role, key), `${role} cannot write ${key}`);
    }
  }
  // The point of the previous loop: it is written against MASTER_KEYS rather
  // than a list copied out here, so a master added tomorrow is covered
  // without anybody remembering to come back.
  assert.ok(MASTER_KEYS.length >= 20);
});

test('Admin holds the masters without holding the clinical seal', () => {
  // The whole reason the area exists. If this ever passes by accident —
  // because somebody widened the Admin row instead of using this area — the
  // next assertion is what catches it.
  assert.equal(ACCESS_GRID.admin.masters, ACCESS.FULL);
  assert.ok(ACCESS_GRID.admin.approval < ACCESS.WRITE,
    'Admin must not be able to approve a treatment plan');
  assert.ok(ACCESS_GRID.admin.cases < ACCESS.WRITE,
    'Admin must not be able to write a patient record');
});

test('Management reads the masters and presses nothing', () => {
  assert.equal(ACCESS_GRID.management.masters, ACCESS.READ);
  for (const key of MASTER_KEYS) {
    assert.ok(!mayWriteMaster('management', key),
      `Management must not write ${key} — their say is an approval, not a letter`);
  }
  // Their say over money is expressed, and expressed somewhere real.
  const money = ['cancellation_terms', 'branding_charges', 'discount_limit'];
  for (const key of money) {
    assert.deepEqual(MASTERS[key].approved_by, ['management'],
      `${key} decides money, so Management must be named as its approver`);
  }
});

test('every owner named is a real login that can open the screen', () => {
  const missing = [];
  for (const [key, m] of Object.entries(MASTERS)) {
    for (const role of m.owners ?? []) {
      if (!LOGIN_KEYS.includes(role)) { missing.push(`${key}: no such role ${role}`); continue; }
      // An owner who cannot reach the area is a list with nobody keeping it,
      // and it fails silently: the screen is simply not in their menu.
      if ((ACCESS_GRID[role]?.masters ?? 0) < ACCESS.WRITE) {
        missing.push(`${key}: ${role} owns it but cannot write the masters area`);
      }
    }
    for (const role of m.approved_by ?? []) {
      if (!LOGIN_KEYS.includes(role)) missing.push(`${key}: no such approver ${role}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('a master with no owner is Admin\'s, and says so rather than only refusing', () => {
  // Four masters are deliberately ownerless: each one decides who sees what,
  // which is Admin's alone.
  const adminsAlone = ['document_types', 'holidays', 'hostname_brands', 'file_kinds'];
  for (const key of adminsAlone) {
    assert.deepEqual(masterOwners(key), [], `${key} should be Admin's alone`);
    assert.ok(mayWriteMaster('admin', key));
    assert.ok(!mayWriteMaster('accounts', key));
  }
  // And the question answers for a key nobody has heard of, rather than
  // throwing on a screen.
  assert.deepEqual(masterOwners('not_a_master'), []);
  assert.ok(!mayWriteMaster('accounts', 'not_a_master'));
  assert.ok(mayWriteMaster('super_admin', 'not_a_master'));
});

test('nobody but Admin and Super Admin can write somebody else\'s master', () => {
  for (const [key, m] of Object.entries(MASTERS)) {
    for (const role of LOGIN_KEYS) {
      if (MASTER_FULL.includes(role)) continue;
      const owns = (m.owners ?? []).includes(role);
      assert.equal(mayWriteMaster(role, key), owns,
        `${role} / ${key}: write should be ${owns}`);
    }
  }
});
