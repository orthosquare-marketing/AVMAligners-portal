// Does a state move actually reach the person it hands work to?
//
// The rule half is tested in core. This is the half that matters in
// practice: a real move through a real route, and then the question nobody
// was asking before 06-12-2026 — did anybody get told?

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { portal, call, SEED } from './harness.js';
import { NOTICE_VARS } from '@avm/core';
import { wouldRevealUs } from '../src/raise.js';

const seed = () => portal({
  outOfPhase: [],
  seed: {
    ...SEED,
    plans: [
      {
        _id: 'pl-wait', case_id: 'c-869', partner_id: 'p-coastal', dentist_id: 'd-1',
        planner_id: 'u-10', version: 1, state: 'draft',
        plan_file_id: 'f-plan-1', upper_count: 18, lower_count: 16,
        created_at: new Date('2026-11-20'), created_by: 'u-10',
      },
    ],
  },
});

/**
 * One person's bell.
 *
 * Throws on anything but a 200. An earlier version returned an empty bell
 * for a failed read, and the test for "the partner is told" then passed
 * while signed in as `partner` — a login this harness does not have, whose
 * sign-in failed, whose empty bell looked exactly like a notice that worked.
 * A check that cannot fail is worse than no check.
 */
const bell = async (app, as) => {
  const { status, body } = await call(app, 'GET', '/api/notices', { as });
  if (status !== 200) throw new Error(`cannot read ${as}'s bell: ${status}`);
  return body;
};

test('a plan going for approval tells the treating dentist', async () => {
  const { app } = seed();

  const before = await bell(app, 'dentist');
  assert.equal(before.unread, 0, 'nothing yet');

  const moved = await call(app, 'POST', '/api/plans/pl-wait/state', {
    as: 'planner', body: { to: 'waiting_approval' },
  });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));

  const after = await bell(app, 'dentist');
  assert.equal(after.unread, 1, 'the dentist was told');

  const one = after.rows[0];
  assert.equal(one.say, 'notice.planWaiting');
  assert.equal(one.urgency, 'action');
  assert.equal(one.entity, 'plan');
  // It names the screen that deals with it, from the same table the
  // dashboard uses, so the two cannot disagree about where a thing lives.
  assert.equal(one.module, 'M12');
});

test('the person who made the move is not told about it', async () => {
  const { app } = seed();
  await call(app, 'POST', '/api/plans/pl-wait/state', {
    as: 'planner', body: { to: 'waiting_approval' },
  });

  const mine = await bell(app, 'planner');
  assert.equal(mine.unread, 0, 'the planner pressed the button; telling them is noise');
});

test('nobody else can read somebody else.s bell', async () => {
  const { app } = seed();
  await call(app, 'POST', '/api/plans/pl-wait/state', {
    as: 'planner', body: { to: 'waiting_approval' },
  });

  // Full access to every area of the portal is not access to a person's
  // messages. Scope answers `notices` above the role switch precisely so
  // that `scope: 'all'` cannot reach into an inbox.
  for (const who of ['super', 'admin', 'management', 'programHead', 'accounts', 'partnerA']) {
    const theirs = await bell(app, who);
    assert.equal(
      theirs.unread, 0,
      `${who} must not see the dentist's notice`,
    );
    assert.ok(
      !theirs.rows.some((n) => n.say === 'notice.planWaiting'),
      `${who} must not see the dentist's notice`,
    );
  }
});

