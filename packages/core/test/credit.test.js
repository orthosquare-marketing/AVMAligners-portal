// Aligner credit, as arithmetic.
//
// The rules in here decide whether a partner can have trays made, so each of
// them is tested against the ways a block of aligners gets miscounted in
// practice: a single-arch case charged double, the same twenty sets ordered
// twice because somebody refreshed, a release past the end of the plan, a
// balance read from rows a newer version wrote.

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  alignersFor, balanceOf, creditCovers, releaseFitsPlan, alreadyReleased,
  mayRelease, CREDIT_KINDS, ADDS, REMOVES, NEEDS_REASON,
} from '../src/rules/credit.js';

// --- the kinds ------------------------------------------------------------

test('every kind has a sign, and the signs are not stored on the rows', () => {
  for (const [kind, sign] of Object.entries(CREDIT_KINDS)) {
    assert.ok(sign === 1 || sign === -1, `${kind} has no usable sign`);
  }
  assert.deepEqual(ADDS.sort(), ['credited', 'purchased']);
  assert.deepEqual(REMOVES.sort(), ['consumed', 'written_off']);
  // The two that are somebody saying the ledger was wrong.
  assert.deepEqual(NEEDS_REASON.sort(), ['credited', 'written_off']);
});

// --- counting trays -------------------------------------------------------

test('a set is two trays on both arches and one on a single arch', () => {
  assert.equal(alignersFor({ arch: 'both', set_from: 1, set_to: 20 }), 40);
  assert.equal(alignersFor({ arch: 'upper', set_from: 1, set_to: 20 }), 20);
  assert.equal(alignersFor({ arch: 'lower', set_from: 1, set_to: 20 }), 20);
  // The one the arithmetic exists for: a single-arch case billed as if it
  // were two would charge the partner twice over, every case, quietly.
  assert.notEqual(
    alignersFor({ arch: 'upper', set_from: 1, set_to: 20 }),
    alignersFor({ arch: 'both', set_from: 1, set_to: 20 }),
  );
});

test('one set is one set, not nothing', () => {
  assert.equal(alignersFor({ arch: 'both', set_from: 7, set_to: 7 }), 2);
  assert.equal(alignersFor({ arch: 'upper', set_from: 7, set_to: 7 }), 1);
});

test('a range that makes no sense counts nothing rather than guessing', () => {
  assert.equal(alignersFor({ arch: 'both', set_from: 20, set_to: 1 }), 0);
  assert.equal(alignersFor({ arch: 'both', set_from: 0, set_to: 4 }), 0);
  assert.equal(alignersFor({ arch: 'both', set_from: -3, set_to: 4 }), 0);
  assert.equal(alignersFor({ arch: 'sideways', set_from: 1, set_to: 4 }), 0);
  assert.equal(alignersFor({ arch: 'both', set_from: 1.5, set_to: 4 }), 0);
  assert.equal(alignersFor({}), 0);
  assert.equal(alignersFor(), 0);
});

// --- the balance ----------------------------------------------------------

test('the balance is the sum of the rows', () => {
  const rows = [
    { kind: 'purchased', aligners: 500 },
    { kind: 'consumed', aligners: 40 },
    { kind: 'consumed', aligners: 40 },
    { kind: 'credited', aligners: 4 },
    { kind: 'written_off', aligners: 10 },
  ];
  const b = balanceOf(rows);
  assert.equal(b.added, 504);
  assert.equal(b.removed, 90);
  assert.equal(b.balance, 414);
  assert.equal(b.unknown, 0);
});

test('no rows is nothing, not an error', () => {
  assert.equal(balanceOf([]).balance, 0);
  assert.equal(balanceOf().balance, 0);
});

