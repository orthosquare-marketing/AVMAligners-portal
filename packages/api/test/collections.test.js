// Does every collection the portal asks for have a model on the server?
//
// Written 06-12-2026, and it found a bug older than the change that
// prompted it.
//
// There are two stores. `memoryStore` creates a collection the moment
// anything asks for one, so a name nothing has a model for works there
// perfectly. `mongoStore` throws `No model for X`. So a route reading a
// collection the server's `MODELS` map does not name passes the whole suite,
// passes the dev portal, passes the browser walk — and throws a 500 on the
// real deployment, every time.
//
// `brand_kits` was in exactly that state: read by the partner's own brand
// screen, by the box the factory prints and by the label dispatch puts on
// it, and absent from the server's map since the day it was written. The
// white-label feature has been broken in production for as long as it has
// existed, and nothing said so.
//
// This reads the names out of the source rather than exercising the routes,
// because exercising them needs a mongod and no mongod can run in the build
// environment.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import { REGISTER_COLLECTIONS } from '@avm/schema';

const HERE = path.resolve(import.meta.dirname, '..');
const SRC = path.join(HERE, 'src');

/** Every collection name the server has a model for. */
async function serverKnows() {
  const source = await readFile(path.join(SRC, 'server.js'), 'utf8');
  const block = source.match(/const MODELS = \{([\s\S]*?)\n\};/);
  assert.ok(block, 'could not find the MODELS map in server.js');

  const names = [...block[1].matchAll(/^\s*(\w+):/gm)].map((m) => m[1]);

  // The registers are bound onto the same map after connecting, because they
  // live in a database of their own — so a route asking for `approvals` is
  // served, even though the name is not written out above.
  return new Set([...names, ...Object.keys(REGISTER_COLLECTIONS)]);
}

/** Every collection name anything in the api package asks for. */
async function asked() {
  const out = new Map();   // name -> where it was seen

  const files = async (dir, acc = []) => {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) await files(full, acc);
      else if (e.name.endsWith('.js')) acc.push(full);
    }
    return acc;
  };

  for (const full of await files(SRC)) {
    const rel = path.relative(HERE, full);
    const source = await readFile(full, 'utf8');

    const patterns = [
      // req.db.find('cases', …) and the other store methods
      /\.(?:find|findOne|insert|update|updateMany)\(\s*'([a-z_]+)'/g,
      // withScope('cases'), req.scopedFor('cases', …)
      /(?:withScope|scopedFor)\(\s*'([a-z_]+)'/g,
    ];

    for (const re of patterns) {
      for (const m of source.matchAll(re)) {
        const name = m[1];
        // `sequences` is reached through nextSeq rather than by name.
        if (name === 'sequences') continue;
        if (!out.has(name)) out.set(name, rel);
      }
    }

    // And the lifecycle-to-collection maps, read as whole blocks rather than
    // line by line: a loose `key: 'value'` pattern across a whole file
    // matches every option object there is, which is how the first version
    // of this test reported `batche` and `boxe` as missing collections.
    for (const block of source.matchAll(/(?:TURN_)?COLLECTION\s*=\s*\{([\s\S]*?)\n\};/g)) {
      for (const m of block[1].matchAll(/:\s*'([a-z_]+)'/g)) {
        if (!out.has(m[1])) out.set(m[1], rel);
      }
    }
  }

  return out;
}

test('every collection the api asks for has a model on the server', async () => {
  const known = await serverKnows();
  const wanted = await asked();

  assert.ok(wanted.size > 15, `only found ${wanted.size} collection names; the scan is wrong`);

  const holes = [];
  for (const [name, where] of wanted) {
    // Register collections carry their number and are written through the
    // register models, not this map.
    if (/^r\d+_/.test(name)) continue;
    if (!known.has(name)) holes.push(`${name} — asked for in ${where}`);
  }

  assert.deepEqual(
    holes, [],
    'these throw "No model for X" on the real server and work perfectly in every test:\n  '
    + holes.join('\n  '),
  );
});

test('the scan can see the collections it is meant to', async () => {
  // A check that cannot fail is worse than no check. If the patterns above
  // stop matching — a route starts building collection names, say — this
  // notices rather than quietly passing on an empty set.
  const wanted = await asked();
  for (const name of ['cases', 'plans', 'notices', 'brand_kits', 'partners', 'dentists']) {
    assert.ok(wanted.has(name), `the scan did not find ${name}, so it is not looking properly`);
  }
});
