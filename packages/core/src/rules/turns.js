// Whose move it is.
//
// Scoped 06-12-2026, on Gaurav's instruction to sit in every user's seat and
// get the messages right. The audit is in docs/TURNS-AND-NOTICES.md; the
// short version is that the portal held nineteen lifecycles and 209 state
// moves and told nobody about any of them, and the "waiting on you" list on
// each dashboard was built from **which areas a role may read** rather than
// from what that role actually owes. So:
//
//   - six roles were told to approve five dentists; only Admin may approve a
//     dentist. The planning lead was told to do it and has no such button.
//   - seven roles were told to make a partner live; again only Admin may.
//   - the treating dentist, the planner, the channel partner and the
//     production head — the four people whose whole job is a queue — were
//     each told that nothing was waiting on them.
//
// An obligation is not a permission, and the list was reading the wrong one.
//
// This file is the missing concept, and nothing in it is new data. A
// record's state says where it has got to; the lifecycle's `by` list says
// who may move it on; the record's own relationship fields say which
// dentist, which partner, which planner. `state_changed_at` already says
// since when. The turn is read off those four things, so there is no second
// copy of anybody's queue to drift out of step — the rule CLAUDE.md states
// as "where a figure can be counted from rows that exist, count it".
//
// It is used three times:
//
//   1. the dashboard's "waiting on you" — the turns held by you
//   2. a notice, raised when a turn passes to somebody
//   3. a reminder, when a turn has been held too long
//
// A turn is held by a *relationship* or a *role*, never by a name. Three
// roles sit on Namrata today and separate when the posts are filled; a turn
// written against her name would have to be rewritten that day.

/**
 * How a turn names its holder.
 *
 * `rel:<field>` — the person in that field on the record: the case's
 * dentist, the plan's planner, the non-conformance's owner. One person.
 *
 * `role:<role>` — whoever holds that role. A queue, not a person: an order
 * released and unscheduled is the production head's turn whoever is on
 * shift.
 *
 * `self:<field>` — the organisation in that field rather than a user: a
 * partner still gathering its papers. Reaches every login of that partner.
 */
const rel = (field) => `rel:${field}`;
const role = (r) => `role:${r}`;
const self = (field) => `self:${field}`;

/**
 * `deskhead:<field>` — the head of the desk this row is on, and only while
 * nobody in `<field>` owns it.
 *
 * The lead table below already said this in a comment — "an unassigned lead
 * is the head's turn to hand out; once it has an owner it is theirs to ring"
 * — and the code did not do it. `heldBy` answers true for a `role:` holder
 * whatever the relationship said, so both desk heads were told about every
 * new lead including the ones already handed out, and a lead that reached
 * `contacted` without an owner was told to nobody at all. Walking the four
 * desks on 07-12-2026 found the second half: a lead whose follow-up date had
 * passed, sitting on a desk, on nobody's list.
 *
 * It is one holder rather than two because the desk decides which head: a
 * lead on the call centre's desk is not the sales head's to hand out.
 */
const deskHead = (field) => `deskhead:${field}`;

/** Which head answers for each desk. */
const DESK_HEAD = { bizdev: 'bizdev_head', sales: 'sales_head' };

/**
 * Every state that is somebody's move, and whose.
 *
 * `does` is an i18n key: the sentence the holder reads, in their language,
 * written as the thing to do and not as the state's name. "Approve the
 * treatment plan", never "waiting_approval".
 *
 * `days` is how long that is reasonable before the turn is late. Chosen to
 * be defensible rather than ambitious: a plan with a dentist for two days is
 * a busy clinic, at five it is a case nobody is driving. A state with no
 * entry is nobody's move — `won`, `closed`, `delivered` on a box — and the
 * absence is deliberate, not an omission.
 */