test('a row this version does not understand is counted as unknown, never guessed', () => {
  // A kind written by a newer release. Treating it as a debit or a credit on
  // a hunch would hand somebody a wrong figure with no sign that it was
  // wrong; leaving it out and saying so is the honest reading.
  const b = balanceOf([
    { kind: 'purchased', aligners: 100 },
    { kind: 'transferred', aligners: 50 },
    { kind: 'purchased', aligners: -5 },
    { kind: 'purchased', aligners: 'ten' },
    {},
  ]);
  assert.equal(b.balance, 100);
  assert.equal(b.unknown, 4);
});

// --- is there enough ------------------------------------------------------

test('a block covers what it covers, and names the shortfall when it does not', () => {
  const rows = [{ kind: 'purchased', aligners: 30 }];
  assert.equal(creditCovers(30, rows).ok, true);
  assert.equal(creditCovers(29, rows).ok, true);

  const short = creditCovers(40, rows);
  assert.equal(short.ok, false);
  assert.equal(short.code, 'GUARD');
  // The sentence has to carry the three numbers a person needs to act, or
  // the screen can only say "refused" and the partner telephones to ask why.
  assert.match(short.reason, /30 aligners left/);
  assert.match(short.reason, /needs 40/);
  assert.match(short.reason, /short by 10/);
});

test('an empty block covers nothing', () => {
  const r = creditCovers(2, []);
  assert.equal(r.ok, false);
  assert.match(r.reason, /0 aligners left/);
});

test('asking for nothing is a bad request, not a free release', () => {
  assert.equal(creditCovers(0, [{ kind: 'purchased', aligners: 100 }]).ok, false);
  assert.equal(creditCovers(-5, [{ kind: 'purchased', aligners: 100 }]).ok, false);
});

// --- inside the plan ------------------------------------------------------

const plan = { upper_count: 40, lower_count: 36 };

test('a release stays inside the arch counts the dentist approved', () => {
  assert.equal(releaseFitsPlan(plan, { arch: 'upper', set_from: 1, set_to: 40 }).ok, true);
  assert.equal(releaseFitsPlan(plan, { arch: 'lower', set_from: 1, set_to: 36 }).ok, true);
  assert.equal(releaseFitsPlan(plan, { arch: 'both', set_from: 1, set_to: 36 }).ok, true);
});

test('a set past the end of the plan does not exist', () => {
  const r = releaseFitsPlan(plan, { arch: 'upper', set_from: 38, set_to: 41 });
  assert.equal(r.ok, false);
  assert.match(r.reason, /40 upper sets/);
  assert.match(r.reason, /set 41 does not exist/);

  // Both arches: the shorter one decides, because a "both" release makes a
  // tray for each and the lower arch runs out first.
  const b = releaseFitsPlan(plan, { arch: 'both', set_from: 1, set_to: 38 });
  assert.equal(b.ok, false);
  assert.match(b.reason, /36 lower sets/);
});

test('no plan, or a plan with no counts, releases nothing', () => {
  assert.equal(releaseFitsPlan(null, { arch: 'both', set_from: 1, set_to: 2 }).ok, false);
  const r = releaseFitsPlan({ upper_count: null, lower_count: 20 }, { arch: 'upper', set_from: 1, set_to: 2 });
  assert.equal(r.ok, false);
  assert.match(r.reason, /no upper set count/);
});

test('an arch nobody named is refused rather than assumed', () => {
  const r = releaseFitsPlan(plan, { set_from: 1, set_to: 2 });
  assert.equal(r.ok, false);
  assert.match(r.reason, /upper, lower or both/);
});

// --- the same sets twice --------------------------------------------------

const released = [
  { kind: 'consumed', ref: 'AC-2026-00101', credit_ref: 'AC-2026-00101', arch: 'both', set_from: 1, set_to: 20 },
];

test('sets that have gone cannot go again', () => {
  for (const range of [
    { set_from: 1, set_to: 20 },      // exactly the same
    { set_from: 20, set_to: 25 },     // overlapping at the top
    { set_from: 1, set_to: 1 },       // one set inside
    { set_from: 15, set_to: 18 },     // wholly inside
    { set_from: 1, set_to: 40 },      // swallowing it
  ]) {
    const r = alreadyReleased(released, { arch: 'both', ...range });
    assert.equal(r.ok, false, `${range.set_from}-${range.set_to} was allowed through twice`);
    assert.match(r.reason, /sets 1 to 20/);
  }
});

