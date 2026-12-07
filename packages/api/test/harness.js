// A whole portal, in memory, in forty lines.
//
// No MongoDB, no JWT secret, no environment file, no ports to free up. The
// app is the real app, the routes are the real routes and the rules are the
// real rules; only the store and the token check are stood in for. That is
// what lets a refusal be demonstrated end to end — request in, status and
// sentence out — in a test that runs on a laptop with nothing installed.

import { AuditEvent, ALL_RECORDS, ALL_REGISTERS, REGISTER_COLLECTIONS } from '@avm/schema';
import { createApi } from '../src/app.js';
import { memoryStore } from '../src/store.js';
import { memoryFiles } from '../src/files.js';
import { memoryGateway } from '../src/razorpay.js';
import { memoryLeegality } from '../src/leegality.js';
import { verifyAccess } from '../src/auth.js';
import { mountRoutes } from '../src/routes/index.js';

// A real secret, only ever used by the tests, and bcrypt turned down so the
// suite finishes in seconds rather than minutes.
process.env.JWT_SECRET ??= 'test-secret-that-is-long-enough-to-pass-the-check';
process.env.BCRYPT_COST ??= '4';

export const USERS = {
  // All eighteen logins. A missing one answers 401, and a test that accepts
  // "any refusal" then passes for the wrong reason — which is how a hole
  // stays hidden.
  super:        { sub: 'u-01', name: 'Super Admin', role: 'super_admin', level: 100 },
  admin:        { sub: 'u-02', name: 'Admin', role: 'admin', level: 90 },
  management:   { sub: 'u-03', name: 'Management', role: 'management', level: 85 },
  bizdev:       { sub: 'u-04', name: 'Call Centre', role: 'bizdev', level: 40 },
  bizdevHead:   { sub: 'u-21', name: 'BD Head', role: 'bizdev_head', level: 60 },
  programHead:  { sub: 'u-20', name: 'Program Head', role: 'sales_program_head', level: 70 },
  // Marketing, 07-12-2026. One screen — Offers — and the move that makes one
  // live.
  marketing:    { sub: 'u-23', name: 'Marketing', role: 'marketing', level: 45 },
  salesHead:    { sub: 'u-05', name: 'Namrata D.', role: 'sales_head', level: 60, territories: ['west', 'south', 'north'] },
  salesMember:  { sub: 'u-06', name: 'Sales Member', role: 'sales_member', level: 40 },
  partnerA:     { sub: 'u-07', name: 'Coastal Dental Supplies', role: 'partner', level: 20, partner_id: 'p-coastal' },
  partnerB:     { sub: 'u-08', name: 'Northline Dental', role: 'partner', level: 20, partner_id: 'p-northline' },
  planningLead: { sub: 'u-09', name: 'Dr. A', role: 'planning_lead', level: 55 },
  dentist:      { sub: 'u-22', name: 'Dr. Meera S.', role: 'dentist', level: 25, dentist_id: 'd-1' },
  dentistB:     { sub: 'u-23', name: 'Dr. Other', role: 'dentist', level: 25, dentist_id: 'd-9' },
  planner:      { sub: 'u-10', name: 'Planner', role: 'planner', level: 45 },
  purchase:     { sub: 'u-11', name: 'Purchase', role: 'purchase', level: 45 },
  inventory:    { sub: 'u-12', name: 'Inventory', role: 'inventory', level: 45 },
  factoryHead:  { sub: 'u-24', name: 'Manthan G.', role: 'factory_head', level: 65 },
  prodHead:     { sub: 'u-13', name: 'Production Head', role: 'production_head', level: 60 },
  operator:     { sub: 'u-14', name: 'Operator', role: 'operator', level: 35, stations: ['trim-1'] },
  quality:      { sub: 'u-15', name: 'Quality Check', role: 'quality', level: 55 },
  dispatch:     { sub: 'u-16', name: 'Dispatch', role: 'dispatch', level: 45 },
  logistics:    { sub: 'u-17', name: 'Logistics', role: 'logistics', level: 45 },
  accounts:     { sub: 'u-18', name: 'Accounts', role: 'accounts', level: 55 },
  support:      { sub: 'u-19', name: 'Support', role: 'support', level: 45 },
};

