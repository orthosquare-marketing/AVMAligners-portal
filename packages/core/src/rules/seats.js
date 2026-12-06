// One login, two seats.
//
// Gaurav, 06-12-2026. He asked whether a dentist can also become a channel
// partner — yes, and the portal already allowed it as two records, because a
// partner account holds the business and the money while a dentist record
// holds the chair. What it did not allow was one person reaching both without
// two logins and two passwords:
//
//   "No, no, no, no, no, no, no. Two separate logins."   — what he did not want
//   "Yes, yes, please add it to the work."               — the switch
//
// So a login may hold a **second seat**, and the person moves between them.
// The rule that makes this safe is that they are never in both at once: the
// seat they are sitting in *replaces* their role for the whole request, so
// `can`, `scopeFor`, the lifecycle's `by` list, redaction and the menu each
// see exactly one role and need no changes at all. There is no union of two
// roles' powers anywhere in the system, because no code can ask for one.
//
// Two things follow from that, and both matter more than the convenience:
//
//   - A partner sitting in the dentist seat sees one chair, not the account's
//     whole book. That is `own_chair` doing its job, and it is the reason the
//     seat is a replacement rather than an addition: a dentist who could read
//     every other dentist's patients because they share a distributor is a
//     patient-data problem wearing a convenience's clothes (see scope.js).
//   - The trail says which seat acted. Same person, same login, but
//     "approved as the treating dentist" and "ordered as the partner" are
//     different acts and the audit must not blur them.

import { byKey, ACCESS_GRID, ACCESS } from '../constants.js';
import { allow, deny, CODES } from './result.js';

/**
 * Which second seats a role may hold.
 *
 * Deliberately a short closed list and not a free field. A second seat is a
 * commercial fact about one person — this dentist also buys from us — and the
 * two seats are the two sides of that fact. Anything else is somebody
 * assembling permissions, which is what the access grid exists to prevent.
 */
export const SECOND_SEATS = {
  partner: ['dentist'],
  dentist: ['partner'],
};

/** The id a seat cannot work without, because its whole scope hangs on it. */
const SEAT_NEEDS = {
  partner: 'partner_id',
  dentist: 'dentist_id',
};

/**
 * Does this role hold anything in the access area, at any level?
 *
 * A second seat must never be a way around the one rule CLAUDE.md states
 * without exception: the access area is never granted to another role, at any
 * level, by anybody. A login that could sit in a seat holding access could
 * issue itself a third.
 */
const touchesAccess = (roleKey) => (ACCESS_GRID[roleKey]?.access ?? ACCESS.NONE) > ACCESS.NONE;

/**
 * Is this login's second seat sound?
 *
 * Checked where the seat is given, so a user record the portal would refuse
 * to act on is never written in the first place.
 */
export function secondSeatIsSound(user) {
  if (!user?.role) return deny(CODES.NO_ACCESS, 'A login has no role.');
  const seat = user.second_seat ?? null;
  if (!seat) return allow();                 // one seat is the ordinary case

  if (!byKey[seat]) return deny(CODES.NO_ACCESS, `There is no role called ${seat}.`);
  if (seat === user.role) {
    return deny(CODES.NO_ACCESS, 'A second seat has to be a different role from the first.');
  }

  const allowed = SECOND_SEATS[user.role] ?? [];
  if (!allowed.includes(seat)) {
    return deny(
      CODES.NO_ACCESS,
      `${byKey[user.role].name} cannot hold a second seat as ${byKey[seat].name}.`,
    );
  }

  // Neither seat may touch the access area. Checked on both, not just the
  // new one: the pair is what the person ends up holding.
  for (const r of [user.role, seat]) {
    if (touchesAccess(r)) {
      return deny(
        CODES.RESERVED,
        `${byKey[r].name} works in the access area, so it cannot be one of two seats on one login.`,
      );
    }
  }

  // A seat without the record its scope hangs on shows an empty portal and
  // looks like a fault. Refused here instead.
  for (const r of [user.role, seat]) {
    const field = SEAT_NEEDS[r];
    if (field && !user[field]) {
      return deny(
        CODES.NO_ACCESS,
        `The ${byKey[r].name} seat needs ${field === 'partner_id' ? 'a partner account' : 'a dentist record'} on this login.`,
      );
    }
  }

  return allow();
}

/**
 * The seats this login may sit in, the first one first.
 *
 * An unsound second seat is simply not offered, so a bad record is a login
 * with one seat rather than a login that behaves unpredictably.
 */
export function seatsFor(user) {
  if (!user?.role) return [];
  const sound = secondSeatIsSound(user);
  return sound.ok && user.second_seat ? [user.role, user.second_seat] : [user.role];
}

/**
 * Which role is acting on this request.
 *
 * `asked` is what the front end says the person has switched to. Nothing
 * asked means the first seat. A role that is not one of their seats is
 * refused rather than quietly falling back to the first: a person who thinks
 * they are sitting in the dentist seat and is in fact acting as the partner
 * would be a trail that lies about who did something.
 */
export function seatFor(user, asked = null) {
  const seats = seatsFor(user);
  if (!seats.length) return deny(CODES.NO_ACCESS, 'Not signed in.');
  // Shaped by hand rather than through allow(), which carries a note and
  // not fields: a caller reading `r.role` off a note would get undefined and
  // fall back to nothing, which in this file means the wrong seat.
  if (!asked || asked === seats[0]) return { ok: true, role: seats[0], second: false };
  if (seats.includes(asked)) return { ok: true, role: asked, second: true };
  return deny(
    CODES.NO_ACCESS,
    `This login has no ${byKey[asked]?.name ?? asked} seat.`,
  );
}