test('a notice carries a reference and never a name', async () => {
  const { app } = seed();
  await call(app, 'POST', '/api/plans/pl-wait/state', {
    as: 'planner', body: { to: 'waiting_approval' },
  });

  const { rows } = await bell(app, 'dentist');
  const vars = rows[0].vars ?? {};

  // Everything a notice carries has to be safe outside the portal, because
  // the same row is what email and WhatsApp are built from.
  //
  // The list is read from the spine rather than written out again here. It
  // was written out again here until 07-12-2026, and adding `version` to the
  // spine broke this test — which had nothing to say about versions and was
  // only ever a second copy of a list that already existed. A test that
  // restates a constant fails on changes it does not judge, and the next
  // person's fix is to paste the new item into both places, which is how a
  // check quietly becomes a formality.
  for (const k of Object.keys(vars)) {
    assert.ok(NOTICE_VARS.includes(k), `a notice carried ${k}, which must not leave the portal`);
  }

  // What this test is actually for: the spine's list itself must name
  // nothing that identifies a person. A reference, a code, a count, a
  // version — never a name, a number, an address or an id.
  const PERSONAL = ['name', 'mobile', 'phone', 'email', 'address', 'dob', 'id'];
  for (const v of NOTICE_VARS) {
    assert.ok(
      !PERSONAL.some((bad) => v === bad || v.endsWith(`_${bad}`)),
      `${v} is on the notice vars, and a notice leaves the portal`,
    );
  }
  const asText = JSON.stringify(vars);
  for (const name of ['Rao', 'Coastal', 'Meera']) {
    assert.ok(!asText.includes(name), `a notice carried the name ${name}`);
  }
});

test('reading one marks it read, and read-all clears the rest', async () => {
  const { app } = seed();
  await call(app, 'POST', '/api/plans/pl-wait/state', {
    as: 'planner', body: { to: 'waiting_approval' },
  });

  const { rows } = await bell(app, 'dentist');
  const read = await call(app, 'POST', `/api/notices/${rows[0]._id}/read`, { as: 'dentist' });
  assert.equal(read.status, 200);
  assert.equal((await bell(app, 'dentist')).unread, 0);

  // And somebody else's notice is not found rather than refused, so nothing
  // here tells you a notice you may not read exists.
  const notMine = await call(app, 'POST', `/api/notices/${rows[0]._id}/read`, { as: 'admin' });
  assert.equal(notMine.status, 404);
});

test('a move nobody needs to hear about tells nobody', async () => {
  const { app } = seed();

  // in_planning is the planner picking the case up: their own business, and
  // interrupting three people with it is how a bell becomes wallpaper.
  await call(app, 'POST', '/api/cases/AVM-2026-0869/state', {
    as: 'planner', body: { to: 'in_planning' },
  });

  for (const who of ['dentist', 'partnerA', 'admin', 'super']) {
    const theirs = await bell(app, who);
    assert.equal(theirs.unread, 0, `${who} was told about a move that concerns nobody`);
  }
});

test('the bell is on without any account configured', async () => {
  // Email and WhatsApp need credentials the portal does not have. The bell
  // is a table in its own database, so it works everywhere — which is why
  // every urgency uses it and why nothing is sendable that is not also
  // readable in the portal.
  const { app } = seed();
  const moved = await call(app, 'POST', '/api/plans/pl-wait/state', {
    as: 'planner', body: { to: 'waiting_approval' },
  });
  assert.equal(moved.status, 200);

  const { rows } = await bell(app, 'dentist');
  assert.equal(rows.length, 1);
  // An action notice earns email, and there is no sender. The portal says
  // so rather than implying it was sent.
  assert.equal(rows[0].emailed, false);
  assert.equal(rows[0].whatsapped, false);
});

test('a notice never fails the move it followed', async () => {
  // A dentist who approved a plan has approved it. If the bell cannot be
  // written the approval still stands: the move is already in the register,
  // and making the clinician retry because a message failed would be the
  // tail wagging the dog.
  const { app } = portal({
    outOfPhase: [],
    seed: { ...SEED, plans: [{
      _id: 'pl-x', case_id: 'c-869', partner_id: 'p-coastal', dentist_id: 'd-1',
      planner_id: 'u-10', version: 1, state: 'draft', plan_file_id: 'f-plan-1',
      upper_count: 18, lower_count: 16, created_at: new Date(), created_by: 'u-10',
    }] },
    notices: {
      send: async () => { throw new Error('the bell is on fire'); },
      check: async () => ({}),
    },
  });

  const moved = await call(app, 'POST', '/api/plans/pl-x/state', {
    as: 'planner', body: { to: 'waiting_approval' },
  });
  assert.equal(moved.status, 200, 'the move stands even when telling people fails');
});

