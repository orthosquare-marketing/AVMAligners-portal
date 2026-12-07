// A masked field is a string, whatever the field held.
//
// `redact` replaces a field this reader may not see with the mask — four
// bullet characters — and it does that to arrays as much as to numbers. So a
// clinical array arrives at a commercial seat as a short string, and every
// array method on it throws. `?? []` does not help: `??` catches null, and
// the mask is not null.
//
// Found on 08-12-2026 by the screen walk. The tooth chart's fields were
// correctly made clinical, and the Sales Programme Head's Treatment plans
// screen went white the moment a plan was opened — taking the whole menu
// with it, which is why the walk reported it as a missing menu item rather
// than as a crash. Three separate components had `(x ?? []).filter(...)` in
// them, each written by someone who had the shape of the field in mind and
// not the shape of its mask.
//
// This holds the class rather than those three. A field that is an array in
// the schema and classed in the redaction table must reach the screens
// through `listOf`, which gives an array or an empty one, and the screen has
// to be able to tell a masked field from an empty one — because to a reader
// those are not the same statement. An empty IPR chart says "this plan takes
// no enamel". A masked one says "you may not see whether it does". Drawing
// the second as the first is a false statement about a patient's treatment.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

const SRC = new URL('../src/', import.meta.url);

/** Every field the redaction table classes, that the schema holds as a list. */
async function maskableLists() {
  const { classOf } = await import('@avm/core');
  const records = await readFile(
    new URL('../../../packages/schema/src/records.js', import.meta.url), 'utf8',
  );

  const found = new Set();

  // `name: { type: [...] ...` and `name: { type: [new Schema(...)] ...`,
  // read off the model file rather than by loading mongoose and walking its
  // paths, so a field is caught the moment it is written rather than only
  // once some model happens to be registered.
  for (const m of records.matchAll(/^\s{2,4}(\w+):\s*\{\s*\n?\s*type:\s*\[/gm)) {
    if (classOf(m[1])) found.add(m[1]);
  }
  // And the one-line form: `teeth: { type: [String], default: [] },`
  for (const m of records.matchAll(/(\w+):\s*\{\s*type:\s*\[/g)) {
    if (classOf(m[1])) found.add(m[1]);
  }
  return [...found];
}

async function webFiles(dir = SRC, acc = []) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const full = new URL(e.name + (e.isDirectory() ? '/' : ''), dir);
    if (e.isDirectory()) await webFiles(full, acc);
    else if (/\.jsx?$/.test(e.name)) acc.push(full);
  }
  return acc;
}

test('a classed list reaches the screens through listOf', async () => {
  const fields = await maskableLists();
  assert.ok(fields.length > 0, 'found no classed list fields; the scan is wrong');

  const wrong = [];
  for (const file of await webFiles()) {
    const src = await readFile(file, 'utf8');
    const where = path.basename(file.pathname);
    const lines = src.split('\n');

    lines.forEach((line, i) => {
      // A comment explaining the hazard is not a use of it.
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
      // A line that already guards the shape is doing the right thing by
      // another name — `Array.isArray(x) ? x.join() : x` cannot throw.
      if (/Array\.isArray|listOf\(/.test(line)) return;

      for (const field of fields) {
        // `field ?? []` — the shape that reads as safe and is not, because
        // `??` catches null and a mask is a string.
        //
        // Matched on a word boundary, not on a leading dot. The first version
        // of this test required the dot, so it passed happily against the
        // very line that caused the outage — `(attachments ?? []).filter` on
        // a bare parameter — and reported success. A check that cannot fire
        // is worse than no check.
        //
        // The cost is that a local variable may not share a classed field's
        // name. That is the right trade: in these screens the name of a
        // classed field means "this came from the server and may be a mask",
        // and a local holding something else should be called something else.
        const nullish = new RegExp(`\\b${field}\\s*\\?\\?\\s*\\[`);
        // `field.map(`, `field.filter(`, `field.join(` and the optional
        // forms. Each throws on a mask.
        const arrayish = new RegExp(`\\b${field}\\??\\.(map|filter|join|slice|some|every|sort|reduce|includes)\\(`);
        if (nullish.test(line) || arrayish.test(line)) {
          wrong.push(`${where}:${i + 1}  ${field} used as a list without listOf — a mask is a string`);
        }
      }
    });
  }

  assert.deepEqual(wrong, []);
});

// And the helper itself does what the screens rely on.
test('listOf turns a mask into an empty list and hidden tells them apart', async () => {
  const { listOf, hidden, MASK } = await import('../src/masking.js');

  assert.deepEqual(listOf(MASK), [], 'a mask must not reach a screen as a string');
  assert.deepEqual(listOf(null), []);
  assert.deepEqual(listOf(undefined), []);
  assert.deepEqual(listOf('anything else'), []);
  assert.deepEqual(listOf([{ tooth: '13' }]), [{ tooth: '13' }]);

  // The distinction the screens have to be able to draw.
  assert.equal(hidden(MASK), true);
  assert.equal(hidden([]), false, 'an empty list is not a hidden one');
  assert.equal(hidden(null), false);
});
