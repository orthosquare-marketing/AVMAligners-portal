// Finding one row among a thousand.
//
// Built 06-12-2026, on Gaurav's instruction: with a thousand channel partners
// there has to be a way to find one. Scoped 05-12 and this is the rule half
// of it — what a search means, which fields each table offers, and which of
// those a given role may actually search.
//
// What it must do: type any part of any word, in any order, and find the row.
// "Dr. Saili Jadhav" is found by `saili`, by `jadhav`, by `adav`, by
// `saili jadhav`, and by `jadhav saili`. A reference is found by `DR-00012`
// or by `12`.
//
// So: split on spaces into tokens; **every** token must match (and); a token
// matches if it appears anywhere inside **any one** of that table's
// searchable fields (or). Word order never matters and a part-word is enough.
//
// Punctuation needs no special handling for those cases: `dr` matches "Dr."
// because it is a substring, and `adav` matches "Jadhav" for the same reason.

import { redactableClassOf } from './redaction.js';

/**
 * Which fields each table offers to a search.
 *
 * Only the table's own fields. A parent's name is shown on the row (see the
 * `with` option on the list handler) but is not searched here: that would be
 * a second query per token against another collection, and the honest way to
 * search for a partner's dentists is to filter by the partner, which the
 * drill-down already does.
 */
export const SEARCHABLE = {
  // No `type`: an account has engagements now, which is a list of
  // objects and not a string anybody searches by typing.
  partners: ['ref', 'name', 'city', 'gstin', 'territory'],
  dentists: ['ref', 'name', 'registration_number', 'clinic', 'city', 'mobile', 'email'],
  patients: ['ref', 'patient_code', 'patient_name'],
  cases: ['ref', 'product', 'supply_type'],
  plans: ['case_ref'],
  // `ref`, `firm` and `mobile` were three names no lead has: a lead has no
  // reference at all, its firm is `firm_name` and its number is `phone`.
  leads: ['name', 'firm_name', 'city', 'phone', 'email', 'campaign_tag'],
  // A print order has no reference of its own and does not carry its case's.
  // Its case is reached by drilling down from the case, not by searching
  // here for a reference this row has never held.
  print_orders: ['type', 'urgency', 'arch'],
  batches: ['ref', 'machine_id'],
  boxes: ['ref', 'waybill'],
  consignments: ['ref', 'waybill', 'courier'],
  invoices: ['ref'],
  payments: ['reference', 'method', 'receipt_ref'],
  tickets: ['ref', 'subject'],
  users: ['name', 'email', 'role'],
  // A machine's name *is* its reference — there is no `name` field on the
  // record and never was. This list said `name` and `kind` until 06-12-2026,
  // which is two fields no machine has: every machine search matched nothing
  // and said so politely. The screen had it right all along, printing
  // `m.ref` under a column it called Machine.
  machines: ['ref', 'type', 'station'],
  // Added 07-12-2026. Gaurav, having walked the screens: "the search boxes on
  // each and every screen — that feature is now removed." Four screen files
  // had never asked for one, and these four collections had no fields to
  // search even if they had. A box over a collection with nothing in this
  // table is a box that politely finds nothing, which is worse than no box.
  material_lots: ['ref', 'item', 'lot_number', 'supplier', 'location'],
  price_lists: ['name', 'customer_type', 'supply_type', 'box_level'],
  offers: ['ref', 'name', 'kind'],
  lead_sources: ['ref', 'name', 'source', 'territory'],
  // A statement is the lines on it: the invoice they belong to, the case
  // they name, and what was sold.
  invoice_lines: ['invoice_ref', 'case_ref', 'product', 'description'],
  stock_items: ['code', 'name', 'location'],
  // `vendor_name` is masked from anybody outside `our_money`, and
  // `searchableFor` drops a field the reader may not read — so a dispatcher
  // searching here cannot find a supplier by name, which is right.
  purchase_orders: ['ref', 'vendor_name', 'requisition_ref'],
  discount_requests: ['ref'],
  nonconformances: ['ref', 'what_happened', 'owner_name', 'cause', 'action'],
  documents: ['number', 'title', 'station', 'version'],
  territories: ['name', 'period'],
  quality_results: ['set_ref', 'defect', 'actor_name'],
  sets: ['ref'],
  brand_kits: ['brand_name'],
};

/**
 * Which columns a table may be sorted by.
 *
 * Named rather than taken from the request, because a sort key is a database
 * field name and the request is not allowed to choose those: an unchecked
 * sort is a way to ask the database to do arbitrary work, and on a masked
 * field it is also a way to learn the order of values you may not read.
 */
export const SORTABLE = {
  partners: ['ref', 'name', 'city', 'state', 'created_at'],
  dentists: ['ref', 'name', 'clinic', 'city', 'state', 'created_at'],
  patients: ['ref', 'patient_code', 'patient_name', 'state', 'created_at'],
  cases: ['ref', 'state', 'needed_by', 'created_at'],
  plans: ['case_ref', 'version', 'state', 'state_changed_at', 'created_at'],
  leads: ['name', 'city', 'state', 'created_at'],
  print_orders: ['state', 'needed_by', 'urgency', 'created_at'],
  batches: ['ref', 'state', 'created_at'],
  boxes: ['ref', 'state', 'created_at'],
  consignments: ['ref', 'courier', 'created_at'],
  invoices: ['ref', 'state', 'created_at'],
  payments: ['reference', 'received_at', 'created_at'],
  tickets: ['ref', 'state', 'created_at'],
  users: ['name', 'email', 'role', 'created_at'],
  machines: ['ref', 'type', 'state', 'calibration_due'],
  nonconformances: ['ref', 'state', 'due_date', 'created_at'],
  documents: ['number', 'title', 'version', 'state', 'review_date'],
  territories: ['name', 'created_at'],
  quality_results: ['at', 'set_ref', 'result'],
  sets: ['ref', 'state'],
  material_lots: ['ref', 'item', 'expiry', 'state', 'created_at'],
  price_lists: ['name', 'in_force_from', 'state', 'created_at'],
  offers: ['ref', 'name', 'state', 'created_at'],
  lead_sources: ['ref', 'name', 'source', 'state', 'created_at'],
  invoice_lines: ['invoice_ref', 'at', 'product'],
  // Not `on_hand`: that is counted from the movements, not kept on the
  // item, so there is no column to sort by. The test below says so.
  stock_items: ['code', 'name'],
  purchase_orders: ['ref', 'state', 'delivery_date', 'created_at'],
  discount_requests: ['ref', 'state', 'created_at'],
};