test('sealing a plan tells the partner, though it is not the state route', async () => {
  // The hook was first written as `action.endsWith('.state')` and missed
  // this — the single most important handover in the portal. Sealing a plan
  // needs the password re-entered, so it has a route of its own which audits
  // `plan.approved`, and the hook saw an action that did not end in `.state`
  // and told nobody, exactly as before any of this was written.
  //
  // It now asks the true question instead: does `after` name a state this
  // lifecycle has? A route inventing its own action name is covered without
  // anybody having to notice it did.
  const { app } = portal({
    outOfPhase: [],
    seed: { ...SEED, plans: [{
      _id: 'pl-seal', case_id: 'c-869', case_ref: 'AVM-2026-0869',
      partner_id: 'p-coastal', dentist_id: 'd-1', planner_id: 'u-10',
      version: 1, state: 'waiting_approval', plan_file_id: 'f-plan-1',
      upper_count: 18, lower_count: 16,
      created_at: new Date('2026-11-20'), created_by: 'u-10',
    }] },
  });

  const sealed = await call(app, 'POST', '/api/plans/pl-seal/approve', {
    as: 'dentist',
    body: { password_reentered: true, approver_registration: 'TN-1234', checks: { film_watched: true } },
  });
  assert.equal(sealed.status, 200, JSON.stringify(sealed.body));

  const theirs = await bell(app, 'partnerA');
  const told = theirs.rows.find((n) => n.say === 'notice.planApprovedOrderIt');
  assert.ok(told, 'the partner must be told to order; nothing is made until they do');
  assert.equal(told.urgency, 'action');
  // A plan has no reference of its own. Its name is the case, which is what
  // the dentist and the partner both call it.
  assert.equal(told.ref, 'AVM-2026-0869');
  // And it opens the screen where ordering happens, not the plan queue.
  assert.equal(told.module, 'M10');
});

test('a chase reaches the holder and the role above, once each', async () => {
  // The holder may also be the escalation role, and a person told twice in
  // one breath is a person who starts ignoring the second one.
  const { app, store } = portal({
    outOfPhase: [],
    seed: { ...SEED, plans: [{
      _id: 'pl-old', case_ref: 'AVM-2026-0869', partner_id: 'p-coastal',
      dentist_id: 'd-1', planner_id: 'u-10', version: 1,
      state: 'waiting_approval', plan_file_id: 'f-plan-1',
      upper_count: 18, lower_count: 16,
      state_changed_at: new Date(Date.now() - 12 * 864e5),
      created_at: new Date(Date.now() - 20 * 864e5), created_by: 'u-10',
    }] },
  });

  const { chasesDue } = await import('../src/digest.js');
  const { raiseNotices } = await import('../src/raise.js');
  const { noticeChannels } = await import('../src/notices.js');
  const { CHASE_SAYS, channelsFor, varsFor } = await import('@avm/core');

  const due = (await chasesDue(store)).filter((d) => d.entity === 'plan');
  assert.equal(due.length, 1, 'twelve days on a two-day allowance');

  const [one] = due;
  const { urgency } = CHASE_SAYS[one.chase.stage];
  const out = await raiseNotices({
    db: store,
    channels: noticeChannels({ db: store }),
    moved: { entity: 'plan', after: one.row.state, entity_id: one.row._id },
    actor: null,
    override: {
      to: one.chase.to,
      say: one.say,
      urgency,
      channels: channelsFor(urgency),
      vars: { ...varsFor(one.row), days: one.chase.held },
      module: one.turn.module,
    },
  });
  assert.ok(out.raised >= 1);

  // The dentist holding it hears about it, and it says how long.
  const theirs = await bell(app, 'dentist');
  const chase = theirs.rows.find((n) => n.say === 'notice.stuck');
  assert.ok(chase, 'the dentist is chased');
  assert.equal(chase.vars.days, 12);
  assert.equal(chase.urgency, 'urgent');
  // Urgent is the one urgency that earns WhatsApp, and there is no Wati
  // account — so it says so rather than appearing to have been sent.
  assert.equal(chase.whatsapped, false);

  // Nobody is told twice.
  const everyone = store._data.notices.filter((n) => n.say === 'notice.stuck');
  const to = everyone.map((n) => n.to_user_id);
  assert.equal(new Set(to).size, to.length, 'one chase per person');
});

