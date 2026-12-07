// A turn must name somebody who can actually act.
//
// This is the guard that keeps the two halves together, the same shape as
// `every lifecycle move can be made by the roles it names`. A turn saying
// "the production head must schedule this" is a lie if the lifecycle does
// not let a production head make any move out of that state — and a lie on
// a dashboard is worse than a blank, because the person goes looking for a
// button that was never there. Which is exactly the bug this whole file
// exists because of: six roles were told to approve a dentist and only
// Admin could.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  LIFECYCLES, LOGINS, MODULES, TURNS, ESCALATES_TO,
  turnOf, heldBy, turnsFor, waitingFor, chaseFor, holderWords,
} from '../src/index.js';

/** Every role that exists, by key. LOGINS is a list of records, not names. */
const ROLES = new Set(LOGINS.map((l) => l.key));

/** Which roles the lifecycle lets move a record on from this state. */
const canMoveOn = (entity, state) => {
  const moves = LIFECYCLES[entity]?.moves ?? [];
  const out = new Set();
  for (const m of moves) {
    if (!(m.from ?? []).includes(state)) continue;
    for (const r of m.by ?? []) out.add(r);
  }
  return out;
};

/** The role an outside relationship implies. */
const ROLE_OF_REL = {
  dentist_id: 'dentist',
  partner_id: 'partner',
  planner_id: 'planner',
};

test('every turn names a state the lifecycle actually has', () => {
  const wrong = [];
  for (const [entity, states] of Object.entries(TURNS)) {
    const known = LIFECYCLES[entity]?.states;
    assert.ok(known, `no lifecycle named ${entity}`);
    for (const state of Object.keys(states)) {
      if (!known.includes(state)) wrong.push(`${entity}.${state}`);
    }
  }
  assert.deepEqual(wrong, [], `states no lifecycle has: ${wrong.join(', ')}`);
});

test('every turn can be acted on by somebody it names', () => {
  const broken = [];

  for (const [entity, states] of Object.entries(TURNS)) {
    for (const [state, spec] of Object.entries(states)) {
      // A turn discharged outside the portal — paying an invoice — is
      // recorded by somebody else, so its holder is deliberately not in the
      // `by` list. The state still has to exist, which the test above checks.
      if (spec.offPortal) continue;
      // A turn discharged on another record — a case in planning, which the
      // planner answers by publishing a plan — likewise has its holder
      // deliberately outside this record's `by` list. It names which record,
      // so the exemption is a statement and not a switch.
      if (spec.elsewhere) {
        assert.ok(LIFECYCLES[spec.elsewhere],
          `${entity}.${state} says the work happens on a ${spec.elsewhere}, `
          + 'which is not a thing the portal has');
        continue;
      }

      const allowed = canMoveOn(entity, state);
      // A state with no way out is nobody's move and should carry no turn.
      if (allowed.size === 0) {
        broken.push(`${entity}.${state}: a turn on a state with no move out`);
        continue;
      }

      const named = [];
      for (const holder of spec.holders) {
        const [kind, name] = holder.split(':');
        if (kind === 'role') named.push(name);
        else if (kind === 'rel' && ROLE_OF_REL[name]) named.push(ROLE_OF_REL[name]);
      }

      // `rel:owner_id` and `self:` name a person rather than a role, so
      // there is nothing to check against the `by` list — but a turn made
      // only of those has nobody checkable at all, which is worth knowing.
      if (!named.length) continue;

      const able = named.filter((r) => allowed.has(r) || allowed.has('*'));
      if (!able.length) {
        broken.push(
          `${entity}.${state}: held by ${named.join(', ')} — `
          + `but only ${[...allowed].join(', ')} may move it on`,
        );
      }
    }
  }

  assert.deepEqual(broken, [], `turns nobody named can act on:\n  ${broken.join('\n  ')}`);
});

