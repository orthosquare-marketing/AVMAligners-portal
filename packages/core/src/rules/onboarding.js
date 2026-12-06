// Onboarding a channel partner: the stages, and who owns which field.
//
// Empanelment is not one form. Decided 05-12-2026, from how it actually
// happens: preliminary details are taken, terms are discussed and settled,
// the papers are drawn up and uploaded, the papers are signed, and only then
// is the account proposed and made live. Days pass between those, different
// people do them, and what was entered at the start keeps being corrected
// all the way through.
//
// Two rules shape everything here.
//
// The stage is counted, never stored. A stored stage is a second copy of
// something the record already says, and the day it disagrees with the
// record somebody is looking at a screen that lies. So `stageOf` reads the
// account and works it out: no field to set, no field to drift, and a
// correction to the account moves the stage by itself.
//
// Almost nothing is frozen. The old rule refused every edit the moment the
// account left `in_onboarding`, which meant a legal name could never be
// corrected, a GSTIN that arrived after registration could never be
// recorded, and a redrawn territory could never be applied. Only two things
// are genuinely permanent: the reference, because it is the name people say
// aloud, and the credit trail, because credit that moves when somebody
// changes desks is credit nobody can be paid on.

import { byKey } from '../constants.js';

/** The stages, in the order they happen. */
export const STAGES = ['preliminary', 'terms', 'papers', 'signing', 'review', 'live'];

/**
 * The brand to put on anything a dentist of this account will see.
 *
 * On a white-label account we are not in the picture: the partner's brand is
 * on the aligners, the box and the paperwork, and our planners do the work
 * without appearing anywhere. That is not a styling preference — every
 * artefact that leaves the portal towards a white-label dentist is a place
 * our name can leak: a PDF footer, an email sender, a file name, a page
 * title, a support address. One leak undoes what the partner is paying for.
 *
 * So there is one place that answers "whose name goes on this", and
 * everything that produces an artefact asks it rather than reaching for the
 * brand in the settings.
 *
 * @param {object} partner
 * @param {object} [kit]   the partner's approved brand kit, where there is one
 * @param {object} settings
 */
export function brandFor(partner, kit, settings) {
  const ours = {
    name: settings?.brand ?? 'AVMSmiles',
    product: settings?.product ?? 'AVMAligners',
    support: null,
    white_label: false,
    kit_version: null,
  };
  if (!isWhiteLabel(partner)) return ours;
  // White label with no approved kit yet: nothing goes out at all rather
  // than going out in our name, which is the leak this exists to stop.
  if (!kit || kit.state !== 'approved') {
    return { ...ours, white_label: true, ready: false };
  }
  return {
    name: kit.brand_name,
    product: kit.brand_name,
    support: kit.support_contact ?? null,
    white_label: true,
    ready: true,
    kit_version: kit.version,
  };
}

/** A signed paper, with the signed PDF behind it. */
const signedPapers = (partner) =>
  (partner?.esigns ?? [])
    .filter((e) => e.state === 'signed' && e.file_id)
    .map((e) => e.paper);

/** A paper currently out for signature. */
const papersOut = (partner) =>
  (partner?.esigns ?? []).filter((e) => e.state === 'sent').map((e) => e.paper);

/**
 * Which stage this account has reached, counted from the account itself.
 *
 * @param {object} partner
 * @returns {string} one of STAGES
 */
export function stageOf(partner) {
  if (!partner) return 'preliminary';
  if (partner.state === 'live') return 'live';
  if (partner.reviewed_by) return 'review';

  const signed = signedPapers(partner);
  const everSent = (partner.esigns ?? []).length > 0;
  if (signed.includes('agreement') && signed.includes('nda')) return 'review';
  if (everSent) return 'signing';

  // Terms are settled when somebody has answered for the money. A credit
  // limit of zero is an answer; null is nobody having looked.
  const termsSet = partner.credit_limit_paise !== null
    && partner.credit_limit_paise !== undefined;
  if (termsSet) return 'papers';
  return 'preliminary';
}