export const TURNS = {
  case: {
    // The dentist opened it and the records are not complete. Only they can
    // finish it, and a draft case nobody finishes is the commonest way a
    // patient quietly waits.
    created: { holders: [rel('dentist_id')], does: 'turn.completeRecords', days: 7, module: 'M10' },
    records_complete: { holders: [role('planner'), role('planning_lead')], does: 'turn.startPlanning', days: 2, module: 'M11' },
    // The state that had no turn at all, found by Gaurav on 07-12-2026
    // pressing the button himself: "I clicked that send for planning.
    // Nothing happened. It is saying nothing is waiting on anybody here."
    //
    // The move had worked. The case went to `in_planning` exactly as asked,
    // and then the panel looked up the turn, found no entry for the state it
    // had just arrived in, and printed "Nothing is waiting on anybody here."
    // So the one thing a successful move must never do — read as nothing
    // having happened — is what it did, and it did it by being right about
    // the move and silent about the consequence.
    //
    // A case in planning is the least idle state in the portal: somebody is
    // sitting with it. It is the planner's, and what they owe is the plan.
    //
    // `elsewhere` because the act is not a move on the case. The planner
    // publishes a **plan**, and the case only leaves `in_planning` when the
    // dentist approves that plan — so the planner is deliberately absent
    // from this state's `by` list and the structural guard has to be told
    // why. Named after the record the work actually happens on, so the
    // exemption says something true rather than just switching a check off.
    in_planning: {
      holders: [role('planner'), role('planning_lead')],
      does: 'turn.buildThePlan',
      days: 5,
      module: 'M11',
      elsewhere: 'plan',
    },
    // Approved by the dentist and now the partner's: nothing is made until
    // they order it. The handover the portal was least able to see.
    approved: { holders: [rel('partner_id')], does: 'turn.orderIt', days: 3, module: 'M10' },
    released: { holders: [role('production_head'), role('factory_head')], does: 'turn.scheduleIt', days: 2, module: 'M13' },
    in_production: { holders: [role('production_head'), role('factory_head')], does: 'turn.makeIt', days: 7, module: 'M14' },
    dispatched: { holders: [role('logistics'), role('dispatch')], does: 'turn.trackIt', days: 7, module: 'M21' },
    // It has arrived at the clinic. Only the dentist can say the patient is
    // wearing them.
    delivered: { holders: [rel('dentist_id')], does: 'turn.startTreatment', days: 14, module: 'M10' },
  },

  plan: {
    draft: { holders: [rel('planner_id')], does: 'turn.finishPlan', days: 3, module: 'M11' },
    // The most important turn in the portal. A dentist is in a clinic, not
    // in here, and until this is done nothing downstream can start.
    // With the planning lead, when the planner asked for another pair of
    // eyes. Two days, like the dentist's own look: a plan waiting on a
    // colleague upstairs should not quietly outlive one waiting on a
    // clinician, and the whole point of making this optional is that the
    // queue stays short enough to work.
    //
    // Written the day after `in_planning` was found to have no turn at all,
    // and a case sitting in it reported that nothing was waiting on anybody.
    // A new state without a turn is that same bug with a fresh coat on.
    with_lead: {
      holders: [role('planning_lead')],
      does: 'turn.reviewPlan',
      days: 2,
      module: 'M11',
    },
    // The most important turn in the portal. A dentist is in a clinic, not
    // in here, and until this is done nothing downstream can start.
    waiting_approval: { holders: [rel('dentist_id')], does: 'turn.approvePlan', days: 2, module: 'M12' },
  },

  dentist: {
    proposed: { holders: [role('admin')], does: 'turn.approveDentist', days: 2, module: 'M04' },
  },

  partner: {
    proposed: { holders: [role('admin')], does: 'turn.makePartnerLive', days: 2, module: 'M08' },
    in_onboarding: { holders: [self('_id')], does: 'turn.finishPapers', days: 14, module: 'M08' },
  },

  print_order: {
    raised: { holders: [role('production_head'), role('factory_head')], does: 'turn.scheduleOrder', days: 2, module: 'M13' },
    quality: { holders: [role('quality')], does: 'turn.judgeTheSet', days: 1, module: 'M16' },
    ready_to_pack: { holders: [role('dispatch'), role('factory_head')], does: 'turn.packIt', days: 1, module: 'M20' },
  },

  batch: {
    through_stations: { holders: [role('quality')], does: 'turn.checkTheBatch', days: 1, module: 'M16' },
    held: { holders: [role('production_head'), role('factory_head')], does: 'turn.releaseTheHold', days: 1, module: 'M14' },
  },

  box: {
    closed: { holders: [role('dispatch'), role('factory_head')], does: 'turn.handItOver', days: 1, module: 'M20' },
  },

  nonconformance: {
    open: { holders: [rel('owner_id')], does: 'turn.containIt', days: 2, module: 'M17' },
    contained: { holders: [rel('owner_id')], does: 'turn.findTheCause', days: 5, module: 'M17' },
    cause_found: { holders: [role('production_head'), role('factory_head')], does: 'turn.setTheAction', days: 3, module: 'M17' },
    action_set: { holders: [role('quality')], does: 'turn.checkTheAction', days: 5, module: 'M17' },
    checked: { holders: [role('quality')], does: 'turn.closeTheNc', days: 3, module: 'M17' },
  },

  // A discount past the programme head's own limit, waiting on Management.
  // Two days: a partner who has asked for a rate on a four-hundred order is
  // waiting by the phone, and this is the one queue where silence costs an
  // order rather than a day.
  discount_request: {
    asked: { holders: [role('management')], does: 'turn.answerTheDiscount', days: 2, module: 'M31' },
  },

  lead: {
    // An unassigned lead is the head's turn to hand out; once it has an
    // owner it is theirs to ring. Both are read off the same row.
    new: { holders: [rel('owner_id'), deskHead('owner_id')], does: 'turn.callThem', days: 1, module: 'M07' },
    // The same shape as `new`, for the same reason: a lead that has been
    // rung once and belongs to nobody still has to be somebody's to chase.
    contacted: { holders: [rel('owner_id'), deskHead('owner_id')], does: 'turn.followUp', days: 3, module: 'M07' },
    qualified: { holders: [role('sales_program_head')], does: 'turn.decideTheRoad', days: 2, module: 'M07' },
    with_sales: { holders: [rel('owner_id')], does: 'turn.visitThem', days: 7, module: 'M07' },
  },

  // Money is the one place where the holder of the turn is not the person
  // who moves the record. A partner owes the money and the invoice is
  // plainly their move — but they cannot mark their own invoice paid, and
  // should not be able to: Accounts records it when the money actually
  // arrives. `offPortal` says the turn is discharged outside the portal and
  // recorded by somebody else, which is why the structural guard does not
  // look for the holder in the lifecycle's `by` list. Without the flag the
  // guard was right to object.
  invoice: {
    raised: { holders: [role('accounts')], does: 'turn.fileTheInvoice', days: 2, module: 'M22' },
    filed: { holders: [role('accounts')], does: 'turn.sendTheInvoice', days: 2, module: 'M22' },
    sent: { holders: [rel('partner_id')], does: 'turn.payIt', days: 30, module: 'M22', offPortal: true },
    overdue: { holders: [rel('partner_id')], does: 'turn.payItNow', days: 0, module: 'M22', offPortal: true },
    part_paid: { holders: [rel('partner_id')], does: 'turn.payTheRest', days: 15, module: 'M22', offPortal: true },
  },

  payment: {
    unmatched: { holders: [role('accounts')], does: 'turn.matchThePayment', days: 2, module: 'M22' },
    matched: { holders: [role('accounts')], does: 'turn.receiptIt', days: 2, module: 'M22' },
  },

  ticket: {
    open: { holders: [role('support')], does: 'turn.acknowledgeIt', days: 1, module: 'M24' },
    acknowledged: { holders: [role('support')], does: 'turn.workTheTicket', days: 2, module: 'M24' },
    with_owner: { holders: [rel('owner_id')], does: 'turn.answerTheTicket', days: 2, module: 'M24' },
  },

  brand_kit: {
    prepress: { holders: [role('admin'), role('sales_program_head')], does: 'turn.makeTheProof', days: 3, module: 'M05' },
    proof: { holders: [rel('partner_id')], does: 'turn.checkTheProof', days: 5, module: 'M05' },
    sample: { holders: [rel('partner_id')], does: 'turn.approveTheSample', days: 5, module: 'M05' },
  },
};