test('every role a turn names is a real login', () => {
  const unknown = [];
  for (const [entity, states] of Object.entries(TURNS)) {
    for (const [state, spec] of Object.entries(states)) {
      for (const holder of spec.holders) {
        const [kind, name] = holder.split(':');
        if (kind === 'role' && !ROLES.has(name)) unknown.push(`${entity}.${state} → ${name}`);
      }
    }
  }
  assert.deepEqual(unknown, [], `roles that do not exist: ${unknown.join(', ')}`);
});

test('every turn points at a module a person can open', () => {
  const keys = new Set(MODULES.map((m) => m.key));
  const wrong = [];
  for (const [entity, states] of Object.entries(TURNS)) {
    for (const [state, spec] of Object.entries(states)) {
      if (!spec.module) wrong.push(`${entity}.${state}: no module`);
      else if (!keys.has(spec.module)) wrong.push(`${entity}.${state} → ${spec.module}`);
    }
  }
  assert.deepEqual(wrong, [], wrong.join(', '));
});

test('a turn is dated from the state move, or from creation if it never moved', () => {
  const now = new Date('2026-12-06T12:00:00Z');

  const moved = turnOf('plan', {
    _id: 'p1', state: 'waiting_approval', dentist_id: 'd1',
    created_at: new Date('2026-11-01'), state_changed_at: new Date('2026-12-01'),
  }, { now });
  assert.equal(moved.held, 5, 'dated from the state move, not from creation');
  assert.equal(moved.late, true, 'five days with a dentist is past the two allowed');

  const never = turnOf('case', {
    _id: 'c1', state: 'created', dentist_id: 'd1', created_at: new Date('2026-12-05'),
  }, { now });
  assert.equal(never.held, 1, 'a record that never moved is dated from creation');
  assert.equal(never.late, false);
});

test('a state that is nobody.s move carries no turn', () => {
  for (const state of ['won', 'lost']) {
    assert.equal(turnOf('lead', { _id: 'l1', state }), null, state);
  }
  assert.equal(turnOf('case', { _id: 'c1', state: 'closed' }), null);
  // And an entity with no turns at all.
  assert.equal(turnOf('scan_file', { _id: 'f1', state: 'stored' }), null);
});

test('a relationship turn is held by that one person and nobody else', () => {
  const row = { _id: 'pl1', state: 'waiting_approval', dentist_id: 'd-rao', created_at: new Date() };
  const turn = turnOf('plan', row);

  assert.equal(heldBy(turn, { _id: 'u1', role: 'dentist', dentist_id: 'd-rao' }, row), true);
  assert.equal(
    heldBy(turn, { _id: 'u2', role: 'dentist', dentist_id: 'd-other' }, row), false,
    'another dentist does not hold this plan',
  );
  assert.equal(
    heldBy(turn, { _id: 'u3', role: 'super_admin' }, row), false,
    'Super Admin holds no clinical turn — seniority does not buy the seal',
  );
});

test('a role turn is held by whoever is on that role', () => {
  const row = { _id: 'd1', state: 'proposed', partner_id: 'p1', created_at: new Date() };
  const turn = turnOf('dentist', row);

  assert.equal(heldBy(turn, { _id: 'u1', role: 'admin' }, row), true);
  // The bug this file was written for: the planning lead was being told to
  // approve dentists, and cannot.
  assert.equal(heldBy(turn, { _id: 'u2', role: 'planning_lead' }, row), false);
  assert.equal(heldBy(turn, { _id: 'u3', role: 'management' }, row), false);
  assert.equal(heldBy(turn, { _id: 'u4', role: 'accounts' }, row), false);
});

