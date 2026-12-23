// What the test-data clean-up would do, worked out without touching anything.
//
// Kept apart from scripts/test-data.mjs so the part that decides can be
// tested on plain rows, with no database. `rows` everywhere below is
// { collectionName: [plain documents] }.

export const MARK = 'demo';
export const LABEL = 'Test';

/**
 * The name fields that say a record is a test record.
 *
 * Not here, on purpose. A territory's name is the key the sales scope matches
 * on, so renaming "West" would hide every western account from its own head.
 * A price list is the real ₹700 book, whoever's script typed it in. Neither
 * is relabelled, and neither can be deleted from here.
 */
export const NAME_FIELDS = {
  users: ['name'],
  partners: ['name'],
  dentists: ['name'],
  patients: ['patient_name'],
  leads: ['name', 'firm_name'],
  offers: ['name'],
  consignments: ['consignee_name'],
  tickets: ['subject'],
};

/** What a person may name for deletion. Everything else goes with its parent or stays. */
export const NAMEABLE = [
  'leads', 'partners', 'dentists', 'patients', 'cases', 'invoices',
  'payments', 'offers', 'tickets', 'discount_requests',
];

// Rows that mean nothing without the record they hang off, and the fields
// that hang them there. A link through any other field is not ownership.
const GOES_WITH = [
  'plans', 'print_orders', 'sets', 'files', 'notices', 'record_requests',
  'set_generations', 'clinical_queries', 'boxes', 'consignments',
];
const PARENT_KEYS = [
  'case_id', 'plan_id', 'print_order_id', 'box_id', 'consignment_id',
  'document_id', 'entity_id', 'dentist_id', 'partner_id', 'patient_id', 'ref',
];

const idOf = (row) => String(row._id);

/** What a person types to name a record: its reference, or collection/tail where it has none. */
export const handleOf = (collection, row) => row.ref ?? `${collection}/${idOf(row).slice(-8)}`;

export const isLabelled = (text) => /\btest\b/i.test(String(text ?? ''));

/** The renames for one record. Empty when it already says Test. */
export function labelChange(collection, row) {
  const change = {};
  for (const field of NAME_FIELDS[collection] ?? []) {
    const now = row[field];
    if (typeof now === 'string' && now.trim() && !isLabelled(now)) change[field] = `${LABEL} ${now}`;
  }
  return change;
}

/** A login this script may rename: a demo one, on the domain no person can own. */
const mayLabel = (collection, row) => row.created_by === MARK
  && (collection !== 'users' || /@avmaligners\.test$/.test(row.email ?? ''));

/** Every rename: the stamped sample rows, and any other record named in `also`. */
export function planLabels(rows, also = []) {
  const wanted = new Set(also);
  const out = [];
  for (const collection of Object.keys(NAME_FIELDS)) {
    for (const row of rows[collection] ?? []) {
      const named = collection !== 'users' && wanted.has(handleOf(collection, row));
      if (named) wanted.delete(handleOf(collection, row));
      if (!named && !mayLabel(collection, row)) continue;
      const change = labelChange(collection, row);
      if (Object.keys(change).length) out.push({ collection, row, change });
    }
  }
  return { changes: out, unknown: [...wanted] };
}

const linksIn = (value, field = null, out = []) => {
  if (value === null || value === undefined) return out;
  if (typeof value === 'string') out.push([field, value]);
  else if (Array.isArray(value)) value.forEach((v) => linksIn(v, field, out));
  else if (value._bsontype === 'ObjectId') out.push([field, String(value)]);
  else if (Object.getPrototypeOf(value) === Object.prototype) {
    for (const [k, v] of Object.entries(value)) if (k !== '_id') linksIn(v, k, out);
  }
  return out;
};

/**
 * Everything that would go if these were deleted, and every reason not to.
 *
 * `blocked` non-empty means nothing may be deleted at all. A half-done delete
 * leaves a case whose patient is gone, which no screen can draw.
 */
export function planDeletes(rows, handles) {
  const going = new Map();
  const blocked = [];
  const unknown = [];
  const take = (collection, row, why) => going.set(`${collection}:${idOf(row)}`, { collection, row, why });

  for (const handle of new Set(handles)) {
    const hits = NAMEABLE.flatMap((c) => (rows[c] ?? [])
      .filter((r) => handleOf(c, r) === handle).map((r) => [c, r]));
    if (hits.length === 1) take(...hits[0], 'named');
    else if (hits.length > 1) blocked.push(`${handle} names ${hits.length} records`);
    else unknown.push(handle);
  }

  const every = Object.entries(rows).flatMap(([c, list]) => list
    .map((row) => ({ c, row, links: linksIn(row) })));

  for (let grew = true; grew;) {
    grew = false;
    const gone = new Map();
    for (const { row } of going.values()) {
      gone.set(idOf(row), row);
      if (row.ref) gone.set(row.ref, row);
    }
    for (const { c, row, links } of every) {
      if (going.has(`${c}:${idOf(row)}`)) continue;
      const owned = GOES_WITH.includes(c)
        && links.some(([f, v]) => PARENT_KEYS.includes(f) && gone.has(v));
      // A batch can hold trays from several cases, so it goes only when every
      // tray in it is going.
      const emptied = c === 'batches' && row.set_ids?.length > 0
        && row.set_ids.every((id) => gone.has(String(id)));
      if (owned || emptied) { take(c, row, 'goes with it'); grew = true; }
    }
  }

  const gone = new Map();
  for (const g of going.values()) {
    gone.set(idOf(g.row), g);
    if (g.row.ref) gone.set(g.row.ref, g);
  }
  for (const { c, row, links } of every) {
    if (going.has(`${c}:${idOf(row)}`)) continue;
    const hit = links.find(([, v]) => gone.has(v));
    if (hit) {
      const target = gone.get(hit[1]);
      blocked.push(`${handleOf(c, row)} (${c}) still points at ${handleOf(target.collection, target.row)}`);
    }
  }
  return { going: [...going.values()], blocked, unknown };
}
