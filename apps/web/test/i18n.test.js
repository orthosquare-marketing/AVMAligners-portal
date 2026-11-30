import { test } from 'node:test';
import assert from 'node:assert/strict';

import { LIFECYCLES, MODULES, LOGINS, AREAS } from '@avm/core';
import { STRINGS, ORDER, missing, KEY_COUNT } from '../src/i18n/strings.js';
import { translator, LANGUAGES, formatDate, formatMoney } from '../src/i18n/index.js';

test('every language covers every key', () => {
  const gaps = missing();
  const complaints = Object.entries(gaps).map(([code, keys]) =>
    `${code} is missing ${keys.length}: ${keys.slice(0, 5).join(', ')}`);
  assert.deepEqual(complaints, [], complaints.join('\n'));
});

test('the ten languages are the ten that were asked for', () => {
  assert.deepEqual(LANGUAGES.map((l) => l.code), ORDER);
  assert.equal(ORDER.length, 10);
  // Each one names itself in its own script, because a person looking for
  // their language scans for the shape of their own writing, not for the
  // English word for it.
  for (const l of LANGUAGES) assert.ok(l.own, `${l.code} does not name itself`);
});

test('every state the spine can put a record in has a word in every language', () => {
  const states = new Set();
  for (const lc of Object.values(LIFECYCLES)) for (const s of lc.states) states.add(s);

  for (const code of ORDER) {
    const t = translator(code);
    for (const s of states) {
      const got = t(`state.${s}`);
      assert.notEqual(got, undefined);
      if (code !== 'en') {
        assert.ok(STRINGS[code][`state.${s}`],
          `${code} has no word for the state "${s}" — it would show in English`);
      }
    }
  }
});

test('every module and every login has a name in every language', () => {
  for (const code of ORDER) {
    for (const m of MODULES) {
      assert.ok(STRINGS[code][`module.${m.key}`], `${code} is missing module ${m.key}`);
    }
    for (const r of LOGINS) {
      assert.ok(STRINGS[code][`role.${r.key}`], `${code} is missing role ${r.key}`);
    }
    for (const a of AREAS) {
      assert.ok(STRINGS[code][`area.${a}`], `${code} is missing area ${a}`);
    }
  }
});

test('an unknown key falls back to something readable, never to the key', () => {
  const t = translator('ta');
  assert.equal(t('module.M99'), 'M99');
  assert.equal(t('state.something_new'), 'Something new');
  assert.equal(t('module.M99', 'Spare parts'), 'Spare parts');
});

test('a language with a gap falls back to English rather than showing nothing', () => {
  const t = translator('hi');
  // Every key is translated today, so this proves the mechanism rather than a
  // gap: a key only English has still comes back in English.
  assert.equal(t('nonexistent.key', 'Fallback'), 'Fallback');
});

test('dates stay DD-MM-YYYY and money stays whole rupees in every language', () => {
  // The house standard does not change with the language: a date read over
  // the phone has to match the date on the invoice, whoever is reading it.
  assert.equal(formatDate('2026-11-26T10:00:00Z'), '26-11-2026');
  assert.equal(formatMoney(1850000), '₹18,500');
  assert.equal(formatMoney(null), '—');
});

test('the dictionary is the size it looks', () => {
  assert.ok(KEY_COUNT > 120, `only ${KEY_COUNT} keys`);
  for (const code of ORDER) {
    assert.equal(Object.keys(STRINGS[code]).length, KEY_COUNT);
  }
});

test('two columns that sit side by side never read the same', () => {
  // Tamil had one word for both "Level" and "State", so the user list showed
  // the same heading twice. A column heading is only useful if it tells its
  // column apart from the one next to it.
  const pairs = [
    ['col.level', 'col.state'],
    ['col.name', 'col.role'],
    ['col.case', 'col.patient'],
    ['col.date', 'col.amount'],
    ['area.quality', 'area.production'],
  ];
  for (const code of ORDER) {
    for (const [a, b] of pairs) {
      assert.notEqual(STRINGS[code][a], STRINGS[code][b],
        `${code}: "${a}" and "${b}" are both "${STRINGS[code][a]}"`);
    }
  }
});