test('the dentist is told about their own plans and the planner about theirs', () => {
  const now = new Date('2026-12-06T00:00:00Z');
  const rows = {
    plan: [
      { _id: 'a', ref: 'AVM-1', state: 'waiting_approval', dentist_id: 'd-rao', planner_id: 'u-pl', state_changed_at: new Date('2026-12-05') },
      { _id: 'b', ref: 'AVM-2', state: 'waiting_approval', dentist_id: 'd-rao', planner_id: 'u-pl', state_changed_at: new Date('2026-11-28') },
      { _id: 'c', ref: 'AVM-3', state: 'draft', dentist_id: 'd-rao', planner_id: 'u-pl', state_changed_at: new Date('2026-12-01') },
    ],
  };

  const dentist = waitingFor({ _id: 'u-d', role: 'dentist', dentist_id: 'd-rao' }, rows, { now });
  assert.equal(dentist.length, 1, 'one kind of thing to do');
  assert.equal(dentist[0].key, 'turn.approvePlan');
  assert.equal(dentist[0].count, 2, 'the draft is not theirs yet');
  assert.equal(dentist[0].oldest, 8);
  assert.equal(dentist[0].tone, 'warn', 'eight days is late and says so');

  const planner = waitingFor({ _id: 'u-pl', role: 'planner' }, rows, { now });
  assert.equal(planner.length, 1);
  assert.equal(planner[0].key, 'turn.finishPlan');
  assert.equal(planner[0].count, 1, 'only the draft');
});

test('late turns come first, then the longest wait', () => {
  const now = new Date('2026-12-06T00:00:00Z');
  const rows = {
    case: [
      { _id: 'fresh', ref: 'A', state: 'created', dentist_id: 'd1', state_changed_at: new Date('2026-12-05') },
      { _id: 'old', ref: 'B', state: 'delivered', dentist_id: 'd1', state_changed_at: new Date('2026-10-01') },
    ],
    plan: [
      { _id: 'late', ref: 'C', state: 'waiting_approval', dentist_id: 'd1', state_changed_at: new Date('2026-12-01') },
    ],
  };
  const turns = turnsFor({ _id: 'u', role: 'dentist', dentist_id: 'd1' }, rows, { now });
  assert.equal(turns[0].ref, 'B', 'sixty-six days delivered and not started is the worst of them');
  assert.ok(turns.every((t, i) => i === 0 || !t.late || turns[i - 1].late));
});

test('a turn can only be read off a row the reader was already given', () => {
  // The scope check is upstream: this function is handed rows that have
  // already passed through req.scoped, so a turn cannot surface a record
  // its reader may not see. Proving the shape: nothing in here reaches a
  // database, so an empty hand yields an empty list.
  assert.deepEqual(waitingFor({ _id: 'u', role: 'admin' }, {}), []);
  assert.deepEqual(waitingFor({ _id: 'u', role: 'admin' }, { dentist: [] }), []);
  assert.deepEqual(turnsFor(null, { dentist: [{ state: 'proposed' }] }), []);
});

// --- chasing a turn nobody has picked up ----------------------------------
// A notice is raised once, when work passes to somebody. The dashboard and
// the digest then display it for as long as it sits there, and neither
// chases. A plan can wait twelve days with a dentist who has not signed in
// and the portal will keep calmly showing it to nobody. That is how a case
// dies without anybody deciding to kill it.

test('a turn inside its time is not chased', () => {
  const now = new Date('2026-12-06T00:00:00Z');
  const fresh = turnOf('plan', {
    _id: 'p', state: 'waiting_approval', dentist_id: 'd1',
    state_changed_at: new Date('2026-12-05'),
  }, { now });
  assert.equal(chaseFor(fresh, { now }), null, 'one day with a dentist is a busy clinic');
});

test('a turn at twice its allowance is said again to whoever holds it', () => {
  const now = new Date('2026-12-06T00:00:00Z');
  // A plan is allowed two days with a dentist.
  const turn = turnOf('plan', {
    _id: 'p', state: 'waiting_approval', dentist_id: 'd1',
    state_changed_at: new Date('2026-12-02'),
  }, { now });
  const chase = chaseFor(turn, { now });
  assert.equal(chase.stage, 'chase');
  assert.deepEqual(chase.to, ['rel:dentist_id'], 'the holder, and nobody else yet');
});