export const SEED = {
  // A login row for every token above. The tokens alone were enough while
  // nothing read the users collection; a route that hands work to somebody
  // by name has to find that person, and check they are on the right desk
  // and still active, so the two have to agree. Built from the token list
  // above rather than written out, so they cannot drift apart.
  users: Object.values(USERS).map((w) => ({
    _id: w.sub,
    name: w.name,
    email: `${w.sub}@example.com`,
    role: w.role,
    state: 'active',
    partner_id: w.partner_id ?? null,
    dentist_id: w.dentist_id ?? null,
    territories: w.territories ?? [],
    stations: w.stations ?? [],
    created_at: new Date('2026-11-01'),
    created_by: 'u-01',
  })),

  cases: [
    {
      _id: 'c-884', ref: 'AVM-2026-0884', partner_id: 'p-coastal', state: 'created',
      patient_id: 'pt-1', dentist_id: 'd-1', supply_type: 'full', product: 'aligner',
      prescription: 'rx-884',
      rx: { chief_concern: 'Crowding, upper anteriors', aligners_expected: 24, canine_right: 'class_1', canine_left: 'class_1', molar_right: 'class_1', molar_left: 'class_1', ipr: 'as_needed', attachments: 'as_needed' },
      declaration: true,
      patient_name: 'Sample Patient A', machine_id: 'm-t1',
      created_at: new Date('2026-11-20'), created_by: 'u-07',
    },
    // The planted fault: no prescription, so it cannot be marked complete.
    {
      _id: 'c-901', ref: 'AVM-2026-0901', partner_id: 'p-coastal', state: 'created',
      patient_id: 'pt-2', dentist_id: 'd-1', supply_type: 'full', product: 'aligner',
      prescription: null,
      created_at: new Date('2026-11-21'), created_by: 'u-07',
    },
    // Another partner's case. Nothing Coastal does may ever reach it.
    {
      _id: 'c-877', ref: 'AVM-2026-0877', partner_id: 'p-northline', state: 'in_planning',
      patient_id: 'pt-3', dentist_id: 'd-9', supply_type: 'phased', product: 'aligner',
      prescription: 'rx-877',
      rx: { chief_concern: 'Crowding, upper anteriors', aligners_expected: 24, canine_right: 'class_1', canine_left: 'class_1', molar_right: 'class_1', molar_left: 'class_1', ipr: 'as_needed', attachments: 'as_needed' },
      declaration: true, plan_id: 'pl-9',
      created_at: new Date('2026-11-19'), created_by: 'u-08',
    },
    {
      _id: 'c-869', ref: 'AVM-2026-0869', partner_id: 'p-coastal', state: 'approved',
      patient_id: 'pt-4', dentist_id: 'd-1', supply_type: 'full', product: 'aligner',
      prescription: 'rx-869',
      rx: { chief_concern: 'Crowding, upper anteriors', aligners_expected: 24, canine_right: 'class_1', canine_left: 'class_1', molar_right: 'class_1', molar_left: 'class_1', ipr: 'as_needed', attachments: 'as_needed' },
      declaration: true, plan_id: 'pl-3',
      created_at: new Date('2026-11-18'), created_by: 'u-07',
    },
  ],
  plans: [
    // Set counts, because a release is checked against them: releasing set 41
    // of a 40-set plan is either a typo or trays no clinician ever sealed.
    // The partner and the chair are copied onto a plan when it is made, so
    // that scope — a filter on one collection — can reach it. A plan with
    // neither is a plan the partner and the dentist both see an empty list
    // for, which reads as a portal with no plans in it.
    //
    // Set counts, because a release is checked against them: releasing set 41
    // of a 40-set plan is either a typo or trays no clinician ever sealed.
    { _id: 'pl-3', case_id: 'c-869', case_ref: 'AVM-2026-0869',
      partner_id: 'p-coastal', dentist_id: 'd-1',
      state: 'approved', approval_id: 'ap-1', approved_by: 'u-09',
      upper_count: 40, lower_count: 40 },
    // Marked approved, carrying no sealed approval.
    { _id: 'pl-9', case_id: 'c-877', case_ref: 'AVM-2026-0877',
      partner_id: 'p-northline', dentist_id: 'd-9',
      state: 'approved', approval_id: null, approved_by: 'u-09' },
  ],
  // The chairs. A dentist raises the case now, so a portal with no dentist
  // record is a portal where nobody can start one.
  dentists: [
    { _id: 'd-1', ref: 'DR-00001', partner_id: 'p-coastal', name: 'Dr. A. Rao',
      registration_number: 'TN-1234', state_council: 'Tamil Nadu',
      mobile: '+91 90000 10001', email: 'a.rao@example.com',
      registration_verified_at: new Date('2026-11-02'), registration_verified_by: 'u-02',
      clinic: 'ClearCoast Dental', city: 'Chennai', pin_code: '600001',
      consent: true, consent_at: new Date('2026-11-01'),
      state: 'active', created_at: new Date('2026-11-01'), created_by: 'u-07' },
    { _id: 'd-9', ref: 'DR-00009', partner_id: 'p-northline', name: 'Dr. B. Singh',
      registration_number: 'DL-7781', state_council: 'Delhi',
      mobile: '+91 90000 10009', email: 'b.singh@example.com',
      registration_verified_at: new Date('2026-11-02'), registration_verified_by: 'u-02',
      clinic: 'Northline Clinic', city: 'Delhi', pin_code: '110001',
      consent: true, consent_at: new Date('2026-11-01'),
      state: 'active', created_at: new Date('2026-11-01'), created_by: 'u-08' },
  ],
  // The patients the cases above are for.
  //
  // Added 05-12-2026. The cases named patient ids that matched no record at
  // all, and every test passed — which was the whole point of the audit that
  // found it: nothing checked, so nothing complained. Each one carries the
  // chair it belongs to, because a patient with no dentist is invisible to
  // the one clinician who has met them.
  patients: [
    { _id: 'pt-1', ref: 'PT-000001', partner_id: 'p-coastal', dentist_id: 'd-1',
      patient_code: 'CO-001', patient_name: 'Sample Patient A',
      consent: true, consent_at: new Date('2026-11-01'), consent_method: 'in_person',
      state: 'active', created_at: new Date('2026-11-01'), created_by: 'u-07' },
    { _id: 'pt-2', ref: 'PT-000002', partner_id: 'p-coastal', dentist_id: 'd-1',
      patient_code: 'CO-002', patient_name: 'Sample Patient B',
      consent: true, consent_at: new Date('2026-11-01'), consent_method: 'in_person',
      state: 'active', created_at: new Date('2026-11-01'), created_by: 'u-07' },
    // Another partner's patient, on another partner's chair.
    { _id: 'pt-3', ref: 'PT-000003', partner_id: 'p-northline', dentist_id: 'd-9',
      patient_code: 'NL-001', patient_name: 'Sample Patient C',
      consent: true, consent_at: new Date('2026-11-01'), consent_method: 'in_person',
      state: 'active', created_at: new Date('2026-11-01'), created_by: 'u-08' },
    { _id: 'pt-4', ref: 'PT-000004', partner_id: 'p-coastal', dentist_id: 'd-1',
      patient_code: 'CO-004', patient_name: 'Sample Patient D',
      consent: true, consent_at: new Date('2026-11-01'), consent_method: 'in_person',
      state: 'active', created_at: new Date('2026-11-01'), created_by: 'u-07' },
  ],
  // The records themselves. A case's drawer is these rows and nothing else:
  // the case no longer carries a list of their names, so a case with records
  // is a case with files.
  files: [
    { _id: 'f-884-u', kind: 'record', filename: 'upper.jpg', content_type: 'image/jpeg',
      size_bytes: 2048, sha256: 'a'.repeat(64), case_id: 'c-884', partner_id: 'p-coastal',
      dentist_id: 'd-1', state: 'uploaded', created_at: new Date('2026-11-20'), created_by: 'u-07' },
    { _id: 'f-884-l', kind: 'record', filename: 'lower.jpg', content_type: 'image/jpeg',
      size_bytes: 2048, sha256: 'b'.repeat(64), case_id: 'c-884', partner_id: 'p-coastal',
      dentist_id: 'd-1', state: 'uploaded', created_at: new Date('2026-11-20'), created_by: 'u-07' },
    // The planted fault on c-901 is the missing prescription, so its records
    // are here: one fault per case, or a test proves nothing in particular.
    { _id: 'f-901-u', kind: 'record', filename: 'upper.jpg', content_type: 'image/jpeg',
      size_bytes: 2048, sha256: 'c'.repeat(64), case_id: 'c-901', partner_id: 'p-coastal',
      dentist_id: 'd-1', state: 'uploaded', created_at: new Date('2026-11-21'), created_by: 'u-07' },
    { _id: 'f-869-u', kind: 'record', filename: 'upper.jpg', content_type: 'image/jpeg',
      size_bytes: 2048, sha256: 'd'.repeat(64), case_id: 'c-869', partner_id: 'p-coastal',
      dentist_id: 'd-1', state: 'uploaded', created_at: new Date('2026-11-18'), created_by: 'u-07' },
    { _id: 'f-877-u', kind: 'record', filename: 'upper.jpg', content_type: 'image/jpeg',
      size_bytes: 2048, sha256: 'e'.repeat(64), case_id: 'c-877', partner_id: 'p-northline',
      dentist_id: 'd-9', state: 'uploaded', created_at: new Date('2026-11-19'), created_by: 'u-08' },
  ],
  quality_results: [],
  audit_events: [],
  approvals: [],
  station_scans: [],
  material_issues: [],
  goods_receipts: [],
  hand_overs: [],
  tracking_events: [],
  // The line that makes AVM-2026-0884 cost ₹18,500. It is here rather than
  // on the case, because the case no longer carries a cost of its own: the
  // figure is counted from these rows, which is where the money actually is.
  // The redaction tests on `cost_paise` now prove the counted figure.
  invoice_lines: [
    {
      _id: 'il-1', invoice_ref: 'INV-2026-0441', partner_id: 'p-coastal',
      case_ref: 'AVM-2026-0884', product: 'aligner', quantity: 1,
      rate_paise: 1850000, amount_paise: 1850000, tax_rate: 18, tax_paise: 282203,
      at: new Date('2026-11-25'), created_by: 'u-09',
    },
  ],
  receipts: [],
  document_issues: [],
  // Empty on purpose. A case in the seed sits at `approved` with nothing
  // released against it, which is the state the second gate exists to hold:
  // the dentist has sealed the plan and the partner has not paid for a tray.
  aligner_credits: [],
  boxes: [],
  consignments: [],
  invoices: [],
  payments: [],
  tickets: [],
  print_orders: [],
  batches: [],
  machines: [],
  material_lots: [],
  stock_items: [],
  purchase_orders: [],
  nonconformances: [],
  documents: [],
  // A live list for a distributor on full supply, at the real price.
  //
  // Empty until 06-12-2026, which was survivable only because an invoice was
  // raised per approved plan and most tests never raised one. Selling a
  // block prices itself off this list, so without it every purchase is
  // correctly refused — aligners with no price are not sellable.
  //
  // ₹700 for one aligner, ₹675 from a hundred, ₹650 from five hundred, as
  // Gaurav set out. One aligner is one arch; two make a set.
  price_lists: [
    {
      _id: 'prl-live', name: 'Distributor full 2026-12',
      customer_type: 'distributor', supply_type: 'full',
      state: 'live', in_force_from: new Date('2026-12-01'),
      rates: [{
        product: 'aligner',
        rate_paise: 70000,
        slabs: [{ from: 100, rate_paise: 67500 }, { from: 500, rate_paise: 65000 }],
      }],
      approved_by: 'u-02',
      created_at: new Date('2026-11-25'), created_by: 'u-09',
    },
    // The OEM book, 06-12-2026: three box ways, three prices — ₹770 plain,
    // ₹805 printed, ₹805 custom, which is ₹700 plus Gaurav's 10% and 15%.
    // Each box way needs its own live list because the till looks for
    // exactly the one matching the account's box way.
    {
      _id: 'prl-oem-plain', name: 'OEM plain full 2026-12',
      customer_type: 'oem', supply_type: 'full', box_level: 'plain',
      state: 'live', in_force_from: new Date('2026-12-01'),
      rates: [{ product: 'aligner', rate_paise: 77000, slabs: [] }],
      approved_by: 'u-02',
      created_at: new Date('2026-11-25'), created_by: 'u-09',
    },
    {
      _id: 'prl-oem-printed', name: 'OEM printed full 2026-12',
      customer_type: 'oem', supply_type: 'full', box_level: 'printed',
      state: 'live', in_force_from: new Date('2026-12-01'),
      rates: [{ product: 'aligner', rate_paise: 80500, slabs: [] }],
      approved_by: 'u-02',
      created_at: new Date('2026-11-25'), created_by: 'u-09',
    },
  ],
  leads: [],
  territories: [],
  // The reference counters, set past the sample data.
  //
  // Without these a dentist created in a test is handed DR-00001 — which the
  // seed already uses — and the route then finds the seeded record instead of
  // the new one. The test fails with a message about the wrong record, which
  // costs an hour to read. In a real deployment the counter and the records
  // grow together; here the seed has to say where it left off.
  sequences: [
    { key: 'dentist', next: 100 },
    { key: 'patient', next: 100 },
    { key: 'partner', next: 100 },
    { key: 'ticket', next: 100 },
    { key: 'box', next: 100 },
    { key: 'consignment', next: 100 },
    { key: `aligner_credit:${new Date().getFullYear()}`, next: 100 },
  ],
};

