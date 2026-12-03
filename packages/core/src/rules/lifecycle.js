// Lifecycle: may this record move to that state, by this user, right now?
//
// One function answers it for every entity in the system, because every
// lifecycle is declared as data in constants.js. There is no per-entity
// state machine to keep in step, and no state string written anywhere in the
// code: a move that is not in the table does not exist.
//
// The order of the checks is the order of the sentences a person should read:
//   1. is that even a state this thing has
//   2. is that a move this thing makes
//   3. is it a move from where it is now
//   4. is this user one of the people who makes it
//   5. do the guards pass

import { LIFECYCLES, SOLE_AUTHORITY, hasSoleAuthority } from '../constants.js';
import { allow, deny, CODES } from './result.js';
import { runGuards } from './guards.js';

// Which lifecycle moves are reserved to one login, keyed from SOLE_AUTHORITY
// so the two cannot drift apart.
const RESERVED_MOVES = Object.keys(SOLE_AUTHORITY);

function reserves(act, entity, to) {
  // quality:judge covers nothing in the lifecycle tables — a quality result
  // is a register row, not a state change. approval:seal covers the one move
  // that produces an approved plan.
  if (act === 'approval:seal') return entity === 'plan' && to === 'approved';
  return false;
}

export function statesOf(entity) {
  return LIFECYCLES[entity]?.states ?? [];
}

export function startStateOf(entity) {
  return LIFECYCLES[entity]?.start;
}

/**
 * @param {string} entity   'case', 'plan', 'invoice', …
 * @param {object} record   must carry .state
 * @param {string} to       the state asked for
 * @param {{role: string}} user
 * @param {object} context  whatever the guards need
 */
export function canMove(entity, record, to, user, context = {}) {
  const spec = LIFECYCLES[entity];
  if (!spec) return deny(CODES.NO_SUCH_MOVE, `There is nothing called ${entity} in this system.`);

  const from = record?.state ?? spec.start;

  if (!spec.states.includes(from)) {
    return deny(CODES.UNKNOWN_STATE, `A ${entity} is never in a state called ${from}.`);
  }
  if (!spec.states.includes(to)) {
    return deny(CODES.UNKNOWN_STATE, `A ${entity} is never in a state called ${to}.`);
  }
  if (from === to) {
    return deny(CODES.NO_SUCH_MOVE, `This ${entity} is already ${to}.`);
  }

  // Every move that ends where we are going.
  const toThere = spec.moves.filter((m) => m.to === to);
  if (!toThere.length) {
    return deny(CODES.NO_SUCH_MOVE, `Nothing moves a ${entity} to ${to}.`);
  }

  // Of those, the ones that start where we are.
  const fromHere = toThere.filter((m) => m.from.includes(from));
  if (!fromHere.length) {
    const starts = [...new Set(toThere.flatMap((m) => m.from))].join(', ');
    return deny(
      CODES.WRONG_STATE,
      `A ${entity} goes to ${to} from ${starts}, not from ${from}.`,
    );
  }

  // Of those, the ones this user may make.
  //
  // Super Admin may make any move that anybody may make. Without this it has
  // Full access to every area and cannot change a single record, because the
  // `by` lists name the desk that owns each move and no list names the system
  // owner. That was a real hole: the one account that must be able to unstick
  // anything could not move a case out of 'created'.
  //
  // The two exceptions are the acts SOLE_AUTHORITY reserves. Quality Check
  // passes or rejects a set and the orthodontist seals an approval, and
  // neither is something seniority buys.
  const owner = user?.role === 'super_admin'
    && !RESERVED_MOVES.some((act) => reserves(act, entity, to));

  const mine = fromHere.filter((m) => m.by.includes('*') || m.by.includes(user?.role) || owner);
  if (!mine.length) {
    const who = [...new Set(fromHere.flatMap((m) => m.by))].join(', ');
    return deny(
      CODES.NOT_YOURS_TO_MOVE,
      `Moving a ${entity} to ${to} is for ${who}.`,
    );
  }

  // Any one of them passing is enough. Keep the first refusal to report if
  // none does, because that is the move the user most likely meant.
  let firstRefusal = null;
  for (const move of mine) {
    const r = runGuards(move.needs ?? [], record, context);
    // The note travels back with the permission, so a caller writing an
    // audit row can say which checks stood down for the phase.
    if (r.ok) return r;
    if (!firstRefusal) firstRefusal = r;
  }
  return firstRefusal;
}

/**
 * The move itself. It does not write to a database — it returns the patch to
 * write, so the caller stays the only thing that touches storage and this
 * stays testable with nothing installed.
 *
 * There is no delete anywhere in this system. Every ending — cancelled,
 * scrapped, closed, disabled — is one of these moves.
 */
export function move(entity, record, to, user, context = {}) {
  const r = canMove(entity, record, to, user, context);
  if (!r.ok) return r;

  return {
    ok: true,
    patch: {
      state: to,
      state_changed_at: context.now ?? new Date().toISOString(),
      state_changed_by: user.id ?? user.role,
      state_reason: context.reason ?? null,
    },
    audit: {
      action: `${entity}.state`,
      entity,
      // The reference a person can read aloud comes first. An audit trail
      // keyed on database ids is one nobody can search: the question asked is
      // always "what happened to AVM-2026-0884", never "to 6b0d60f1...".
      id: record?.ref ?? record?._id ?? null,
      entity_id: record?._id ?? null,
      before: record?.state ?? startStateOf(entity),
      after: to,
    },
  };
}

/**
 * Everywhere this record could go next, for this user. The interface builds
 * its buttons from this, so a button that would be refused is never drawn —
 * and the refusal sentence is available as the reason a greyed one is grey.
 */
export function nextStates(entity, record, user, context = {}) {
  const spec = LIFECYCLES[entity];
  if (!spec) return [];

  return spec.states
    .filter((s) => s !== (record?.state ?? spec.start))
    .map((to) => ({ to, ...canMove(entity, record, to, user, context) }))
    .filter((x) => x.ok || x.code === CODES.GUARD);
}
