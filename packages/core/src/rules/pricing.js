// What an aligner costs.
//
// Scoped 06-12-2026, on Gaurav's correction. The unit we sell is **one
// aligner**, which is one tray for one arch. Two of them make a set, because
// a set is what the patient wears at one stage and most cases treat both
// arches. A case is mild, moderate or complicated and needs however many
// sets it needs — so the number of aligners a case takes varies, and that is
// the partner's business rather than a thing we price.
//
// We do not sell cases. A channel partner buys aligners by the hundred,
// sometimes one, pays for them up front, and draws the block down case by
// case. `rules/credit.js` has said exactly this since it was written; the
// price lists did not. They carried `aligner` at ₹18,500, which is a whole
// case wearing the name of a unit, so a partner ordering a hundred would
// have been billed ₹18.5 lakh instead of ₹70,000 — and a case drawing on a
// block it had already paid for would have been billed for it a second
// time. This file and the block sale are the two halves of that correction.
//
// ₹700 is the list price of one aligner, before GST. It falls by quantity,
// and a deal can be struck below the table — which is why both a slab and a
// negotiated rate exist here, and why the negotiated one has to be
// explained.

import { deny, allow, CODES } from './result.js';
import { BOX_LEVELS, SETTINGS, taxRateFor, taxCodeFor } from '../constants.js';
import { bestOffer } from './offers.js';

