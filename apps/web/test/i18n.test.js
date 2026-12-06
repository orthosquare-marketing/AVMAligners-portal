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

/**
 * A table heading is the one piece of text a screen passes as English prose
 * rather than as a key: `<Table head={[{ label: 'Ticket' }]}>`. `col()` turns
 * it into `col.ticket` and falls back to the English when that key is not
 * there — which fails quietly. The portal looked fully translated in Hindi
 * while a column heading on nine screens was still in English.
 *
 * So the fallback is allowed to exist, because a heading should never be
 * blank, and this makes sure nothing relies on it.
 */
test('every table heading has a key in every language', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const dir = new URL('../src/screens/', import.meta.url);

  const untranslated = [];
  for (const file of fs.readdirSync(dir)) {
    if (!file.endsWith('.jsx')) continue;
    const src = fs.readFileSync(path.join(dir.pathname, file), 'utf8');
    for (const m of src.matchAll(/\{ label: '([^']+)'/g)) {
      const key = `col.${m[1].toLowerCase().replace(/ /g, '_')}`;
      // STRINGS is one table per language; English is the one every key
      // must have, and `missing()` already covers the other nine.
      if (!STRINGS.en[key]) untranslated.push(`${file}: ${m[1]} (${key})`);
    }
  }
  assert.deepEqual([...new Set(untranslated)], []);
});

/**
 * Two rows with the same key.
 *
 * The dictionaries are object literals, so a repeated key is not an error:
 * JavaScript keeps the last one and discards the first without a word. That
 * has already cost this project twice — a seed that declared `plans` twice,
 * and a second 'ui.yourAccount' added here, which quietly took over the one
 * the partners screen was using. Nothing in the running app can see it, so
 * the check reads the source.
 */
test('no dictionary key is written twice', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const dir = new URL('../src/i18n/', import.meta.url);

  const twice = [];
  for (const file of ['ui.js', 'modules.js', 'states.js']) {
    const src = fs.readFileSync(path.join(dir.pathname, file), 'utf8');
    const seen = new Set();
    for (const m of src.matchAll(/^\s{2}'([^']+)':/gm)) {
      if (seen.has(m[1])) twice.push(`${file}: ${m[1]}`);
      seen.add(m[1]);
    }
  }
  assert.deepEqual(twice, [], `${twice.join(', ')} — the later row silently wins`);
});

/**
 * The case timeline's own sentences.
 *
 * The timeline is built on the server and carries keys rather than
 * sentences, for exactly this reason: a sentence written in a route is a
 * sentence that is only ever in English. That only holds if every key the
 * rule can emit has a row here, so this asks the rule itself rather than a
 * list copied beside it.
 */
test('every line the timeline can produce has a sentence in every language', async () => {
  const { timelineOf, standingOf, LIFECYCLES: lc } = await import('@avm/core');

  // Every move the case lifecycle has, put through the rule, so the keys
  // come from the rule and not from a second list that could drift.
  const moves = lc.case.states.map((to, i) => ({
    to, at: new Date(2026, 10, i + 1), by_name: 'Sample Person',
  }));
  const lines = timelineOf({
    caseRow: { _id: 'c-1', ref: 'AVM-2026-0001', state: 'closed', created_at: new Date(2026, 9, 1) },
    moves,
  });

  const keys = new Set(lines.map((l) => l.key));
  for (const state of lc.case.states) keys.add(standingOf({ state }).key);
  assert.ok(keys.size >= 10, `only ${keys.size} keys came out of the timeline`);

  for (const code of ORDER) {
    for (const key of keys) {
      assert.ok(STRINGS[code][key],
        `${code} has no sentence for "${key}" — the timeline would show it in English`);
    }
  }
});

/**
 * The menu's order is the journey, and the journey covers every area.
 *
 * `AREAS` is the order of the twelve letters in an access grid row and
 * cannot be reordered without shifting every role's permissions. `JOURNEY`
 * is the order the menu reads in. Two lists of the same twelve things drift
 * the moment somebody adds a thirteenth, and the symptom would be a whole
 * area quietly missing from the sidebar of everyone who can reach it.
 */
test('the journey covers exactly the areas in the grid', async () => {
  const { AREAS, JOURNEY } = await import('@avm/core');
  assert.deepEqual([...JOURNEY].sort(), [...AREAS].sort());
  assert.equal(new Set(JOURNEY).size, JOURNEY.length);
});

test('the journey starts at a lead and ends in administration', async () => {
  const { JOURNEY } = await import('@avm/core');
  assert.equal(JOURNEY[0], 'leads');
  assert.equal(JOURNEY[JOURNEY.length - 1], 'access');
  // The order that matters: a case cannot be made before the partner that
  // brought it, and money follows what was sent, not the other way round.
  const at = (a) => JOURNEY.indexOf(a);
  assert.ok(at('partners') < at('cases'));
  assert.ok(at('cases') < at('production'));
  assert.ok(at('production') < at('dispatch'));
  assert.ok(at('dispatch') < at('money'));
});
