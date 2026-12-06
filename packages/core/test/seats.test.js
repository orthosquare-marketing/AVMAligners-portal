// One login, two seats — and never both at once.
//
// A dentist who also buys from us signs in once and moves between the partner
// side and the dentist side. These hold the property the whole design rests
// on: the seat **replaces** the role, so no rule in the portal ever sees two
// roles, and a partner in the dentist seat gets one chair rather than the
// account's whole book.

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SECOND_SEATS, secondSeatIsSound, seatsFor, seatFor,
  can, scopeFor, isDenied, ACCESS_GRID,
} from '../src/index.js';

/** One person: a treating dentist who also holds a distributor account. */
const both = {
  id: 'u-99', role: 'partner', second_seat: 'dentist',
  partner_id: 'p-coastal', dentist_id: 'd-shah',
};
const partnerOnly = { id: 'u-07', role: 'partner', partner_id: 'p-coastal' };

test('the pairs are the two sides of one commercial fact, and nothing else', () => {
  assert.deepEqual(Object.keys(SECOND_SEATS).sort(), ['dentist', 'partner']);
  assert.deepEqual(SECOND_SEATS.partner, ['dentist']);
  assert.deepEqual(SECOND_SEATS.dentist, ['partner']);
});

test('one seat is the ordinary case and passes', () => {
  assert.equal(secondSeatIsSound(partnerOnly).ok, true);
  assert.deepEqual(seatsFor(partnerOnly), ['partner']);
});

test('a dentist who also buys from us holds both seats', () => {
  assert.equal(secondSeatIsSound(both).ok, true);
  assert.deepEqual(seatsFor(both), ['partner', 'dentist']);
});

test('a seat is refused without the record its scope hangs on', () => {
  // Otherwise the person switches and finds an empty portal, which reads as
  // a fault rather than as a login that was set up incompletely.
  const noChair = { ...both, dentist_id: null };
  const r = secondSeatIsSound(noChair);
  assert.equal(r.ok, false);
  assert.match(r.reason, /dentist record/);

  const noAccount = { ...both, partner_id: null };
  assert.match(secondSeatIsSound(noAccount).reason, /partner account/);
});

test('an unsound second seat is not offered rather than half-working', () => {
  assert.deepEqual(seatsFor({ ...both, dentist_id: null }), ['partner']);
});

test('only the named pairs are allowed', () => {
  // The point of a closed list: a second seat is a fact about a person, not
  // a way to assemble permissions.
  for (const seat of ['accounts', 'admin', 'sales_head', 'planner', 'dispatch']) {
    const r = secondSeatIsSound({ ...both, role: 'partner', second_seat: seat });
    assert.equal(r.ok, false, `${seat} should not be a second seat for a partner`);
  }
});

test('no role in the pair list touches the access area', () => {
  // CLAUDE.md, without exception: the access area is never granted to another
  // role, at any level, by anybody. A seat holding access could issue itself
  // a third.
  //
  // Asserted against SECOND_SEATS itself rather than by calling the rule with
  // Admin, because the closed list refuses Admin before the access check is
  // reached — so that call proves the list, not the invariant, and the
  // invariant would have no test at all. This one fails the day somebody adds
  // a pair involving a role that holds access, which is the only day it
  // matters.
  for (const [first, seconds] of Object.entries(SECOND_SEATS)) {
    for (const role of [first, ...seconds]) {
      assert.equal(
        ACCESS_GRID[role].access, 0,
        `${role} is in the second-seat list and holds access`,
      );
    }
  }
});

test('a role outside the list cannot hold a second seat at all', () => {
  const r = secondSeatIsSound({
    id: 'u-1', role: 'admin', second_seat: 'partner', partner_id: 'p-1',
  });
  assert.equal(r.ok, false);
  assert.match(r.reason, /cannot hold a second seat/);
});

test('the same role twice is not two seats', () => {
  const r = secondSeatIsSound({ ...both, second_seat: 'partner' });
  assert.equal(r.ok, false);
  assert.match(r.reason, /different role/);
});

// --- which seat is acting --------------------------------------------------

test('nothing asked means the first seat', () => {
  const r = seatFor(both);
  assert.equal(r.role, 'partner');
  assert.equal(r.second, false);
});

test('asking for the second seat gets it, and says it is the second', () => {
  const r = seatFor(both, 'dentist');
  assert.equal(r.ok, true);
  assert.equal(r.role, 'dentist');
  assert.equal(r.second, true, 'the trail has to be able to say which seat acted');
});

test('a seat this login does not hold is refused, not quietly swapped', () => {
  // A silent fall back to the first seat would mean somebody who believes
  // they are acting as the dentist is in fact acting as the partner — a trail
  // that lies about who did something.
  const r = seatFor(both, 'accounts');
  assert.equal(r.ok, false);
  assert.match(r.reason, /no Accounts seat/i);

  const one = seatFor(partnerOnly, 'dentist');
  assert.equal(one.ok, false);
});

// --- the property the design rests on --------------------------------------

test('the seat replaces the role: no union of two roles exists', () => {
  // Raising a case is the treating dentist's alone (SOLE_AUTHORITY), and the
  // partner seat must not acquire it by sitting beside a dentist seat.
  const asPartner = { ...both, role: seatFor(both, 'partner').role };
  const asDentist = { ...both, role: seatFor(both, 'dentist').role };

  // Approval is the dentist's and stays the dentist's.
  assert.equal(can(asDentist, 'approval', 'approve', 'M12').ok, true);
  assert.equal(can(asPartner, 'approval', 'approve', 'M12').ok, false);

  // Money is the partner's side, and the dentist seat does not reach it.
  const partnerMoney = can(asPartner, 'money', 'read', 'M22').ok;
  const dentistMoney = can(asDentist, 'money', 'read', 'M22').ok;
  assert.equal(partnerMoney, true);
  assert.equal(dentistMoney, false, 'the chair is not the book');
});

test('in the dentist seat the person sees one chair, not the account', () => {
  // The reason the seat is a replacement and not an addition. A dentist who
  // could read every other dentist's patients because they share a
  // distributor is a patient-data problem wearing a convenience's clothes.
  const asDentist = { ...both, role: 'dentist' };
  assert.deepEqual(scopeFor(asDentist, 'patients'), { dentist_id: 'd-shah' });

  const asPartner = { ...both, role: 'partner' };
  assert.deepEqual(scopeFor(asPartner, 'patients'), { partner_id: 'p-coastal' });

  // And neither seat reaches the factory.
  assert.equal(isDenied(scopeFor(asDentist, 'lots')), true);
  assert.equal(isDenied(scopeFor(asPartner, 'lots')), true);
});