/**
 * What is still outstanding at this stage, in words a person can act on.
 * The screen shows this beside the stage, so nobody has to guess why the
 * next button is disabled.
 */
export function outstanding(partner) {
  const left = [];
  const stage = stageOf(partner);
  if (stage === 'preliminary') {
    left.push('the credit limit and payment terms, from Accounts');
  }
  if (!partner?.gstin) left.push('the GSTIN');
  const signed = signedPapers(partner);
  const out = papersOut(partner);
  for (const paper of ['agreement', 'nda']) {
    if (signed.includes(paper)) continue;
    left.push(out.includes(paper)
      ? `the ${paper}, which is out for signature`
      : `a signed ${paper}`);
  }
  if (!partner?.reviewed_by) left.push('the program head\'s review');
  return left;
}

// --- who owns which field -------------------------------------------------
//
// Two owners, because there are two kinds of field. The desk that won the
// account keeps its details right. The decisions that change what the
// account is — its type, its territory, whether it is white label — belong
// to the person who answers for the sales programme.
//
// Money is a third owner and is not here: the credit limit, the payment
// terms and the price list move through the money area's own route, which
// has required a reason and written before and after since it was built.
// That route is the pattern the rest of this file follows.

export const DESK_FIELDS = ['name', 'city', 'gstin'];

export const PROGRAM_HEAD_FIELDS = [
  'type', 'territory', 'box_level', 'brand_profile', 'supply_type_default',
];

/** Fields nothing may ever change, whatever the role. */
export const FROZEN_FIELDS = [
  'ref',
  // The credit trail. Copied from the lead at empanelment and never
  // recalculated: a credit that moves when somebody changes desks is a
  // credit nobody can be paid on.
  'from_lead_id', 'sourced_by', 'sourced_desk', 'nurtured_by', 'credit_desks',
  // Evidence, not fields.
  'esigns', 'reviewed_by', 'reviewed_at',
  // The money area's own, through its own door.
  'credit_limit_paise', 'payment_terms_days', 'price_list_id',
];

const PROGRAM_HEAD_ROLES = ['sales_program_head', 'admin', 'super_admin'];

/**
 * May this user change these fields on this account?
 *
 * @param {{role: string}} user
 * @param {string[]} fields   the field names actually changing
 * @param {object} partner
 * @param {string} [reason]
 * @returns {{ok: true} | {ok: false, reason: string, code: string}}
 */
export function mayEdit(user, fields, partner, reason) {
  if (!byKey[user?.role]) {
    return { ok: false, reason: 'Unknown role.', code: 'FORBIDDEN' };
  }

  const frozen = fields.filter((f) => FROZEN_FIELDS.includes(f));
  if (frozen.length) {
    return {
      ok: false,
      code: 'FROZEN',
      reason: frozen.includes('ref')
        ? 'An account\'s reference is the name people say aloud. It does not change.'
        : 'Who sourced this account, and what has been signed on it, are evidence. They are not edited.',
    };
  }

  const theirs = fields.filter((f) => PROGRAM_HEAD_FIELDS.includes(f));
  if (theirs.length && !PROGRAM_HEAD_ROLES.includes(user.role)) {
    return {
      ok: false,
      code: 'FORBIDDEN',
      reason: `Only the Sales Program Head changes ${theirs.join(', ')} on an account.`,
    };
  }

  // A correction to a live account is a change to something other people are
  // already working from, so it has to say why. During onboarding the record
  // is still being assembled and a reason on every keystroke is noise.
  const live = partner?.state && partner.state !== 'in_onboarding';
  if ((live || theirs.length) && !(reason && reason.trim().length >= 5)) {
    return {
      ok: false,
      code: 'NEEDS_REASON',
      reason: live
        ? 'This account is live. Say why it is changing.'
        : 'Say why this is changing.',
    };
  }

  return { ok: true };
}