test('the sets after the ones already released are fine', () => {
  assert.equal(alreadyReleased(released, { arch: 'both', set_from: 21, set_to: 40 }).ok, true);
});

test('a both release and a single-arch release of the same set are the same tray', () => {
  // The quiet one. Twenty sets go out as "both"; somebody then releases the
  // upper of set 10. That tray exists already, and matching arches exactly
  // would have charged for it a second time.
  assert.equal(alreadyReleased(released, { arch: 'upper', set_from: 10, set_to: 12 }).ok, false);
  assert.equal(alreadyReleased(released, { arch: 'lower', set_from: 10, set_to: 12 }).ok, false);

  const upperOnly = [{ kind: 'consumed', arch: 'upper', set_from: 1, set_to: 10 }];
  assert.equal(alreadyReleased(upperOnly, { arch: 'both', set_from: 5, set_to: 8 }).ok, false);
  // The other arch of those sets has not gone, so it may.
  assert.equal(alreadyReleased(upperOnly, { arch: 'lower', set_from: 1, set_to: 10 }).ok, true);
});

test('purchases are not releases, and are not mistaken for them', () => {
  const rows = [{ kind: 'purchased', aligners: 500 }, { kind: 'written_off', aligners: 5 }];
  assert.equal(alreadyReleased(rows, { arch: 'both', set_from: 1, set_to: 20 }).ok, true);
});

// --- the whole decision ---------------------------------------------------

test('a release that satisfies everything comes back with its tray count', () => {
  const rows = [{ kind: 'purchased', aligners: 500 }];
  const r = mayRelease({ plan, rows, release: { arch: 'both', set_from: 1, set_to: 20 } });
  assert.equal(r.ok, true);
  assert.equal(r.aligners, 40);
});

test('the checks run in the order a person would make them', () => {
  const rows = [{ kind: 'purchased', aligners: 2 }];

  // Past the end of the plan and short of credit at once. The plan is the
  // first thing said, because "that set does not exist" is the useful half:
  // telling them to buy more aligners for a set that was never planned sends
  // them off to spend money on nothing.
  const r = mayRelease({ plan, rows, release: { arch: 'upper', set_from: 39, set_to: 45 } });
  assert.equal(r.ok, false);
  assert.match(r.reason, /does not exist/);
});

test('a release with nothing in the block is refused for the block, not the plan', () => {
  const r = mayRelease({ plan, rows: [], release: { arch: 'both', set_from: 1, set_to: 20 } });
  assert.equal(r.ok, false);
  assert.match(r.reason, /0 aligners left/);
});

test('a nonsense release is refused before anything else is looked at', () => {
  const r = mayRelease({ plan: null, rows: [], release: { arch: 'both', set_from: 9, set_to: 2 } });
  assert.equal(r.ok, false);
  assert.match(r.reason, /which arch and which sets/);
});

test('drawing a block down to nothing works, and the next set does not', () => {
  // Forty aligners bought, a twenty-set both-arch plan: exactly enough.
  const rows = [{ kind: 'purchased', aligners: 40 }];
  const first = mayRelease({ plan, rows, release: { arch: 'both', set_from: 1, set_to: 20 } });
  assert.equal(first.ok, true);

  const spent = [...rows, {
    kind: 'consumed', aligners: first.aligners, arch: 'both', set_from: 1, set_to: 20,
  }];
  assert.equal(balanceOf(spent).balance, 0);

  const second = mayRelease({ plan, rows: spent, release: { arch: 'both', set_from: 21, set_to: 24 } });
  assert.equal(second.ok, false);
  assert.match(second.reason, /short by 8/);
});