// The model that owns each collection the routes write to, by the name they
// ask the store for. Every record model is keyed by its own collection name,
// and the registers come from the one mapping the server uses.
const OWNS = {
  ...Object.fromEntries(Object.values(ALL_RECORDS).map((M) => [M.collection.name, M])),
  ...Object.fromEntries(
    Object.entries(REGISTER_COLLECTIONS).map(([name, key]) => [name, ALL_REGISTERS[key]]),
  ),
};

/**
 * Build a row as the real model, so a field the schema does not have, or a
 * validator it does not pass, fails here.
 *
 * The memory store keeps whatever it is handed. That is what makes these
 * tests run with nothing installed, and it is also how three separate
 * mismatches between what a route writes and what the schema declares passed
 * every check and only showed up against a real database — one of them taking
 * down every audited request in the portal. No database is needed to catch
 * them: strict mode and the validators both fire when the document is built.
 */
function mustBeWritable(collection, doc) {
  const M = OWNS[collection];
  if (!M) return;
  let made;
  try {
    made = new M(doc);
  } catch (e) {
    throw new Error(`${collection} would refuse this row — ${e.message}`);
  }
  const bad = made.validateSync();
  // A partial write — a patch — is not expected to carry every required
  // field, so only complain about the fields the row does carry.
  if (bad) {
    const real = Object.entries(bad.errors)
      .filter(([path]) => doc[path] !== undefined)
      .map(([path, e]) => `${path}: ${e.message}`);
    if (real.length) throw new Error(`${collection} would refuse this row — ${real.join('; ')}`);
  }
}