test('a turn at three times its allowance is told to somebody above', () => {
  const now = new Date('2026-12-06T00:00:00Z');
  const turn = turnOf('plan', {
    _id: 'p', state: 'waiting_approval', dentist_id: 'd1',
    state_changed_at: new Date('2026-11-24'),
  }, { now });
  const chase = chaseFor(turn, { now });
  assert.equal(chase.stage, 'escalate');
  assert.ok(chase.to.includes('rel:dentist_id'), 'the holder still hears about it');
  assert.ok(chase.to.includes('role:planning_lead'), 'and so does the lead');
});

test('a one-day turn is not chased the morning after', () => {
  // Quality is allowed a day to judge a set. Twice an allowance of one is
  // two, which would be a chase overnight, so there is a floor.
  const now = new Date('2026-12-06T00:00:00Z');
  const sameDay = turnOf('print_order', {
    _id: 'o', state: 'quality', state_changed_at: new Date('2026-12-05'),
  }, { now });
  assert.equal(chaseFor(sameDay, { now }), null);

  const twoDays = turnOf('print_order', {
    _id: 'o', state: 'quality', state_changed_at: new Date('2026-12-04'),
  }, { now });
  assert.equal(chaseFor(twoDays, { now }).stage, 'chase');
});

test('every entity that can be chased has somebody to escalate to', () => {
  const missing = [];
  for (const entity of Object.keys(TURNS)) {
    if (!ESCALATES_TO[entity]?.length) missing.push(entity);
  }
  // A chase that escalates to nobody is a louder way of telling the same
  // person who was already not listening.
  assert.deepEqual(missing, [], `nowhere to escalate: ${missing.join(', ')}`);
});

test('the role a chase escalates to is a real login that can act', () => {
  const wrong = [];
  for (const [entity, roles] of Object.entries(ESCALATES_TO)) {
    if (!TURNS[entity]) { wrong.push(`${entity}: no turns at all`); continue; }
    for (const r of roles) if (!ROLES.has(r)) wrong.push(`${entity} → ${r}`);
  }
  assert.deepEqual(wrong, [], wrong.join(', '));
});

test('every holder a turn names has a word to say it with', () => {
  // `holderWords` leaves an unmapped holder out rather than printing
  // `rel:foo_id` at a person, which means a missing entry is invisible on
  // screen — the sentence just names one fewer party. So the map is held
  // against the table here: a new holder kind in TURNS fails this test.
  for (const [entity, states] of Object.entries(TURNS)) {
    for (const [st, spec] of Object.entries(states)) {
      const turn = turnOf(entity, { state: st, created_at: new Date() });
      const words = holderWords(turn);
      for (const holder of spec.holders) {
        assert.ok(
          words.length >= 1,
          `${entity}/${st} holder ${holder} has no word`,
        );
      }
      assert.equal(
        words.length,
        new Set(spec.holders).size,
        `${entity}/${st}: ${spec.holders.length} holders, ${words.length} words`,
      );
    }
  }
});

test('a turn sends the holder to a screen that holds that record', () => {
  // Found on the live portal on 06-12-2026, walking it as a channel
  // partner. "Pay the invoice" on the home queue opened **Statements**.
  // Every invoice and payment turn named M23, which is the statement
  // screen; invoices are M22. A partner following the portal's own
  // instruction landed on a screen with no invoice on it and no control to
  // pay anything.
  //
  // Three more were wrong the same way: tickets pointed at M26, which is
  // Aligner credit, and a brand kit proof at M27, which is Patients.
  //
  // A turn's module is where the holder goes to do the thing, so it is not
  // always the record's own screen — a case in production is the batch
  // screen, and that is right. What it must never be is a screen that
  // cannot reach the record at all. This table is the second copy on
  // purpose: it is a test, and the whole point of it is to disagree out
  // loud when somebody changes one and not the other.
  const SCREENS = {
    case: ['M10', 'M11', 'M13', 'M14', 'M21'],
    plan: ['M11', 'M12'],
    dentist: ['M04'],
    partner: ['M08'],
    print_order: ['M13', 'M16', 'M20'],
    batch: ['M14', 'M16'],
    box: ['M20'],
    nonconformance: ['M17'],
    lead: ['M07'],
    invoice: ['M22'],
    payment: ['M22'],
    ticket: ['M24'],
    brand_kit: ['M05'],
    discount_request: ['M31'],
  };

  const known = new Set(MODULES.map((m) => m.key));

  for (const [entity, states] of Object.entries(TURNS)) {
    assert.ok(SCREENS[entity], `${entity} has turns and no screen named here`);
    for (const [state, spec] of Object.entries(states)) {
      assert.ok(known.has(spec.module), `${entity}/${state} names ${spec.module}, which is not a module`);
      assert.ok(
        SCREENS[entity].includes(spec.module),
        `${entity}/${state} sends the holder to ${spec.module}, which does not hold a ${entity}`,
      );
    }
  }

  // And nothing in the table is stale.
  for (const entity of Object.keys(SCREENS)) {
    assert.ok(TURNS[entity], `${entity} is named here and has no turns`);
  }
});

