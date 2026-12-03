// Which desk a person is on, and whose lead they may touch.
//
// Access says what a person may do; scope says which records they may do it
// to. Between the two there is a third question this file answers: a lead is
// on one desk at a time, and a person on the other desk may read it without
// working it.
//
// That middle state matters. When the program head moves a lead the field
// sourced over to the call centre, the sales person who found it keeps seeing
// it — they are still credited for it, and a lead that vanishes from your list
// the moment somebody else picks it up is a lead you stop trusting the system
// about. But they may no longer log calls on it or move it, because two desks
// working one lead is how a lead gets called twice in an afternoon.

import { DESK, BOTH_DESKS, SOLE_AUTHORITY } from '../constants.js';

/** The desk a role is on, or null for everybody else. */
export function deskOf(role) {
  if (DESK.bizdev.includes(role)) return 'bizdev';
  if (DESK.sales.includes(role)) return 'sales';
  return null;
}

export const DESK_NAMES = Object.keys(DESK);

/**
 * May this person work this lead — log a call on it, or move it along?
 *
 * Reading is not asked about here: that is scope, and scope has already let
 * the record through by the time this is called.
 */
export function mayWork(user, lead) {
  if (!user?.role) return { ok: false, code: 'NOT_YOURS_TO_MOVE', reason: 'Not signed in.' };

  // The program head is on both desks, and the roles with the run of the
  // whole portal are on neither and above both.
  if (user.role === BOTH_DESKS) return { ok: true };

  const mine = deskOf(user.role);
  if (!mine) return { ok: true };          // not a desk role at all; access decides

  const on = lead?.desk ?? null;
  if (!on || on === mine) return { ok: true };

  return {
    ok: false,
    code: 'OTHER_DESK',
    reason: on === 'bizdev'
      ? 'This lead is with Business Development. You can see it because you sourced it; only they can work it now.'
      : 'This lead is with the sales team. You can see it because your desk nurtured it; only they can work it now.',
  };
}

/**
 * May this person hand a lead to a named member of the desk it is on?
 *
 * The head of that desk may, because the head is the only person who sees
 * the whole board rather than their own list, and the program head may on
 * both desks. Decided 03-12-2026: a lead arriving from marketing is given to
 * a caller by name rather than left for whoever opens it first, so that
 * there is always somebody answerable for it.
 *
 * A caller may not hand their own lead to somebody else. That is not a
 * tidiness rule — a desk where work can be pushed sideways is a desk where
 * the hard leads end up with whoever is least able to refuse them.
 */
export function mayAssign(user, lead) {
  if (user?.role === BOTH_DESKS) return { ok: true };

  const on = lead?.desk ?? 'bizdev';
  const head = { bizdev: 'bizdev_head', sales: 'sales_head' }[on];
  if (user?.role === head) return { ok: true };

  return {
    ok: false,
    code: 'NOT_YOURS_TO_ASSIGN',
    reason: on === 'bizdev'
      ? 'Handing a lead to a caller is the Business Development Head\'s, or the Sales Program Head\'s.'
      : 'Handing a lead to a sales member is the Sales Head\'s, or the Sales Program Head\'s.',
  };
}

/** Is this role on this desk? Who a lead may be handed to. */
export function onDesk(role, desk) {
  return (DESK[desk] ?? []).includes(role);
}

/** May this person move a lead from one desk to the other? One person may. */
export function mayTransfer(user) {
  const who = SOLE_AUTHORITY['leads:transfer'];
  if (user?.role === who) return { ok: true };
  return {
    ok: false,
    code: 'SOLE_AUTHORITY',
    reason: 'Moving a lead between the sales and Business Development desks is the Sales Program Head\'s alone.',
  };
}

/**
 * The credit a lead has earned so far, as it is written onto the lead and
 * later copied onto the partner it becomes.
 *
 * Two rules, both stated on 02-12-2026: whoever sourced a lead is always
 * credited for it, and a desk that nurtured it shares that credit. So this is
 * a list, not a winner.
 */
export function creditOf(lead) {
  const sourced = lead?.sourced_by ?? null;
  const nurtured = (lead?.nurtured_by ?? []).filter((x) => x && x !== sourced);
  return {
    sourced_by: sourced,
    sourced_desk: lead?.sourced_desk ?? null,
    nurtured_by: nurtured,
    desks: [...new Set([lead?.sourced_desk, ...(lead?.nurtured_desks ?? [])].filter(Boolean))],
  };
}

/** Add a worker to a lead's credit without duplicating them. */
export function withNurturer(lead, user) {
  const desk = deskOf(user?.role);
  const by = new Set(lead?.nurtured_by ?? []);
  const desks = new Set(lead?.nurtured_desks ?? []);
  if (user?.id) by.add(user.id);
  if (desk) desks.add(desk);
  return { nurtured_by: [...by], nurtured_desks: [...desks] };
}
