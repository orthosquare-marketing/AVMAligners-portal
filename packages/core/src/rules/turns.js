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

  lead: {
    // An unassigned lead is the head's turn to hand out; once it has an
    // owner it is theirs to ring. Both are read off the same row.
    new: { holders: [rel('owner_id'), role('bizdev_head'), role('sales_head')], does: 'turn.callThem', days: 1, module: 'M07' },
    contacted: { holders: [rel('owner_id')], does: 'turn.followUp', days: 3, module: 'M07' },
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
    raised: { holders: [role('accounts')], does: 'turn.fileTheInvoice', days: 2, module: 'M23' },
    filed: { holders: [role('accounts')], does: 'turn.sendTheInvoice', days: 2, module: 'M23' },
    sent: { holders: [rel('partner_id')], does: 'turn.payIt', days: 30, module: 'M23', offPortal: true },
    overdue: { holders: [rel('partner_id')], does: 'turn.payItNow', days: 0, module: 'M23', offPortal: true },
    part_paid: { holders: [rel('partner_id')], does: 'turn.payTheRest', days: 15, module: 'M23', offPortal: true },
  },

  payment: {
    unmatched: { holders: [role('accounts')], does: 'turn.matchThePayment', days: 2, module: 'M23' },
    matched: { holders: [role('accounts')], does: 'turn.receiptIt', days: 2, module: 'M23' },
  },

  ticket: {
    open: { holders: [role('support')], does: 'turn.acknowledgeIt', days: 1, module: 'M26' },
    acknowledged: { holders: [role('support')], does: 'turn.workTheTicket', days: 2, module: 'M26' },
    with_owner: { holders: [rel('owner_id')], does: 'turn.answerTheTicket', days: 2, module: 'M26' },
  },

  brand_kit: {
    prepress: { holders: [role('admin'), role('sales_program_head')], does: 'turn.makeTheProof', days: 3, module: 'M27' },
    proof: { holders: [rel('partner_id')], does: 'turn.checkTheProof', days: 5, module: 'M27' },
    sample: { holders: [rel('partner_id')], does: 'turn.approveTheSample', days: 5, module: 'M27' },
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
    ref: row.ref ?? row.number ?? null,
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
      const mine = [me._id, me.user_id, me.dentist_id, me.partner_id]
        .filter(Boolean).map(String);
      if (mine.includes(String(who))) return true;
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
