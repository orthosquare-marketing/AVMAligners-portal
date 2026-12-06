// What a partner pays us for carrying their brand.
//
// Scoped 06-12-2026, from Gaurav: "They have one fixed price they have to opt
// for — this for template work — and there will be a per box extra charge,
// aligner box, that they have to pay." ₹5,000 once, ₹100 a box.
//
// The numbers live in `BRANDING_CHARGES` in the spine. This file answers the
// two questions the routes actually ask: *is the setup fee due on this
// account*, and *what does this box cost in branding*. Both go through
// `boxBranding`, which is the one place that answers whose name goes on a
// box — so a charge can never be raised for a brand that was not printed.
//
// That matters more than it looks. The charge and the printing are the same
// fact seen from two sides: if they were worked out separately, the day they
// disagreed a partner would be billed ₹100 for a plain box, or sent a
// printed one for nothing. Reading both off `boxBranding` makes that
// disagreement impossible rather than unlikely.

import { BRANDING_CHARGES, BRANDING_PRODUCTS } from '../constants.js';
import { boxBranding, boxLevelOf, isWhiteLabel } from './engagements.js';

/** The charges on this account's box way, zeros where there are none. */
export function chargesFor(partner) {
  const level = boxLevelOf(partner);
  return BRANDING_CHARGES[level] ?? { setup_paise: 0, per_box_paise: 0 };
}

/**
 * Does this account owe the one-time template fee?
 *
 * Three things have to be true, and the third is the one that keeps it one
 * fee. The account sells under its own brand; its box way carries a setup
 * charge; and nobody has billed it before.
 *
 * `billedAlready` is passed in rather than looked up here, because this file
 * does not read a database — the route counts the lines it can see under its
 * own scope and hands the answer over. A partner redrawing their artwork
 * gets a second kit version and no second fee: Gaurav said one fixed price.
 */
export function setupFeeDue(partner, billedAlready = false) {
  if (billedAlready) return false;
  if (!isWhiteLabel(partner)) return false;
  return chargesFor(partner).setup_paise > 0;
}

/**
 * What this box costs in branding, in paise.
 *
 * Takes the chair, because an account can trade both ways and the chair is
 * what decides the brand on the box. Takes the packaging type, because
 * branding is a property of the standard box alone — a pouch and a starter
 * kit go out plain for everybody, so neither is charged for.
 *
 * Zero, never null: a box that carries nothing of theirs costs them nothing,
 * which is an answer and not a gap. The one case that is a gap — an account
 * that trades both ways with a chair that does not say which — comes back
 * from `boxBranding` as null, and that is treated as nothing printed and so
 * nothing charged. Production refuses such a box before it is ever packed,
 * so the charge is not the guard here and must not pretend to be one.
 */
export function perBoxCharge(partner, dentist, packagingType = 'standard') {
  const branding = boxBranding(partner, dentist, packagingType);
  if (!branding || branding === 'ours' || branding === 'plain') return 0;
  return BRANDING_CHARGES[branding]?.per_box_paise ?? 0;
}

/**
 * The branding charge on a box, as a line somebody can read on a bill.
 *
 * Null where there is nothing to charge, so a caller writes a line or does
 * not — rather than writing a line for zero, which is a bill that invites a
 * telephone call to ask what it is for.
 */
export function perBoxLine(partner, dentist, packagingType = 'standard') {
  const amount = perBoxCharge(partner, dentist, packagingType);
  if (!amount) return null;

  const branding = boxBranding(partner, dentist, packagingType);
  return {
    product: BRANDING_PRODUCTS.per_box,
    description: `Custom-branded box${branding === 'custom' ? '' : ` (${branding})`}`,
    quantity: 1,
    rate_paise: amount,
    amount_paise: amount,
  };
}

/** The setup fee as the same kind of line. Null where none is due. */
export function setupLine(partner, billedAlready = false) {
  if (!setupFeeDue(partner, billedAlready)) return null;
  const amount = chargesFor(partner).setup_paise;
  return {
    product: BRANDING_PRODUCTS.setup,
    description: 'Brand template set-up, one time',
    quantity: 1,
    rate_paise: amount,
    amount_paise: amount,
  };
}