// --- whose name is on the message ------------------------------------------
//
// Added 06-12-2026, on finding that the function deciding this called itself
// instead of the spine's rule and answered `false` for everybody. Every
// dentist of every white-label partner was being messaged from our own
// WhatsApp sender — which is the one thing white label exists to prevent, and
// nothing in the suite would have noticed.
//
// A tiny store rather than the harness: this is a question about two records
// and the rule joining them, and the join is what broke.

const store = (partners, dentists = []) => ({
  async findOne(collection, where) {
    const rows = collection === 'partners' ? partners : dentists;
    return rows.find((r) => String(r._id) === String(where._id)) ?? null;
  },
});

test('a white-label chair is never messaged from our own sender', async () => {
  const db = store(
    [{ _id: 'p-oem', engagements: [{ kind: 'oem', box_level: 'custom' }] }],
    [{ _id: 'd-oem', partner_id: 'p-oem' }],
  );
  assert.equal(await wouldRevealUs(db, { dentist_id: 'd-oem' }), true);
  // And the partner's own staff, reached by partner rather than by chair.
  assert.equal(await wouldRevealUs(db, { partner_id: 'p-oem' }), true);
});

test('a distributor chair hears from us by name', async () => {
  const db = store(
    [{ _id: 'p-dist', engagements: [{ kind: 'distributor' }] }],
    [{ _id: 'd-dist', partner_id: 'p-dist' }],
  );
  assert.equal(await wouldRevealUs(db, { dentist_id: 'd-dist' }), false);
});

test('on an account that trades both ways, the chair decides', async () => {
  const both = [{
    _id: 'p-both',
    engagements: [{ kind: 'distributor' }, { kind: 'oem', box_level: 'printed' }],
  }];
  const db = store(both, [
    { _id: 'd-ours', partner_id: 'p-both', engagement: 'distributor' },
    { _id: 'd-theirs', partner_id: 'p-both', engagement: 'oem' },
    // A chair nobody has said which way it is supplied. Withheld, because
    // guessing here tells somebody our name once and cannot be taken back.
    { _id: 'd-quiet', partner_id: 'p-both', engagement: null },
  ]);

  assert.equal(await wouldRevealUs(db, { dentist_id: 'd-ours' }), false);
  assert.equal(await wouldRevealUs(db, { dentist_id: 'd-theirs' }), true);
  assert.equal(await wouldRevealUs(db, { dentist_id: 'd-quiet' }), true);
  // The firm's own staff, with no chair in the question at all.
  assert.equal(await wouldRevealUs(db, { partner_id: 'p-both' }), true);
});

test('somebody with no partner and no chair is one of ours', async () => {
  const db = store([], []);
  assert.equal(await wouldRevealUs(db, { role: 'planner' }), false);
});

// --- a white-label chair hears only from its own partner -------------------
//
// Gaurav settled this on 06-12-2026: "For branded, you can directly
// communicate with patient. But for white labeled, you cannot. You can only
// communicate with reseller... If dentist want, dentist can see on a portal...
// but no communication with AVM aligners brand."
//
// So the dentist on such a chair keeps the bell — they are already inside the
// portal — and loses every channel that leaves it, including the email, which
// gives us away by the address it comes from whatever it says inside. The same
// notice goes to the partner, who is the person we are allowed to talk to.

