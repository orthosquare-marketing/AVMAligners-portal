// The portal, running, with no MongoDB.
//
// The same app, routes and rules as production, on the in-memory store, with
// sample data and planted faults. For looking at the interface and for
// showing somebody the refusals without setting up a database first.
//
//   node scripts/dev-no-db.mjs    then open http://localhost:4000
//
// Sign in as  admin@avmsmiles.com  or  coastal@example.com
// Password    CorrectHorse99

import path from 'node:path';
import { createApi } from '../packages/api/src/app.js';
import { memoryStore } from '../packages/api/src/store.js';
import { verifyAccess, hashPassword } from '../packages/api/src/auth.js';
import { sessionRoutes } from '../packages/api/src/routes/session.js';
import { userRoutes, roleRoutes } from '../packages/api/src/routes/users.js';
import { caseRoutes } from '../packages/api/src/routes/cases.js';
import { partnerRoutes } from '../packages/api/src/routes/partners.js';
import { planRoutes } from '../packages/api/src/routes/plans.js';
import { priceListRoutes, leadRoutes, territoryRoutes } from '../packages/api/src/routes/commercial.js';
import { dentistRoutes, patientRoutes } from '../packages/api/src/routes/people.js';

process.env.JWT_SECRET ??= 'development-only-secret-not-for-anything-real';
process.env.BCRYPT_COST ??= '8';

const hash = await hashPassword('CorrectHorse99');
const person = (id, name, email, role, extra = {}) => ({
  _id: id, name, email, role, password_hash: hash, state: 'active',
  failed_sign_ins: 0, locked_until: null, must_change_password: false,
  created_at: new Date(), created_by: 'u-01', ...extra,
});

