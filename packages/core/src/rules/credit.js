// Aligner credit.
//
// A channel partner does not buy cases, it buys aligners. It pays for a block
// of them at a rate it negotiated — the rate differs per deal and nothing in
// here assumes one — and the block is credited to its account. Every set
// released for production spends from that block, and when the block is gone
// nothing more is made until it buys another.
//
// Two things follow from that, and they are the whole of this file.
//
// First, a balance is never stored. It is the sum of the rows, counted when
// somebody asks. A stored balance is a second copy of a figure that already
// exists, and a second copy drifts: a debit written where the balance update
// failed, a correction applied twice, a restore from a backup taken between
// the two writes. The rows are the evidence and the balance is a reading of
// them.
//
// Second, a row is never edited and never deleted. A mistake is corrected by
// another row, with a reason, so what was thought to be true on the day is
// still legible afterwards. That is why this collection has no lifecycle:
// there is no state for a ledger row to be in.
//
// Note what is deliberately *not* here. This has nothing to do with the
// partner's rupee credit limit (`credit_limit_paise`), which is how much
// unpaid invoice the business will carry. Decided 05-12-2026: no credit of
// that kind is extended to any distributor, however large. Aligner credit is
// the opposite arrangement — money in first, goods drawn down after — and
// the two must not be confused in a screen or a conversation.

import { deny, allow, CODES } from './result.js';

// The four kinds a row can be, and what each does to the balance. The sign
// belongs to the kind and not to the number, because a stored sign and a
// stored kind can disagree with each other and then nobody knows which to
// believe. Every row carries a positive count.
export const CREDIT_KINDS = {
  // Bought and paid for. The ordinary way aligners arrive.
  purchased: +1,
  // Put back by us: a correction upward, a goodwill credit, a release that
  // was reversed. A reason is required, because this is us giving something
  // away and the next person to look will want to know why.
  credited: +1,
  // Spent on sets released for production.
  consumed: -1,
  // Taken away: a correction downward, a block written off. A reason is
  // required for the same reason as above, from the other direction.
  written_off: -1,
};

export const ADDS = Object.keys(CREDIT_KINDS).filter((k) => CREDIT_KINDS[k] > 0);
export const REMOVES = Object.keys(CREDIT_KINDS).filter((k) => CREDIT_KINDS[k] < 0);

// A correction is somebody saying the ledger is wrong, which is exactly the
// kind of entry that needs a sentence beside it.
export const NEEDS_REASON = ['credited', 'written_off'];

/**
 * How many aligners a release spends.
 *
 * An aligner is one tray for one arch. A set is what the patient wears at one
 * stage, which is two trays where both arches are being treated and one where
 * only one is. So the count follows the arch and not the word "set" — a
 * single-arch case that was charged for two trays a stage would be billed
 * double, and nobody would notice until the partner's own arithmetic
 * disagreed with ours.
 *
 * @param {{arch: string, set_from: number, set_to: number}} release
 * @returns {number} aligners, or 0 where the range makes no sense
 */
export function alignersFor({ arch, set_from, set_to } = {}) {
  if (!Number.isInteger(set_from) || !Number.isInteger(set_to)) return 0;
  if (set_from < 1 || set_to < set_from) return 0;
  const sets = set_to - set_from + 1;
  const trays = arch === 'both' ? 2 : 1;
  return arch === 'upper' || arch === 'lower' || arch === 'both' ? sets * trays : 0;
}

/**
 * The balance, counted from the rows.
 *
 * Rows of an unknown kind are ignored rather than guessed at: a kind this
 * version does not understand is a row written by a newer one, and treating
 * it as a debit or a credit on a hunch is worse than leaving it out of the
 * reading and saying so.
 *
 * @param {Array<{kind: string, aligners: number}>} rows
 * @returns {{balance: number, added: number, removed: number, unknown: number}}
 */
export function balanceOf(rows = []) {
  let added = 0;
  let removed = 0;
  let unknown = 0;

  for (const row of rows) {
    const sign = CREDIT_KINDS[row?.kind];
    const n = Number(row?.aligners);
    if (!sign || !Number.isFinite(n) || n <= 0) { unknown += 1; continue; }
    if (sign > 0) added += n; else removed += n;
  }

  return { balance: added - removed, added, removed, unknown };
}