export function portal({ seed = SEED, outOfPhase, slowFiles = 0, notices } = {}) {
  const store = memoryStore(seed);
  const razorpay = memoryGateway();
  const leegality = memoryLeegality();
  // The same four methods the real one has, holding the bytes in memory, so
  // a test can upload a real file and read it back without a database.
  const files = memoryFiles({ slowMs: slowFiles });

  for (const method of ['insert', 'update']) {
    const inner = store[method].bind(store);
    store[method] = async (collection, a, b) => {
      mustBeWritable(collection, method === 'insert' ? a : b);
      return inner(collection, a, b);
    };
  }

  // Every audit event the requests wrote, so a test can assert the trail
  // exists rather than taking it on trust.
  store.events = [];
  store.files = files;
  store.audit = async (e) => {
    // The memory store keeps whatever it is handed, so an audit payload the
    // real register would refuse used to pass every check here and throw on
    // the first real write — which took down every audited request, meaning
    // every create, update and approval in the portal. So each event is built
    // as a real R01 row here. No database is needed: strict mode and the
    // validators both fire when the document is constructed.
    new AuditEvent(e).validateSync();
    store.events.push(e);
    // Written where the audit route reads it, so the screen and the tests
    // see the same rows the app actually produces.
    await store.insert('audit_events', e);
  };

  const app = createApi({
    store,
    files,
    // The gateway with no network behind it, so the money path — link,
    // webhook, replayed webhook, forged signature — is exercised in full by
    // the suite and not for the first time on a deployment.
    razorpay,
    leegality,
    release: '0.1.0-test',
    // A suite for a module held back from phase 1 passes outOfPhase: [] so
    // it can still run the module end to end. The code and these tests are
    // staying; only the switch is off.
    ...(outOfPhase === undefined ? {} : { outOfPhase }),
    // The bell is on by default here too, because it needs no account and
    // a suite that cannot see what the portal told people cannot test it.
    // A test passes its own channels to stand in for a failure.
    ...(notices === undefined ? {} : { notices }),
    // Stood in for the signature check. The claims themselves are the real
    // shape the real token carries.
    // A name from USERS stands in for a signed token, so the route tests say
    // what they mean. A real JWT is verified properly, which is how the
    // sign-in tests exercise the actual token path.
    verifyToken: (token) => {
      if (USERS[token]) return USERS[token];
      return verifyAccess(token);
    },
  });

  mountRoutes(app, { session: { rateLimited: false } });


  app.finish();

  return { app, store, files, razorpay, leegality };
}