// --- what the queue calls a record -----------------------------------------
//
// Found twice on 06-12-2026, from opposite ends: walking the accountant's
// seat, "Issue the receipt · 1" named nothing and its button opened a list
// of invoices that does not show payments; walking the programme head's,
// "Decide the road: a visit, or close it · 1, oldest 11 days · 1 late" named
// nothing and opened a list of four leads.
//
// Both for the same reason. A turn is named by `row.ref`, and a lead has no
// reference — it is called by the firm's name — and nor does a payment, which
// is called by the bank's reference. So the one line that says which record
// is waiting came back empty for exactly the two kinds of work where the
// queue is the only place anybody would look.

test('a lead in the queue is named by the firm, because that is what it is called', () => {
  const me = { id: 'u-20', role: 'sales_program_head' };
  const lead = {
    _id: 'l-1', name: 'Smile Studio', state: 'qualified', desk: 'sales',
    owner_id: 'u-20', state_changed_at: new Date('2026-11-25'),
  };
  const [turn] = turnsFor(me, { lead: [lead] }, { now: new Date('2026-12-06') });
  assert.ok(turn, 'the programme head holds a qualified lead');
  assert.equal(turn.ref, 'Smile Studio');
});

test('a payment is named by the bank reference', () => {
  const me = { id: 'u-18', role: 'accounts' };
  const payment = {
    _id: 'pm-1', state: 'matched', bank_reference: 'NEFT88120',
    state_changed_at: new Date('2026-12-01'),
  };
  const [turn] = turnsFor(me, { payment: [payment] }, { now: new Date('2026-12-06') });
  assert.ok(turn, 'Accounts holds a matched payment');
  assert.equal(turn.ref, 'NEFT88120');
});

test('anything with a reference of its own still uses it', () => {
  // The order matters. A case has both a `ref` and, through its patient, a
  // name floating about — and the reference is the thing people read aloud.
  const me = { id: 'u-10', role: 'planner' };
  const kase = {
    _id: 'c-1', ref: 'AVM-2026-0884', name: 'not this', state: 'records_complete',
    planner_id: 'u-10', state_changed_at: new Date('2026-12-01'),
  };
  const [turn] = turnsFor(me, { case: [kase] }, { now: new Date('2026-12-06') });
  assert.ok(turn);
  assert.equal(turn.ref, 'AVM-2026-0884');
});