const store = memoryStore({
  users: [
    person('u-01', 'Super Admin', 'super@avmsmiles.com', 'super_admin'),
    person('u-02', 'Admin', 'admin@avmsmiles.com', 'admin'),
    person('u-03', 'Management', 'management@avmsmiles.com', 'management'),
    person('u-07', 'Coastal Dental Supplies', 'coastal@example.com', 'partner', { partner_id: 'p-coastal' }),
    person('u-08', 'Northline Dental', 'northline@example.com', 'partner', { partner_id: 'p-northline' }),
    person('u-18', 'Accounts', 'accounts@avmsmiles.com', 'accounts'),
    person('u-09', 'Dr. A', 'ortho@avmsmiles.com', 'orthodontist'),
    person('u-10', 'Planner', 'planner@avmsmiles.com', 'planner'),
    person('u-04', 'Call Centre', 'bizdev@avmsmiles.com', 'bizdev'),
  ],
  cases: [
    { _id: 'c-884', ref: 'AVM-2026-0884', partner_id: 'p-coastal', state: 'created',
      patient_id: 'pt-1', dentist_id: 'd-1', supply_type: 'full', product: 'aligner',
      prescription: 'rx-884', records: ['scan-u', 'scan-l'], patient_name: 'Sample Patient A',
      cost_paise: 1850000, machine_id: 'm-t1', created_at: new Date('2026-11-20'), created_by: 'u-07' },
    // Planted: no prescription, so it cannot be marked records complete.
    { _id: 'c-901', ref: 'AVM-2026-0901', partner_id: 'p-coastal', state: 'created',
      patient_id: 'pt-2', dentist_id: 'd-1', supply_type: 'full', product: 'aligner',
      prescription: null, records: ['scan-u', 'scan-l'], patient_name: 'Sample Patient B',
      cost_paise: 1850000, created_at: new Date('2026-11-21'), created_by: 'u-07' },
    { _id: 'c-869', ref: 'AVM-2026-0869', partner_id: 'p-coastal', state: 'approved',
      patient_id: 'pt-4', dentist_id: 'd-1', supply_type: 'phased', product: 'aligner',
      prescription: 'rx-869', records: ['scan-u', 'scan-l'], plan_id: 'pl-3',
      patient_name: 'Sample Patient D', cost_paise: 2240000,
      created_at: new Date('2026-11-18'), created_by: 'u-07' },
    { _id: 'c-877', ref: 'AVM-2026-0877', partner_id: 'p-northline', state: 'in_planning',
      patient_id: 'pt-3', dentist_id: 'd-9', supply_type: 'phased', product: 'aligner',
      prescription: 'rx-877', records: ['scan-u'], plan_id: 'pl-9',
      patient_name: 'Sample Patient C', cost_paise: 1980000,
      created_at: new Date('2026-11-19'), created_by: 'u-08' },
  ],
  plans: [
    { _id: 'pl-3', case_id: 'c-869', state: 'approved', approval_id: 'ap-1', approved_by: 'u-09' },
    // Planted: approved with no sealed approval behind it.
    { _id: 'pl-9', case_id: 'c-877', state: 'approved', approval_id: null, approved_by: 'u-09' },
  ],
  partners: [
    { _id: 'p-coastal', ref: 'CP-0001', name: 'Coastal Dental Supplies', type: 'distributor',
      white_label: false, territory: 'south', city: 'Chennai', state: 'live',
      reviewed_by: 'u-05', gstin: '33AAAAA0000A1Z5', agreement: 'ag-1', nda: 'nda-1',
      credit_limit_paise: 50000000, created_at: new Date('2026-10-02'), created_by: 'u-06' },
    { _id: 'p-northline', ref: 'CP-0004', name: 'Northline Dental', type: 'distributor',
      white_label: false, territory: 'north', city: 'Delhi', state: 'live',
      reviewed_by: 'u-05', gstin: '07DDDDD0000D1Z5', agreement: 'ag-4', nda: 'nda-4',
      credit_limit_paise: 30000000, created_at: new Date('2026-10-01'), created_by: 'u-06' },
    { _id: 'p-dentique', ref: 'CP-0002', name: 'Dentique', type: 'channel_partner',
      white_label: true, territory: 'west', city: 'Pune', state: 'in_onboarding',
      reviewed_by: 'u-05', gstin: '27BBBBB0000B1Z5', agreement: 'ag-2', nda: null,
      credit_limit_paise: 0, created_at: new Date('2026-11-12'), created_by: 'u-06' },
    { _id: 'p-smilenest', ref: 'CP-0003', name: 'SmileNest', type: 'oem',
      white_label: true, territory: 'west', city: 'Mumbai', state: 'in_onboarding',
      reviewed_by: null, gstin: '27CCCCC0000C1Z5', agreement: 'ag-3', nda: 'nda-3',
      credit_limit_paise: 0, created_at: new Date('2026-11-14'), created_by: 'u-06' },
  ],
  dentists: [
    { _id: 'd-1', ref: 'DR-00001', partner_id: 'p-coastal', name: 'Dr. A. Rao',
      registration_number: 'TN-1234', clinic: 'ClearCoast Dental', city: 'Chennai',
      state: 'active', created_at: new Date(), created_by: 'u-07' },
    { _id: 'd-2', ref: 'DR-00002', partner_id: 'p-coastal', name: 'Dr. S. Menon',
      registration_number: 'TN-4471', clinic: 'Dentique', city: 'Coimbatore',
      state: 'inactive', created_at: new Date(), created_by: 'u-07' },
    { _id: 'd-9', ref: 'DR-00009', partner_id: 'p-northline', name: 'Dr. B. Singh',
      registration_number: 'DL-7781', clinic: 'Northline Clinic', city: 'Delhi',
      state: 'active', created_at: new Date(), created_by: 'u-08' },
  ],
  patients: [
    { _id: 'pt-1', ref: 'PT-000001', partner_id: 'p-coastal', patient_code: 'CO-001',
      patient_name: 'Sample Patient A', patient_age: 31, guardian_name: null,
      consent: true, state: 'in_treatment', created_at: new Date(), created_by: 'u-07' },
    { _id: 'pt-2', ref: 'PT-000002', partner_id: 'p-coastal', patient_code: 'CO-002',
      patient_name: 'Sample Patient B', patient_age: 14, guardian_name: 'Sample Guardian',
      consent: true, state: 'active', created_at: new Date(), created_by: 'u-07' },
    { _id: 'pt-4', ref: 'PT-000004', partner_id: 'p-coastal', patient_code: 'PT-000004',
      patient_name: null, patient_age: null, guardian_name: null,
      consent: true, state: 'erased', erased_at: new Date('2026-11-28'),
      created_at: new Date(), created_by: 'u-07' },
    { _id: 'pt-3', ref: 'PT-000003', partner_id: 'p-northline', patient_code: 'NL-001',
      patient_name: 'Sample Patient C', patient_age: 44,
      consent: true, state: 'active', created_at: new Date(), created_by: 'u-08' },
  ],
  plans: [
    { _id: 'pl-1', case_id: 'c-869', partner_id: 'p-coastal', version: 1,
      state: 'waiting_approval', planner_id: 'u-10', setup_file: 'setup-1',
      upper_count: 18, lower_count: 16, ipr_chart: { '13-12': 0.2 }, attachments: [],
      created_at: new Date('2026-11-24'), created_by: 'u-10' },
    { _id: 'pl-3', case_id: 'c-884', partner_id: 'p-coastal', version: 1,
      state: 'approved', planner_id: 'u-10', approval_id: 'ap-1', approved_by: 'u-09',
      setup_file: 'setup-3', upper_count: 22, lower_count: 20, attachments: [],
      created_at: new Date('2026-11-19'), created_by: 'u-10' },
    { _id: 'pl-9', case_id: 'c-877', partner_id: 'p-northline', version: 1,
      state: 'approved', planner_id: 'u-10', approval_id: null, approved_by: 'u-09',
      setup_file: 'setup-9', upper_count: 16, lower_count: 14, attachments: [],
      created_at: new Date('2026-11-18'), created_by: 'u-10' },
    { _id: 'pl-2', case_id: 'c-901', partner_id: 'p-coastal', version: 1,
      state: 'draft', planner_id: 'u-10', setup_file: null,
      upper_count: null, lower_count: null, attachments: [],
      created_at: new Date('2026-11-25'), created_by: 'u-10' },
  ],
  approvals: [
    { _id: 'ap-1', at: new Date('2026-11-20'), plan_id: 'pl-3', plan_version: 1,
      case_ref: 'AVM-2026-0884', approver_name: 'Dr. A', approver_registration: 'MH-DC-44120',
      payload_fingerprint: 'seeded', upper_count: 22, lower_count: 20,
      password_reentered: true, actor_id: 'u-09', actor_role: 'orthodontist',
      created_by: 'u-09', release: '0.1.0-dev' },
  ],
  leads: [
    { _id: 'l-1', name: 'Smile Studio', city: 'Nashik', source: 'meta',
      campaign_tag: 'b2b-nov', state: 'new', territory: 'west', contact_consent: true,
      call_outcomes: [], owner_id: 'u-04', next_follow_up: new Date('2026-12-01'),
      created_at: new Date('2026-11-27'), created_by: 'u-04' },
    { _id: 'l-2', name: 'Bright Dental', city: 'Surat', source: 'webinar',
      state: 'contacted', territory: 'west', contact_consent: true, owner_id: 'u-04',
      call_outcomes: [{ at: new Date('2026-11-28'), by: 'u-04', outcome: 'interested' }],
      next_follow_up: new Date('2026-12-02'),
      created_at: new Date('2026-11-26'), created_by: 'u-04' },
    { _id: 'l-5', name: 'Orchid Dental', city: 'Thane', source: 'referral',
      state: 'qualified', territory: 'west', contact_consent: true, owner_id: 'u-04',
      call_outcomes: [{ outcome: 'interested' }],
      created_at: new Date('2026-11-25'), created_by: 'u-04' },
  ],
  price_lists: [
    { _id: 'prl-1', name: 'Distributor full 2026-10', customer_type: 'distributor',
      supply_type: 'full', state: 'live', in_force_from: new Date('2026-10-01'),
      rates: [{ product: 'aligner', rate_paise: 1850000 }, { product: 'retainer', rate_paise: 325000 }],
      approved_by: 'u-02', created_at: new Date('2026-09-20'), created_by: 'u-18' },
    { _id: 'prl-2', name: 'Distributor full 2026-12', customer_type: 'distributor',
      supply_type: 'full', state: 'draft', in_force_from: new Date('2026-12-01'),
      rates: [{ product: 'aligner', rate_paise: 1950000 }],
      created_at: new Date('2026-11-25'), created_by: 'u-18' },
    { _id: 'prl-3', name: 'OEM phased 2026-07', customer_type: 'oem',
      supply_type: 'phased', state: 'superseded', in_force_from: new Date('2026-07-01'),
      rates: [{ product: 'aligner', rate_paise: 1740000 }], superseded_by: 'prl-1',
      created_at: new Date('2026-06-20'), created_by: 'u-18' },
  ],
  territories: [],
  quality_results: [], refresh_tokens: [], sequences: [],
});

store.events = [];
store.audit = async (e) => { store.events.push(e); };

const app = createApi({
  store,
  release: '0.1.0-dev',
  verifyToken: verifyAccess,
  webRoot: path.resolve('apps/web/dist'),
});

app.use('/api/session', sessionRoutes({ rateLimited: false }));
app.use('/api/users', userRoutes());
app.use('/api/roles', roleRoutes());
app.use('/api/partners', partnerRoutes());
app.use('/api/dentists', dentistRoutes());
app.use('/api/patients', patientRoutes());
app.use('/api/cases', caseRoutes());
app.use('/api/plans', planRoutes());
app.use('/api/price-lists', priceListRoutes());
app.use('/api/leads', leadRoutes());
app.use('/api/territories', territoryRoutes());
app.finish();

const port = parseInt(process.env.PORT ?? '4000', 10);
app.listen(port, () => console.log(`AVMAligners dev on http://localhost:${port} (no database)`));
