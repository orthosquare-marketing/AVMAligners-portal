// Who pays the courier.
//
// Gaurav, 06-12-2026, asked who bears the freight and answered "V V" — us.
// Then: "But that has to have some minimum value, like 5000 rupees." And
// below that, the partner pays — "Actual courier cost", not a flat charge.
//
// So two rules and one threshold:
//
//   consignment worth ₹5,000 or more  →  we bear it, parcel goes prepaid
//   below ₹5,000                      →  the partner pays what the courier
//                                        actually charged
//
// The second half is the awkward one, and it is awkward in the real world
// rather than only here: what the courier actually charged is not known when
// the box is handed over. It arrives later, on the courier's own bill. So
// this rule says who bears the cost and refuses to name a figure it does not
// have. A freight charge invented at dispatch would be a number on a
// partner's bill that nothing can explain.

import { SETTINGS } from '../constants.js';
import { allow, deny, CODES } from './result.js';

/** Who bears the freight on a consignment of this value, and on what terms. */
export function freightFor(valuePaise) {
  const threshold = SETTINGS.freight_borne_by_us_above_paise;

  // No threshold decided means no rule to apply, and guessing one would be
  // deciding a commercial question in a function.
  if (threshold === null || threshold === undefined) {
    return {
      ok: false, code: CODES.UNDECIDED,
      reason: 'Nobody has set the order value above which we bear the freight.',
    };
  }

  // A consignment whose value nobody worked out cannot be sorted into either
  // half. Fails towards asking rather than towards charging.
  if (typeof valuePaise !== 'number' || !Number.isFinite(valuePaise) || valuePaise < 0) {
    return {
      ok: false, code: CODES.GUARD,
      reason: 'This consignment has no value on it, so who bears the freight cannot be decided.',
    };
  }

  if (valuePaise >= threshold) {
    return { ok: true, borne_by: 'us', prepaid: true, charge_paise: 0 };
  }
  return { ok: true, borne_by: 'partner', prepaid: true, charge_paise: null };
}

/**
 * The freight line for a consignment the partner bears, once the courier's
 * charge is known.
 *
 * `charge_paise` is what the courier billed us. Null until their bill
 * arrives, and this refuses rather than estimating: "actual courier cost"
 * means the actual cost, and an estimate on an invoice is a figure the
 * partner cannot check and we cannot defend.
 */
export function freightLine({ valuePaise, charge_paise: charge, consignmentRef }) {
  const who = freightFor(valuePaise);
  if (!who.ok) return who;

  if (who.borne_by === 'us') return allow('We bear the freight on this one.');

  if (charge === null || charge === undefined) {
    return deny(
      CODES.GUARD,
      'The courier has not billed this consignment yet, so the freight cannot be charged on.',
    );
  }
  if (!Number.isInteger(charge) || charge <= 0) {
    return deny(CODES.GUARD, 'A freight charge is a whole number of paise above nothing.');
  }

  return {
    ok: true,
    line: {
      product: 'freight',
      description: `Courier charge, consignment ${consignmentRef}`,
      quantity: 1,
      rate_paise: charge,
      amount_paise: charge,
      // Off no price list: it is what the courier charged, not a rate we set.
      // lineIsSound() is what holds that distinction.
      price_list_id: null,
    },
  };
}