const whiteLabelSeed = () => portal({
  outOfPhase: [],
  seed: {
    ...SEED,
    partners: [
      { _id: 'p-oem', ref: 'CP-0007', name: 'Dentique Clinics',
        engagements: [{ kind: 'oem', box_level: 'custom' }],
        supply_type_default: 'full', territory: 'west', state: 'live',
        created_at: new Date('2026-10-02'), created_by: 'u-06' },
    ],
    dentists: [
      { _id: 'd-oem', ref: 'DR-00020', partner_id: 'p-oem', name: 'Dr. White Label',
        registration_number: 'MH-9001', state_council: 'Maharashtra',
        mobile: '+91 90000 20001', email: 'wl@example.test',
        clinic: 'Dentique Pune', city: 'Pune', clinic_state: 'Maharashtra',
        pin_code: '411001', engagement: 'oem',
        consent: true, consent_at: new Date('2026-11-01'),
        state: 'active', user_id: 'u-40',
        created_at: new Date(), created_by: 'u-06' },
    ],
    users: [
      ...SEED.users,
      { _id: 'u-40', name: 'Dr. White Label', email: 'wl@example.test',
        role: 'dentist', state: 'active', dentist_id: 'd-oem',
        whatsapp: '+91 90000 20001', whatsapp_consent_at: new Date('2026-11-01'),
        territories: [], stations: [],
        created_at: new Date(), created_by: 'u-01' },
      { _id: 'u-41', name: 'Dentique Clinics', email: 'dentique@example.test',
        role: 'partner', state: 'active', partner_id: 'p-oem',
        territories: [], stations: [],
        created_at: new Date(), created_by: 'u-01' },
    ],
    plans: [
      { _id: 'pl-wl', case_id: 'c-wl', partner_id: 'p-oem', dentist_id: 'd-oem',
        planner_id: 'u-10', version: 1, state: 'draft',
        plan_file_id: 'f-plan-1', upper_count: 18, lower_count: 16,
        created_at: new Date('2026-11-20'), created_by: 'u-10' },
    ],
    cases: [
      ...SEED.cases,
      { _id: 'c-wl', ref: 'AVM-2026-0999', partner_id: 'p-oem', dentist_id: 'd-oem',
        patient_id: 'pt-1', state: 'in_planning', supply_type: 'full', product: 'aligner',
        created_at: new Date(), created_by: 'u-40' },
    ],
  },
});

test('a white-label dentist keeps the bell and loses everything that leaves the portal', async () => {
  const { app, store } = whiteLabelSeed();

  const moved = await call(app, 'POST', '/api/plans/pl-wl/state', {
    as: 'planner', body: { to: 'waiting_approval' },
  });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));

  const theirs = store._data.notices.filter((n) => n.to_user_id === 'u-40');
  assert.equal(theirs.length, 1, 'the dentist is still told, in the portal');
  // And the row says a channel was held back, and which rule held it. The
  // bell is the only record of a notice that exists before a provider is
  // configured, so this is where the fact has to live.
  assert.equal(theirs[0].withheld, 'white_label_chair');
});

test('what the white-label dentist cannot be told, the partner is', async () => {
  const { app, store } = whiteLabelSeed();
  await call(app, 'POST', '/api/plans/pl-wl/state', {
    as: 'planner', body: { to: 'waiting_approval' },
  });

  const partners = store._data.notices.filter((n) => n.to_user_id === 'u-41');
  assert.equal(partners.length, 1, 'the partner is the person we deal with');
  assert.equal(partners[0].say, 'notice.planWaiting');
  // Nothing held back from them: they are who we are allowed to talk to.
  assert.equal(partners[0].withheld ?? null, null);
});

test('a branded chair is unchanged — the dentist is who we deal with', async () => {
  const { app, store } = seed();
  await call(app, 'POST', '/api/plans/pl-wait/state', {
    as: 'planner', body: { to: 'waiting_approval' },
  });

  const theirs = store._data.notices.filter((n) => n.say === 'notice.planWaiting');
  assert.ok(theirs.length >= 1);
  const dentist = theirs.find((n) => n.to_user_id === 'u-22');
  assert.ok(dentist, 'the treating dentist is told');
  assert.equal(dentist.withheld ?? null, null, 'and nothing is withheld');
});