/** How many whole days ago, or null. */
const daysSince = (at, now) => {
  if (!at) return null;
  const ms = now.getTime() - new Date(at).getTime();
  return ms < 0 ? 0 : Math.floor(ms / 86400000);
};

/**
 * The turn on one record, or null when the record is nobody's move.
 *
 * `since` is read from `state_changed_at`, falling back to `created_at` for
 * a record that has never moved — a case still in its starting state has no
 * state change to date it by, and "waiting since it was created" is the
 * truth there.
 */
export function turnOf(entity, row, { now = new Date() } = {}) {
  const spec = TURNS[entity]?.[row?.state];
  if (!spec) return null;

  const since = row.state_changed_at ?? row.created_at ?? null;
  const held = daysSince(since, now);

  return {
    entity,
    id: row._id ?? null,
    // What a person would say aloud to name this record.
    //
    // `ref` for everything that has one — a case, an invoice, a box. Not
    // everything does: a **lead** is called by the firm's name and a
    // **payment** by the bank's reference, and until 06-12-2026 both came
    // back null. The queue line then said "Decide the road: a visit, or
    // close it — 1, oldest 11 days" and named nothing, and the button landed
    // on a list of four leads with nothing to say which. Walking the
    // programme head's seat and the accountant's both found the same line
    // from opposite ends.
    //
    // The order matters: `ref` first, so nothing that has one changes.
    ref: row.ref ?? row.number ?? row.name ?? row.reference ?? row.bank_reference ?? null,
    state: row.state,
    does: spec.does,
    module: spec.module,
    holders: spec.holders,
    since,
    held,
    // `days: 0` means no grace at all — an invoice already marked overdue is
    // late the moment it is read — so this is a >= and not a >.
    late: held !== null && spec.days !== undefined && held >= spec.days,
    days: spec.days,
    offPortal: spec.offPortal ?? false,
    // The record the holder discharges this turn on, when it is not this
    // one. A case in planning is the planner's, and what they do about it is
    // publish a plan.
    elsewhere: spec.elsewhere ?? null,
  };
}

