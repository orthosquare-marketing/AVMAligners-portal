// Does every import actually name something that exists?
//
// Written 06-12-2026 after the fourth time in one day that something passed
// every static check and failed the moment it ran. `npm run build` resolves
// imports but not identifiers; `npm run lint` catches an undefined
// identifier but not a named import that the target module does not export;
// `node --check` catches neither, because both are syntactically perfect.
//
// The one that prompted it: `scripts/digest.mjs` imported `LANGUAGES` from
// `@avm/core`, where it does not live — it is in the screens' i18n. Lint
// passed, --check passed, and the script would have thrown on its first
// scheduled run at six in the morning with nobody watching.
//
// Scripts are the dangerous case, because nothing else imports them: a
// route with a bad import fails in the suite immediately, a script fails
// once, in production, on a schedule. So this reads every import statement
// in scripts/ and in the packages, resolves the module it names, and checks
// that each name is actually exported — without executing the importer,
// which for a script would mean connecting to a database.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '../../..');

/** Every `import { a, b } from '…'` in a file, with its names. */
function importsIn(source) {
  const out = [];
  // Named imports only. A default or namespace import cannot be wrong in
  // this particular way, and a dynamic import is not resolvable statically.
  const re = /import\s*\{([^}]+)\}\s*from\s*'([^']+)'/g;
  for (const m of source.matchAll(re)) {
    const names = m[1]
      .split(',')
      .map((n) => n.trim().split(/\s+as\s+/)[0].trim())
      .filter(Boolean);
    out.push({ names, from: m[2] });
  }
  return out;
}

/** The workspace packages, so a bare specifier can be resolved. */
const PACKAGE = {
  '@avm/core': 'packages/core/src/index.js',
  '@avm/schema': 'packages/schema/src/index.js',
  '@avm/common': 'packages/common/src/index.js',
};

const resolve = (from, importer) => {
  if (PACKAGE[from]) return path.join(ROOT, PACKAGE[from]);
  if (from.startsWith('.')) return path.resolve(path.dirname(importer), from);
  return null;   // node builtins and npm packages: not ours to check
};

const files = async (dir, out = []) => {
  for (const e of await readdir(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (['node_modules', 'dist', '.git', 'test'].includes(e.name)) continue;
      await files(rel, out);
    } else if (/\.(js|mjs|jsx)$/.test(e.name)) {
      out.push(rel);
    }
  }
  return out;
};

test('every named import names something that is actually exported', async () => {
  const looked = [];
  const wrong = [];

  for (const dir of ['scripts', 'packages/core/src', 'packages/api/src', 'packages/schema/src']) {
    for (const rel of await files(dir)) {
      const full = path.join(ROOT, rel);
      const source = await readFile(full, 'utf8');

      for (const { names, from } of importsIn(source)) {
        const target = resolve(from, full);
        if (!target) continue;

        let mod;
        try {
          mod = await import(pathToFileURL(target).href);
        } catch (e) {
          // A module that cannot be loaded at all is its own failure, and a
          // louder one than a missing name.
          wrong.push(`${rel}: cannot load ${from} — ${e.message.split('\n')[0]}`);
          continue;
        }

        looked.push(rel);
        for (const name of names) {
          if (!(name in mod)) wrong.push(`${rel}: ${from} exports no ${name}`);
        }
      }
    }
  }

  assert.ok(looked.length > 20, `only checked ${looked.length} imports; the walk found nothing`);
  assert.deepEqual(wrong, [], `\n  ${wrong.join('\n  ')}`);
});
