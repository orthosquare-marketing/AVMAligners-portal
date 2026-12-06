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
  partners: ['ref', 'name', 'city', 'gstin', 'type', 'territory'],
  dentists: ['ref', 'name', 'registration_number', 'clinic', 'city', 'mobile', 'email'],
  patients: ['ref', 'patient_code', 'patient_name'],
  cases: ['ref', 'product', 'supply_type'],
  plans: ['case_ref'],
  leads: ['ref', 'name', 'firm', 'city', 'mobile', 'email'],
  print_orders: ['ref'],
  batches: ['ref', 'machine_id'],
  boxes: ['ref', 'waybill'],
  consignments: ['ref', 'waybill', 'courier'],
  invoices: ['ref'],
  payments: ['ref'],
  tickets: ['ref', 'subject'],
  users: ['name', 'email', 'role'],
  machines: ['name', 'kind'],
  sets: ['ref', 'case_ref'],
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
  partners: ['ref', 'name', 'city', 'type', 'state', 'created_at'],
  dentists: ['ref', 'name', 'clinic', 'city', 'state', 'created_at'],
  patients: ['ref', 'patient_code', 'patient_name', 'state', 'created_at'],
  cases: ['ref', 'state', 'needed_by', 'created_at'],
  plans: ['case_ref', 'version', 'state', 'created_at'],
  leads: ['ref', 'name', 'city', 'state', 'created_at'],
  print_orders: ['ref', 'state', 'created_at'],
  batches: ['ref', 'state', 'created_at'],
  boxes: ['ref', 'state', 'created_at'],
  consignments: ['ref', 'courier', 'created_at'],
  invoices: ['ref', 'state', 'created_at'],
  payments: ['ref', 'created_at'],
  tickets: ['ref', 'state', 'created_at'],
  users: ['name', 'email', 'role', 'created_at'],
  machines: ['name', 'kind', 'state'],
  sets: ['ref', 'state'],
};

/** Anything with a meaning in a regular expression, made literal. */
const literal = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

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
export function searchQuery(q, fields) {
  const tokens = tokensOf(q);
  if (!tokens.length || !fields?.length) return null;

  return {
    $and: tokens.map((token) => ({
      $or: fields.map((f) => ({ [f]: { $regex: literal(token), $options: 'i' } })),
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