/**
 * Does this person hold this turn?
 *
 * Takes the person rather than just their role, because half the turns are
 * relationships: the case's own dentist holds it, not every dentist.
 *
 * `me` carries `_id`, `role`, and for an outside login `dentist_id` and
 * `partner_id` — exactly what the session already puts on the request.
 */
export function heldBy(turn, me, row) {
  if (!turn || !me) return false;

  for (const holder of turn.holders) {
    const [kind, name] = holder.split(':');

    if (kind === 'role' && me.role === name) return true;

    if (kind === 'rel') {
      const who = row?.[name];
      if (!who) continue;
      // A relationship points at a user id, or at the dentist or partner
      // record an outside login belongs to. All three are the same question:
      // is this row pointing at me?
      //
      // `me.id` first, and it was missing until 07-12-2026. The session puts
      // the signed-in user on the request as `{ id, role, partner_id,
      // dentist_id, … }` — `userFromClaims` has never produced `_id` — so
      // every turn held by a *person* resolved to nobody: a lead's owner was
      // never told to follow it up, a non-conformance's owner was never told
      // to contain it. The dentist's and the partner's queues worked, which
      // is why this went unseen: those match on `dentist_id` and
      // `partner_id`. The tests all built a `me` with `_id`, a shape the
      // application never makes, so they agreed with the bug.
      const mine = [me.id, me._id, me.user_id, me.dentist_id, me.partner_id]
        .filter(Boolean).map(String);
      if (mine.includes(String(who))) return true;
    }

    if (kind === 'deskhead') {
      // Only while the record is unowned, and only for the head of the desk
      // it is sitting on.
      if (!row?.[name] && me.role === DESK_HEAD[row?.desk ?? 'bizdev']) return true;
    }

    if (kind === 'self') {
      const who = row?.[name] ?? row?._id;
      if (who && me.partner_id && String(who) === String(me.partner_id)) return true;
    }
  }

  return false;
}