/**
 * Is there enough in the block for this release?
 *
 * A guard rather than a branch in a route, so the refusal reads the same
 * wherever it is checked and the screen can disable the control with the
 * shortfall written beside it.
 */
export function creditCovers(wanted, rows = []) {
  const { balance } = balanceOf(rows);
  if (!Number.isInteger(wanted) || wanted <= 0) {
    return deny(CODES.GUARD, 'Say how many sets are being released.');
  }
  if (balance < wanted) {
    const short = wanted - balance;
    return deny(
      CODES.GUARD,
      `This account has ${balance} aligner${balance === 1 ? '' : 's'} left and this release needs `
      + `${wanted}. It is short by ${short}. Buy a block before releasing these sets.`,
    );
  }
  return allow();
}

/**
 * Does this release sit inside what the dentist actually approved?
 *
 * The plan carries a count per arch. Releasing set 41 of a 40-set plan is
 * either a typo or somebody producing trays no clinician ever sealed, and the
 * two are indistinguishable from here, so both are refused.
 */
export function releaseFitsPlan(plan, { arch, set_from, set_to } = {}) {
  if (!plan) return deny(CODES.GUARD, 'There is no approved plan on this case.');

  const upper = plan.upper_count;
  const lower = plan.lower_count;

  const need = (name, count) => {
    if (!Number.isInteger(count) || count < 1) {
      return deny(CODES.GUARD, `This plan has no ${name} set count, so nothing can be released against it.`);
    }
    if (set_to > count) {
      return deny(
        CODES.GUARD,
        `This plan has ${count} ${name} set${count === 1 ? '' : 's'}; set ${set_to} does not exist.`,
      );
    }
    return allow();
  };

  if (arch === 'upper') return need('upper', upper);
  if (arch === 'lower') return need('lower', lower);
  if (arch === 'both') {
    const u = need('upper', upper);
    if (!u.ok) return u;
    return need('lower', lower);
  }
  return deny(CODES.GUARD, 'Say which arch is being released: upper, lower or both.');
}

/**
 * Has any of this already been released?
 *
 * A partner ordering twenty sets, being interrupted, and ordering the same
 * twenty again is an ordinary afternoon. Charging the block twice for them is
 * not, so an overlapping range is refused and the row that overlaps is named.
 *
 * "Both" overlaps either arch, which is why this compares arches rather than
 * matching them: a case released as both and then again as upper is the same
 * tray twice.
 */
export function alreadyReleased(rows = [], { arch, set_from, set_to } = {}) {
  const touches = (a, b) => a === b || a === 'both' || b === 'both';

  for (const row of rows) {
    if (row?.kind !== 'consumed') continue;
    if (!touches(row.arch, arch)) continue;
    if (!Number.isInteger(row.set_from) || !Number.isInteger(row.set_to)) continue;
    if (set_from <= row.set_to && row.set_from <= set_to) {
      const what = row.set_from === row.set_to
        ? `set ${row.set_from}`
        : `sets ${row.set_from} to ${row.set_to}`;
      return deny(
        CODES.GUARD,
        `${what} (${row.arch}) ${row.ref ? `was released on ${row.ref}` : 'has already been released'}. `
        + 'Release only the sets that have not gone yet.',
      );
    }
  }
  return allow();
}

/**
 * Everything a release has to satisfy, in one call, in the order a person
 * would check them: does the range make sense, does the plan have those sets,
 * have they gone already, and is there enough in the block.
 *
 * The route calls this and writes the row; it does not re-decide any of it.
 */
export function mayRelease({ plan, rows = [], release }) {
  const aligners = alignersFor(release);
  if (aligners <= 0) {
    return deny(CODES.GUARD, 'Say which arch and which sets are being released.');
  }

  for (const check of [
    () => releaseFitsPlan(plan, release),
    () => alreadyReleased(rows, release),
    () => creditCovers(aligners, rows),
  ]) {
    const r = check();
    if (!r.ok) return r;
  }

  return { ...allow(), aligners };
}