// A lead nobody owns.
//
// The lead table said in a comment that an unassigned lead is the head's
// turn to hand out and an assigned one is its owner's to ring. The code did
// not do that: `heldBy` answers true for a `role:` holder whatever the
// relationship says, so both desk heads were told about every new lead,
// owned or not — and a lead that reached `contacted` without an owner was
// told to nobody at all. Walking the four desks on 07-12-2026 found one
// sitting past its follow-up date on nobody's list.
test('an unowned lead is the desk head\'s, and an owned one is not', () => {
  const unowned = { _id: 'l-1', state: 'contacted', desk: 'bizdev', owner_id: null };
  const owned = { _id: 'l-2', state: 'contacted', desk: 'bizdev', owner_id: 'u-05' };
  const turn = (row) => turnOf('lead', row);

  const bdHead = { _id: 'u-06', role: 'bizdev_head' };
  const member = { _id: 'u-05', role: 'bizdev' };
  const salesHead = { _id: 'u-20', role: 'sales_head' };

  assert.equal(heldBy(turn(unowned), bdHead, unowned), true,
    'nobody is chasing a contacted lead that belongs to no one');
  assert.equal(heldBy(turn(owned), bdHead, owned), false,
    'the head is still told about a lead already handed out');
  assert.equal(heldBy(turn(owned), member, owned), true,
    'the person holding the lead is not told it is theirs');

  // And the desk decides which head: the sales head has no business handing
  // out the call centre's leads.
  assert.equal(heldBy(turn(unowned), salesHead, unowned), false,
    'the other desk\'s head was offered this lead');

  const onSales = { _id: 'l-3', state: 'contacted', desk: 'sales', owner_id: null };
  assert.equal(heldBy(turn(onSales), salesHead, onSales), true);
  assert.equal(heldBy(turn(onSales), bdHead, onSales), false);
});

