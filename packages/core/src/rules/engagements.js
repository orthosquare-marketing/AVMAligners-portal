// How a channel partner trades with us.
//
// Scoped 06-12-2026, correcting what was built that morning. The portal had
// `type: 'distributor' | 'oem'` on the partner — two kinds of account, one
// each. Gaurav's correction: they are not two kinds of partner, they are two
// **ways of trading**, and one firm can hold both. The same account can be
// our distributor, selling AVMSmiles-branded aligners, and an OEM selling
// the same aligners under its own name.
//
// Four rules, all his, and everything in this file is one of them:
//
//   1. At most one engagement of each kind. An account holds one or two.
//   2. An OEM engagement carries exactly one box way — plain, printed or
//      custom. "One option per partner, not more than one."
//   3. Which way a case is made and boxed is decided by the **chair** it
//      came from, not by whoever raised it and not by a field on the case.
//   4. One aligner balance for the account, whichever way the case is. An
//      aligner is an aligner; what differs is the name on the box.
//
// Rule 3 is why `boxBranding` now takes the dentist. Asking the partner was
// unambiguous while an account could only trade one way; the moment it can
// trade both, "is this white label?" has no answer without knowing whose
// chair it is for.

import { ENGAGEMENT_KINDS, BOX_LEVELS, BRANDABLE_PACKAGING } from '../constants.js';
import { deny, allow, CODES } from './result.js';

/** Every engagement on this account, oldest first. */
export const engagementsOf = (partner) => partner?.engagements ?? [];

/** That account's engagement of this kind, or null. */
export const engagementOf = (partner, kind) =>
  engagementsOf(partner).find((e) => e?.kind === kind) ?? null;

export const isDistributor = (partner) => Boolean(engagementOf(partner, 'distributor'));

/**
 * Does this account sell under its own brand at all?
 *
 * Kept under its old name because that is what the rest of the portal asks,
 * but it now answers a narrower question than it used to: *does this account
 * have an OEM engagement*, which is not the same as *is this case white
 * label*. An account that trades both ways answers yes here and still has
 * distributor chairs whose cases carry our brand. Anything deciding what
 * goes on a box must ask `boxBranding` with the chair.
 */
export const isWhiteLabel = (partner) => Boolean(engagementOf(partner, 'oem'));

/** The box way on the OEM engagement, or null where there is none. */
export const boxLevelOf = (partner) => engagementOf(partner, 'oem')?.box_level ?? null;

/**
 * Which way this chair trades.
 *
 * A dentist carries the engagement only where the account holds both and the
 * question is real. Where it holds one, the chair inherits it — so there is
 * no second copy of a fact the account already states, and no chair that can
 * drift out of step with the only way its partner trades.
 *
 * Returns null when the account holds both and the chair says nothing, which
 * is a record somebody has to fix rather than a thing to guess: guessing
 * prints the wrong brand on a box.
 */
export function engagementOfDentist(partner, dentist) {
  const held = engagementsOf(partner);
  if (held.length === 1) return held[0].kind;
  if (!held.length) return null;

  const said = dentist?.engagement ?? null;
  return ENGAGEMENT_KINDS.includes(said) && engagementOf(partner, said) ? said : null;
}

/**
 * How much of the partner's brand goes on this box.
 *
 * Takes the chair as well as the account, for the reason at the top of this
 * file. Also takes the packaging type, because branding is a property of the
 * standard box alone — a pouch and a starter kit go out plain for everybody,
 * whatever the partner's way.
 *
 *   `ours`    — our brand on it. Every distributor box, always.
 *   `plain`   — nothing printed. An OEM on `plain`, and every OEM pouch and
 *               starter kit whatever their box way.
 *   `printed` — the partner's details printed on our white box.
 *   `custom`  — their own artwork, through the full packaging chain.
 *
 * Null where the account trades both ways and the chair does not say which.
 * A caller must refuse rather than pick, which is what `production` and
 * `dispatch` do: a box printed in the wrong brand is unpacked and done again.
 */
export function boxBranding(partner, dentist, packagingType = 'standard') {
  const kind = engagementOfDentist(partner, dentist);
  if (!kind) return null;
  if (kind === 'distributor') return 'ours';
  if (!BRANDABLE_PACKAGING.includes(packagingType)) return 'plain';

  const level = boxLevelOf(partner);
  return BOX_LEVELS.includes(level) ? level : 'plain';
}

/**
 * Does this box need an approved brand kit before it can be made?
 *
 * A plain box carries nothing, so it needs no kit and never did; a printed
 * or custom one does. Null branding — an unresolved chair — is not a no:
 * the caller has to settle which way it is before anything is printed.
 */
export function needsBrandKit(partner, dentist, packagingType = 'standard') {
  const branding = boxBranding(partner, dentist, packagingType);
  return ['printed', 'custom'].includes(branding);
}

/**
 * Is this set of engagements one an account may actually hold?
 *
 * Both of Gaurav's structural rules, in the one place the route and the
 * sample data and the migration all ask. An account with two OEM rows is not
 * a richer account, it is an account nobody can box.
 */
export function engagementsAreSound(engagements) {
  const list = engagements ?? [];
  if (!Array.isArray(list)) return deny(CODES.GUARD, 'Engagements must be a list.');
  if (!list.length) {
    return deny(CODES.GUARD, 'An account trades with us in at least one way.');
  }

  const seen = new Set();
  for (const e of list) {
    if (!ENGAGEMENT_KINDS.includes(e?.kind)) {
      return deny(CODES.GUARD, `${e?.kind ?? 'That'} is not a way of trading with us.`);
    }
    if (seen.has(e.kind)) {
      return deny(
        CODES.GUARD,
        `This account already trades as a ${e.kind}. One of each, never two.`,
      );
    }
    seen.add(e.kind);

    if (e.kind === 'oem') {
      if (!BOX_LEVELS.includes(e.box_level)) {
        return deny(
          CODES.GUARD,
          'An OEM needs a box level: plain, printed or custom.',
        );
      }
    } else if (e.box_level) {
      return deny(
        CODES.GUARD,
        'Only an OEM has a box level. A distributor gets our brand on the box.',
      );
    }
  }

  return allow();
}

/**
 * Is this chair's engagement one its account actually holds?
 *
 * The other half of the same join. A dentist marked `oem` under an account
 * that only distributes is a case that will stop at production asking for a
 * brand kit that was never going to exist.
 */
export function dentistEngagementIsSound(partner, dentist) {
  const held = engagementsOf(partner);
  const said = dentist?.engagement ?? null;

  if (!said) {
    if (held.length > 1) {
      return deny(
        CODES.GUARD,
        'This account trades both ways, so each chair says which way it is supplied.',
      );
    }
    return allow();
  }

  if (!engagementOf(partner, said)) {
    return deny(CODES.GUARD, `This account does not trade as a ${said}.`);
  }
  return allow();
}