/** A request against the app with no server and no socket. */
// `headers` is for the few things that ride on a header rather than in the
// body — viewing the portal as a role is the only one so far.
/**
 * `raw: true` sends `body` as the string it already is, rather than
 * re-serialising it. The webhook verifies a signature over the exact bytes
 * received, so a test that let JSON.stringify rewrite them would be signing
 * one body and sending another — and would "prove" the check works by
 * failing for the wrong reason.
 */
export async function call(app, method, url, { as, body, headers, raw = false } = {}) {
  const { createServer } = await import('node:http');
  const server = createServer(app);
  await new Promise((r) => server.listen(0, r));
  const { port } = server.address();
  try {
    const res = await fetch(`http://127.0.0.1:${port}${url}`, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(as ? { authorization: `Bearer ${as}` } : {}),
        ...(headers ?? {}),
      },
      body: body === undefined ? undefined : (raw ? body : JSON.stringify(body)),
    });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { json = { raw: text }; }
    return { status: res.status, body: json };
  } finally {
    server.close();
  }
}

/**
 * Upload a real file, as multipart, over a real socket.
 *
 * The upload path streams and never holds a whole file, so a test that
 * stubbed the stream would be testing something else entirely. This posts
 * actual bytes at an actual listening server, which is the only way the
 * busboy limits, the hash and the clean-up on refusal are exercised at all.
 */
