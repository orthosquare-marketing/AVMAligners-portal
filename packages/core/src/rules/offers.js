// Offers: a discount the portal applies by itself.
//
// Gaurav, 06-12-2026. Asked about quantity discounts he turned the question
// around: "Suppose there are clear offers going on, on our portal... then
// that discount can be automatically added." And on who sets them up:
// "running offers can be configured by marketing team."
//
// Then, separately, on fixed bulk tiers: "bulk order deserves some additional
// discount but that should be negotiated directly by program manager." So
// there are deliberately **no standing quantity tiers** here. An offer runs
// for a period and anybody it covers gets it without asking; a bulk discount
// is a conversation between the program head and one partner, and that is a
// negotiated rate on the sale (see priceBlock).
//
// The two can meet on one sale. Where they do, the better one for the partner
// wins and the invoice says which — never both, because stacking two
// discounts nobody stacked deliberately is how a margin disappears quietly.

import { BOX_LEVELS, ENGAGEMENT_KINDS } from '../constants.js';
import { allow, deny, CODES } from './result.js';

/** How an offer takes money off. */
export const OFFER_KINDS = ['percent', 'per_unit'];

/**
 * Is this offer one that may be published?
 *
 * Checked before it goes live rather than when it is applied: an offer that
 * cannot be applied is one that silently does nothing, and nobody finds out
 * until a partner asks why they did not get it.
 */
export function offerIsSound(offer) {
  if (!offer) return deny(CODES.GUARD, 'There is no offer here.');

  if (!offer.name || String(offer.name).trim().length < 2) {
    return deny(CODES.GUARD, 'An offer needs a name a partner would recognise.');
  }
  if (!OFFER_KINDS.includes(offer.kind)) {
    return deny(CODES.GUARD, 'An offer takes money off as a percentage or as an amount per unit.');
  }

  const from = offer.runs_from ? new Date(offer.runs_from) : null;
  const to = offer.runs_to ? new Date(offer.runs_to) : null;
  if (!from || Number.isNaN(from.getTime())) {
    return deny(CODES.GUARD, 'An offer needs a date it starts.');
  }
  if (!to || Number.isNaN(to.getTime())) {
    // Deliberately required. An offer with no end runs for ever, and the one
    // thing everybody forgets is to turn a discount off.
    return deny(CODES.GUARD, 'An offer needs a date it ends. An offer with no end is a price change.');
  }
  if (to < from) {
    return deny(CODES.GUARD, 'An offer cannot end before it starts.');
  }

  if (offer.kind === 'percent') {
    const pc = offer.percent;
    if (typeof pc !== 'number' || !Number.isFinite(pc) || pc <= 0 || pc > 50) {
      // Fifty is not a commercial rule, it is a typing guard: a 95% offer is
      // somebody who meant 9.5, and the portal should not publish it.
      return deny(CODES.GUARD, 'A percentage offer is above nothing and not more than 50%.');
    }
  } else {
    const off = offer.off_paise;
    if (!Number.isInteger(off) || off <= 0) {
      return deny(CODES.GUARD, 'An amount-per-unit offer takes off a whole number of paise.');
    }
  }

  if (offer.min_quantity !== null && offer.min_quantity !== undefined) {
    if (!Number.isInteger(offer.min_quantity) || offer.min_quantity < 1) {
      return deny(CODES.GUARD, 'A minimum quantity is a whole number of aligners, or nothing at all.');
    }
  }

  for (const kind of offer.customer_types ?? []) {
    if (!ENGAGEMENT_KINDS.includes(kind)) {
      return deny(CODES.GUARD, `There is no way of trading called ${kind}.`);
    }
  }
  for (const level of offer.box_levels ?? []) {
    if (!BOX_LEVELS.includes(level)) {
      return deny(CODES.GUARD, `There is no box way called ${level}.`);
    }
  }

  return allow();
}

/** Does this offer cover this sale? */
export function offerCovers(offer, { partnerId, customerType, boxLevel, product, quantity, on }) {
  if (offer?.state !== 'live') return false;

  const day = on ? new Date(on) : new Date();
  if (offer.runs_from && day < new Date(offer.runs_from)) return false;
  // Inclusive of the end date: an offer "to the 31st" is on all of the 31st,
  // which is what anybody reading the dates would expect.
  if (offer.runs_to) {
    const end = new Date(offer.runs_to);
    end.setHours(23, 59, 59, 999);
    if (day > end) return false;
  }

  // An empty list means "everybody" on purpose: an offer for the whole book
  // is the ordinary kind, and making somebody list every partner would be a
  // list that goes stale the next time an account is opened.
  if (offer.partner_ids?.length && !offer.partner_ids.includes(String(partnerId))) return false;
  if (offer.customer_types?.length && !offer.customer_types.includes(customerType)) return false;
  if (offer.box_levels?.length && !offer.box_levels.includes(boxLevel)) return false;
  if (offer.products?.length && !offer.products.includes(product)) return false;
  if (offer.min_quantity && quantity < offer.min_quantity) return false;

  return true;
}

/** What one offer takes off a rate, in paise per unit. */
export function offerTakesOff(offer, ratePaise) {
  if (offer.kind === 'percent') {
    // Rounded to the rupee, because a price list quotes whole rupees and a
    // rate of ₹664.37 is a figure nobody can read down a telephone.
    return Math.round((ratePaise * offer.percent) / 100 / 100) * 100;
  }
  return offer.off_paise;
}

/**
 * The best live offer for this sale, and what it makes the rate.
 *
 * Best for the partner, and only one. Two offers that happen to overlap are
 * not an instruction to add them together — nobody decided that — so the
 * better one wins and the other is simply not applied.
 *
 * Never below nothing: an offer bigger than the rate makes the rate zero
 * rather than a credit, because a negative line on an invoice is a refund
 * wearing a sale's clothes.
 */
export function bestOffer(offers, sale) {
  const covering = (offers ?? []).filter((o) => offerCovers(o, sale));
  if (!covering.length) return null;

  let best = null;
  for (const offer of covering) {
    const off = Math.min(offerTakesOff(offer, sale.ratePaise), sale.ratePaise);
    if (!best || off > best.off_paise) {
      best = { offer, off_paise: off, rate_paise: sale.ratePaise - off };
    }
  }
  return best;
}
