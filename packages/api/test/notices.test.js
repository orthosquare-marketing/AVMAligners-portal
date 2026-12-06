// Does a state move actually reach the person it hands work to?
//
// The rule half is tested in core. This is the half that matters in
// practice: a real move through a real route, and then the question nobody
// was asking before 06-12-2026 — did anybody get told?

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { portal, call, SEED } from './harness.js';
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
  const allowed = ['ref', 'patient_code', 'count', 'days', 'waybill', 'courier', 'amount', 'by', 'reason'];
  for (const k of Object.keys(vars)) {
    assert.ok(allowed.includes(k), `a notice carried ${k}, which must not leave the portal`);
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
    body: { password_reentered: true, approver_registration: 'TN-1234' },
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