/**
 * The turns one person is holding, latest trouble first.
 *
 * `rowsByEntity` is what the caller has already read under scope — so a
 * turn can never surface a record the reader may not see, because the
 * record never reached this function. That is the whole reason this takes
 * rows rather than going to the database itself.
 */
export function turnsFor(me, rowsByEntity, { now = new Date() } = {}) {
  const out = [];

  for (const [entity, rows] of Object.entries(rowsByEntity ?? {})) {
    for (const row of rows ?? []) {
      const turn = turnOf(entity, row, { now });
      if (turn && heldBy(turn, me, row)) out.push(turn);
    }
  }

  // Late ones first, then longest held. A list that puts a two-hour-old
  // task above a nine-day-old one is a list nobody trusts twice.
  return out.sort((a, b) =>
    (b.late ? 1 : 0) - (a.late ? 1 : 0) || (b.held ?? 0) - (a.held ?? 0));
}

/**
 * The same turns, gathered into the lines a dashboard shows.
 *
 * One line per kind of thing to do, with a count and the oldest wait on it,
 * because "4 plans to approve, one waiting 9 days" is what a person needs
 * and four separate lines is not.
 */
export function waitingFor(me, rowsByEntity, { now = new Date() } = {}) {
  const turns = turnsFor(me, rowsByEntity, { now });
  const byDoes = new Map();

  for (const t of turns) {
    const line = byDoes.get(t.does) ?? {
      key: t.does, module: t.module, count: 0, oldest: 0, late: 0, refs: [],
    };
    line.count += 1;
    line.oldest = Math.max(line.oldest, t.held ?? 0);
    if (t.late) line.late += 1;
    if (line.refs.length < 5 && t.ref) line.refs.push(t.ref);
    byDoes.set(t.does, line);
  }

  return [...byDoes.values()]
    .map((l) => (l.late ? { ...l, tone: 'warn' } : l))
    .sort((a, b) => b.late - a.late || b.oldest - a.oldest);
}

/**
 * How long is too long to leave a turn alone, and who hears about it.
 *
 * A notice is raised once, when work passes to somebody. The dashboard and
 * the morning digest then show it for as long as it sits there. Neither of
 * those chases: a plan can wait twelve days with a dentist who has not
 * signed in, and the portal will keep calmly displaying it to nobody.
 *
 * That is how a case dies without anybody deciding to kill it, and it is the
 * failure this portal is least able to notice on its own. So a turn held
 * well past its time is said again, louder, and then said to somebody else.
 *
 * Two multiples of the turn's own allowance rather than fixed day counts,
 * because the allowances already encode how urgent each thing is: a quality
 * check is a day and a partner's paperwork is a fortnight, and "chase after
 * three days" would be absurd for one and negligent for the other.
 */
export const CHASE_AT = 2;        // twice its allowance: tell the holder again
export const ESCALATE_AT = 3;     // three times: tell somebody above them

/** A floor, so a one-day allowance is not chased the morning after. */
const CHASE_FLOOR = 2;

/**
 * Who is told when a turn has been sat on.
 *
 * Deliberately not the holder's manager by name — the portal holds no
 * reporting lines and inventing them here would be a second org chart to
 * maintain. It is the role that owns the area's decisions, which is who
 * would be asked about it in the building.
 */
