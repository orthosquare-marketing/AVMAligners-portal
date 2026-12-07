// Redaction: masks, not drops.
//
// A field a user may not see comes back as a mask — '••••' — not missing.
// This matters more than it sounds. A missing field makes the interface guess:
// is this empty, is it not loaded, has it failed? A mask says plainly "there
// is a value here and it is not yours", so the screen renders the same shape
// for every role and nobody writes a special case.
//
// Redaction is the second line, not the first. Scope already keeps other
// people's records out of the result entirely. This handles the fields inside
// a record a user is allowed to see.
//
// Why this does not reuse the area grid. The grid is about areas of work and
// is deliberately coarse: a channel partner has Read in production so it can
// see which stage its case has reached, and Accounts has Read in cases so it
// can put a case reference on an invoice. Neither of those should carry the
// machine that made the tray or the orthodontist's prescription. Field access
// is a narrower question than area access, so it gets its own answer: each
// sensitive field belongs to a class, and each class names exactly who reads
// it. Adding a role to a class is a decision somebody makes on purpose.

import { byKey } from '../constants.js';

export const MASK = '••••';

// Who reads what. A class absent from a role's lists is masked for that role.
const CLASSES = {
  // What we paid, and who we paid. Never a partner's business, and no use to
  // the floor or the courier desk.
  our_money: ['super_admin', 'admin', 'management', 'purchase', 'accounts', 'production_head'],

  // How the thing was made: machine, operator, batch, lots, rejects. A
  // partner sees that its case is in production, not the inside of the
  // factory. Accounts and Logistics have no use for it either.
  factory: ['super_admin', 'admin', 'management', 'production_head', 'operator',
            'quality', 'inventory', 'purchase', 'dispatch'],

  // The treatment itself: prescription, setup, IPR chart, clinical notes.
  // Planning, the partner, and from 03-12-2026 the treating dentist — who
  // wrote the prescription and has to be shown what they are sealing. A
  // clinician reading their own patient's case through a mask was the
  // sharpest sign that the dentist had been bolted on rather than let in.
  clinical: ['super_admin', 'admin', 'management', 'partner', 'planner', 'planning_lead', 'dentist'],

  // Who the patient is. Held as narrowly as the treatment, because under the
  // DPDP Act the fewer places it appears the better — and the dentist is the
  // one person in the chain who has met them.
  patient: ['super_admin', 'admin', 'management', 'partner', 'planner', 'planning_lead', 'dentist'],

  // Terms: credit limit, discount, which price list. A partner sees its own
  // terms — scope already stops it seeing anybody else's.
  //
  // The Sales Programme Head was missing here until 07-12-2026, and the
  // discount approvals found it: she is the one who agrees a rate with a
  // partner, and the rate she had just asked Management for came back to her
  // own screen masked. The sales head below her could read it all along.
  commercial: ['super_admin', 'admin', 'management', 'accounts',
               'sales_program_head', 'sales_head', 'partner'],
};

export const FIELD_CLASS = {
  cost: 'our_money',
  // No record carries `cost_paise` any more — it was taken off the case on
  // 06-12-2026, when a case stopped having a price at all. The rule stays,
  // because this table is read by field name and the cost of the next thing
  // somebody adds should be masked from a partner by default rather than
  // after somebody remembers to add it here.
  cost_paise: 'our_money',
  vendor_rate_paise: 'our_money',
  vendor_name: 'our_money',
  margin_paise: 'our_money',

  machine_id: 'factory',
  operator_id: 'factory',
  batch_id: 'factory',
  resin_lot: 'factory',
  sheet_lot: 'factory',
  reject_count: 'factory',
  station_scans: 'factory',

  prescription: 'clinical',
  // The prescription sheet itself. `prescription` above is the reference to
  // it; `rx` is the thing — chief concern, occlusal class per side, overbite,
  // midline, IPR, attachments, which teeth must not be moved.
  //
  // Missing from this table until the fifty-case run on 07-12-2026 found it.
  // The sheet arrived on 05-12-2026, when the prescription stopped being one
  // free-text box and became fields, and nobody added the new field here. So
  // every reader who could see a case at all could read the whole clinical
  // sheet — the Sales Programme Head among them, who is a commercial reader
  // and has no business in it.
  //
  // It failed silently in the worst way available: nothing was refused,
  // nothing was logged, and the data simply came back.
  rx: 'clinical',
  clinical_note: 'clinical',
  ipr_chart: 'clinical',
  plan_file_id: 'clinical',
  /*
   * The tooth chart's three new fields, 08-12-2026, and the clinical query's.
   *
   * Added here in the same change that added them to the models, because the
   * note above this is about exactly this mistake: `rx` arrived on
   * 05-12-2026, nobody added it to this table, and for two days every reader
   * who could see a case at all could read the whole clinical sheet.
   *
   * Each of these is a clinical statement about a particular mouth. Which
   * teeth get an attachment bonded to them is a clinical decision; "do not
   * move 33, it is crowned" is a finding; and a planner's question and the
   * treating dentist's answer are a clinical exchange from end to end. A
   * commercial reader has the same business in them as in the prescription,
   * which is none.
   */
  attachments: 'clinical',
  tooth_notes: 'clinical',
  question: 'clinical',
  answer: 'clinical',
  teeth: 'clinical',

  patient_name: 'patient',
  // The face, held as narrowly as the name. It identifies the patient
  // anywhere, which an intraoral photograph does not, so it goes no wider
  // than the people already trusted with who they are.
  face_file_id: 'patient',
  patient_age: 'patient',
  guardian_name: 'patient',

  credit_limit_paise: 'commercial',
  // What a partner agreed to pay per aligner. Its own rate is its own
  // business and scope shows it nothing else; the factory has no reason to
  // know what any block cost.
  rate_paise: 'commercial',
  discount_pct: 'commercial',
  price_list_id: 'commercial',
};

