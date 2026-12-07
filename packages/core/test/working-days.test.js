// The factory clock counts working days.
//
// Found by the fifty-case run on 07-12-2026. `factory_days` is seven and the
// clock counted seven *calendar* days, so a case released on the Friday
// before a long weekend was late by the portal's reckoning before the floor
// had had three working days on it.
//
// That is a particular kind of bad. It does not look like a fault — the
// number on the board is a real number, computed correctly from a real date —
// and its effect is that the floor learns the board is wrong and stops
// reading it. A board nobody reads is worse than no board, because somebody
// is still being told that late work is being watched.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  isWorkingDay, workingDaysBetween, WEEKLY_OFF, FIXED_HOLIDAYS, SETTINGS,
} from '../src/index.js';

test('Sunday is not a working day', () => {
  assert.deepEqual(WEEKLY_OFF, [0]);
  // 2026-12-06 is a Sunday; 2026-12-07, a Monday.
  assert.equal(isWorkingDay('2026-12-06'), false);
  assert.equal(isWorkingDay('2026-12-07'), true);
  // Saturday is worked. The factory runs six days, and a clock that gave
  // Saturdays away would flatter the floor rather than hold it to the seven.
  assert.equal(isWorkingDay('2026-12-05'), true);
});

test('the fixed national days are not working days', () => {
  for (const md of FIXED_HOLIDAYS) {
    const day = `2027-${md}`;
    // Unless it falls on a Sunday anyway, which proves nothing either way.
    assert.equal(isWorkingDay(day), false, `${day} is being worked`);
  }
});

test('a dated holiday from the master is honoured', () => {
  // 2027-11-05 is a Friday, and no fixed day.
  assert.equal(isWorkingDay('2027-11-05'), true);
  assert.equal(isWorkingDay('2027-11-05', ['2027-11-05']), false);
});

test('a long weekend is not held against the floor', () => {
  // Released Friday 2026-12-04. Eleven calendar days later is 2026-12-15.
  const calendar = Math.round(
    (new Date('2026-12-15') - new Date('2026-12-04')) / 86400000);
  const working = workingDaysBetween('2026-12-04', '2026-12-15');
  assert.equal(calendar, 11);
  assert.ok(working < calendar, 'the clock is still counting calendar days');
  // Two Sundays in that span: the 6th and the 13th.
  assert.equal(working, 9);
});

test('the promise is still a promise — nine working days is late', () => {
  assert.equal(SETTINGS.factory_days, 7);
  assert.ok(workingDaysBetween('2026-12-04', '2026-12-15') > SETTINGS.factory_days,
    'a case eleven days out must still be flagged');
});

test('a case released today has taken no days yet', () => {
  const now = new Date();
  assert.equal(workingDaysBetween(now, now), 0);
  // And a clock cannot run backwards, whatever a bad date does to it.
  assert.equal(workingDaysBetween('2026-12-15', '2026-12-04'), 0);
  assert.equal(workingDaysBetween('not a date', new Date()), 0);
});

test('a week of work is six days, not seven', () => {
  // Monday 2026-12-07 to the Monday after.
  assert.equal(workingDaysBetween('2026-12-07', '2026-12-14'), 6);
});