export async function upload(app, url, { as, bytes, filename, contentType, note } = {}) {
  const { createServer } = await import('node:http');
  const server = createServer(app);
  await new Promise((r) => server.listen(0, r));
  const { port } = server.address();
  const boundary = '----avmtest' + Math.random().toString(16).slice(2);

  const head = Buffer.from(
    `--${boundary}\r\n`
    + `Content-Disposition: form-data; name="file"; filename="${filename}"\r\n`
    + `Content-Type: ${contentType}\r\n\r\n`,
  );
  const mid = note
    ? Buffer.from(`\r\n--${boundary}\r\nContent-Disposition: form-data; name="note"\r\n\r\n${note}`)
    : Buffer.alloc(0);
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  const payload = Buffer.concat([head, bytes, mid, tail]);

  try {
    const res = await fetch(`http://127.0.0.1:${port}${url}`, {
      method: 'POST',
      headers: {
        'content-type': `multipart/form-data; boundary=${boundary}`,
        'content-length': String(payload.length),
        ...(as ? { authorization: `Bearer ${as}` } : {}),
      },
      body: payload,
    });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { json = { raw: text }; }
    return { status: res.status, body: json };
  } finally {
    server.close();
  }
}

/** The same, for reading the bytes back out. */
export async function download(app, url, { as } = {}) {
  const { createServer } = await import('node:http');
  const server = createServer(app);
  await new Promise((r) => server.listen(0, r));
  const { port } = server.address();
  try {
    const res = await fetch(`http://127.0.0.1:${port}${url}`, {
      headers: as ? { authorization: `Bearer ${as}` } : {},
    });
    const buf = Buffer.from(await res.arrayBuffer());
    return {
      status: res.status,
      bytes: buf,
      contentType: res.headers.get('content-type'),
      disposition: res.headers.get('content-disposition'),
    };
  } finally {
    server.close();
  }
}
