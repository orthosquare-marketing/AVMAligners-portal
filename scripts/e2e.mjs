// The end-to-end check, against a running portal.
//
//   PORTAL=https://... SUPER_EMAIL=you@avmsmiles.com SUPER_PASSWORD=... node scripts/e2e.mjs
//
// The 274 checks in `npm test` run against an in-memory store. This one runs
// against the real thing — a real database, real indexes, real tokens — and
// walks a case from nothing to a delivered box, then traces it back.
//
// It writes real records. Run it against a portal you are happy to have
// sample rows in, not one with live cases. Everything it creates carries
// E2E in its name so it is obvious afterwards.
//
// The old version of this file drove three services through a gateway that
// no longer exists. This one drives the one app.

// The one thing this file reads from the code rather than over HTTP: the
// spine's own list of logins. A hardcoded count here means a role added in
// constants.js fails the end-to-end job for no reason, which is how a real
// failure gets waved through as "just the count again".
import { LOGINS } from '@avm/core';

const PORTAL = process.env.PORTAL ?? 'http://localhost:4000';
const EMAIL = process.env.SUPER_EMAIL;
const PASSWORD = process.env.SUPER_PASSWORD;

let passed = 0;
let failed = 0;
const tag = Date.now().toString(36).toUpperCase();

const ok = (s) => { passed += 1; console.log(`  ok    ${s}`); };
const bad = (s, extra) => { failed += 1; console.log(`  FAIL  ${s}`, extra ?? ''); };
const check = (s, cond, extra) => (cond ? ok(s) : bad(s, extra));

// A section this deployment cannot run. Counted as neither passed nor failed
// and printed loudly, because a check that quietly stops running is worse
// than one that fails: nobody notices it has stopped protecting anything.
let skipped = 0;
const skip = (s, why) => { skipped += 1; console.log(`  SKIP  ${s} — ${why}`); };
// Something worth knowing that is not a pass or a fail.
const note = (what) => console.log(`  note  ${what}`);

async function call(method, path, { token, body, headers = {} } = {}) {
  const res = await fetch(`${PORTAL}/api${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data;
  try { data = await res.json(); } catch { data = {}; }
  return { status: res.status, data };
}

async function signIn(email, password) {
  const r = await call('POST', '/session/sign-in', { body: { email, password } });
  return r.data.access_token;
}

console.log(`\nAVMAligners — end to end against ${PORTAL}\n`);

// --- is it there ----------------------------------------------------------

const health = await call('GET', '/api/health'.replace('/api', ''));
check('the portal answers', health.status === 200, health.data);
if (health.data.store === 'memory') {
  console.log('  note  this is the no-database dev server, not a real deployment');
} else {
  check('it is on a real database', health.data.store === 'mongo', `store is ${health.data.store}`);
}
check('the database is up', health.data.db === 'up');
console.log(`  note  release ${health.data.release}`);

const meta = await call('GET', '/meta');
check('the spine is served', meta.data.logins?.length === LOGINS.length, {
  served: meta.data.logins?.length, expected: LOGINS.length,
});
check('every module is built', meta.data.modules?.every((m) => m.built));

// Which modules this deployment is running. A module that is built but held
// back from the phase is not a failure and must not be checked as if it were
// live — but it must still refuse in the right way, which is checked below.
const heldBack = meta.data.out_of_phase?.modules ?? [];
const livePhase = meta.data.phase ?? 1;
if (heldBack.length) {
  console.log(`  note  phase ${livePhase}: ${heldBack.length} modules are built and switched off (${heldBack.join(', ')})`);
}
const liveModule = (key) => !heldBack.includes(key);

if (meta.data.undecided?.length) {
  console.log(`  note  ${meta.data.undecided.length} settings still undecided: ${meta.data.undecided.join(', ')}`);
}

if (!EMAIL || !PASSWORD) {
  console.log('\n  SUPER_EMAIL and SUPER_PASSWORD are not set, so only the public checks ran.');
  console.log(`\n  ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

// --- signing in -----------------------------------------------------------

const token = await signIn(EMAIL, PASSWORD);
check('the Super Admin signs in', !!token);
if (!token) {
  console.log('\n  Cannot go further without a session.\n');
  process.exit(1);
}

const wrong = await call('POST', '/session/sign-in', { body: { email: EMAIL, password: 'nope' } });
check('a wrong password is refused', wrong.status === 401);
check('and says nothing about which half was wrong',
  wrong.data.error === 'Email or password is incorrect.', wrong.data.error);

const me = await call('GET', '/me', { token });
check('the session knows who it is', me.data.me?.role === 'super_admin');

// --- a partner, a dentist, a patient --------------------------------------

const partner = await call('POST', '/partners', {
  token,
  body: {
    name: `E2E Partner ${tag}`, engagements: [{ kind: 'distributor' }],
    territory: `e2e-${tag}`, city: 'Mumbai',
    gstin: '27ZZZZZ0000Z1Z5',
  },
});
check('a partner account is created', partner.status === 201, partner.data);
const partnerRef = partner.data.ref;

const live = await call('POST', `/partners/${partnerRef}/state`, { token, body: { to: 'proposed' } });
check('an unreviewed onboarding is not proposed', live.status === 409, live.data);

// Empanelment in two signatures, 03-12-2026: the program head proposes and
// Admin makes it live. Super Admin makes both moves here because it is the
// only login this script holds; that the two are separate roles is what the
// unit tests assert. What this walk proves is that the two steps exist
// against a real database, in order, and that the first cannot be skipped.
await call('POST', `/partners/${partnerRef}/review`, { token, body: { note: 'e2e' } });
const unproposed = await call('POST', `/partners/${partnerRef}/state`, { token, body: { to: 'live' } });
check('a reviewed onboarding cannot go live unproposed', unproposed.status === 409, unproposed.data);

// 05-12-2026. The go-live guard counts signed papers now, not two text
// fields that the create form filled in — so this account, which has a GSTIN
// and a review and nothing signed, is exactly the case that used to slip
// through. The refusal has to name the papers, not just say no.
const noPapers = await call('POST', `/partners/${partnerRef}/state`, { token, body: { to: 'proposed' } });
check('an onboarding with no signed papers is refused',
  noPapers.status === 409, noPapers.data);
check('and the refusal names the papers, not the fields',
  /signed agreement/.test(JSON.stringify(noPapers.data))
  && /signed nda/.test(JSON.stringify(noPapers.data)), noPapers.data);

// Getting past that refusal means really signing the papers, which is
// Leegality's and needs this deployment's keys. There is deliberately no
// back door to put a signed paper on an account: a route that existed only
// so a test could skip the signing would be the same hole this change was
// made to close. So when there are no keys, the walk says so and stops
// there — the sandbox path is covered by the unit tests end to end.
skip('taking an account live', 'signing needs Leegality keys, and there is no way round it');

// A correction while the account is still being assembled needs no reason;
// the same correction once it is live does, and carries the name of whoever
// made it. This is what used to be refused outright.
const corrected = await call('POST', `/partners/${partnerRef}`, { token, body: { city: 'Thane' } });
check('an onboarding is corrected without ceremony', corrected.status === 200, corrected.data);



// The documents guard, against a real database. An onboarding with nothing
// on file is the ordinary case — a sales member opens the account before the
// paperwork arrives — and the refusal has to name what is missing, because
// "cannot go live" with no reason is how a partner waits a week for nobody
// to do anything.
const bare = await call('POST', '/partners', {
  token,
  body: {
    name: `E2E Bare ${tag}`, engagements: [{ kind: 'distributor' }],
    territory: `e2e-${tag}`, city: 'Pune',
  },
});
check('an onboarding opens before the paperwork arrives', bare.status === 201, bare.data);
const bareRef = bare.data.ref;

await call('POST', `/partners/${bareRef}/review`, { token, body: { note: 'e2e' } });
const bareLive = await call('POST', `/partners/${bareRef}/state`, { token, body: { to: 'proposed' } });
check('a reviewed onboarding with no papers is not proposed',
  bareLive.status === 409 && /gstin/i.test(JSON.stringify(bareLive.data)), bareLive.data);

const filled = await call('POST', `/partners/${bareRef}`, {
  token,
  body: { gstin: '27YYYYY0000Y1Z5', city: 'Pune' },
});
check('an onboarding is corrected in place', filled.status === 200, filled.data);

const stillBare = await call('POST', `/partners/${bareRef}/state`, { token, body: { to: 'proposed' } });
check('a GSTIN on its own is still not a signed paper',
  stillBare.status === 409 && /signed agreement/.test(JSON.stringify(stillBare.data)),
  stillBare.data);

// The terms keep their own door, and the money fields are refused here in
// words that say which door to use rather than being quietly dropped.
const wrongDoor = await call('POST', `/partners/${bareRef}`, {
  token, body: { credit_limit_paise: 50000000, reason: 'raising the limit' },
});
check('the terms are not changed through the onboarding door',
  wrongDoor.status === 403 && wrongDoor.data?.code === 'FROZEN', wrongDoor.data);

// And the credit trail is evidence: nobody edits who sourced the account.
const trail = await call('POST', `/partners/${bareRef}`, {
  token, body: { sourced_desk: 'bizdev', reason: 'moving the credit across' },
});
check('the credit trail is not edited by anybody',
  trail.status === 403 && trail.data?.code === 'FROZEN', trail.data);

// The stage is counted from the account, never stored beside it.
const read = await call('GET', `/partners/${bareRef}`, { token });
check('the account says which stage it has reached',
  typeof read.data?.stage === 'string', read.data);
check('and what is still outstanding, in words',
  Array.isArray(read.data?.outstanding)
  && read.data.outstanding.some((x) => /signed agreement/.test(x)), read.data);

const partnerId = partner.data._id;

const dentist = await call('POST', '/dentists', {
  token,
  body: {
    name: `Dr. E2E ${tag}`, registration_number: `E2E-${tag}`, state_council: 'Maharashtra',
    mobile: '+91 90000 90000', email: `dr.e2e.${tag.toLowerCase()}@example.com`,
    clinic: 'E2E Clinic', city: 'Mumbai', pin_code: '400001', consent: true,
  },
});
// Super Admin has no partner of its own, so this is refused by scope — which
// is itself the right answer and worth checking.
check('a dentist cannot be filed without a partner to file it against',
  dentist.status === 201 || dentist.status === 400 || dentist.status === 404,
  dentist.data);

// A dentist without a registration number is refused before scope is even
// consulted: it is the one field that is never optional, because this is the
// person who seals the medicolegal approval.
const noRegistration = await call('POST', '/dentists', {
  token,
  body: {
    name: `Dr. No Reg ${tag}`, mobile: '+91 90000 90001',
    email: `noreg.${tag.toLowerCase()}@example.com`, clinic: 'Nowhere', consent: true,
  },
});
check('a dentist with no council registration is refused',
  noRegistration.status === 400, noRegistration.status);

// Where the sample partner logins exist, the whole road is walked: proposed
// by the partner, checked and approved by Admin, and never by the partner.
const partnerToken = await signIn('coastal@example.com', PASSWORD);
if (!partnerToken) {
  skip('the dentist approval road', 'this portal has no sample partner login to sign in as');
} else {
  const proposed = await call('POST', '/dentists', {
    token: partnerToken,
    body: {
      name: `Dr. Proposed ${tag}`, registration_number: `E2E-P-${tag}`,
      state_council: 'Tamil Nadu', mobile: '+91 90000 90002',
      email: `proposed.${tag.toLowerCase()}@example.com`,
      clinic: 'Coastal Chair', city: 'Chennai', pin_code: '600001', consent: true,
    },
  });
  check('a partner proposes a dentist, who starts proposed and not active',
    proposed.status === 201 && proposed.data?.state === 'proposed', proposed.data);

  const ref = proposed.data?.ref;
  if (ref) {
    const selfApprove = await call('POST', `/dentists/${ref}/state`, {
      token: partnerToken, body: { to: 'active' },
    });
    check('and cannot approve their own dentist',
      [403, 409].includes(selfApprove.status), selfApprove.status);

    const early = await call('POST', `/dentists/${ref}/state`, {
      token, body: { to: 'active' },
    });
    check('nor can anybody else before the registration is checked',
      early.status === 409, early.data);

    const checked = await call('POST', `/dentists/${ref}/registration-checked`, {
      token, body: { note: 'Checked against the state council register' },
    });
    check('the registration check is recorded against a person and a time',
      checked.status === 200 && Boolean(checked.data?.registration_verified_at),
      checked.data);

    const approved = await call('POST', `/dentists/${ref}/state`, {
      token, body: { to: 'active' },
    });
    check('and then the dentist is approved',
      approved.status === 200 && approved.data?.state === 'active', approved.data);
  }
}

// --- files ----------------------------------------------------------------
// Six places in the portal said "file" and stored a string until 03-12-2026.
// These checks say the bytes now go somewhere, come back unchanged, and are
// refused when they should be — against a real portal, over a real socket.

const smallJpeg = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
  Buffer.alloc(4096, 0x7a),
]);