// --- what goes on the box -------------------------------------------------
//
// Settled with Gaurav on 06-12-2026, and it corrected three things the
// portal had wrong.
//
// There are **two** kinds of channel partner, not three: a distributor sells
// under our brand, an OEM sells under theirs. "Channel partner" was in the
// type enum alongside both, which is the umbrella offered as a choice.
//
// White label was **stored twice** — `type: 'oem'` and a separate
// `white_label` boolean, set independently on the create form with nothing
// holding them together, so the portal would believe
// `type: 'distributor', white_label: true`. One fact in two places, and the
// WhatsApp sender rule was reading the copy. It is now read off the type.
//
// And an OEM's box has **three levels**, which the portal had no idea about:
// plain, printed, custom. The amount of process behind each is wildly
// different, so treating them alike meant a partner who only ever wanted a
// plain white box could never be produced for — the gate waits on an
// approved brand kit they were never going to have.

import { BOX_LEVELS, BRANDABLE_PACKAGING } from '../constants.js';

/**
 * Is this an account we stay out of the picture on?
 *
 * One question, one answer, read off the type. Everything that used to ask
 * `partner.white_label` asks this instead.
 */
export const isWhiteLabel = (partner) => partner?.type === 'oem';

/**
 * How much of the partner's brand goes on this particular box.
 *
 * Takes the packaging type as well as the partner, because branding is a
 * property of the standard box alone: a pouch and a starter kit go out plain
 * for everybody. Returns one of:
 *
 * - `ours`    — our brand on it. Every distributor box, always.
 * - `plain`   — nothing printed. An OEM on `plain`, and every OEM pouch and
 *               kit whatever their level.
 * - `printed` — the partner's details printed on our white box.
 * - `custom`  — the partner's own artwork.
 */
export function boxBranding(partner, packagingType = 'standard') {
  if (!isWhiteLabel(partner)) return 'ours';
  if (!BRANDABLE_PACKAGING.includes(packagingType)) return 'plain';

  const level = partner?.box_level;
  return BOX_LEVELS.includes(level) ? level : 'plain';
}

/**
 * Does this box need an approved brand kit before it can be made?
 *
 * The gate production holds. It used to be "white label needs a kit", which
 * under the three levels would block a plain-box partner for ever and hold
 * up every pouch an OEM ever ordered.
 *
 * `plain` needs nothing. `printed` and `custom` both need an approved kit —
 * the kit is just much smaller for `printed`, which `kitNeeds` below says.
 */
export const needsBrandKit = (partner, packagingType = 'standard') =>
  ['printed', 'custom'].includes(boxBranding(partner, packagingType));

/**
 * What an approved kit has to contain at this level, and what it may skip.
 *
 * The packaging trade's chain — dieline, artwork, prepress, digital proof,
 * physical sample, written sign-off — exists because artwork is what gets
 * expensively wrong. A printed box has no artwork: it is our dieline, our
 * white board, and the partner's words set in our type. Putting it through
 * four approval gates would be theatre, and theatre is what makes people
 * route around a process.
 */
export function kitNeeds(level) {
  if (level === 'custom') {
    return {
      fields: ['brand_name', 'support_contact'],
      files: ['logo_file_id', 'dieline_file_id', 'artwork_file_id'],
      stages: ['prepress', 'proof', 'sample'],
    };
  }
  if (level === 'printed') {
    return {
      // What actually gets printed: who they are, how a dentist reaches
      // them, and the lines on the box.
      fields: ['brand_name', 'support_contact', 'text_lines'],
      files: [],
      // Straight to approval. There is no artwork to proof and no sample
      // worth posting.
      stages: [],
    };
  }
  return { fields: [], files: [], stages: [] };
}

/**
 * Is this kit complete enough to be approved at the partner's level?
 *
 * Returns the list of what is missing, empty when it is ready. A list rather
 * than a boolean because the screen has to say which thing, and "incomplete"
 * is the kind of refusal that costs a phone call.
 */
export function kitIncomplete(partner, kit) {
  const level = boxBranding(partner, 'standard');
  if (!needsBrandKit(partner)) return [];

  const needs = kitNeeds(level);
  const missing = [];

  for (const f of needs.fields) {
    const v = kit?.[f];
    if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) missing.push(f);
  }
  for (const f of needs.files) if (!kit?.[f]) missing.push(f);

  return missing;
}