/** Paise as whole rupees, for a sentence somebody reads on a screen. */
const rupees = (paise) => `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;

/** The product every price list must carry. One aligner, one arch. */
export const ALIGNER = 'aligner';

/**
 * What the list says one aligner costs, before quantity and before GST.
 *
 * Here as the number to build a price list from, not as a fallback: a list
 * with no rate for a product is a refusal, never a guess at ₹700. Quoting a
 * price nobody approved is worse than saying there is no price.
 */
export const LIST_RATE_PAISE = 70000;

/**
 * Is this rate's slab table sound?
 *
 * Three things, and the third is the one worth having. A slab breaks at a
 * quantity of two or more, because the rate on the rate itself is the price
 * of one. The breaks ascend, so there is never a quantity two slabs claim.
 * And the rate must not rise as the quantity does.
 *
 * That last is a typo guard with money behind it: a table reading 100 → ₹675
 * and 500 → ₹695 would silently charge the largest orders the most, and the
 * partner who noticed would be the one who had been overcharged. There is no
 * discount structure in which buying more costs more per unit, so it is
 * refused rather than honoured.
 */
export function slabsAreSound(rate) {
  const slabs = rate?.slabs ?? [];
  if (!Array.isArray(slabs)) return deny(CODES.GUARD, 'Slabs must be a list.');

  let previousFrom = 1;
  let previousRate = rate?.rate_paise;

  if (!Number.isInteger(previousRate) || previousRate < 0) {
    return deny(CODES.GUARD, `${rate?.product ?? 'This product'} has no rate for a single unit.`);
  }

  for (const slab of slabs) {
    if (!Number.isInteger(slab?.from) || slab.from < 2) {
      return deny(CODES.GUARD, 'A slab starts at a quantity of two or more.');
    }
    if (slab.from <= previousFrom) {
      return deny(CODES.GUARD, `Slabs must ascend: ${slab.from} comes after ${previousFrom}.`);
    }
    if (!Number.isInteger(slab?.rate_paise) || slab.rate_paise < 0) {
      return deny(CODES.GUARD, `The slab from ${slab.from} has no rate.`);
    }
    if (slab.rate_paise > previousRate) {
      return deny(
        CODES.GUARD,
        `The slab from ${slab.from} costs more per aligner than the one below it. `
        + 'Buying more cannot cost more.',
      );
    }
    previousFrom = slab.from;
    previousRate = slab.rate_paise;
  }

  return allow();
}

/**
 * The rate for this quantity, off this list.
 *
 * The highest break at or below the quantity wins, which is what a person
 * means by "100 and above". Ninety-nine aligners are priced at the single
 * rate and a hundred at the hundred rate; nothing is interpolated, because a
 * price a partner cannot work out for themselves from the list they were
 * sent is a price they will dispute.
 *
 * Returns the rate and the break it came from, so the invoice line can say
 * which slab was applied rather than only what was charged.
 */
export function rateFor(priceList, product, quantity) {
  if (!Number.isInteger(quantity) || quantity < 1) {
    return deny(CODES.GUARD, 'Say how many aligners.');
  }

  const rate = (priceList?.rates ?? []).find((x) => x?.product === product);
  if (!rate) {
    return deny(
      CODES.GUARD,
      `${product} is not on price list ${priceList?.name ?? 'this list'}.`,
    );
  }

  const sound = slabsAreSound(rate);
  if (!sound.ok) return sound;

  let chosen = { rate_paise: rate.rate_paise, from: 1 };
  for (const slab of rate.slabs ?? []) {
    if (quantity >= slab.from) chosen = { rate_paise: slab.rate_paise, from: slab.from };
  }

  return { ...allow(), rate_paise: chosen.rate_paise, from: chosen.from };
}

/**
 * What a block of aligners costs, and on what authority.
 *
 * Both roads, because Gaurav asked for both: the slab is the default and a
 * negotiated rate overrides it. The override carries two conditions.
 *
 * It needs a reason, because a rate off the table is a decision somebody
 * made and the next person to read the invoice will want to know who and
 * why. And it cannot go *above* the slab: a rate worse than the list the
 * partner was sent is not a negotiation, it is an error or something worse,
 * and either way it should not be possible to raise quietly from a form.
 *
 * GST is applied to the discounted figure, never to the list figure — the
 * tax follows the money that changes hands.
 */
export function priceBlock({
  priceList, product = ALIGNER, quantity, negotiated_paise = null, reason = null, tax_rate = null,
  offers = [], partnerId = null, customerType = null, boxLevel = null, on = null,
  approval = null,
} = {}) {
  const found = rateFor(priceList, product, quantity);
  if (!found.ok) return found;

  // The rate the product's own HSN or SAC heading carries, unless the caller
  // names one. It used to be a bare `tax_rate = 18` in the signature above,
  // which billed a scanner and an aligner at the same rate and carried no
  // code at all — and an invoice line must name its code whether or not
  // e-invoicing is on. Every rate behind this is still unconfirmed by the
  // CA: see TAX_CODES.
  const rate_pct = tax_rate ?? taxRateFor(product);
  const tax_code = taxCodeFor(product);

  let rate = found.rate_paise;
  let source = found.from > 1 ? 'slab' : 'list';
  let offer = null;

  // A running offer, applied without anybody asking for it — Gaurav,
  // 06-12-2026: "then that discount can be automatically added". The best
  // one for the partner, and only one; see rules/offers.js for why two are
  // never added together.
  const best = bestOffer(offers, {
    partnerId, customerType, boxLevel, product, quantity, on, ratePaise: rate,
  });
  // A bundle prices the whole block, so the block's price is the authority
  // and the per-unit rate is derived from it for the line to read by. The
  // other way round — multiplying a rounded rate back up — bills a rupee or
  // two away from the price on the poster, which is the one number the
  // partner will check.
  let bundlePaise = null;
  if (best) {
    rate = best.rate_paise;
    source = 'offer';
    offer = {
      ref: best.offer.ref ?? null,
      name: best.offer.name ?? null,
      off_paise: best.off_paise,
      gift_item: best.offer.gift_item ?? null,
    };
    if (best.offer.kind === 'bundle') bundlePaise = best.offer.bundle_paise;
  }

  if (negotiated_paise !== null && negotiated_paise !== undefined) {
    if (!Number.isInteger(negotiated_paise) || negotiated_paise < 0) {
      return deny(CODES.GUARD, 'A negotiated rate must be a whole number of paise.');
    }
    if (negotiated_paise > found.rate_paise) {
      return deny(
        CODES.GUARD,
        `This quantity is priced at ${found.rate_paise / 100} a unit on the list. `
        + 'A negotiated rate cannot be higher than that.',
      );
    }
    // A negotiated rate the offer already beats is not applied, and the
    // partner keeps the better one. Taking the negotiated rate here because
    // somebody typed it would mean a partner paying *more* than the offer
    // everybody else got, which is the one outcome nobody intended.
    //
    // Below the offer, the two now stand together. Until 07-12-2026 the
    // better one won and the line stopped naming the offer at all; Gaurav,
    // asked directly: "sometimes we negotiate the offer with discount, that
    // is a common practice which we have." So the offer is the base, the
    // negotiated rate comes off that base, and the line says both — which is
    // also what makes the 7% limit mean what it says, since it is measured
    // against the rate the offer had already made.
    if (offer && negotiated_paise > rate) {
      return {
        ...allow(),
        rate_paise: rate,
        list_rate_paise: found.rate_paise,
        slab_from: found.from,
        source: 'offer',
        offer,
        quantity,
        gross_paise: rate * quantity,
        tax_paise: Math.round(rate * quantity * (rate_pct / 100)),
        total_paise: rate * quantity + Math.round(rate * quantity * (rate_pct / 100)),
        tax_rate: rate_pct,
        tax_code,
        note: `The running offer ${offer.name} is better than the rate agreed, so it was applied.`,
      };
    }
    if (!reason || String(reason).trim().length < 5) {
      return deny(
        CODES.GUARD,
        'A rate off the price list needs a reason, so the invoice can be explained later.',
      );
    }

    // How deep the concession is allowed to go without Management.
    //
    // Gaurav, 07-12-2026, from the case of a partner ordering three or four
    // hundred aligners at once and asking for a special rate: "Namrata can
    // give up to 7%." Past that she asks Management, and until they answer
    // it cannot be billed.
    //
    // Measured against the rate this quantity would otherwise be charged —
    // the slab it has already earned, or a running offer where one beats it
    // — and not against the headline list price. A four-hundred order is on
    // a better slab already, so seven per cent of the headline would quietly
    // be a far larger concession than the one she was given.
    const against = offer ? rate : found.rate_paise;
    const floor = Math.ceil(against * (1 - SETTINGS.discount_limit_sales_head));
    if (negotiated_paise < floor) {
      const covered = approval
        && approval.state === 'approved'
        && Number(approval.rate_paise) <= negotiated_paise
        && Number(approval.quantity) >= quantity;
      if (!covered) {
        const pct = Math.round(SETTINGS.discount_limit_sales_head * 100);
        return deny(
          CODES.GUARD,
          `${rupees(negotiated_paise)} a unit is more than ${pct}% off the `
          + `${rupees(against)} this quantity is priced at. A discount this deep is `
          + "Management's to approve, and the approval has to be in hand before it is billed.",
        );
      }
    }

    rate = negotiated_paise;
    source = offer ? 'offer_negotiated' : 'negotiated';
    // A bundle whose price has then been negotiated down is no longer the
    // bundle's price: the rate agreed is the authority from here.
    bundlePaise = null;
  }

  const gross = bundlePaise ?? rate * quantity;
  const tax = Math.round(gross * (rate_pct / 100));

  return {
    ...allow(),
    rate_paise: rate,
    list_rate_paise: found.rate_paise,
    slab_from: found.from,
    source,
    offer,
    quantity,
    gross_paise: gross,
    tax_paise: tax,
    total_paise: gross + tax,
    tax_rate: rate_pct,
    tax_code,
  };
}

/**
 * Is this invoice line one that may be written?
 *
 * One rule, and it is about evidence. Until 06-12-2026 the register itself
 * required a price list on every line, which was right for everything it
 * then held: every line was an aligner, and an aligner's rate has to be
 * explainable months later by pointing at the list that was live on the day.
 *
 * Then the branding charges arrived — a fixed template fee and a fixed
 * per-box charge, both settings and neither on any list — and the choice was
 * to invent a price list for them or to let the requirement go. Letting it
 * go everywhere would have quietly allowed an aligner billed at a rate
 * nothing explains, which is the dispute this portal exists to be able to
 * settle. So the requirement moved here, where it can say *which* lines it
 * applies to.
 *
 * A line priced off a list must name it. A line that is a fixed charge must
 * not, because naming one would be naming a document that does not carry the
 * figure.
 */
export function lineIsSound(line) {
  const named = Boolean(line?.price_list_id);

  if (line?.product === ALIGNER) {
    return named
      ? allow()
      : deny(CODES.GUARD, 'An aligner is billed off a price list, and the line has to name it.');
  }

  return named
    ? deny(CODES.GUARD, `${line?.product ?? 'This charge'} is a fixed figure, not a price-list rate.`)
    : allow();
}

/**
 * Is this price list one that may be written?
 *
 * Added 06-12-2026 with the OEM premium. An OEM list prices one box way, so
 * it has to name which; a distributor list must not name one, because our box
 * carries our brand and there is nothing to choose. A list that names the
 * wrong thing, or nothing, is a list the till will not find — and a sale
 * refused with "there is no live price list" sends somebody hunting through
 * the wrong half of the system.
 *
 * That exact failure happened an hour earlier on 06-12-2026, when the live
 * lists still said `channel_partner` and the till looked for `distributor`:
 * nothing matched, nothing could be sold to anybody, and nothing complained
 * at write time because nothing was checking. This is the check.
 */
export function listIsSound(list) {
  if (!list?.customer_type) {
    return deny(CODES.GUARD, 'A price list has to say who it prices for.');
  }
  if (list.customer_type === 'oem') {
    if (!list.box_level) {
      return deny(
        CODES.GUARD,
        'An OEM price list has to say which box way it prices: plain, printed or custom.',
      );
    }
    if (!BOX_LEVELS.includes(list.box_level)) {
      return deny(CODES.GUARD, `There is no box way called ${list.box_level}.`);
    }
    return allow();
  }
  if (list.box_level) {
    return deny(
      CODES.GUARD,
      'A distributor list prices our own box, so it does not name a box way.',
    );
  }
  return allow();
}