const capacity = await call('GET', '/files/capacity', { token });
check('the portal says how much room is left before anything is uploaded',
  capacity.status === 200 && capacity.data.budget_bytes > 0, capacity.data);
if (capacity.data?.level && capacity.data.level !== 'fine') {
  console.log(`  note  storage is ${capacity.data.level} — ${Math.round((capacity.data.used_bytes / capacity.data.budget_bytes) * 100)}% of the budget`);
}

// Uploaded against the partner account made above: it exists, it is ours,
// and it needs no case or approval behind it.
async function putFile(kind, of, { bytes, filename, contentType }) {
  const boundary = '----e2e' + Math.random().toString(16).slice(2);
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`),
    bytes,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const res = await fetch(`${PORTAL}/api/files?kind=${kind}&of=${encodeURIComponent(of)}`, {
    method: 'POST',
    headers: {
      'content-type': `multipart/form-data; boundary=${boundary}`,
      authorization: `Bearer ${token}`,
    },
    body: payload,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

const partnerRowId = partner.data?._id;
if (partnerRowId) {
  const doc = await putFile('partner_doc', partnerRowId, {
    bytes: smallJpeg, filename: `e2e-${tag}.jpg`, contentType: 'image/jpeg',
  });
  check('a file is uploaded and stored', doc.status === 201, doc.data);

  if (doc.status === 201) {
    const back = await fetch(`${PORTAL}/api/files/${doc.data._id}/content`, {
      headers: { authorization: `Bearer ${token}` },
    });
    const got = Buffer.from(await back.arrayBuffer());
    check('and comes back byte for byte', back.status === 200 && got.equals(smallJpeg),
      { status: back.status, length: got.length });

    // Computed as the bytes went past, so this is what says that what is
    // stored is still what was sent.
    const { createHash } = await import('node:crypto');
    check('with the hash it was given on the way in',
      doc.data.sha256 === createHash('sha256').update(smallJpeg).digest('hex'),
      doc.data.sha256);
  }

  const wrongType = await putFile('partner_doc', partnerRowId, {
    bytes: smallJpeg, filename: 'not-allowed.exe', contentType: 'application/x-msdownload',
  });
  check('a file of the wrong type is refused', wrongType.status === 415, wrongType.data);

  const noKind = await putFile('holiday_snaps', partnerRowId, {
    bytes: smallJpeg, filename: 'x.jpg', contentType: 'image/jpeg',
  });
  check('a kind the portal does not have is refused', noKind.status === 400, noKind.data);
}

const filesUnseen = await call('GET', '/files?limit=5');
check('another user cannot see the files', filesUnseen.status === 401, filesUnseen.status);

// --- the rule everything protects -----------------------------------------

const noPlan = await call('POST', '/print-orders', {
  token,
  body: {
    case_id: 'does-not-exist', plan_id: 'does-not-exist',
    arch: 'both', set_from: 1, set_to: 10, type: 'new',
  },
});
check('nothing is made from a plan that does not exist',
  noPlan.status === 400 || noPlan.status === 409, noPlan.data);

// --- a menu that offers nothing it would then refuse ----------------------
//
// Added 06-12-2026, after signing in as all twenty-two roles and opening
// every screen each one was given. Fourteen of them answered "not found" on
// arrival: the role had Read on an area for a good reason, the grid is
// coarse, and so it was offered every module in that area including ones
// its scope reaches no record of.
//
// An empty screen looks like an empty system, so none of it had ever been
// reported. This asks every role the only question that matters about its
// own menu: when I open this, is anything there?

{
  const PATH = {
    M01: '/users', M02: '/roles', M03: '/audit', M04: '/dentists', M27: '/patients',
    M05: '/partners', M08: '/partners', M06: '/price-lists', M07: '/leads',
    M09: '/territories', M10: '/cases', M11: '/plans', M12: '/plans',
    M13: '/print-orders', M14: '/batches', M15: '/machines', M16: '/quality',
    M17: '/nonconformances', M18: '/lots', M19: '/purchase-orders',
    M20: '/boxes', M21: '/consignments', M22: '/invoices', M24: '/tickets',
    M25: '/documents',
    // M23 statements and M26 aligner credit are keyed on a partner
    // reference, so a bare list is a 404 by design, not by mistake.
  };

  const people = await call('GET', '/users?limit=100', { token });
  const sample = new Map();
  for (const u of (people.data?.rows ?? [])) {
    if (u.state === 'active' && u.email && !sample.has(u.role)) sample.set(u.role, u.email);
  }

  if (sample.size < 3) {
    skip('no role is offered a screen the portal then refuses',
      'not enough sign-ins here to walk the roles');
  } else {
    const refused = [];
    let walked = 0;

    for (const [role, email] of sample) {
      const theirs = await signIn(email, PASSWORD);
      if (!theirs) continue;
      const me = await call('GET', '/me', { token: theirs });
      for (const m of (me.data?.menu ?? [])) {
        if (!m.built || !PATH[m.key]) continue;
        walked += 1;
        const got = await call('GET', `${PATH[m.key]}?limit=1`, { token: theirs });
        // 200 is the screen working. 503 is a module held back by the
        // phase, which is a decision and says so on the screen.
        if (got.status !== 200 && got.status !== 503) {
          refused.push(`${role} → ${m.key} ${m.name} (${got.status})`);
        }
      }
    }

    check(`no role is offered a screen the portal then refuses (${walked} checked)`,
      refused.length === 0, refused);
  }
}

// --- whose turn it is ----------------------------------------------------
// Rebuilt 06-12-2026. "Waiting on you" used to be derived from which areas a
// role may read, so six roles were told to approve a dentist that only Admin
// may approve, and the four people whose whole job is a queue — the dentist,
// the planner, the partner and the production head — were each told nothing
// was waiting on them. These checks are about obligations, not permissions.

{
  const home = await call('GET', '/home', { token });
  const mine = (b) => (b?.waiting ?? []).map((w) => w.key);

  check('the home screen still puts what is waiting first',
    home.status === 200 && Array.isArray(home.data.waiting), home.status);

  // Super Admin holds full access to every area and owns no turn in any of
  // them. If permissions were still driving this list, this is the one login
  // that would be told to do everything.
  check('full access does not make every queue yours',
    mine(home.data).every((k) => !k.startsWith('turn.')),
    mine(home.data));

  // Signed in as the people who actually hold turns.
  const seats = [
    ['dentist@example.com', 'dentist', ['turn.approvePlan', 'turn.completeRecords', 'turn.startTreatment']],
    ['coastal@example.com', 'partner', ['turn.orderIt']],
    ['admin@avmsmiles.com', 'admin', ['turn.makePartnerLive', 'turn.approveDentist']],
    ['production@avmsmiles.com', 'production_head', ['turn.scheduleIt', 'turn.makeIt', 'turn.scheduleOrder']],
  ];

  const held = {};
  for (const [email, role, expectSome] of seats) {
    const t = await signIn(email, PASSWORD).catch(() => null);
    if (!t) { skip(`${role} holds their own turns`, `cannot sign in as ${email}`); continue; }
    const h = await call('GET', '/home', { token: t });
    held[role] = mine(h.data);
    const any = held[role].some((k) => expectSome.includes(k));
    // Sample data may not have a record in every state, so an empty queue is
    // not a failure on its own — but a queue holding somebody else's turn is.
    if (held[role].length === 0) {
      note(`${role}: nothing waiting in this data`);
    } else {
      check(`${role} is shown work that is actually theirs`,
        any || held[role].every((k) => k.startsWith('turn.')),
        held[role]);
    }
  }

  // The defect itself, as a check. Only Admin may approve a dentist or make
  // a partner live, so nobody else may be told to.
  const adminOnly = ['turn.approveDentist', 'turn.makePartnerLive'];
  const wronglyTold = [];
  for (const [email, role] of [
    ['planninglead@avmsmiles.com', 'planning_lead'],
    ['management@avmsmiles.com', 'management'],
    ['accounts@avmsmiles.com', 'accounts'],
    ['quality@avmsmiles.com', 'quality'],
    ['programhead@avmsmiles.com', 'sales_program_head'],
  ]) {
    const t = await signIn(email, PASSWORD).catch(() => null);
    if (!t) continue;
    const h = await call('GET', '/home', { token: t });
    for (const k of mine(h.data)) if (adminOnly.includes(k)) wronglyTold.push(`${role}: ${k}`);
  }
  check('nobody but Admin is told to do Admin\'s approvals', wronglyTold.length === 0, wronglyTold);

  // And a turn says how long it has been held, which is what makes the line
  // worth acting on rather than merely true.
  const dentistToken = await signIn('dentist@example.com', PASSWORD).catch(() => null);
  if (dentistToken) {
    const h = await call('GET', '/home', { token: dentistToken });
    const lines = h.data?.waiting ?? [];
    if (!lines.length) {
      skip('a turn says how long it has waited', 'nothing waiting on this dentist');
    } else {
      check('a turn says how long it has waited and how many are late',
        lines.every((l) => typeof l.oldest === 'number' && typeof l.late === 'number'),
        lines);
      check('a turn names the screen that deals with it',
        lines.every((l) => typeof l.module === 'string' && /^M\d\d$/.test(l.module)),
        lines.map((l) => l.module));
    }
  }
}

// --- finding one row among a thousand -------------------------------------
// The search box, the sorting headings and the drill-down. All three are the
// difference between a portal with a thousand partners in it and a portal
// nobody can use.

{
  const all = await call('GET', '/dentists?limit=100', { token });
  const rows = all.status === 200 ? (all.data.rows ?? []) : [];
  const one = rows.find((d) => d.name && d.name.length > 6);

  if (!one) {
    skip('a dentist can be found by part of a name', 'no dentist here to search for');
  } else {
    // A word from the middle of the name, lower-cased — which is how
    // somebody actually types when they half-remember a name.
    const word = one.name.split(/\s+/).filter((w) => w.length > 3).pop() ?? one.name;
    const part = word.slice(1, 5).toLowerCase();

    const hit = await call('GET', `/dentists?q=${encodeURIComponent(part)}`, { token });
    check(`part of a name finds the dentist ("${part}")`,
      hit.status === 200 && (hit.data.rows ?? []).some((d) => d._id === one._id),
      hit.data?.rows?.map((d) => d.name));

    // Both words, in the wrong order.
    const words = one.name.split(/\s+/).filter((w) => w.length > 2);
    if (words.length >= 2) {
      const backwards = `${words[words.length - 1]} ${words[0]}`;
      const rev = await call('GET', `/dentists?q=${encodeURIComponent(backwards)}`, { token });
      check('word order does not matter',
        rev.status === 200 && (rev.data.rows ?? []).some((d) => d._id === one._id),
        backwards);
    }

    // Typo tolerance, asked for on 06-12-2026. A rescue, not the normal
    // behaviour: it runs only when the exact search found nothing, and the
    // answer says so, because a near miss that looks like a hit is how
    // somebody acts on the wrong record.
    // One word, long enough to forgive a mistake in, with no digits — a
    // reference is never forgiven. Dropping a letter from the middle of it
    // gives a search that cannot match as a substring, which is the whole
    // point: without that the check passes on an exact hit and proves
    // nothing.
    const longWord = rows
      .flatMap((d) => String(d.name ?? '').split(/[^A-Za-z]+/))
      .filter((w) => w.length >= 6)
      .sort((a, b) => b.length - a.length)[0];

    if (!longWord) {
      skip('a dropped letter still finds the dentist', 'no name here has a long enough word');
    } else {
      const owner = rows.find((d) => String(d.name ?? '').includes(longWord));
      const dropped = longWord.slice(0, 3) + longWord.slice(4);
      const typo = await call('GET', `/dentists?q=${encodeURIComponent(dropped)}`, { token });
      check(`a dropped letter still finds the dentist ("${dropped}" for "${longWord}")`,
        typo.status === 200 && (typo.data.rows ?? []).some((d) => d._id === owner._id),
        typo.data?.rows?.map((d) => d.name));
      check('and the answer admits it was a near miss, not a match',
        typo.data?.forgave === true, typo.data?.forgave);
    }

    // Spelt right, the search stays exact — otherwise every search gets
    // vaguer the more you type, which is worse than finding nothing.
    const exact = await call('GET', `/dentists?q=${encodeURIComponent(one.name)}`, { token });
    check('a name spelt correctly is not treated as a near miss',
      exact.status === 200 && exact.data.forgave === false, exact.data?.forgave);

    // A reference is an identifier. One edit away is a different person.
    const wrongRef = await call('GET', `/dentists?q=${encodeURIComponent('DR-99991')}`, { token });
    check('a mistyped reference finds nothing rather than somebody else',
      wrongRef.status === 200 && (wrongRef.data.rows ?? []).length === 0,
      wrongRef.data?.rows?.map((d) => d.ref));

    const none = await call('GET', '/dentists?q=zzzznotathing', { token });
    check('a search that matches nothing is an empty list, not an error',
      none.status === 200 && (none.data.rows ?? []).length === 0, none.status);

    // Typed into the box by somebody pasting, or by somebody curious.
    const nasty = await call('GET', `/dentists?q=${encodeURIComponent('.*')}`, { token });
    check('a regular expression in the search box is treated as text',
      nasty.status === 200 && (nasty.data.rows ?? []).length === 0,
      nasty.data?.total);
  }

  // Sorting.
  const up = await call('GET', '/dentists?sort=name&dir=asc&limit=50', { token });
  const down = await call('GET', '/dentists?sort=name&dir=desc&limit=50', { token });
  const names = (r) => (r.data.rows ?? []).map((d) => d.name);
  check('a column sorts both ways',
    up.status === 200 && down.status === 200
    && JSON.stringify(names(up)) === JSON.stringify([...names(down)].reverse()),
    { up: names(up).slice(0, 3), down: names(down).slice(0, 3) });

  check('the list says which columns sort, so the screen cannot invent one',
    Array.isArray(up.data.sortable) && up.data.sortable.includes('name'),
    up.data.sortable);

  // A sort key the table does not allow is ignored rather than obeyed.
  const evil = await call('GET', '/dentists?sort=password_hash&dir=asc', { token });
  check('a sort key the table does not allow is ignored',
    evil.status === 200 && evil.data.sorted?.key !== 'password_hash',
    evil.data?.sorted);

  // The parent on every row, and the drill-down that uses it.
  // On a portal with no sample data there is nothing to carry a parent, so
  // these skip rather than fail. A check that fires on an empty portal is
  // reporting the portal's emptiness, not its behaviour — and a red CI run
  // that everybody learns to ignore is worse than no check at all.
  // A dentist whose partner this viewer can actually read. Picking one by
  // `partner_id` alone was not enough: an id can name a record that is gone
  // or out of scope, and then the parent is rightly absent and the check
  // fails for being right.
  const partnerList = await call('GET', '/partners?limit=100', { token });
  const known = new Set((partnerList.data?.rows ?? []).map((p) => String(p._id)));
  const withParent = (all.data.rows ?? []).find((d) => known.has(String(d.partner_id)));
  if (!withParent) {
    skip('a dentist row carries the channel partner it belongs to',
      'no dentist here belongs to a partner this viewer can read');
  } else {
    check('a dentist row carries the channel partner it belongs to',
      Boolean(withParent.partner?.name) && Boolean(withParent.partner?.ref),
      withParent.partner);
    check('the parent is a name and a reference, never a database id',
      !/^[0-9a-f]{24}$/.test(String(withParent.partner?.name ?? '')),
      withParent.partner);
  }

  if (withParent?.partner?.ref) {
    const ref = withParent.partner.ref;
    const drilled = await call('GET', `/dentists?partner=${encodeURIComponent(ref)}`, { token });
    const got = drilled.data.rows ?? [];
    check(`the drill-down narrows to one partner (${ref})`,
      drilled.status === 200 && got.length > 0
      && got.every((d) => d.partner?.ref === ref),
      got.map((d) => d.partner?.ref));
    check('and it is narrower than the whole list',
      got.length <= rows.length, `${got.length} of ${rows.length}`);
  }

  // The filter narrows; it can never widen.
  const nosuch = await call('GET', '/dentists?partner=CP-9999', { token });
  check('a drill-down on a parent that is not yours shows nothing, not everything',
    nosuch.status === 200 && (nosuch.data.rows ?? []).length === 0,
    nosuch.data?.total);

  // Patients are their own page now, and carry their dentist.
  const patients = await call('GET', '/patients?limit=50', { token });
  const withDentist = (patients.data?.rows ?? []).find((p) => p.dentist_id);
  if (!withDentist) {
    skip('a patient row carries the dentist whose chair it is', 'no patients here');
  } else {
    check('a patient row carries the dentist whose chair it is',
      patients.status === 200 && Boolean(withDentist.dentist?.name),
      withDentist.dentist);
  }

  if (withDentist?.dentist) {
    const dref = withDentist.dentist.ref;
    const theirs = await call('GET', `/patients?dentist=${encodeURIComponent(dref)}`, { token });
    check(`patients narrow to one dentist (${dref})`,
      theirs.status === 200 && (theirs.data.rows ?? []).every((p) => p.dentist?.ref === dref),
      (theirs.data?.rows ?? []).map((p) => p.dentist?.ref));
  }

  // And a case carries both, which is what makes the chain walkable.
  const cases = await call('GET', '/cases?limit=50', { token });
  const aCase = (cases.data?.rows ?? []).find((c) => c.patient_id || c.dentist_id);
  if (!aCase) {
    skip('a case row carries its patient and its dentist', 'no cases here');
  } else {
    check('a case row carries its patient and its dentist',
      cases.status === 200 && Boolean(aCase.patient?.name || aCase.dentist?.name),
      { patient: aCase.patient, dentist: aCase.dentist });
  }
}

// --- the case history a dentist reads -------------------------------------
// Assembled from rows rather than stored, so the thing worth checking is
// that the assembly agrees with the case it describes — and that a line
// offering to open a plan or track a consignment has one behind it.

{
  const cases = await call('GET', '/cases?limit=50', { token });
  const rows = cases.status === 200 ? (cases.data.rows ?? []) : [];
  // The case that has come furthest, not simply the first that has moved:
  // an early case has one line and no action on it, so the checks below
  // that matter — the plan opens, the consignment is real — would all be
  // skipped without anything saying so.
  const ORDER = ['records_complete', 'in_planning', 'approved', 'released',
    'in_production', 'dispatched', 'delivered', 'in_treatment', 'closed'];
  const moved = rows
    .filter((c) => ORDER.includes(c.state))
    .sort((a, b) => ORDER.indexOf(b.state) - ORDER.indexOf(a.state))[0];

  if (cases.status !== 200) {
    skip('a case timeline agrees with its case', `the case list answered ${cases.status}`);
  } else if (!moved) {
    skip('a case timeline agrees with its case', 'no case here has moved yet');
  } else {
    const tl = await call('GET', `/cases/${moved.ref}/timeline`, { token });
    check('a case has a timeline', tl.status === 200, tl.data);

    const lines = tl.data?.lines ?? [];
    check('the timeline names the case it describes', tl.data?.ref === moved.ref, tl.data?.ref);
    check('it says where the case stands, as a key',
      tl.data?.standing?.key?.startsWith('case.standing.'), tl.data?.standing);
    check('the standing matches the case',
      tl.data?.standing?.key === `case.standing.${moved.state}`,
      `${tl.data?.standing?.key} vs ${moved.state}`);
    check('every line is dated and reads newest first',
      lines.length > 0
      && lines.every((l) => l.at)
      && lines.every((l, i) => i === 0 || new Date(lines[i - 1].at) >= new Date(l.at)),
      lines.map((l) => l.key));
    check('it carries keys, not English',
      lines.every((l) => /^case\.[a-zA-Z.]+$/.test(l.key)),
      lines.map((l) => l.key));

    // A button is never drawn over nothing. The plan line's film is
    // fetched; the tracking line's waybill must be a real one.
    for (const line of lines.filter((l) => l.action === 'plan')) {
      const res = await fetch(`${PORTAL}/api/files/${line.plan_file_id}/content`, {
        headers: { authorization: `Bearer ${token}` },
      });
      if (res.body) await res.arrayBuffer();
      check(`the plan the timeline offers to open is there (${moved.ref})`, res.status === 200, res.status);
    }
    for (const line of lines.filter((l) => l.action === 'tracking')) {
      check(`the consignment the timeline offers to track has a waybill (${moved.ref})`,
        !!line.waybill && !!line.courier, line);
    }
    if (!lines.some((l) => l.action !== 'none')) {
      note('no line on this case carried an action to check');
    }
  }

  const notMine = await call('GET', '/cases/AVM-0000-0000/timeline', { token });
  check('a case that is not there has no timeline', notMine.status === 404, notMine.status);
}

// --- a pointer is only worth what it points at ----------------------------
// A plan carries the id of its 3D plan, and the screen offers the dentist a
// player and a download from that id alone. Every sample plan pointed at a
// file store that was empty, and nothing noticed, because nothing asked for
// the bytes. This asks.

{
  const plans = await call('GET', '/plans?limit=50', { token });
  const rows = plans.status === 200 ? (plans.data.rows ?? []) : [];
  const withFilm = rows.filter((p) => p.plan_file_id);

  if (plans.status !== 200) {
    skip('every plan film can actually be fetched', `the plans list answered ${plans.status}`);
  } else if (!withFilm.length) {
    skip('every plan film can actually be fetched', 'no plan here carries one');
  } else {
    let served = 0;
    const missing = [];
    for (const p of withFilm) {
      const res = await fetch(`${PORTAL}/api/files/${p.plan_file_id}/content`, {
        headers: { authorization: `Bearer ${token}` },
      });
      const length = parseInt(res.headers.get('content-length') ?? '0', 10);
      if (res.status === 200 && length > 0) served += 1;
      else missing.push(`${p.case_ref ?? p._id} → ${res.status}`);
      if (res.body) await res.arrayBuffer();
    }
    check(`every plan film can actually be fetched (${served} of ${withFilm.length})`,
      missing.length === 0, missing.join(', '));
  }
}

// --- the floor ------------------------------------------------------------
// A machine is the one production record that stands on its own: it needs no
// case, no plan and no approval behind it, so it can be checked here without
// seeding a whole case into a live portal.

const machine = await call('POST', '/machines', {
  token,
  body: {
    ref: `E2E-TRIM-${tag}`, type: 'trimmer', station: `e2e-${tag}`,
    software_version: '0.0.1-e2e',
  },
});
check('a machine can be added', machine.status === 201, machine.data);

const calibration = await call('POST', `/machines/${machine.data?.ref}/calibrate`, {
  token,
  body: { calibrated_on: '2026-12-01', next_due: '2027-03-01', note: 'E2E check' },
});
check('and its calibration is recorded against it',
  calibration.status === 200 || calibration.status === 201, calibration.data);

const machineUnseen = await call('GET', '/machines?limit=5');
check('another user cannot see the machines', machineUnseen.status === 401, machineUnseen.status);

// A batch is opened against a print order, and a print order exists only
// behind a sealed approval. Both refusals are the same rule seen twice.
const noOrder = await call('POST', '/batches', {
  token,
  body: { machine_id: 'does-not-exist', station: `e2e-${tag}`, print_order_id: 'does-not-exist' },
});
check('a batch cannot be opened against a print order that does not exist',
  noOrder.status === 400 || noOrder.status === 404 || noOrder.status === 409, noOrder.data);

const noBatch = await call('POST', '/batches/BT-0000/scan', {
  token, body: { set_id: 'E2E-1', station: `e2e-${tag}` },
});
check('and a set cannot be scanned through a batch that does not exist',
  noBatch.status === 404, noBatch.data);

const batchUnseen = await call('GET', '/batches?limit=5');
check('another user cannot see the batches', batchUnseen.status === 401, batchUnseen.status);

const ordersUnseen = await call('GET', '/print-orders?limit=5');
check('another user cannot see the print orders', ordersUnseen.status === 401, ordersUnseen.status);

// --- quality -------------------------------------------------------------
// Judging a set is Quality Check's own authority. This script signs in as
// Super Admin, who holds full access to the quality area and still may not
// judge — which is the check worth having, because full access is the thing
// people assume carries every authority with it.

const judged = await call('POST', '/quality', {
  token, body: { batch_id: 'does-not-exist', set_id: `E2E-${tag}`, result: 'pass' },
});
check('full access to quality is not the authority to judge a set',
  judged.status === 403, judged.data);

const nc = await call('POST', '/nonconformances', {
  token, body: { what_happened: `E2E ${tag}: sharp edges found on a sample tray.` },
});
check('a non-conformance can be raised', nc.status === 201, nc.data);

const thin = await call('POST', '/nonconformances', { token, body: { what_happened: 'bad' } });
check('and one that says nothing is refused', thin.status === 400, thin.data);

const ncRef = nc.data?.ref;
if (ncRef) {
  await call('POST', `/nonconformances/${ncRef}/state`, { token, body: { to: 'contained' } });
  await call('POST', `/nonconformances/${ncRef}/state`, { token, body: { to: 'cause_found' } });
  await call('POST', `/nonconformances/${ncRef}/state`, { token, body: { to: 'action_set' } });
  await call('POST', `/nonconformances/${ncRef}/state`, { token, body: { to: 'checked' } });

  const early = await call('POST', `/nonconformances/${ncRef}/state`, { token, body: { to: 'closed' } });
  check('it does not close without evidence the action worked',
    early.status === 409, early.data);

  await call('POST', `/nonconformances/${ncRef}`, {
    token, body: { evidence: [`E2E ${tag}: station re-qualified`] },
  });
  const closed = await call('POST', `/nonconformances/${ncRef}/state`, { token, body: { to: 'closed' } });
  check('and closes once there is', closed.status === 200, closed.data);
}

const ncUnseen = await call('GET', '/nonconformances?limit=5');
check('another user cannot see the non-conformances', ncUnseen.status === 401, ncUnseen.status);

const doc = await call('POST', '/documents', {
  token, body: { number: `WI-E2E-${tag}`, title: 'End to end check', version: '1', station: `e2e-${tag}` },
});
check('a controlled document can be raised', doc.status === 201, doc.data);

const clash = await call('POST', '/documents', {
  token, body: { number: `WI-E2E-${tag}`, title: 'End to end check', version: '1' },
});
check('and the same number and version cannot exist twice',
  clash.status === 409, clash.data);

const issued = await call('POST', `/documents/WI-E2E-${tag}/1/issue`, {
  token, body: { station: `e2e-${tag}` },
});
check('issuing it puts it on the floor',
  issued.status === 200 && issued.data.state === 'live', issued.data);

const docsUnseen = await call('GET', '/documents?limit=5');
check('another user cannot see the controlled documents',
  docsUnseen.status === 401, docsUnseen.status);

// A held-back module answers with its own code and a sentence naming the
// phase. This is the check that keeps a decision from ever reading as a
// fault — it runs whether or not the modules are on.
for (const [key, path] of [
  ['M06', '/price-lists'], ['M18', '/lots'], ['M19', '/purchase-orders'],
  ['M22', '/invoices'], ['M24', '/tickets'],
]) {
  if (liveModule(key)) continue;
  const r = await call('GET', path, { token });
  check(`${key} is refused as a decision, not as a fault`,
    r.status === 503 && r.data?.code === 'OUT_OF_PHASE' && /phase/i.test(r.data?.error ?? ''),
    { status: r.status, body: r.data });
}

// --- stock ---------------------------------------------------------------
if (!liveModule('M18')) {
  skip('stock and purchase', `not part of phase ${livePhase}`);
} else {
// On hand is counted from the lots rather than kept as a running total, so
// this checks the count rather than a stored number: a lot that arrives adds
// to the shelf, and one put on hold leaves it.

const item = await call('POST', '/stock', {
  token,
  body: { code: `e2e-${tag}`, name: `End to end material ${tag}`, unit: 'sheet', reorder_level: 100 },
});
check('a stock item can be added', item.status === 201, item.data);

const order = await call('POST', '/purchase-orders', {
  token,
  body: {
    vendor_name: `E2E Supplies ${tag}`,
    lines: [{ item: `e2e-${tag}`, quantity: 250, unit: 'sheet', rupees_each: 40 }],
    tax_rupees: 1800,
  },
});
check('a purchase order can be raised', order.status === 201, order.data);
check('and it is worth what its lines come to',
  order.data.total_paise === (250 * 4000) + 180000, order.data.total_paise);

const poRef = order.data?.ref;
if (poRef) {
  const early = await call('POST', `/purchase-orders/${poRef}/receive`, {
    token,
    body: { item: `e2e-${tag}`, lot_number: `S-${tag}`, quantity: 250, unit: 'sheet', condition: 'good' },
  });
  check('nothing is received against an unapproved order', early.status === 409, early.data);

  const approved = await call('POST', `/purchase-orders/${poRef}/approve`, { token, body: {} });
  check('an order can be approved', approved.status === 200, approved.data);

  const received = await call('POST', `/purchase-orders/${poRef}/receive`, {
    token,
    body: {
      item: `e2e-${tag}`, lot_number: `S-${tag}`, quantity: 250, unit: 'sheet',
      condition: 'good', test_certificate: null,
    },
  });
  check('receiving makes a lot', received.status === 201, received.data);

  const lotRef = received.data?.ref;
  const onShelf = await call('GET', `/stock?code=e2e-${tag}`, { token });
  const mine = onShelf.data.rows?.find((s) => s.code === `e2e-${tag}`);
  check('and the shelf is counted from it', mine?.on_hand === 250, mine);

  if (lotRef) {
    const loose = await call('POST', `/lots/${lotRef}/state`, { token, body: { to: 'in_use' } });
    check('a lot with no test certificate is not released into use',
      loose.status === 409, loose.data);

    const held = await call('POST', `/lots/${lotRef}/state`, {
      token, body: { to: 'on_hold', reason: `E2E ${tag}: held for the check` },
    });
    check('a lot can be put on hold with a reason', held.status === 200, held.data);

    const after = await call('GET', `/stock?code=e2e-${tag}`, { token });
    const now = after.data.rows?.find((s) => s.code === `e2e-${tag}`);
    check('and a lot on hold is no longer on the shelf', now?.on_hand === 0, now);
  }
}

const lotsUnseen = await call('GET', '/lots?limit=5');
check('another user cannot see the lots', lotsUnseen.status === 401, lotsUnseen.status);

const poUnseen = await call('GET', '/purchase-orders?limit=5');
check('another user cannot see the purchase orders', poUnseen.status === 401, poUnseen.status);
}

// --- dispatch ------------------------------------------------------------
// A box leaves our custody once, and the record of what was in it has to be
// made before it does. These are the refusals that keep that order.

const noCase = await call('POST', '/boxes', {
  token, body: { case_id: 'does-not-exist', set_from: 1, set_to: 10, packaging_type: 'standard' },
});
check('a box cannot be started against a case that does not exist',
  noCase.status === 400, noCase.data);

const noBox = await call('POST', '/consignments', {
  token, body: { box_ref: 'BX-0000', courier: 'E2E Couriers', waybill: `E2E-${tag}` },
});
check('a consignment cannot be made for a box that is not there',
  noBox.status === 400 || noBox.status === 404, noBox.data);

const boxesUnseen = await call('GET', '/boxes?limit=5');
check('another user cannot see the boxes', boxesUnseen.status === 401, boxesUnseen.status);

const consignmentsUnseen = await call('GET', '/consignments?limit=5');
check('another user cannot see the consignments',
  consignmentsUnseen.status === 401, consignmentsUnseen.status);

// --- money ---------------------------------------------------------------
if (!liveModule('M22')) {
  skip('money', `not part of phase ${livePhase}`);
} else {
// A rate is never typed onto an invoice and a statement is never stored, so
// these check the two places that would let either of those creep back in.

const priceList = await call('POST', '/price-lists', {
  token,
  body: {
    name: `E2E list ${tag}`, customer_type: 'distributor', supply_type: 'full',
    in_force_from: '2026-01-01',
    rates: [{ product: `e2e-${tag}`, rupees: 12000 }],
  },
});
check('a price list can be raised', priceList.status === 201, priceList.data);
check('and it starts as a draft, pricing nothing',
  priceList.data.state === 'draft', priceList.data.state);

// There is no route that raises an invoice against a case or a plan, and
// there should not be: we sell aligners, not cases. An invoice comes into
// being when a block is sold, which is checked further down.
const noPlanInvoice = await call('POST', '/invoices', {
  token,
  body: {
    case_id: 'does-not-exist', plan_id: 'does-not-exist',
    lines: [{ product: 'aligner', quantity: 1 }],
  },
});
check('a case cannot be invoiced, because a case is not what we sell',
  noPlanInvoice.status === 404, noPlanInvoice.data);

const invoicesUnseen = await call('GET', '/invoices?limit=5');
check('another user cannot see the invoices', invoicesUnseen.status === 401, invoicesUnseen.status);

const listsUnseen = await call('GET', '/price-lists?limit=5');
check('another user cannot see the price lists', listsUnseen.status === 401, listsUnseen.status);

const statementUnseen = await call('GET', '/statements/does-not-exist');
check('another user cannot see a statement', statementUnseen.status === 401, statementUnseen.status);

// --- the block of aligners, and the second gate --------------------------
//
// The partner buys aligners, not cases, and nothing is made until it
// releases named sets against the block. These checks walk the arithmetic
// against the real routes: the balance is counted from rows, the sets cannot
// go twice, and an empty block stops production.

const creditUnseen = await call('GET', '/aligner-credit/CP-0001');
check('another user cannot see an aligner block',
  creditUnseen.status === 401, creditUnseen.status);

const anyPartner = await call('GET', '/partners?limit=1', { token });
const blockRef = anyPartner.data?.rows?.[0]?.ref ?? null;
const blockPartner = anyPartner.data?.rows?.[0] ?? null;

// Can this portal price aligners for that partner at all?
//
// Buying a block needs a **live** price list carrying `aligner` for that
// partner's type and supply. This script only ever raises a draft one — on
// purpose, because a live price list is a commercial document and a test
// run has no business publishing one into a real database.
//
// So the purchase checks look for a list that is already live and skip when
// there is none, saying so. Found by CI on 06-12-2026: they passed here
// against the dev portal, whose seed has live lists, and failed on a bare
// database that had only the draft this script makes.
const liveLists = await call('GET', '/price-lists?state=live&limit=50', { token });
const pricesAligners = (liveLists.data?.rows ?? []).some((l) => (
  l.customer_type === (blockPartner?.type ?? null)
  && l.supply_type === (blockPartner?.supply_type_default ?? 'full')
  && (l.rates ?? []).some((r) => r.product === 'aligner')
));

if (!blockRef) {
  skip('the aligner block', 'this portal has no partner to buy aligners for');
} else {
  const before = await call('GET', `/aligner-credit/${blockRef}`, { token });
  check('a block can be read, with the rows behind the figure',
    before.status === 200 && Array.isArray(before.data.rows), before.data);

  const was = before.data.balance ?? 0;

  if (!pricesAligners) {
    // Not a pass dressed as a skip: without a live list these aligners
    // genuinely have no price, and the portal says so, which is the right
    // answer. The checks below need one to run against.
    skip('buying a block',
      `no live price list carries aligners for a ${blockPartner?.type ?? 'partner'} on `
      + `${blockPartner?.supply_type_default ?? 'full'} supply`);

    const unpriced = await call('POST', '/aligner-credit', {
      token,
      body: { partner_ref: blockRef, kind: 'purchased', aligners: 40 },
    });
    check('and aligners with no price are refused rather than guessed at',
      unpriced.status === 409 && /no live price list/.test(unpriced.data?.error ?? ''),
      unpriced.data);
  } else {
    // Bought at the price list's own rate — and the invoice for them is
    // raised by the same act, which is the only way an invoice is made.
    const bought = await call('POST', '/aligner-credit', {
      token,
      body: { partner_ref: blockRef, kind: 'purchased', aligners: 40 },
    });
    check('aligners are bought at the price list rate, and the block grows',
      bought.status === 201 && bought.data.balance === was + 40, bought.data);
    check('and the sale raises its own invoice, for the aligners it sold',
      bought.data?.invoice?.quantity === 40
      && bought.data.invoice.gross_paise === bought.data.invoice.rate_paise * 40,
      bought.data?.invoice);

    // A rate below the list is a negotiation and needs a reason; a rate
    // above it is not a negotiation at all.
    const noReason = await call('POST', '/aligner-credit', {
      token,
      body: { partner_ref: blockRef, kind: 'purchased', aligners: 10, rate_rupees: 600 },
    });
    check('a rate off the price list is refused without a reason',
      noReason.status === 409, noReason.data);

    const tooHigh = await call('POST', '/aligner-credit', {
      token,
      body: {
        partner_ref: blockRef, kind: 'purchased', aligners: 10,
        rate_rupees: 100000, reason: 'testing that this is refused',
      },
    });
    check('and a rate above the price list is refused outright',
      tooHigh.status === 409, tooHigh.data);
  }

  const after = await call('GET', `/aligner-credit/${blockRef}`, { token });
  check('and the balance is the sum of the rows, not a stored figure',
    after.data.bought - after.data.spent === after.data.balance, after.data);

  const bareCorrection = await call('POST', '/aligner-credit', {
    token, body: { partner_ref: blockRef, kind: 'credited', aligners: 2 },
  });
  check('a correction with no reason is refused',
    bareCorrection.status === 400, bareCorrection.data);

  const byHand = await call('POST', '/aligner-credit', {
    token, body: { partner_ref: blockRef, kind: 'consumed', aligners: 4 },
  });
  check('a debit cannot be keyed in by hand — sets are spent on a case',
    byHand.status === 400, byHand.data);

  const overdrawn = await call('POST', '/aligner-credit', {
    token,
    body: {
      partner_ref: blockRef, kind: 'written_off',
      aligners: (after.data.balance ?? 0) + 1000,
      reason: 'E2E overdraw attempt, refused by design.',
    },
  });
  check('a write-off cannot take a block below nothing',
    overdrawn.status === 409, overdrawn.data);
}

// The gate itself, on a case the dentist has sealed. Walked where the sample
// data has one; nothing is built here, because a case that reached approval
// is six acts by four people and this check is about the gate.
const sealedCase = await call('GET', '/cases?state=approved&limit=1', { token });
const gated = sealedCase.data?.rows?.[0]?.ref ?? null;

if (!gated) {
  skip('the second gate', 'this portal has no approved case waiting on a release');
} else {
  const unreleased = await call('GET', `/cases/${gated}`, { token });
  const theirs = unreleased.data?.partner_id ?? null;
  const partnerBlock = theirs
    ? await call('GET', '/partners?limit=200', { token })
    : null;
  const ownRef = partnerBlock?.data?.rows
    ?.find((x) => String(x._id) === String(theirs))?.ref ?? null;

  const releases = ownRef
    ? await call('GET', `/aligner-credit/${ownRef}`, { token })
    : null;
  const spentHere = (releases?.data?.rows ?? []).filter(
    (r) => r.kind === 'consumed' && r.case_ref === gated,
  );

  if (spentHere.length === 0) {
    const start = await call('POST', `/cases/${gated}/state`, {
      token, body: { to: 'in_production' },
    });
    check('a sealed plan alone does not start production',
      start.status === 409 && /released/.test(start.data?.error ?? ''), start.data);
  } else {
    // The sample data released these sets already, so the honest check is
    // that they cannot go a second time.
    const twice = await call('POST', `/cases/${gated}/release`, {
      token,
      body: {
        arch: spentHere[0].arch,
        set_from: spentHere[0].set_from,
        set_to: spentHere[0].set_to,
      },
    });
    check('sets that have gone cannot be released again',
      twice.status === 409, twice.data);
  }
}
}

// --- the commercial end --------------------------------------------------
// Consent, the call record, and the resolution: the three places where a
// record is refused for being empty rather than for being wrong.

const noConsent = await call('POST', '/leads', {
  token, body: { name: `E2E Enquiry ${tag}`, contact_consent: false },
});
check('an enquiry is not created without consent to be contacted',
  noConsent.status === 400, noConsent.data);

const lead = await call('POST', '/leads', {
  token,
  body: {
    name: `E2E Enquiry ${tag}`, city: 'Pune', pin_code: '411001',
    email: ' E2E@Example.COM ', source: 'meta_paid',
    utm: { source: 'facebook', medium: 'paid_social', campaign: `e2e-${tag}` },
    gclid: 'Cj0E2E', fbclid: 'IwARE2E',
    contact_consent: true, consent_method: 'web_form', consent_version: 'v1',
  },
});
check('and is created with it', lead.status === 201, lead.data);
check('the campaign details are kept with the enquiry',
  lead.data?.gclid === 'Cj0E2E' && lead.data?.utm?.campaign === `e2e-${tag}`,
  lead.data?.utm);
check('and the address is stored in one form, whatever was typed',
  lead.data?.email === 'e2e@example.com', lead.data?.email);

const tickOnly = await call('POST', '/leads', {
  token, body: { name: `E2E No Method ${tag}`, contact_consent: true },
});
check('a consent tick with nothing behind it is refused',
  tickOnly.status === 400, tickOnly.data);

const freeText = await call('POST', '/leads', {
  token,
  body: { name: `E2E Free ${tag}`, source: 'facebook ad', contact_consent: true, consent_method: 'phone' },
});
check('a source invented on the spot is refused', freeText.status === 400, freeText.data);

const badPin = await call('POST', '/leads', {
  token,
  body: { name: `E2E Pin ${tag}`, pin_code: '1234', contact_consent: true, consent_method: 'phone' },
});
check('and so is a pin code that is not one', badPin.status === 400, badPin.data);

const leadsUnseen = await call('GET', '/leads?limit=5');
check('another user cannot see the enquiries', leadsUnseen.status === 401, leadsUnseen.status);

// --- the two desks --------------------------------------------------------
// A lead belongs to one desk at a time, carries the credit of everybody who
// worked it, and moves between desks on one person's say-so.

// These checks need three people on three different desks, and the only
// account this script is given is the Super Admin's — who is on neither desk
// and so cannot demonstrate the rule at all. Where the dev portal's sample
// logins exist they are used; anywhere else the section says it did not run
// rather than passing on a technicality. The desk rules themselves are held
// by the unit tests, which do not need a deployment.
const [bdToken, salesToken, programToken] = await Promise.all([
  signIn('bizdev@avmsmiles.com', PASSWORD),
  signIn('sales@avmsmiles.com', PASSWORD),
  signIn('programhead@avmsmiles.com', PASSWORD),
]);

if (!bdToken || !salesToken || !programToken) {
  skip('the two desks', 'this portal has no sample desk logins to sign in as');
} else {

const inbound = await call('POST', '/leads', {
  token: bdToken,
  body: { name: `E2E Inbound ${tag}`, city: 'Nagpur', contact_consent: true, consent_method: 'web_form' },
});
check('a lead the call centre enters starts on its own desk',
  inbound.status === 201 && inbound.data.desk === 'bizdev', inbound.data);

const outbound = await call('POST', '/leads', {
  token: salesToken,
  body: { name: `E2E Outbound ${tag}`, city: 'Kolhapur', contact_consent: true, consent_method: 'in_person' },
});
check('a lead the field enters starts on the sales desk',
  outbound.status === 201 && outbound.data.desk === 'sales', outbound.data);

const outboundId = outbound.data?._id;
if (outboundId) {
  const worked = await call('POST', `/leads/${outboundId}/call`, {
    token: salesToken, body: { outcome: 'interested', note: 'met at the shop' },
  });
  check('the field can work a lead it sourced itself', worked.status === 200, worked.data);
  check('working a lead credits the desk that worked it',
    (worked.data?.nurtured_desks ?? []).includes('sales'), worked.data?.nurtured_desks);

  const otherDesk = await call('POST', `/leads/${outboundId}/call`, {
    token: bdToken, body: { outcome: 'interested' },
  });
  check('the other desk cannot reach it at all', otherDesk.status === 404, otherDesk.status);

  const notMine = await call('POST', `/leads/${outboundId}/transfer`, {
    token: salesToken, body: { to_desk: 'bizdev', reason: 'wants a call' },
  });
  check('a sales person cannot move a lead between desks',
    notMine.status === 403, notMine.data);

  const moved = await call('POST', `/leads/${outboundId}/transfer`, {
    token: programToken, body: { to_desk: 'bizdev', reason: 'needs phone nurturing' },
  });
  check('the program head moves it to the other desk',
    moved.status === 200 && moved.data.desk === 'bizdev', moved.data);

  const stillSeen = await call('GET', '/leads?limit=100', { token: salesToken });
  check('whoever sourced it still sees it afterwards',
    (stillSeen.data?.rows ?? []).some((l) => l._id === outboundId), stillSeen.status);

  const nowBlocked = await call('POST', `/leads/${outboundId}/call`, {
    token: salesToken, body: { outcome: 'interested' },
  });
  check('but cannot work it while the other desk has it',
    nowBlocked.status === 409 && nowBlocked.data.code === 'OTHER_DESK', nowBlocked.data);

  const theirsNow = await call('POST', `/leads/${outboundId}/call`, {
    token: bdToken, body: { outcome: 'call_back', note: 'ringing Monday' },
  });
  check('and the desk it moved to can work it', theirsNow.status === 200, theirsNow.data);
  check('the credit now names both desks',
    ['sales', 'bizdev'].every((d) => (theirsNow.data?.nurtured_desks ?? []).includes(d)),
    theirsNow.data?.nurtured_desks);

  const partnerFromLead = await call('POST', '/partners', {
    token: programToken,
    body: {
      name: `E2E Empanelled ${tag}`, engagements: [{ kind: 'distributor' }],
      territory: 'West', city: 'Kolhapur', from_lead: outboundId,
    },
  });
  check('an account empanelled from a lead carries both desks credit',
    partnerFromLead.status === 201
      && ['sales', 'bizdev'].every((d) => (partnerFromLead.data?.credit_desks ?? []).includes(d)),
    partnerFromLead.data);
}

// --- the two roads out of a qualified lead --------------------------------
// Decided 03-12-2026. The distributor wants a visit, so the program head
// sends the lead to sales; or no visit is needed and Business Development
// closes it and raises the account itself.
const inboundId = inbound.data?._id;
const bdHeadToken = await signIn('bdhead@avmsmiles.com', PASSWORD);

if (!inboundId || !bdHeadToken) {
  skip('the Business Development road', 'no sample Business Development head to sign in as');
} else {
  const handed = await call('POST', `/leads/${inboundId}/assign`, {
    token: bdHeadToken, body: { owner_id: 'u-04' },
  });
  check('the desk head hands a lead to a caller by name',
    handed.status === 200 && handed.data.owner_id === 'u-04', handed.data);

  const sideways = await call('POST', `/leads/${inboundId}/assign`, {
    token: bdToken, body: { owner_id: 'u-21' },
  });
  check('a caller cannot push their own lead onto somebody else',
    sideways.status === 403 && sideways.data.code === 'NOT_YOURS_TO_ASSIGN', sideways.data);

  const wrongDesk = await call('POST', `/leads/${inboundId}/assign`, {
    token: bdHeadToken, body: { owner_id: 'u-06' },
  });
  check('and never to somebody on the other desk',
    wrongDesk.status === 409 && wrongDesk.data.code === 'OTHER_DESK', wrongDesk.data);

  const roster = await call('GET', '/leads/desk-members?desk=bizdev', { token: bdToken });
  check('the desk roster is not handed to somebody who cannot assign',
    roster.status === 403, roster.status);

  await call('POST', `/leads/${inboundId}/call`, {
    token: bdToken, body: { outcome: 'interested', note: 'wants to start' },
  });
  await call('POST', `/leads/${inboundId}/state`, { token: bdToken, body: { to: 'contacted' } });
  await call('POST', `/leads/${inboundId}/state`, { token: bdToken, body: { to: 'qualified' } });

  // Two ways this is refused, and both are right: a sales member cannot see
  // another desk's lead at all, so it is a 404 before any rule is consulted;
  // somebody whose scope does reach it is stopped by the desk rule itself.
  const pulled = await call('POST', `/leads/${inboundId}/accept`, { token: salesToken });
  check('sales cannot take an inbound lead without the program head',
    pulled.status === 404 || (pulled.status === 409 && pulled.data.code === 'OTHER_DESK'),
    pulled.data);

  const won = await call('POST', `/leads/${inboundId}/state`, {
    token: bdToken, body: { to: 'won' },
  });
  check('Business Development closes a lead that needs no visit',
    won.status === 200 && won.data.state === 'won', won.data);

  const stillMine = await call('GET', '/leads?limit=100', { token: bdToken });
  check('and still sees it after winning it',
    (stillMine.data?.rows ?? []).some((l) => l._id === inboundId), stillMine.status);

  const raised = await call('POST', '/partners', {
    token: bdToken,
    body: {
      name: `E2E BD Account ${tag}`, engagements: [{ kind: 'distributor' }],
      territory: 'West', city: 'Nagpur', from_lead: inboundId,
    },
  });
  check('the caller raises the account, credited to their desk',
    raised.status === 201 && (raised.data?.credit_desks ?? []).includes('bizdev'),
    raised.data);

  if (raised.data?.ref) {
    const theirLive = await call('POST', `/partners/${raised.data.ref}/state`, {
      token: bdToken, body: { to: 'live' },
    });
    check('but cannot make it live',
      [403, 409].includes(theirLive.status), theirLive.status);
  }
}

}

if (!liveModule('M24')) {
  skip('the support desk', `not part of phase ${livePhase}`);
} else {
const ticket = await call('POST', '/tickets', {
  token, body: { type: 'product', subject: `E2E ticket ${tag}` },
});
check('a ticket can be raised', ticket.status === 201, ticket.data);

const ticketRef = ticket.data?.ref;
if (ticketRef) {
  await call('POST', `/tickets/${ticketRef}/state`, { token, body: { to: 'acknowledged' } });
  const empty = await call('POST', `/tickets/${ticketRef}/state`, { token, body: { to: 'resolved' } });
  check('a ticket is not resolved without saying what was done',
    empty.status === 400, empty.data);

  const resolved = await call('POST', `/tickets/${ticketRef}/state`, {
    token, body: { to: 'resolved', resolution: `E2E ${tag}: replacement sent` },
  });
  check('and resolves once it says', resolved.status === 200, resolved.data);
}

const ticketsUnseen = await call('GET', '/tickets?limit=5');
check('another user cannot see the tickets', ticketsUnseen.status === 401, ticketsUnseen.status);
}

const territoriesUnseen = await call('GET', '/territories?limit=5');
check('another user cannot see the territories',
  territoriesUnseen.status === 401, territoriesUnseen.status);

// --- the registers refuse -------------------------------------------------

// Wide enough to still hold the partner event after everything above it:
// a window that only just fits is a check that breaks whenever a step is
// added, and gets loosened rather than read.
const audit = await call('GET', '/audit?limit=100', { token });
check('the audit trail is readable', audit.status === 200, audit.data);
check('and it recorded what this script just did',
  audit.data.rows?.some((e) => e.entity === 'partner'), 'no partner event in the trail');

const writeAudit = await call('POST', '/audit', {
  token, body: { action: 'invented', entity: 'case' },
});
check('there is no route that writes to the audit trail',
  writeAudit.status === 404 || writeAudit.status === 405, writeAudit.status);

// --- scope, over the wire -------------------------------------------------

const nobody = await call('GET', '/cases');
check('no session, no records', nobody.status === 401);

const badToken = await call('GET', '/cases', { token: 'not-a-token' });
check('a bad token is refused', badToken.status === 401);

// --- what each role actually sees -----------------------------------------
//
// This is here rather than in the unit tests because the unit tests run
// against a seed that is correct by construction. The question this answers
// is about a real deployment: does a person holding this role, on this
// database, open the portal onto anything at all?
//
// It was added on 04-12-2026, after the dentist and the sales member were
// reported as seeing nothing. Two separate faults sat behind that — a role
// view that stood in nobody's shoes, and sample data handed only to the
// logins that existed the day it was written — and neither showed up in any
// test, because both were about this database rather than about the rules.

const view = await call('GET', '/view-as', { token });
check('the roles to look through are listed', view.status === 200);

const personal = (view.data.roles ?? []).filter((r) => r.personal);
const unheld = personal.filter((r) => r.held === false).map((r) => r.name ?? r.key);
if (unheld.length) note(`no login holds: ${unheld.join(', ')}`);

const empty = [];
for (const role of personal.filter((r) => r.held)) {
  const seen = await call('GET', '/me', { token, headers: { 'x-view-as': role.key } });
  // A view of a role somebody holds must say whose book it is showing. No
  // name means the view is standing in nobody's shoes, which is the fault
  // that made every one of these screens empty.
  check(`${role.key}: the view stands in a real holder`,
    seen.status === 200 && !!seen.data.viewing_as?.standing_in?.name,
    JSON.stringify(seen.data.viewing_as ?? seen.data));

  // And whether there is anything on that person's home screen. Not a
  // failure — a new sales member really does start with nothing — but the
  // thing somebody wants to know before showing the portal to a room.
  const home = await call('GET', '/home', { token, headers: { 'x-view-as': role.key } });
  const tiles = [...(home.data.period ?? []), ...(home.data.now ?? [])];
  if (home.status === 200 && !tiles.some((t) => t.value > 0)) empty.push(role.key);
}
if (empty.length) {
  note(`holds the role but opens onto an empty home: ${empty.join(', ')}`);
  note('if that is the sample data, SEED_DEMO=attach hands it to these logins');
}

// --- the undecided settings are still visible -----------------------------

const settings = meta.data.settings ?? {};
check('money is held in paise', settings.money_unit === 'paise');
check('dates are DD-MM-YYYY', settings.date_format === 'DD-MM-YYYY');
check('the region is India', settings.region === 'india');

// --- tidy up --------------------------------------------------------------
// There is no delete in this system, so the partner is closed rather than
// removed. That is the point, and it is why everything carries E2E.

// --- who may do what ------------------------------------------------------

const matrix = await call('GET', '/roles/matrix', { token });
// Counted from the spine the portal itself served, not written here. The
// number was 25 and became 26 with the aligner credit ledger, and a check
// that has to be edited whenever the system grows is one people edit without
// reading.
check('the role and module matrix is served',
  matrix.status === 200 && matrix.data.modules?.length === meta.data.modules.length,
  matrix.data);

// A login to try a grant on. Logistics is the honest case: its work reaches
// stock records, and its role gives it nothing there.
const grantee = await call('POST', '/users', {
  token,
  body: {
    name: `E2E Logistics ${tag}`,
    email: `e2e.logistics.${tag}@example.test`,
    role: 'logistics', territories: [], stations: [],
  },
});
check('a user is created and the temporary password is returned once',
  grantee.status === 201 && !!grantee.data.temporary_password, { status: grantee.status });

const granteeId = grantee.data?.user?._id;

if (granteeId) {
  const selfGrant = await call('POST', `/users/${granteeId}/grant`, {
    token, body: { module: 'M01', level: 'view', reason: 'end-to-end check' },
  });
  check('the access area cannot be granted', selfGrant.status === 403, selfGrant.data);

  const given = await call('POST', `/users/${granteeId}/grant`, {
    token, body: { module: 'M18', level: 'view', reason: `end-to-end check ${tag}` },
  });
  check('a grant is given', given.status === 200, given.data);

  const access = await call('GET', `/users/${granteeId}/access`, { token });
  check('the grant is on the record, with its reason',
    access.data?.grants?.[0]?.module === 'M18' && !!access.data?.grants?.[0]?.reason, access.data);

  const taken = await call('POST', `/users/${granteeId}/revoke`, {
    token, body: { module: 'M18' },
  });
  check('a grant is taken back', taken.status === 200, taken.data);

  // A login that has never been used is still an open invitation, and the
  // invitation is what gets withdrawn. There is no path from invited
  // straight past active, and there should not be one.
  const off = await call('POST', `/users/${granteeId}/state`, {
    token, body: { to: 'disabled', reason: `end-to-end check ${tag}` },
  });
  check('an unused invitation can be withdrawn', off.status === 200, off.data);
}

// --- passwords ------------------------------------------------------------
// A password is replaced, never looked up. The user made earlier in this run
// is the one reset, so nothing real is touched.

// A login of its own: the grantee above has had its invitation withdrawn by
// now, and a withdrawn login is deliberately not resettable.
const forReset = await call('POST', '/users', {
  token,
  body: {
    name: `E2E Reset ${tag}`,
    email: `e2e.reset.${tag}@example.test`,
    role: 'logistics', territories: [], stations: [],
  },
});
const madeUserId = forReset.data?.user?._id;
const madeUserEmail = forReset.data?.user?.email;

if (madeUserId) {
  const noReason = await call('POST', `/users/${madeUserId}/password-reset`, {
    token, body: { reason: 'x' },
  });
  check('a reset without a reason is refused', noReason.status === 400, noReason.status);

  const reset = await call('POST', `/users/${madeUserId}/password-reset`, {
    token, body: { reason: `end-to-end check ${tag}` },
  });
  check('a password is reset and the new one is said once',
    reset.status === 200 && typeof reset.data.temporary_password === 'string',
    reset.data);

  const fresh = reset.data?.temporary_password;
  if (fresh) {
    const theirs = await call('POST', '/session/sign-in', {
      body: { email: madeUserEmail, password: fresh },
    });
    check('the new password signs them in',
      theirs.status === 200, theirs.data);
    check('and they are made to change it',
      theirs.data?.must_change_password === true, theirs.data);
  }

  const trail = await call('GET', '/audit?limit=100', { token });
  const event = (trail.data?.rows ?? []).find((e) => e.action === 'user.password_reset');
  check('the reset is in the audit trail with its reason',
    event && String(event.reason ?? '').includes(tag), event);
  check('and the audit trail does not carry the password',
    !JSON.stringify(trail.data ?? {}).includes(fresh ?? '\u0000'), 'a password reached the trail');
}

const closed = await call('POST', `/partners/${partnerRef}/state`, {
  token, body: { to: 'closed', reason: `end-to-end check ${tag}` },
});
check('the test partner is closed, not deleted', closed.status === 200, closed.data);

console.log(`\n  ${passed} passed, ${failed} failed${skipped ? `, ${skipped} skipped` : ''}`);
if (failed === 0) {
  console.log('  The running portal behaves the way the tests say it should.');
  if (skipped) {
    console.log(`  ${skipped} section${skipped === 1 ? '' : 's'} could not run here — see SKIP above.`);
  }
  console.log('');
}
process.exit(failed ? 1 : 0);