/** Anything with a meaning in a regular expression, made literal. */
const literal = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * How long a word has to be before a typo in it can be forgiven.
 *
 * At three letters, allowing one mistake matches almost anything: "rao"
 * with one edit finds "ram", "rai", "rad", "ran" and half the table. At
 * four it is still specific enough to be useful, which is why the line is
 * here and not lower.
 */
export const FUZZY_FROM = 4;

/** And long enough that the pattern stops being worth building. */
const FUZZY_TO = 20;

/**
 * The same word, allowing one mistake.
 *
 * Gaurav asked for this on 06-12-2026 with the example `adav` for "Jadhav" —
 * a dropped letter, which plain substring matching will never find.
 *
 * Rather than a distance calculation over every row, which means reading
 * the whole collection into memory and scoring it, the tolerance goes into
 * the pattern itself: a word of n letters becomes an alternation of the
 * word and every one-edit version of it. The database still does the work,
 * both stores understand it, and the cost is bounded — about 3n branches
 * for an n-letter word, so a dozen for a six-letter name.
 *
 * The three edits are the three mistakes people actually make:
 *
 *   a letter left out   — `ad.av` finds "adhav"   (a dot inserted)
 *   a letter too many   — `adav` → `aav`, `adv`…  (a letter dropped)
 *   the wrong letter    — `ad.v` finds "adav"     (a dot substituted)
 *
 * Transposition — "jahdav" for "jadhav" — is two substitutions and is not
 * covered. It would double the pattern for a mistake that is rarer when
 * typing a name one is half-remembering, which is the case this is for.
 */
function withOneMistake(token) {
  const w = String(token);
  const out = new Set([literal(w)]);

  for (let i = 0; i < w.length; i += 1) {
    // A letter the typist left out of what they typed.
    out.add(literal(w.slice(0, i)) + '.' + literal(w.slice(i)));
    // A letter they put in that is not there.
    out.add(literal(w.slice(0, i) + w.slice(i + 1)));
    // A letter they got wrong.
    out.add(literal(w.slice(0, i)) + '.' + literal(w.slice(i + 1)));
  }
  // And one left out at the very end.
  out.add(`${literal(w)}.`);

  return `(?:${[...out].filter(Boolean).join('|')})`;
}

/**
 * A word a mistake may be forgiven in.
 *
 * Not one with a digit in it. A reference is an identifier, not a name:
 * `DR-00012` and `DR-00013` are one edit apart and belong to two different
 * people, so forgiving a digit would answer a mistyped reference with
 * somebody else's record. A name that is nearly right is a help; a
 * reference that is nearly right is how the wrong patient gets treated.
 * Mistype a reference and the portal says it found nothing, which is true.
 */
const forgivable = (t) => t.length >= FUZZY_FROM && t.length <= FUZZY_TO && !/\d/.test(t);

/** Is this a search a typo could be forgiven in at all? */
export function couldBeATypo(q) {
  return tokensOf(q).some(forgivable);
}

/** The words of a search, in the order typed, with the empties dropped. */
export function tokensOf(q) {
  return String(q ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 8);
}

/**
 * Which of a table's searchable fields this role may actually search.
 *
 * **This rule is not optional.** A patient's name is masked for the factory,
 * dispatch and accounts. If those roles could *search* by name, they could
 * find a patient by a name the screen then refuses to show them — the leak
 * with extra steps, and a worse one than simply showing the column, because
 * it leaves no trace of having been read.
 *
 * So the searchable list is filtered through the same classes that mask the
 * column, rather than through a second list that someone has to remember to
 * keep in step.
 */
export function searchableFor(role, collection) {
  const fields = SEARCHABLE[collection] ?? [];
  return fields.filter((f) => redactableClassOf(role, f) === null);
}

/**
 * The query for a search box, or null when there is nothing to search.
 *
 * Returns Mongo's own shape, which the in-memory store also understands:
 *
 *   { $and: [ { $or: [ {name: /saili/i}, {ref: /saili/i} ] }, … ] }
 *
 * one `$or` per token, all of them required.
 */
export function searchQuery(q, fields, { fuzzy = false } = {}) {
  const tokens = tokensOf(q);
  if (!tokens.length || !fields?.length) return null;

  const pattern = (token) => (fuzzy && forgivable(token) ? withOneMistake(token) : literal(token));

  return {
    $and: tokens.map((token) => ({
      $or: fields.map((f) => ({ [f]: { $regex: pattern(token), $options: 'i' } })),
    })),
  };
}

/**
 * The sort a request asked for, if it is one this table allows.
 *
 * `dir` is 'asc' or 'desc'; anything else is descending, because the common
 * case is newest first and a typo should not silently reverse a list.
 */
export function sortBy(collection, key, dir, fallback = { created_at: -1 }) {
  if (!key || !(SORTABLE[collection] ?? []).includes(key)) return fallback;
  return { [key]: dir === 'asc' ? 1 : -1 };
}
