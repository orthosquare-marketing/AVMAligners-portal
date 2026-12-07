import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { MODULES, AREAS, LOGINS, REGISTERS, LIFECYCLES, UNDECIDED } from '../src/index.js';

/**
 * The architecture document described a system that had not existed for
 * months — a gateway, a service per module, roles that were never built —
 * and CLAUDE.md told the next person to read it first. A wrong document is
 * worse than no document, because it is believed.
 *
 * This does not check the prose. It checks the few things the document
 * counts, so that adding a module or a role without touching the document
 * fails here rather than misleading somebody in six months.
 */
const root = path.resolve(import.meta.dirname, '../../..');
const doc = fs.readFileSync(path.join(root, 'docs/ARCHITECTURE.md'), 'utf8');

test('the architecture document counts what the spine actually holds', () => {
  const wrong = [];
  const says = (text, what) => { if (!doc.includes(text)) wrong.push(`${what}: expected "${text}"`); };

  says(`**Areas** (${AREAS.length})`, 'areas');
  says(`**Logins** (${LOGINS.length})`, 'logins');
  says(`**Modules** (${MODULES.length})`, 'modules');
  says(`**Lifecycles** (${Object.keys(LIFECYCLES).length})`, 'lifecycles');
  says(`${REGISTERS.length} append-only registers`, 'registers');
  // Singular when there is one left, which there now is. A document that
  // reads "names 1 numbers" is a document nobody trusts the rest of.
  says(UNDECIDED.length === 1
    ? 'names 1 number nobody has set'
    : `names ${UNDECIDED.length} numbers nobody has set`, 'undecided settings');

  assert.deepEqual(wrong, []);
});

test('and names every module and every register', () => {
  const missing = [
    ...MODULES.filter((m) => !doc.includes(`${m.key} | ${m.name}`)).map((m) => m.key),
    ...REGISTERS.filter((r) => !doc.includes(`| ${r.key} |`)).map((r) => r.key),
  ];
  assert.deepEqual(missing, []);
});

test('and does not describe the architecture that was abandoned', () => {
  // These were in the document long after they stopped being true.
  const ghosts = ['services/<name>', 'gateway | 4000', 'avm_identity', 'internalCall'];
  assert.deepEqual(ghosts.filter((g) => doc.includes(g)), []);
});

/**
 * The README offers a list of sample logins and what each one shows. A login
 * that is not in the dev seed means the first thing a new person does is fail
 * to sign in, which is a poor introduction to a portal about trust.
 */
test('every sample login the README offers exists in the dev portal', () => {
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  const dev = fs.readFileSync(path.join(root, 'scripts/dev-no-db.mjs'), 'utf8');
  const offered = [...readme.matchAll(/`([a-z]+@[a-z.]+)`/g)].map((m) => m[1]);

  assert.ok(offered.length >= 5, 'the README should offer some logins to try');
  assert.deepEqual(offered.filter((email) => !dev.includes(email)), []);
});
