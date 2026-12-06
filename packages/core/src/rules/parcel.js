// Whether a box can actually be sent, and to where.
//
// Added 06-12-2026, scoping Shiprocket, and useful before any courier is
// connected: these are the things a parcel needs to exist in the physical
// world, and the portal could not supply any of them.
//
// Gaurav's decision of 06-12-2026 is that **the treating dentist receives
// the parcel**. The channel partner keeps the account, the roster and the
// money; the box goes to the chair where the patient sits. So the delivery
// address is the dentist's clinic, and this is what reads it.
//
// Pure, like every other rule here. No courier, no network, no clock.

import { PACKAGING, STATES } from '../constants.js';
import { allow, deny, CODES } from './result.js';

/**
 * The address a parcel would be sent to.
 *
 * Returns what is there and what is missing, rather than throwing: a
 * half-filled dentist record is an ordinary state of affairs on the day
 * somebody is created, and the screen should say which line is blank rather
 * than refuse to draw.
 */
export function deliveryAddress(dentist) {
  if (!dentist) return { ok: false, missing: ['dentist'], to: null };

  const to = {
    name: dentist.name ?? null,
    clinic: dentist.clinic ?? null,
    address: dentist.clinic_address ?? null,
    city: dentist.city ?? null,
    state: dentist.clinic_state ?? null,
    pin_code: dentist.pin_code ?? null,
    mobile: dentist.mobile ?? null,
    email: dentist.email ?? null,
    country: 'India',
  };

  // What a courier will not book without. The clinic's *name* is not on
  // this list — a parcel finds a door by its address, and plenty of
  // practices have no name worth printing.
  const needed = ['name', 'address', 'city', 'state', 'pin_code', 'mobile'];
  const missing = needed.filter((k) => !to[k]);

  // Six digits, held as a string so that 110001 never loses its leading
  // zero or becomes 110001.0. Checked here because a pin code that is four
  // characters long is not a typo a courier will forgive.
  if (to.pin_code && !/^[1-9][0-9]{5}$/.test(String(to.pin_code))) {
    missing.push('pin_code');
  }
  if (to.state && !STATES.includes(to.state)) missing.push('state');

  return { ok: missing.length === 0, missing: [...new Set(missing)], to };
}

/** The outside size of a box of this type, or null if nobody has measured it. */
export function parcelSize(packagingType) {
  return PACKAGING[packagingType]?.cm ?? null;
}

/**
 * May this box be handed to a courier?
 *
 * Three things have to be true: the box is packed, somebody has measured
 * the kind of box it is, and the dentist it is going to has an address a
 * courier can run on.
 *
 * It refuses by naming the one thing missing. A dispatch clerk holding a
 * sealed box needs to know whether to chase the factory for a measurement
 * or the dentist for a pin code, and "could not book" tells them neither.
 */
export function mayShip({ box, dentist } = {}) {
  if (!box) return deny(CODES.GUARD, 'There is no box to send.');

  const size = parcelSize(box.packaging_type);
  if (!size) {
    const name = PACKAGING[box.packaging_type]?.name ?? box.packaging_type;
    // UNDECIDED rather than GUARD: this is not a condition somebody failed
    // to meet, it is a number nobody has supplied yet — the same shape as
    // the signing fee. The route says which, and invents neither.
    return deny(
      CODES.UNDECIDED,
      `Nobody has measured the ${String(name).toLowerCase()} yet, and a courier `
      + 'cannot book a parcel without its length, breadth and height. '
      + 'The factory supplies the three numbers once, and every box of this kind uses them.',
    );
  }

  if (!box.weight_grams) {
    return deny(CODES.GUARD, 'This box has not been weighed.');
  }

  const where = deliveryAddress(dentist);
  if (!where.ok) {
    // Named one by one, in the words the form uses, because the person
    // reading this has to go and fill those boxes in.
    const words = {
      name: 'a name', address: 'a clinic address', city: 'a city',
      state: 'a state', pin_code: 'a six-digit pin code', mobile: 'a mobile number',
      dentist: 'a dentist',
    };
    const list = where.missing.map((m) => words[m] ?? m);
    const last = list.pop();
    return deny(
      CODES.GUARD,
      `The aligners go to the treating dentist's clinic, and this one has no `
      + `${list.length ? `${list.join(', ')} and ${last}` : last}.`,
    );
  }

  // The house shape is { ok, note }. What a courier would be told goes in
  // the note, so the caller books from the rule's answer rather than
  // assembling the address a second time from the same two records.
  return allow({
    to: where.to,
    parcel: { ...size, weight_grams: box.weight_grams },
  });
}
