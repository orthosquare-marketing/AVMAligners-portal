// The morning digest.
//
// One email each person, each morning, carrying what is still waiting on
// them and what they were told since the last one. Decided on the call of
// 03-12-2026 (§13), and it is the thing that makes the three channels
// reasonable: a `news` notice goes to the bell alone, which is only
// defensible if nothing is lost by somebody not looking at the bell that
// day.
//
// A script and not a timer inside the web process, for the same reason as
// the retention sweep: the portal runs on an instance that spins down when
// idle, so a timer would fire when somebody happened to be using the portal
// and not otherwise — unpredictable, and invisible the day it stops.
//
//     node scripts/digest.mjs --check     # print what would be sent
//     node scripts/digest.mjs             # send it
//     node scripts/digest.mjs --who u-07  # one person, for a look
//
// The building of a digest lives in packages/api/src/digest.js and is
// tested against the in-memory store, because a script that can only run
// against Atlas is a script nobody tests. This file is the shell: connect,
// read the people, write the words, hand them to the sender.
//
// With no sender configured it prints every digest and sends nothing, which
// is both the honest failure and a useful way to read them.

import mongoose from 'mongoose';

import { CHASE_SAYS, channelsFor, sentence, varsFor } from '@avm/core';
import { ALL_RECORDS } from '@avm/schema';
import { mongoStore } from '../packages/api/src/store.js';
import { digestFor, chasesDue } from '../packages/api/src/digest.js';
import { noticeChannels } from '../packages/api/src/notices.js';
import { raiseNotices } from '../packages/api/src/raise.js';
// The ten languages and the ten-column string table, read from the screens'
// own files rather than copied: a digest and a screen wording the same thing
// differently is worse than either wording being wrong.
import { LANGUAGES } from '../apps/web/src/i18n/index.js';
import { UI_ROWS } from '../apps/web/src/i18n/ui.js';

const check = process.argv.includes('--check');
const only = (() => {
  const i = process.argv.indexOf('--who');
  return i > -1 ? process.argv[i + 1] : null;
})();

const url = process.env.MONGO_URL;
if (!url) {
  console.error('MONGO_URL is not set. Nothing was sent.');
  process.exit(1);
}

await mongoose.connect(url);

// The same model map and the same store the portal writes with. A digest
// reading the database its own way is a digest that can disagree with the
// screens about what exists.
const MODELS = {
  users: ALL_RECORDS.User, notices: ALL_RECORDS.Notice,
  cases: ALL_RECORDS.Case, plans: ALL_RECORDS.Plan,
  dentists: ALL_RECORDS.Dentist, partners: ALL_RECORDS.Partner,
  print_orders: ALL_RECORDS.PrintOrder, batches: ALL_RECORDS.Batch,
  boxes: ALL_RECORDS.Box, nonconformances: ALL_RECORDS.NonConformance,
  leads: ALL_RECORDS.Lead, invoices: ALL_RECORDS.Invoice,
  payments: ALL_RECORDS.Payment, brand_kits: ALL_RECORDS.BrandKit,
};
const db = mongoStore(MODELS);

/**
 * One string in one person's language.
 *
 * The same ten-column table the screens read, so a digest and a screen
 * cannot word the same thing differently. An unknown key returns itself,
 * which shows up in a digest rather than going silently blank.
 */
const say = (key, lang, vars = {}) => {
  const row = UI_ROWS[key];
  const at = Math.max(0, LANGUAGES.findIndex((l) => l.code === lang));
  // `sentence` from core, shared with the bell, so one notice cannot be
  // worded one way on a screen and another in an email — and so the danda
  // handling is in one place rather than two.
  return sentence(row ? (row[at] ?? row[0]) : key, vars);
};

/** A digest as the person reads it. */
function write(digest) {
  const lang = digest.language;
  const lines = [];

  if (digest.waiting.length) {
    lines.push(say('ui.needsYou', lang).toUpperCase());
    for (const w of digest.waiting) {
      const age = w.oldest > 0 ? `  (${say('ui.waitingDays', lang, { n: w.oldest })})` : '';
      lines.push(`  ${w.count} · ${say(w.key, lang)}${age}`);
      if (w.refs?.length) lines.push(`        ${w.refs.join(', ')}`);
    }
    lines.push('');
  }

  if (digest.notices.length) {
    lines.push(say('ui.notices', lang).toUpperCase());
    for (const n of digest.notices) lines.push(`  ${say(n.say, lang, n.vars)}`);
    lines.push('');
  }

  return lines.join('\n');
}

// --- first, chase anything that has stopped moving ----------------------
//
// A notice is raised once, when work passes to somebody; the dashboard and
// the digest then show it for as long as it sits there, and neither chases.
// A plan can wait twelve days with a dentist who has not signed in, and the
// portal will keep calmly displaying it to nobody. This is the part that
// notices a case has stopped.
//
// Run before the digests so that a chase raised this morning appears in the
// same morning's digest, rather than tomorrow's.
const channels = noticeChannels({ db });
const due = await chasesDue(db, { now: new Date() });
let chased = 0;

for (const { entity, row, turn, chase, say } of due) {
  const { urgency } = CHASE_SAYS[chase.stage];

  if (check) {
    console.log(`  chase  ${entity} ${turn.ref ?? row._id}: ${chase.stage}, ${chase.held} days, → ${chase.to.join(', ')}`);
    chased += 1;
    continue;
  }

  // Through the same resolver the state moves use, so a chase reaches the
  // case's own dentist and the role above by exactly the rules a notice
  // does — and carries only what the notice allowlist permits.
  const out = await raiseNotices({
    db,
    channels,
    moved: { entity, after: row.state, entity_id: row._id },
    actor: null,
    // The chase has its own words and its own recipients, which are the
    // turn's holders plus whoever it escalates to — not the handover list.
    override: {
      to: chase.to,
      say,
      urgency,
      channels: channelsFor(urgency),
      vars: { ...varsFor(row), days: chase.held },
      module: turn.module,
    },
  });
  chased += out.raised;
}

console.log(`${chased} chases ${check ? 'due' : 'raised'}.`);

const people = await MODELS.users.find(
  only ? { _id: only } : { state: 'active' },
).lean();

const sender = process.env.DIGEST_FROM;
let built = 0;
let quiet = 0;

for (const person of people) {
  const digest = await digestFor(db, person);
  // Nothing to say is said by saying nothing. A daily email that arrives
  // empty teaches people to filter it, and then the one that matters is
  // filtered too.
  if (!digest) { quiet += 1; continue; }

  built += 1;
  const body = write(digest);

  if (check || !sender) {
    console.log(`\n--- ${person.email} (${person.role}) ---`);
    console.log(body);
  } else {
    // There is no sender yet. When there is, this is the line that changes,
    // and it goes through the same seam the bell already uses.
    console.log(`would send to ${person.email} (${body.length} characters)`);
  }
}

console.log(`\n${built} digests built, ${quiet} people with nothing to say to.`);
if (!sender) {
  console.log('DIGEST_FROM is not set, so nothing was sent. Everything above is what would go out.');
} else if (check) {
  console.log('--check: nothing was sent.');
}

await mongoose.disconnect();