export const ESCALATES_TO = {
  case: ['sales_program_head'],
  plan: ['planning_lead'],
  dentist: ['sales_program_head'],
  partner: ['sales_program_head'],
  print_order: ['factory_head'],
  batch: ['factory_head'],
  box: ['factory_head'],
  nonconformance: ['factory_head'],
  lead: ['sales_program_head'],
  // Back to the person who asked. Management is the top of this decision —
  // there is nobody above them to approve a rate — but a request sitting
  // unanswered is not a thing to leave unsaid, and the one person actually
  // waiting on it is the programme head, with a partner waiting on her.
  discount_request: ['sales_program_head'],
  invoice: ['accounts'],
  payment: ['accounts'],
  brand_kit: ['sales_program_head'],
  // Support is out of phase 1, so no ticket is issued yet — but the table
  // has to answer for every entity that carries a turn, or the guard below
  // is a guard with a hole in it. Admin, because there is no support head.
  ticket: ['admin'],
};

/**
 * Should this turn be chased, and how far?
 *
 * Returns null, or `{ stage, held, days, to }` where stage is 'chase' — say
 * it again to the person holding it — or 'escalate', which also tells the
 * role above. `days: 0` turns, an invoice already marked overdue, are
 * chased from the floor upward rather than never.
 */
export function chaseFor(turn, { now = new Date() } = {}) {
  if (!turn || turn.held === null || turn.days === undefined) return null;

  const allowance = Math.max(turn.days, 1);
  const chaseAfter = Math.max(allowance * CHASE_AT, CHASE_FLOOR);
  const escalateAfter = Math.max(allowance * ESCALATE_AT, CHASE_FLOOR + 1);

  if (turn.held < chaseAfter) return null;

  const stage = turn.held >= escalateAfter ? 'escalate' : 'chase';
  return {
    stage,
    held: turn.held,
    days: turn.days,
    // The holder always. The role above as well, once it has gone on long
    // enough that somebody else needs to know it is going on.
    to: stage === 'escalate'
      ? [...turn.holders, ...(ESCALATES_TO[turn.entity] ?? []).map((r) => `role:${r}`)]
      : [...turn.holders],
  };
}

/**
 * The words that name who holds a turn.
 *
 * Added 06-12-2026, walking the portal as a channel partner. A record's
 * panel said *"This case is waiting on somebody else. Nothing here is yours
 * to move."* — inferred from there being no button, which is not the same
 * question. It sat directly under "Nothing is made until you do.", so the
 * screen contradicted itself on one page, and on a case the partner was in
 * fact waiting on nobody but themselves.
 *
 * A turn already knows who holds it. What it does not have is a way to say
 * so in a person's own language, because a holder is `rel:dentist_id` or
 * `role:accounts` and neither is a sentence. This maps each holder to a key
 * the ten-language table already has, so a screen can say *"Waiting on the
 * treating dentist"* and name the act as well.
 *
 * The relationship fields map to the role that fills them — the case's
 * dentist is a treating dentist — because the person reading wants to know
 * which chair or which desk, not which column. `owner_id` is the one that
 * cannot: a non-conformance is owned by whoever was given it, of any role,
 * so it gets a word of its own.
 */
const HOLDER_WORDS = {
  'rel:dentist_id': 'role.dentist',
  'rel:planner_id': 'role.planner',
  'rel:partner_id': 'role.partner',
  'rel:owner_id': 'ui.whoeverHasIt',
  // The head of whichever desk the lead is on. One word for both, because
  // the person reading is on one of those desks and already knows which.
  'deskhead:owner_id': 'ui.theDeskHead',
  'self:_id': 'role.partner',
};

export function holderWords(turn) {
  const out = [];
  for (const holder of turn?.holders ?? []) {
    const key = HOLDER_WORDS[holder]
      ?? (holder.startsWith('role:') ? `role.${holder.slice(5)}` : null);
    // An unmapped holder is left out rather than printed raw: a screen
    // saying "waiting on rel:foo_id" is worse than one saying only what
    // needs doing. The test below holds every holder in TURNS against this
    // map, so an unmapped one is a failing suite and not a silent gap.
    if (key && !out.includes(key)) out.push(key);
  }
  return out;
}
