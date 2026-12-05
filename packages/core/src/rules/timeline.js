// The history of one case, as the treating dentist reads it.
//
// Scoped 06-12-2026 from the Doctor Site Gaurav asked the dentist's interface
// to work like. The pattern worth taking from it is not the status field and
// not the audit log: it is a dated list, newest first, where **the thing you
// would want to do at that point hangs off the point itself**. The plan is
// opened from the line saying it was approved. The courier is tracked from
// the line saying it shipped. Nobody hunts for a button on another screen.
//
// Three rules shape what is here.
//
// It is counted, never stored. A case keeps only its current state; every
// move it ever made is already recorded, and the records, the plans, the
// approvals, the orders and the consignments are all rows that exist. So the
// timeline is assembled from them on the way out. There is no timeline field
// to write, to forget to write, or to drift.
//
// It is not the audit trail. The audit trail is every write, by everyone,
// including the ones a dentist may not see, and it is a register in the
// access area for a reason. This is the handful of moments in a case that a
// clinician would recognise, in their words, with nothing else let through.
// A line appears here only because this file names it.

import { FILE_KINDS } from '../constants.js';
//
// It carries keys, not sentences. Every user-facing string in the portal is
// a key with ten languages behind it, and a timeline built of English
// sentences on the server would be the one screen that is only ever in
// English. So each line carries `key`, and the screen says it.

/**
 * What counts as a patient record.
 *
 * Asked of the spine rather than listed here, so a new kind of record is one
 * row in FILE_KINDS and not two edits. The plan's own film is not one: it
 * hangs off the plan and carries the case only for trace, and counting it
 * would tell a dentist they uploaded one photograph more than they did.
 */
const isRecord = (f) => FILE_KINDS[f?.kind]?.of === 'case';

/** What a line lets you do. The screen knows how to draw each of these. */
export const TIMELINE_ACTIONS = ['none', 'records', 'plan', 'tracking'];

/**
 * The moves worth showing, and what hangs off each.
 *
 * Keyed by the state moved *to*. A move not named here does not appear:
 * `in_planning` is our internal business and says nothing to a dentist
 * waiting, and the dentist already knows what they themselves submitted.
 */
const MOVES = {
  records_complete: { key: 'case.recordsComplete', action: 'records' },
  approved: { key: 'case.planApproved', action: 'plan' },
  released: { key: 'case.partnerOrdered', action: 'none' },
  // No action on this one: the trays are the factory's screen, and a
  // dentist has nothing to do with an individual tray being made.
  in_production: { key: 'case.inProduction', action: 'none' },
  dispatched: { key: 'case.dispatched', action: 'tracking' },
  delivered: { key: 'case.delivered', action: 'tracking' },
  in_treatment: { key: 'case.inTreatment', action: 'none' },
  closed: { key: 'case.closed', action: 'none' },
  cancelled: { key: 'case.cancelled', action: 'none' },
};

const at = (v) => (v ? new Date(v) : null);

/**
 * Build the timeline for one case.
 *
 * Everything is passed in. This function reads no database, holds no clock
 * and knows no roles — which is what makes it something a test can put a
 * whole case history through in a millisecond.
 *
 * @param {object}   input
 * @param {object}   input.caseRow      the case itself
 * @param {object[]} [input.moves]      its recorded state moves: { to, at, by_name, reason }
 * @param {object[]} [input.files]      the case's files, for the records line
 * @param {object[]} [input.plans]      its plans, every version
 * @param {object[]} [input.approvals]  sealed approvals (R02) for this case
 * @param {object[]} [input.consignments] what it travelled in
 * @returns {object[]} lines, newest first
 */
export function timelineOf({
  caseRow,
  moves = [],
  files = [],
  plans = [],
  approvals = [],
  consignments = [],
} = {}) {
  if (!caseRow) return [];
  const lines = [];

  // Raised. Always the first thing that happened, and it is on the case
  // itself rather than in the moves, because creation is not a move.
  lines.push({
    at: at(caseRow.created_at),
    key: 'case.raised',
    action: 'none',
    by_name: caseRow.created_by_name ?? null,
  });

  for (const m of moves) {
    const known = MOVES[m.to];
    if (!known) continue;
    const line = {
      at: at(m.at),
      key: known.key,
      action: known.action,
      by_name: m.by_name ?? null,
      reason: m.reason ?? null,
    };

    if (known.action === 'records') {
      // Counted from the files that exist. The case does not keep a list of
      // their names, and a line claiming eleven records where nine were
      // uploaded is worse than no line.
      line.count = files.filter(isRecord).length;
      if (!line.count) line.action = 'none';
    }

    if (known.action === 'plan') {
      // The approved plan, and the film that was approved. Where a case has
      // been through refinements there is more than one approval; the line
      // belongs to the latest one at or before this move.
      const sealed = approvals
        .filter((a) => !m.at || !a.at || new Date(a.at) <= new Date(m.at))
        .sort((a, b) => new Date(b.at ?? 0) - new Date(a.at ?? 0))[0]
        ?? approvals[0];
      const plan = plans.find((p) => p._id === sealed?.plan_id)
        ?? plans.filter((p) => p.state === 'approved')
          .sort((a, b) => (b.version ?? 0) - (a.version ?? 0))[0];
      if (plan) {
        line.plan_id = plan._id;
        line.plan_version = plan.version ?? null;
        line.plan_file_id = plan.plan_file_id ?? null;
        line.approver_name = sealed?.approver_name ?? null;
      } else {
        // Approved with no plan we can open. It happened — the move is
        // real — so the line stays and loses only its button.
        line.action = 'none';
      }
    }

    if (known.action === 'tracking') {
      // The consignment that was travelling at that point. A case can be
      // supplied in phases and go out more than once, so it is the one
      // picked up nearest the move rather than simply the first.
      const best = consignments
        .filter((c) => c.waybill)
        .sort((a, b) => Math.abs(new Date(a.picked_up_at ?? a.created_at ?? 0) - new Date(m.at ?? 0))
          - Math.abs(new Date(b.picked_up_at ?? b.created_at ?? 0) - new Date(m.at ?? 0)))[0];
      if (best) {
        line.courier = best.courier ?? null;
        line.waybill = best.waybill;
        line.delivered_at = at(best.delivered_at);
      } else {
        line.action = 'none';
      }
    }

    lines.push(line);
  }

  // Newest first, which is how it is read: the question is almost always
  // "where is this now", and only sometimes "what happened in July".
  return lines
    .filter((l) => l.at)
    .sort((a, b) => b.at - a.at);
}

/**
 * Where the case is now, as something a person says rather than a state name.
 *
 * "Aligners dispatched" beats "dispatched", and a bar beats both for the one
 * question a dentist asks across a list of twenty patients: is this one
 * moving. The fraction is positional — how far along the states this case
 * has come — and deliberately not a guess at time remaining, which the
 * portal does not know and should not pretend to.
 */
const PROGRESS = [
  'created', 'records_complete', 'in_planning', 'approved', 'released',
  'in_production', 'dispatched', 'delivered', 'in_treatment', 'closed',
];

export function standingOf(caseRow) {
  if (!caseRow) return null;
  const state = caseRow.state;
  if (state === 'cancelled') {
    return { key: 'case.standing.cancelled', step: 0, of: PROGRESS.length, done: true };
  }
  const i = PROGRESS.indexOf(state);
  return {
    key: `case.standing.${state}`,
    // One-based, so `created` reads as 1 of 10 rather than nothing at all.
    step: i < 0 ? 0 : i + 1,
    of: PROGRESS.length,
    done: state === 'closed',
  };
}