// Fields nobody reads back, whatever their role. A password hash and a token
// are not redacted, they are absent: there is no legitimate reader, so there
// is no mask to show.
const NEVER = [
  'password', 'password_hash', 'temp_password', 'token', 'refresh_token',
  'reset_token', 'otp', 'secret', 'api_key',
];

/** A plain `{}` — not a Date, an ObjectId, a Buffer or anything else that
 *  carries its meaning in its own class rather than in its fields. */
function isPlainObject(v) {
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function mayRead(role, cls) {
  return CLASSES[cls]?.includes(role) === true;
}

/**
 * @param {{role: string}} user
 * @param {object} record
 * @returns {object} a copy, with fields masked or removed
 */
export function redact(user, record) {
  if (!record || typeof record !== 'object') return record;
  if (Array.isArray(record)) return record.map((r) => redact(user, r));
  // Anything that is not a plain object is a value, not a shape to walk
  // into: a date, an id, a buffer, a decimal. Walking into one copies its
  // internals and loses the thing itself — an ObjectId came back as its
  // byte buffer, which turned every id in every response into something no
  // caller could use. The in-memory store uses plain strings for ids, so
  // nothing here saw it until a real database did.
  if (!isPlainObject(record)) return record;

  const role = byKey[user?.role] ? user.role : null;
  const out = {};

  for (const [key, value] of Object.entries(record)) {
    if (NEVER.includes(key)) continue;                 // removed, not masked

    const cls = FIELD_CLASS[key];
    if (cls) {
      out[key] = role && mayRead(role, cls) ? value : MASK;
      continue;
    }

    out[key] = value && typeof value === 'object' && (Array.isArray(value) || isPlainObject(value))
      ? redact(user, value)
      : value;
  }

  return out;
}

/** Which fields this user would see masked. Lets the interface grey a column
 *  rather than leave a row looking broken, and makes the rule testable. */
export function maskedFields(user) {
  const role = byKey[user?.role] ? user.role : null;
  return Object.entries(FIELD_CLASS)
    .filter(([, cls]) => !(role && mayRead(role, cls)))
    .map(([field]) => field);
}

/** Which roles read a class. Used by the test that checks nobody was added
 *  to a class by accident. */
export function readersOf(cls) {
  return CLASSES[cls] ?? [];
}

export function classOf(field) {
  return FIELD_CLASS[field] ?? null;
}

export function isMasked(value) {
  return value === MASK;
}

/**
 * Which class a field belongs to for this role, or null if they may read it.
 *
 * Added 06-12-2026 for search. A field a role may not read must not be a
 * field they can search: finding a patient by a name the screen then masks
 * is the same leak with an extra step, and a quieter one, because nothing
 * was ever displayed to notice.
 *
 * It asks the same tables that do the masking rather than a second list
 * beside them, so a field can never be unsearchable on one screen and
 * searchable on another.
 */
export function redactableClassOf(role, field) {
  if (NEVER.includes(field)) return 'never';
  const cls = FIELD_CLASS[field];
  if (!cls) return null;
  return mayRead(role, cls) ? null : cls;
}
