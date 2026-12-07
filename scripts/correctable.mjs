// Can each role correct its own mistakes?
//
// Gaurav, 07-12-2026: "humans they generally do mistakes and making mistakes
// is the nature of human... if there is a spelling mistake, or an upload
// which already did but never committed, or if that has to be changed before
// any other party is getting on that — that is doable if that is not causing
// any harm. So you walk in that aspect as well."
//
// The standard he asked it to be held to is the one every regulated clinical
// system works to: 21 CFR 11.10(e) requires the audit trail to record the
// date and time of operator entries and actions that create, modify or
// delete records, and says plainly that "record changes shall not obscure
// previously recorded information."
//
// Which turns "may this be corrected?" into a question with an answer rather
// than a judgement: **a record may be corrected when the original is kept.**
// Not "is this record important" — the important ones are exactly the ones
// with the best trails. What may never be edited is the far narrower set
// where the record *is* the evidence of a moment: a seal, a register row, a
// consent given at a time by a method.
//
// This counts what is actually there instead of reading for it, because
// reading has already underestimated this portal seven times today.
//
//   node scripts/correctable.mjs

import { readFile, readdir } from 'node:fs/promises';

const ROUTES = new URL('../packages/api/src/routes/', import.meta.url);
const SCHEMA = new URL('../packages/schema/src/', import.meta.url);

// Collections whose rows are evidence of a moment and are amended by a new
// entry, never by an edit. Each needs a reason that is about the evidence,
// not about tidiness.
const APPEND_ONLY = {
  r02_approvals: 'the medicolegal seal: what was approved, by whom, at that moment',
  r01_: 'a register row stands whatever fails after it, because it is the evidence',
  audit_events: 'the trail itself. A trail that can be edited is not a trail',
  quality_results: 'who passed or rejected which tray, and when',
  station_scans: 'which machine, which operator, which work instruction, at what time',
  esigns: 'what Leegality sent back, signed',
};

// A field that records a moment cannot be amended into existence later, even
// on a collection that is otherwise freely correctable.
const MOMENT_FIELDS = [
  'consent', 'consent_at', 'consent_method',
  'approved_at', 'approval_id', 'payload_fingerprint',
  'declared_at', 'declared_by',
  'sourced_desk', 'credit_desks', 'from_lead_id',
  'password', 'password_hash',
];

const say = (s = '') => console.log(s);

// --- what the routes offer ------------------------------------------------

/** Every router file, with the text of it. */
async function routeFiles() {
  const out = [];
  for (const file of await readdir(ROUTES)) {
    if (!file.endsWith('.js')) continue;
    out.push({ file, src: await readFile(new URL(file, ROUTES), 'utf8') });
  }
  return out;
}

/**
 * The collections a router reads and writes, and whether it offers a way to
 * correct a row that is already there.
 *
 * A correction is `POST /:ref` or `POST /:id` — the portal's own shape for
 * "change this thing" — as against `POST /` which makes one and
 * `POST /:ref/<something>` which is an act of its own.
 */