// A screen must not offer a move the lifecycle does not have.
//
// Found on 07-12-2026: `second_review` came out of the plan lifecycle on
// 05-12-2026 and the planner's screen kept the step — a heading, an
// explanation and a button posting a move to a state that no longer existed.
// It was the first button on a fresh draft, so the planner's natural next
// action was refused every time, and a refusal looks exactly like the portal
// doing nothing.
//
// This reads the screens for state strings they post and holds them against
// the spine. It cannot catch a wrong role or a missing guard, but it catches
// the whole class of fault where a state is renamed or removed and a screen
// is left pressing the old name.
test('no screen posts a move to a state the spine does not have', async () => {
  const { readFile, readdir } = await import('node:fs/promises');
  const dir = new URL('../../../apps/web/src/screens/', import.meta.url);

  const known = new Set(
    Object.values(LIFECYCLES).flatMap((l) => l.states ?? []),
  );

  const wrong = [];
  for (const file of await readdir(dir)) {
    if (!file.endsWith('.jsx')) continue;
    const src = await readFile(new URL(file, dir), 'utf8');
    // `{ to: 'something' }` as written in a post body.
    for (const m of src.matchAll(/\{\s*to:\s*'([a-z_]+)'/g)) {
      if (!known.has(m[1])) wrong.push(`${file}: posts a move to '${m[1]}'`);
    }
  }
  assert.deepEqual(wrong, [], `screens pressing states that do not exist:\n  ${wrong.join('\n  ')}`);
});

// A block that renders in neither branch.
//
// 07-12-2026, found by Gaurav raising a case on the live portal: the case
// panel's records section was written as `{count === 0 && block}` in one
// place and `{count > 0 && block}` in another, with the count starting at
// null. Null is neither equal to zero nor greater than it, so the block
// appeared nowhere — and the thing that sets the count is inside the block,
// so it could never be set. The uploader would not appear until it had
// reported its count, and could not report until it appeared.
//
// Nothing threw, so the screen walk passed it: a section that renders
// nothing is indistinguishable from a section meant to be empty.
//
// This reads the screens for a pair of guards on the same variable that
// together leave a hole — `x === 0` opposite `x > 0` — which is the shape of
// that deadlock whatever the variable is called.
test('no screen splits a block on guards that both reject null', async () => {
  const { readFile, readdir } = await import('node:fs/promises');
  const dir = new URL('../../../apps/web/src/screens/', import.meta.url);

  const wrong = [];
  for (const file of await readdir(dir)) {
    if (!file.endsWith('.jsx')) continue;
    const src = await readFile(new URL(file, dir), 'utf8');

    // Every `{name === 0 && …}` guard, against every `{name > 0 && …}` one.
    const zero = new Set([...src.matchAll(/\{\s*(\w+)\s*===\s*0\s*&&/g)].map((m) => m[1]));
    const more = new Set([...src.matchAll(/\{\s*(\w+)\s*>\s*0\s*&&/g)].map((m) => m[1]));
    for (const name of zero) {
      if (!more.has(name)) continue;
      // Both branches reject null and undefined, so a count that starts
      // unset renders neither. One side has to be the negation of the other.
      wrong.push(`${file}: \`${name}\` is guarded by both === 0 and > 0, `
        + 'so nothing renders while it is null');
    }
  }
  assert.deepEqual(wrong, [], `blocks that render in neither branch:\n  ${wrong.join('\n  ')}`);
});

// A table whose headings do not line up with its cells.
//
// Found on 07-12-2026 in the approval log, which is the medicolegal record:
// the head declared five columns and each row rendered six, because the
// Patient column was added without its heading. Every column after the first
// sat under the wrong title — the patient under Version, the version under
// Trays, the date under Record — and the seal had no heading at all. Which is
// exactly how somebody reads that log and reports that it "just says Sealed"
// and will not tell them what was approved.
//
// Nothing throws, so no screens walk can see it, and it reads as plausible
// data under plausible headings. The only way to catch it is to count.
//
// Deliberately conservative: it reads only the tables it can count with
// certainty — a literal `head={[ ... ]}` followed by a `<tr>` whose cells are
// all literal `<td>`s. A table built from a variable, or with a cell rendered
// conditionally, is skipped rather than guessed at, because a structural test
// that cries wolf gets deleted.
test('every table renders as many cells as it declares headings', async () => {
  const { readFile, readdir } = await import('node:fs/promises');
  const dir = new URL('../../../apps/web/src/screens/', import.meta.url);

  const wrong = [];
  let counted = 0;

  for (const file of await readdir(dir)) {
    if (!file.endsWith('.jsx')) continue;
    const src = await readFile(new URL(file, dir), 'utf8');

    // Each `head={[ ... ]}` and the text that follows it, up to the next one.
    const heads = [...src.matchAll(/head=\{\[/g)];
    for (let i = 0; i < heads.length; i += 1) {
      const from = heads[i].index;
      const to = i + 1 < heads.length ? heads[i + 1].index : src.length;
      const chunk = src.slice(from, to);

      // The heading list, to its closing `]}`.
      const close = chunk.indexOf(']}');
      if (close === -1) continue;
      const headSrc = chunk.slice(0, close);
      const columns = [...headSrc.matchAll(/\{\s*label:/g)].length;
      if (!columns) continue;

      // The first row after it.
      const row = chunk.slice(close).match(/<tr[^>]*>([\s\S]*?)<\/tr>/);
      if (!row) continue;
      const body = row[1];

      const cells = [...body.matchAll(/<td[\s>]/g)].length;
      if (!cells) continue;

      // Whether a cell is conditional is decided on what sits *between* the
      // cells, not inside them. A `??` fallback within a cell is ordinary and
      // changes no count; a `&&` or a ternary between cells adds or removes
      // one, and then the source cannot say how many there will be.
      const between = body.replace(/<td[\s>][\s\S]*?<\/td>/g, '');
      if (/&&|\?|\.\.\./.test(between)) continue;

      // A cell may span columns, and that is legitimate.
      const spanned = [...body.matchAll(/colSpan=\{?(\d+)/g)]
        .reduce((n, m) => n + (Number(m[1]) - 1), 0);

      counted += 1;
      if (cells + spanned !== columns) {
        wrong.push(
          `${file}: a table declares ${columns} headings and renders `
          + `${cells + spanned} cells`,
        );
      }
    }
  }

  // A check that silently stops checking is worse than no check, because it
  // reports success. If the shape of the screens changes so that none of them
  // can be counted any more, that is itself the failure.
  assert.ok(counted >= 10, `only ${counted} tables could be counted; the check has stopped working`);
  assert.deepEqual(wrong, [], `tables whose headings do not match their cells:\n  ${wrong.join('\n  ')}`);
});