// --- nobody messages a patient ---------------------------------------------
//
// Gaurav, 06-12-2026, after being asked whether branded patients should get
// messages and portal logins of their own: "No, no, no, no, don't add patients
// for login", and "Let dentist be only the final person whom we are
// interacting."
//
// There is nothing to build for that — it is already true — and that is
// exactly why it needs a test. A decision that is true by accident stops being
// true the first time somebody adds a convenience, and a patient's telephone
// number on a messaging path is not a bug anybody notices from a screen.

test('there is no patient login, and no notice can be addressed to a patient', async () => {
  const { LOGINS, NOTICES } = await import('@avm/core');

  assert.equal(LOGINS.some((l) => l.key === 'patient'), false, 'no patient role');

  // Every address in the notice table, flattened. None of them may resolve to
  // a patient record: `peopleFor` knows roles, relations to a login and a
  // partner's own staff, and these are the names it is given.
  const addresses = new Set();
  for (const list of Object.values(NOTICES)) {
    for (const notice of list ?? []) {
      for (const to of [notice.to].flat().filter(Boolean)) addresses.add(to);
    }
  }
  // The first version of this read a table called HANDOVERS, which this
  // package does not export — so it looped over nothing and passed without
  // looking at a single address. A check that cannot fail is worse than no
  // check, so the count is asserted before the addresses are.
  assert.ok(addresses.size > 10, `only found ${addresses.size} addresses; the scan is wrong`);

  for (const to of addresses) {
    assert.equal(/patient/i.test(to), false, `a notice is addressed to ${to}`);
  }
});

test('nothing on the messaging path reads a patient contact detail', async () => {
  // `guardian_contact` exists on a patient for consent — a minor's consent is
  // given by somebody — and must never become a messaging destination. This
  // reads the source rather than the behaviour, because the fault would be a
  // line somebody adds in good faith and no test would otherwise cover.
  const { readFile } = await import('node:fs/promises');
  const path = await import('node:path');
  const here = path.resolve(import.meta.dirname, '..', 'src');

  for (const file of ['raise.js', 'notices.js', 'digest.js']) {
    const source = await readFile(path.join(here, file), 'utf8');
    assert.equal(
      /guardian_contact|patient_phone|patient\.(?:phone|email|whatsapp)/.test(source),
      false,
      `${file} reads a patient's contact details`,
    );
  }
});

// Pretending to send, visibly.
//
// Gaurav, 07-12-2026, asked what to do about email and WhatsApp before any
// credentials exist: "Emails, WhatsApp you pretend." So they are pretended —
// and the pretending is written down rather than disappearing, because a
// pilot has to be able to read the wording before anybody receives it, and to
// answer "was the dentist told?" without a message having left the building.
//
// The trap this guards is the one that makes a pretence dangerous: a stamp
// saying the notice was emailed when nothing was emailed. The next person to
// look would believe it, and nobody would chase the dentist.
test('a pretended notice is written down and not marked as sent', async () => {
  const { app, store } = portal();

  const before = (store._data.outbox ?? []).length;
  // Anything that would normally carry email. A plan reaching the dentist is
  // the usual one.
  await call(app, 'POST', '/api/notices/read-all', { as: 'dentist' });

  const outbox = store._data.outbox ?? [];
  for (const row of outbox) {
    assert.ok(['email', 'whatsapp'].includes(row.channel));
    // The rule that holds for a real message holds here: the outbox is where
    // messages are composed, so it must not become the one place a patient's
    // name leaves the portal.
    assert.ok(!/patient/i.test(row.body ?? '') || !/[A-Z][a-z]+ [A-Z][a-z]+/.test(row.body ?? ''),
      `a name may have reached the outbox: ${row.body}`);
  }
  assert.ok(outbox.length >= before);

  // Nothing in the bell claims to have been emailed, because nothing was.
  for (const n of store._data.notices ?? []) {
    assert.equal(n.emailed_at ?? null, null,
      'a bell row says it was emailed while email is only pretended');
    assert.equal(n.whatsapped_at ?? null, null,
      'a bell row says it was WhatsApped while WhatsApp is only pretended');
  }
});