function correctionRoutes(src) {
  const found = [];
  // r.post('/:ref', ...  or  r.post('/:id', ...
  for (const m of src.matchAll(/r\.post\(\s*'\/:(?:ref|id)'/g)) {
    const after = src.slice(m.index, m.index + 1400);
    const area = after.match(/authorize\('([a-z_]+)',\s*'([a-z]+)'\)/);
    const coll = after.match(/findOne\('([a-z_0-9]+)'/);
    found.push({
      area: area ? `${area[1]}:${area[2]}` : '(no authorize on the line)',
      collection: coll ? coll[1] : '(not read from one collection)',
    });
  }
  return found;
}

/** Collections a router touches at all, so a gap can be named. */
function touches(src) {
  const out = new Set();
  for (const m of src.matchAll(/(?:findOne|find|insert|update)\('([a-z_0-9]+)'/g)) {
    out.add(m[1]);
  }
  return out;
}

// --- what the models declare ---------------------------------------------

async function models() {
  const out = [];
  for (const file of ['records.js', 'registers.js']) {
    const src = await readFile(new URL(file, SCHEMA), 'utf8');
    for (const m of src.matchAll(/model\('(\w+)',\s*'([a-z_0-9]+)'/g)) {
      out.push({ name: m[1], collection: m[2], register: false });
    }
    for (const m of src.matchAll(/register\('(\w+)',\s*'([a-z_0-9]+)'/g)) {
      out.push({ name: m[1], collection: m[2], register: true });
    }
  }
  return out;
}

const appendOnly = (collection) =>
  Object.keys(APPEND_ONLY).find((k) => collection.startsWith(k.replace(/_$/, '')));

// --- the walk -------------------------------------------------------------

const files = await routeFiles();
const all = await models();

const corrections = new Map();   // collection -> [{area, file}]
const seen = new Map();          // collection -> Set(files)

for (const { file, src } of files) {
  for (const c of correctionRoutes(src)) {
    if (!corrections.has(c.collection)) corrections.set(c.collection, []);
    corrections.get(c.collection).push({ ...c, file });
  }
  for (const coll of touches(src)) {
    if (!seen.has(coll)) seen.set(coll, new Set());
    seen.get(coll).add(file);
  }
}

say('\nCan a mistake be corrected? Counted from the routes, not read for.\n');
say('The rule, from 21 CFR 11.10(e): a record may be corrected when the');
say('original is not obscured. Evidence of a moment is amended by a new');
say('entry, never by an edit.\n');

const fixable = [];
const sealed = [];
const gaps = [];

for (const m of all.sort((a, b) => a.collection.localeCompare(b.collection))) {
  const why = appendOnly(m.collection);
  const has = corrections.get(m.collection);
  const reached = seen.get(m.collection);

  if (why) {
    sealed.push({ ...m, why: APPEND_ONLY[why] });
  } else if (has) {
    fixable.push({ ...m, by: has.map((h) => h.area).join(', ') });
  } else if (reached && reached.size) {
    // The portal writes these rows somewhere and offers no way to correct
    // one. That is the list worth arguing about.
    gaps.push({ ...m, reached: [...reached].join(', ') });
  }
  // A model nothing reaches at all is a different problem and not this one.
}

say(`CORRECTABLE — ${fixable.length}`);
say('A row can be put right by its owner, and the trail keeps what it was.\n');
for (const f of fixable) say(`  ${f.collection.padEnd(26)} ${f.by}`);

say(`\nSEALED ON PURPOSE — ${sealed.length}`);
say('Amended by a new entry. Editing one would destroy the thing it is for.\n');
for (const s of sealed) say(`  ${s.collection.padEnd(26)} ${s.why}`);

say(`\nNO WAY TO CORRECT — ${gaps.length}`);
say('Written by the portal, with no route to put a mistake right.\n');
for (const g of gaps) say(`  ${g.collection.padEnd(26)} written in: ${g.reached}`);

say(`\n  ${fixable.length} correctable, ${sealed.length} sealed on purpose, ${gaps.length} with no way back.\n`);

say('Fields that record a moment, which stay unamendable wherever they sit:');
say(`  ${MOMENT_FIELDS.join(', ')}\n`);

// --- the same question, role by role -------------------------------------
//
// Gaurav asked for it "in all the roles", and the walk above answers it by
// record type. Those mostly overlap, because a role only ever acts through a
// route — but "can dispatch fix its own typo" is the question he asked, so
// it is worth answering in those words rather than leaving it to be inferred.
//
// For each role: what it can create or write, and of those, which it can put
// right afterwards. A role that can make a thing and never correct it is
// exactly the case he was describing.

const { ACCESS_GRID, AREAS, LOGINS } = await import('@avm/core');

// Which area each collection's correction route is authorised against, taken
// from the routes above rather than from a second list that could drift.
const areaOf = new Map();
for (const [coll, rows] of corrections) {
  const area = rows[0].area.split(':')[0];
  if (area && area !== '(no') areaOf.set(coll, area);
}

// What a role may write at all, so "cannot correct" is only said about
// things that role could have got wrong in the first place.
// The grid returns a level, not a letter: 0 none, 1 read, 2 write, 3 full.
const writes = (role, area) => (ACCESS_GRID[role]?.[area] ?? 0) >= 2;

say('\nROLE BY ROLE\n');
say('What each role can write, and whether it can put its own mistake right.\n');

const roles = Object.keys(ACCESS_GRID).sort();
for (const role of roles) {
  const canFix = [];
  const cannot = [];

  for (const m of all) {
    if (appendOnly(m.collection)) continue;
    const area = areaOf.get(m.collection);
    if (area) {
      // There is a correction route; may this role reach it?
      if (writes(role, area)) canFix.push(m.collection);
      continue;
    }
    // No correction route at all. Name it only for roles that write
    // somewhere the collection is written — otherwise every role would be
    // listed against every gap.
    const touched = seen.get(m.collection);
    if (!touched) continue;
    const anyArea = AREAS.find((a) => writes(role, a) && m.collection.includes(a.slice(0, 4)));
    if (anyArea) cannot.push(m.collection);
  }

  const label = (LOGINS?.find?.((l) => l.key === role)?.name) ?? role;
  say(`  ${label}`);
  say(`      can correct: ${canFix.length ? canFix.join(', ') : '\u2014'}`);
  if (cannot.length) say(`      cannot:      ${cannot.join(', ')}`);
}
say('');
