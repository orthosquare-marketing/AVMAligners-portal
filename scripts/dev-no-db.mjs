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
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { createApi } from '../packages/api/src/app.js';
import { memoryStore } from '../packages/api/src/store.js';
import { verifyAccess, hashPassword } from '../packages/api/src/auth.js';
import {
  seqKey, REFS, ALIGNER, PRODUCT_KEYS, UNPRICED_PAISE, OEM_PREMIUM,
} from '../packages/core/src/index.js';

/**
 * One rate per product: ₹700 for an aligner, ₹1 for everything Gaurav has
 * not priced. The same shape scripts/demo-data.mjs writes, so what a walk
 * sees on the dev portal is what Accounts sees on the real one.
 */
const DEV_ALIGNER = 70000;   // ₹700 for a distributor

/**
 * One rate per product. ₹700 for an aligner on a distributor list; on an OEM
 * list, Gaurav's premium of 06-12-2026 — 10% on a plain box, 15% on a printed
 * one, and the printed rate again on a custom one, whose branding is charged
 * separately. Everything he has not priced sits at ₹1 and the screen says
 * "Not priced yet".
 */
const devRates = (customerType = 'distributor', boxLevel = null) => {
  const aligner = customerType === 'oem'
    ? Math.round(DEV_ALIGNER * (1 + (OEM_PREMIUM[boxLevel] ?? 0)) / 100) * 100
    : DEV_ALIGNER;
  return PRODUCT_KEYS.map((product) => ({
    product,
    rate_paise: product === ALIGNER ? aligner : UNPRICED_PAISE,
    slabs: [],
  }));
};
import { mountRoutes } from '../packages/api/src/routes/index.js';
import { memoryFiles } from '../packages/api/src/files.js';
import { memoryGateway } from '../packages/api/src/razorpay.js';
import { memoryLeegality } from '../packages/api/src/leegality.js';
import { SAMPLE_FILM_MP4, SAMPLE_PAPER_PDF, SAMPLE_RECORD_JPG } from './sample-files.mjs';

/** Papers actually signed, which is what the go-live guard counts now. A
 *  partner with none of these cannot be made live however complete the rest
 *  of the record looks.
 *
 *  The file id carries the partner, because a file record is scoped to one
 *  partner. Five partners sharing one `f-agreement` meant one signed
 *  agreement standing in for all of them, which is exactly the record a
 *  partner must never be served. */
const signedPapers = (partnerId, papers, who = 'u-05') => papers.map((paper) => ({
  paper,
  document_id: `doc-${partnerId}-${paper}`,
  state: 'signed',
  sent_at: new Date('2026-11-20'),
  sent_by: who,
  signed_at: new Date('2026-11-22'),
  signed_by_name: 'Sample Signatory',
  file_id: `f-${partnerId}-${paper}`,
  sandbox: true,
}));


/** The sample files, named once. The file records, the bytes and the pointers
 *  on the plans and the partners are all built from these two lists, so there
 *  is no way to add one and forget the other. */
const PLAN_FILMS = [
  // Uploaded the day its plan was drawn, so the film is never older than
  // the plan it belongs to.
  { id: 'f-plan-1', plan_id: 'pl-1', case_id: 'c-869', partner_id: 'p-coastal', dentist_id: 'd-1', on: '2026-11-24' },
  { id: 'f-plan-3', plan_id: 'pl-3', case_id: 'c-869', partner_id: 'p-coastal', dentist_id: 'd-1', on: '2026-11-19' },
  { id: 'f-plan-6', plan_id: 'pl-6', case_id: 'c-860', partner_id: 'p-coastal', dentist_id: 'd-1', on: '2026-11-15' },
  { id: 'f-plan-7', plan_id: 'pl-7', case_id: 'c-870', partner_id: 'p-coastal', dentist_id: 'd-1', on: '2026-11-21' },
  { id: 'f-plan-9', plan_id: 'pl-9', case_id: 'c-877', partner_id: 'p-northline', dentist_id: 'd-9', on: '2026-11-18' },
];

const PARTNER_PAPERS = [
  { partner_id: 'p-coastal', paper: 'agreement' }, { partner_id: 'p-coastal', paper: 'nda' },
  { partner_id: 'p-northline', paper: 'agreement' }, { partner_id: 'p-northline', paper: 'nda' },
  { partner_id: 'p-dentique', paper: 'agreement' },
  { partner_id: 'p-smilenest', paper: 'agreement' }, { partner_id: 'p-smilenest', paper: 'nda' },
  { partner_id: 'p-aligno', paper: 'agreement' }, { partner_id: 'p-aligno', paper: 'nda' },
].map((r) => ({ ...r, id: `f-${r.partner_id}-${r.paper}` }));

/** How each sample case got where it is.
 *
 * A case keeps only its current state; every move it made is in the audit
 * register, and the timeline is built from those. Without these rows the
 * dev portal shows six cases that have apparently never moved, which is
 * exactly the screen nobody can check.
 *
 * Written out per case rather than generated, because each one tells a
 * different story and a reader should be able to see which.
 */
const CASE_HISTORY = {
  // raised on · by · then every move, with its date and who made it.
  'AVM-2026-0884': { raised: '2026-11-20', by: 'Dr. A. Rao', moves: [] },
  'AVM-2026-0901': { raised: '2026-11-21', by: 'Dr. A. Rao', moves: [] },
  'AVM-2026-0877': { raised: '2026-11-19', by: 'Dr. N. Iyer', moves: [
    ['records_complete', '2026-11-20', 'Dr. N. Iyer'],
    ['in_planning', '2026-11-21', 'Planning Desk'],
  ] },
  'AVM-2026-0869': { raised: '2026-11-18', by: 'Dr. A. Rao', moves: [
    ['records_complete', '2026-11-19', 'Dr. A. Rao'],
    ['in_planning', '2026-11-20', 'Planning Desk'],
    ['approved', '2026-11-24', 'Dr. A. Rao'],
  ] },
  'AVM-2026-0870': { raised: '2026-11-17', by: 'Dr. A. Rao', moves: [
    ['records_complete', '2026-11-18', 'Dr. A. Rao'],
    ['in_planning', '2026-11-19', 'Planning Desk'],
    ['approved', '2026-11-22', 'Dr. A. Rao'],
    ['released', '2026-11-23', 'Coastal Dental Supplies'],
  ] },
  // Added 07-12-2026 with the factory floor (M30): a case the factory is
  // making right now, so Manthan's board has a row in the middle of the
  // chain and not only one waiting at each end.
  'AVM-2026-0872': { raised: '2026-11-25', by: 'Dr. A. Rao', moves: [
    ['records_complete', '2026-11-26', 'Dr. A. Rao'],
    ['in_planning', '2026-11-27', 'Planning Desk'],
    ['approved', '2026-12-01', 'Dr. A. Rao'],
    ['released', '2026-12-03', 'Coastal Dental Supplies'],
    ['in_production', '2026-12-04', 'Manthan G.'],
  ] },
  'AVM-2026-0860': { raised: '2026-11-10', by: 'Dr. A. Rao', moves: [
    ['records_complete', '2026-11-11', 'Dr. A. Rao'],
    ['in_planning', '2026-11-12', 'Planning Desk'],
    ['approved', '2026-11-16', 'Dr. A. Rao'],
    ['released', '2026-11-17', 'Coastal Dental Supplies'],
    ['in_production', '2026-11-19', 'Manthan G.'],
    ['dispatched', '2026-11-29', 'Dispatch Desk'],
    ['delivered', '2026-12-01', 'Logistics'],
  ] },
};
/** The patient records on each case that got past `created`.
 *
 * The timeline counts these rather than keeping a number, so a case marked
 * records complete with nothing on file showed "0 records" — the counted
 * figure contradicting the state beside it. Six views per case, which is
 * what a dentist actually uploads.
 */
const VIEWS = ['frontal', 'upper-occlusal', 'lower-occlusal', 'right-buccal', 'left-buccal', 'opg'];

const CASE_RECORDS = [
  { case_id: 'c-869', partner_id: 'p-coastal', dentist_id: 'd-1', on: '2026-11-19' },
  { case_id: 'c-870', partner_id: 'p-coastal', dentist_id: 'd-1', on: '2026-11-18' },
  { case_id: 'c-860', partner_id: 'p-coastal', dentist_id: 'd-1', on: '2026-11-11' },
  { case_id: 'c-877', partner_id: 'p-northline', dentist_id: 'd-9', on: '2026-11-20' },
].flatMap((c) => VIEWS.map((view) => ({
  ...c, view, id: `f-${c.case_id}-${view}`,
})));

const sha = (b) => createHash('sha256').update(b).digest('hex');
const FILM_SHA = sha(SAMPLE_FILM_MP4);
const PAPER_SHA = sha(SAMPLE_PAPER_PDF);
const RECORD_SHA = sha(SAMPLE_RECORD_JPG);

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
    // The OEM seats. One per box way, so each of the three can be walked.
    person('u-31', 'Boxcraft Aligners', 'boxcraft@example.com', 'partner', { partner_id: 'p-boxcraft' }),
    person('u-32', 'Pressmark Dental', 'pressmark@example.com', 'partner', { partner_id: 'p-pressmark' }),
    person('u-33', 'Dentique', 'dentique@example.com', 'partner', { partner_id: 'p-dentique' }),
    person('u-18', 'Accounts', 'accounts@avmsmiles.com', 'accounts'),
    person('u-09', 'Dr. A', 'planninglead@avmsmiles.com', 'planning_lead'),
    // The treating dentist, who seals the approval from 03-12-2026.
    // Marketing, 07-12-2026: one screen, and the offers on it are theirs to
    // run. Here so the screens walk opens it — a login nobody opens is a
    // login nobody has looked at.
    person('u-23', 'Marketing', 'marketing@avmsmiles.com', 'marketing'),
    person('u-22', 'Dr. A. Rao', 'dentist@example.com', 'dentist', { dentist_id: 'd-1' }),
    // A dentist who also buys from us, 06-12-2026. Gaurav asked whether a
    // dentist can become a channel partner — yes — and then asked not to make
    // it two logins. So one login, two seats, and the switch is in the
    // account menu. She treats at her own chair (d-3) and runs the Northline
    // account (p-northline); the seat she is in replaces her role for the
    // whole request, so she is never in both at once.
    //
    // Here rather than only in a test, because the screens walk opens every
    // login's own menu and a seat nobody opens is a seat nobody has looked at.
    person('u-30', 'Dr. R. Iyer', 'both@example.com', 'partner', {
      partner_id: 'p-northline', dentist_id: 'd-3', second_seat: 'dentist',
    }),
    person('u-10', 'Planner', 'planner@avmsmiles.com', 'planner'),
    person('u-04', 'Call Centre', 'bizdev@avmsmiles.com', 'bizdev'),
    person('u-21', 'BD Head', 'bdhead@avmsmiles.com', 'bizdev_head'),
    person('u-05', 'Sales Head', 'saleshead@avmsmiles.com', 'sales_head', { territories: ['West'] }),
    person('u-06', 'Sales Member', 'sales@avmsmiles.com', 'sales_member'),
    person('u-20', 'Program Head', 'programhead@avmsmiles.com', 'sales_program_head'),
    // The whole factory under one head, from 05-12-2026.
    person('u-24', 'Manthan G.', 'factory@avmsmiles.com', 'factory_head'),
    person('u-13', 'Production Head', 'production@avmsmiles.com', 'production_head'),
    person('u-14', 'Operator', 'operator@avmsmiles.com', 'operator', { stations: ['trim-1'] }),
    person('u-15', 'Quality Check', 'quality@avmsmiles.com', 'quality'),
    person('u-12', 'Inventory', 'stores@avmsmiles.com', 'inventory'),
    person('u-11', 'Purchase', 'purchase@avmsmiles.com', 'purchase'),
    person('u-16', 'Dispatch', 'dispatch@avmsmiles.com', 'dispatch'),
    person('u-17', 'Logistics', 'logistics@avmsmiles.com', 'logistics'),
    person('u-19', 'Support', 'support@avmsmiles.com', 'support'),
  ],
  cases: [
    { _id: 'c-884', ref: 'AVM-2026-0884', partner_id: 'p-coastal', state: 'created',
      patient_id: 'pt-1', dentist_id: 'd-1', supply_type: 'full', product: 'aligner',
      prescription: 'rx-884', patient_name: 'Sample Patient A',
      rx: { chief_concern: 'Crowding, upper anteriors', aligners_expected: 24, canine_right: 'class_1', canine_left: 'class_2', molar_right: 'class_1', molar_left: 'class_1', overbite: 'decrease', overjet: 'maintain', midline_upper: 'maintain', midline_lower: 'maintain', arch_form_upper: 'expand', arch_form_lower: 'maintain', crossbite: [], ipr: 'anterior_only', attachments: 'as_needed', do_not_move: ['16'], extractions: [] },
      cost_paise: 1850000, machine_id: 'm-t1', created_at: new Date('2026-11-20'), created_by: 'u-07' },
    // Planted: no prescription, so it cannot be marked records complete.
    { _id: 'c-901', ref: 'AVM-2026-0901', partner_id: 'p-coastal', state: 'created',
      patient_id: 'pt-2', dentist_id: 'd-1', supply_type: 'full', product: 'aligner',
      prescription: null, patient_name: 'Sample Patient B',
      cost_paise: 1850000, created_at: new Date('2026-11-21'), created_by: 'u-07' },
    { _id: 'c-869', ref: 'AVM-2026-0869', partner_id: 'p-coastal', state: 'approved',
      patient_id: 'pt-1', dentist_id: 'd-1', supply_type: 'phased', product: 'aligner',
      prescription: 'rx-869',
      rx: { chief_concern: 'Crowding, upper anteriors', aligners_expected: 24, canine_right: 'class_1', canine_left: 'class_2', molar_right: 'class_1', molar_left: 'class_1', overbite: 'decrease', overjet: 'maintain', midline_upper: 'maintain', midline_lower: 'maintain', arch_form_upper: 'expand', arch_form_lower: 'maintain', crossbite: [], ipr: 'anterior_only', attachments: 'as_needed', do_not_move: ['16'], extractions: [] },
      patient_name: 'Sample Patient D', cost_paise: 2240000,
      created_at: new Date('2026-11-18'), created_by: 'u-07' },
    // The two stages added 05-12-2026, so the board shows them: one waiting
    // on the factory with the partner's sets already paid for, one that
    // reached the clinic but is not on a patient yet.
    { _id: 'c-870', ref: 'AVM-2026-0870', partner_id: 'p-coastal', state: 'released',
      patient_id: 'pt-2', dentist_id: 'd-1', supply_type: 'full', product: 'aligner',
      prescription: 'rx-870',
      rx: { chief_concern: 'Crowding, upper anteriors', aligners_expected: 24, canine_right: 'class_1', canine_left: 'class_2', molar_right: 'class_1', molar_left: 'class_1', overbite: 'decrease', overjet: 'maintain', midline_upper: 'maintain', midline_lower: 'maintain', arch_form_upper: 'expand', arch_form_lower: 'maintain', crossbite: [], ipr: 'anterior_only', attachments: 'as_needed', do_not_move: ['16'], extractions: [] },
      patient_name: 'Sample Patient E', cost_paise: 2100000,
      created_at: new Date('2026-11-17'), created_by: 'u-07' },
    { _id: 'c-872', ref: 'AVM-2026-0872', partner_id: 'p-coastal', state: 'in_production',
      patient_id: 'pt-1', dentist_id: 'd-1', supply_type: 'full', product: 'aligner',
      prescription: 'rx-872', needed_by: new Date('2026-12-14'),
      rx: { chief_concern: 'Crowding, upper anteriors', aligners_expected: 24, canine_right: 'class_1', canine_left: 'class_2', molar_right: 'class_1', molar_left: 'class_1', overbite: 'decrease', overjet: 'maintain', midline_upper: 'maintain', midline_lower: 'maintain', arch_form_upper: 'expand', arch_form_lower: 'maintain', crossbite: [], ipr: 'anterior_only', attachments: 'as_needed', do_not_move: ['16'], extractions: [] },
      patient_name: 'Sample Patient E', cost_paise: 2170000,
      state_changed_at: new Date('2026-12-04'),
      created_at: new Date('2026-11-25'), created_by: 'u-07' },
    { _id: 'c-860', ref: 'AVM-2026-0860', partner_id: 'p-coastal', state: 'delivered',
      patient_id: 'pt-4', dentist_id: 'd-1', supply_type: 'full', product: 'aligner',
      prescription: 'rx-860',
      rx: { chief_concern: 'Crowding, upper anteriors', aligners_expected: 24, canine_right: 'class_1', canine_left: 'class_2', molar_right: 'class_1', molar_left: 'class_1', overbite: 'decrease', overjet: 'maintain', midline_upper: 'maintain', midline_lower: 'maintain', arch_form_upper: 'expand', arch_form_lower: 'maintain', crossbite: [], ipr: 'anterior_only', attachments: 'as_needed', do_not_move: ['16'], extractions: [] },
      patient_name: 'Sample Patient F', cost_paise: 1960000,
      created_at: new Date('2026-11-10'), created_by: 'u-07' },
    { _id: 'c-877', ref: 'AVM-2026-0877', partner_id: 'p-northline', state: 'in_planning',
      patient_id: 'pt-3', dentist_id: 'd-9', supply_type: 'phased', product: 'aligner',
      prescription: 'rx-877',
      rx: { chief_concern: 'Crowding, upper anteriors', aligners_expected: 24, canine_right: 'class_1', canine_left: 'class_2', molar_right: 'class_1', molar_left: 'class_1', overbite: 'decrease', overjet: 'maintain', midline_upper: 'maintain', midline_lower: 'maintain', arch_form_upper: 'expand', arch_form_lower: 'maintain', crossbite: [], ipr: 'anterior_only', attachments: 'as_needed', do_not_move: ['16'], extractions: [] },
      patient_name: 'Sample Patient C', cost_paise: 1980000,
      created_at: new Date('2026-11-19'), created_by: 'u-08' },
  ],
  partners: [
    { _id: 'p-coastal', ref: 'CP-0001', name: 'Coastal Dental Supplies', engagements: [{ kind: 'distributor' }], territory: 'south', city: 'Chennai', state: 'live',
      reviewed_by: 'u-05', reviewed_at: new Date('2026-11-28'), gstin: '33AAAAA0000A1Z5', esigns: signedPapers('p-coastal', ['agreement', 'nda']),
      credit_limit_paise: 0, created_at: new Date('2026-10-02'), created_by: 'u-06' },
    { _id: 'p-northline', ref: 'CP-0004', name: 'Northline Dental', engagements: [{ kind: 'distributor' }], territory: 'north', city: 'Delhi', state: 'live',
      reviewed_by: 'u-05', reviewed_at: new Date('2026-11-28'), gstin: '07DDDDD0000D1Z5', esigns: signedPapers('p-northline', ['agreement', 'nda']),
      credit_limit_paise: 0, created_at: new Date('2026-10-01'), created_by: 'u-06' },
    { _id: 'p-dentique', ref: 'CP-0002', name: 'Dentique', engagements: [{ kind: 'oem', box_level: 'custom' }], territory: 'West', city: 'Pune', state: 'in_onboarding',
      reviewed_by: 'u-05', reviewed_at: new Date('2026-11-28'), gstin: '27BBBBB0000B1Z5', esigns: signedPapers('p-dentique', ['agreement']),
      credit_limit_paise: 0, created_at: new Date('2026-11-12'), created_by: 'u-06' },
    // The three OEM box ways, live, each with its own login below.
    //
    // Added 07-12-2026. Until then every live partner in the dev data was a
    // distributor and the two OEM accounts were stuck in onboarding with no
    // login between them, so the OEM half of this business — three box
    // ways, three prices, a brand kit, a setup fee and a per-box charge —
    // had never been opened by anybody from the seat that lives in it.
    { _id: 'p-boxcraft', ref: 'CP-0009', name: 'Boxcraft Aligners',
      engagements: [{ kind: 'oem', box_level: 'plain' }],
      territory: 'West', city: 'Nashik', state: 'live',
      reviewed_by: 'u-05', reviewed_at: new Date('2026-11-20'), gstin: '27EEEEE0000E1Z5',
      esigns: signedPapers('p-boxcraft', ['agreement', 'nda']),
      credit_limit_paise: 0, created_at: new Date('2026-10-05'), created_by: 'u-06' },
    { _id: 'p-pressmark', ref: 'CP-0010', name: 'Pressmark Dental',
      engagements: [{ kind: 'oem', box_level: 'printed' }],
      territory: 'West', city: 'Surat', state: 'live',
      reviewed_by: 'u-05', reviewed_at: new Date('2026-11-20'), gstin: '24FFFFF0000F1Z5',
      esigns: signedPapers('p-pressmark', ['agreement', 'nda']),
      credit_limit_paise: 0, created_at: new Date('2026-10-05'), created_by: 'u-06' },
    { _id: 'p-smilenest', ref: 'CP-0003', name: 'SmileNest', engagements: [{ kind: 'oem', box_level: 'custom' }], territory: 'West', city: 'Mumbai', state: 'in_onboarding',
      reviewed_by: null, gstin: '27CCCCC0000C1Z5', esigns: signedPapers('p-smilenest', ['agreement', 'nda']),
      credit_limit_paise: 0, created_at: new Date('2026-11-14'), created_by: 'u-06' },
    // Reviewed, complete, and proposed by the program head: Admin's step.
    // Without one of these in the sample set, the fourth step of the
    // empanelment has nothing to show and nobody would see it.
    { _id: 'p-aligno', ref: 'CP-0005', name: 'Aligno Dental Depot', engagements: [{ kind: 'distributor' }], territory: 'West', city: 'Nashik', state: 'proposed',
      reviewed_by: 'u-05', reviewed_at: new Date('2026-11-28'),
      gstin: '27EEEEE0000E1Z5', esigns: signedPapers('p-aligno', ['agreement', 'nda']),
      state_changed_at: new Date('2026-11-30'), state_changed_by: 'u-20',
      credit_limit_paise: 0, created_at: new Date('2026-11-18'), created_by: 'u-06' },
  ],
  dentists: [
    { _id: 'd-1', ref: 'DR-00001', partner_id: 'p-coastal', name: 'Dr. A. Rao',
      registration_number: 'TN-1234', state_council: 'Tamil Nadu',
      mobile: '+91 90000 10001', email: 'a.rao@example.com',
      registration_verified_at: new Date('2026-11-02'), registration_verified_by: 'u-02',
      clinic: 'ClearCoast Dental', clinic_address: '4 Mount Road, Guindy',
      city: 'Chennai', clinic_state: 'Tamil Nadu', pin_code: '600001',
      consent: true, consent_at: new Date('2026-11-01'),
      state: 'active', user_id: 'u-22',
      created_at: new Date(), created_by: 'u-07' },
    { _id: 'd-2', ref: 'DR-00002', partner_id: 'p-coastal', name: 'Dr. S. Menon',
      registration_number: 'TN-4471', state_council: 'Tamil Nadu',
      mobile: '+91 90000 10002', email: 's.menon@example.com',
      registration_verified_at: new Date('2026-11-02'), registration_verified_by: 'u-02',
      clinic: 'Dentique', clinic_address: '18 Avinashi Road, Peelamedu',
      city: 'Coimbatore', clinic_state: 'Tamil Nadu', pin_code: '641001',
      consent: true, consent_at: new Date('2026-11-01'),
      state: 'inactive', created_at: new Date(), created_by: 'u-07' },
    // Her chair. She owns the Northline account too — see the u-30 login.
    { _id: 'd-3', ref: 'DR-00003', partner_id: 'p-northline', name: 'Dr. R. Iyer',
      registration_number: 'DL-5520', state_council: 'Delhi',
      mobile: '+91 90000 10003', email: 'both@example.com',
      registration_verified_at: new Date('2026-11-02'), registration_verified_by: 'u-02',
      clinic: 'Northline Dental Care', clinic_address: '22 Ring Road, Lajpat Nagar',
      city: 'Delhi', clinic_state: 'Delhi', pin_code: '110024',
      consent: true, consent_at: new Date('2026-11-01'),
      state: 'active', user_id: 'u-30', created_at: new Date(), created_by: 'u-08' },
    { _id: 'd-9', ref: 'DR-00009', partner_id: 'p-northline', name: 'Dr. B. Singh',
      registration_number: 'DL-7781', state_council: 'Delhi',
      mobile: '+91 90000 10009', email: 'b.singh@example.com',
      registration_verified_at: new Date('2026-11-02'), registration_verified_by: 'u-02',
      // No state and no clinic address on this one, on purpose: it is the
      // dentist a parcel cannot be addressed to, and the refusal should be
      // something a person can walk into rather than only a test.
      clinic: 'Northline Clinic', city: 'Delhi', pin_code: '110001',
      consent: true, consent_at: new Date('2026-11-01'),
      state: 'active', created_at: new Date(), created_by: 'u-08' },
  ],
  patients: [
    { _id: 'pt-1', ref: 'PT-000001', partner_id: 'p-coastal', dentist_id: 'd-1', patient_code: 'CO-001',
      patient_name: 'Sample Patient A', date_of_birth: new Date('1995-04-12'), guardian_name: null,
      consent: true, state: 'in_treatment', created_at: new Date(), created_by: 'u-07' },
    { _id: 'pt-2', ref: 'PT-000002', partner_id: 'p-coastal', dentist_id: 'd-1', patient_code: 'CO-002',
      patient_name: 'Sample Patient B', date_of_birth: new Date('2012-06-20'), guardian_name: 'Sample Guardian',
      guardian_relationship: 'Mother', guardian_contact: '+91 90000 77777',
      consent: true, state: 'active', created_at: new Date(), created_by: 'u-07' },
    // One erased patient, on purpose: the DPDP right to erasure leaves the
    // case standing and takes the person out of it, and the screens have to
    // be legible when that has happened. Only one case hangs off her, from
    // 07-12-2026 — four of six did, which made every list look like the
    // portal had lost its patients when it was in fact obeying the law.
    { _id: 'pt-4', ref: 'PT-000004', partner_id: 'p-coastal', dentist_id: 'd-1', patient_code: 'PT-000004',
      patient_name: null, date_of_birth: null, guardian_name: null,
      consent: true, state: 'erased', erased_at: new Date('2026-11-28'),
      created_at: new Date(), created_by: 'u-07' },
    { _id: 'pt-3', ref: 'PT-000003', partner_id: 'p-northline', dentist_id: 'd-9', patient_code: 'NL-001',
      patient_name: 'Sample Patient C', date_of_birth: new Date('1982-09-03'),
      consent: true, state: 'active', created_at: new Date(), created_by: 'u-08' },
  ],
  // One plans array, not two. There were two, and this object literal kept
  // the later one — so the first, with the planner's working copy in it, was
  // thrown away silently by the language and the dev portal quietly had one
  // fewer plan than whoever wrote it believed.
  // Each plan belongs to the case it was drawn for, and each case points at
  // a plan of its own. Until 06-12-2026 three cases shared one plan — and
  // that plan belonged to a fourth case, which was itself still waiting for
  // its records. A case is checked against its plan now; see demo-data.
  plans: [
    // c-869, approved: the sealed version, and a refinement waiting on the
    // dentist behind it.
    { _id: 'pl-3', case_id: 'c-869', case_ref: 'AVM-2026-0869', partner_id: 'p-coastal', dentist_id: 'd-1', version: 1,
      state: 'approved', planner_id: 'u-10', approval_id: 'ap-1', approved_by: 'u-09',
      plan_file_id: 'f-plan-3', upper_count: 22, lower_count: 20, attachments: [],
      created_at: new Date('2026-11-19'), created_by: 'u-10' },
    { _id: 'pl-1', case_id: 'c-869', case_ref: 'AVM-2026-0869', partner_id: 'p-coastal', dentist_id: 'd-1', version: 2,
      state: 'waiting_approval', planner_id: 'u-10', plan_file_id: 'f-plan-1',
      upper_count: 18, lower_count: 16,
      // The chart as it is now: one row per gap, with how much and at which
      // stage. It was `{ '13-12': 0.2 }` — a shape one writer invented and
      // three readers guessed at — until the chart was built on 08-12-2026.
      ipr_chart: [
        { between: '13-12', mm: 0.2, stage: 4 },
        { between: '31-32', mm: 0.3, stage: 7 },
        { between: '41-31', mm: 0.25, stage: 7 },
      ],
      attachments: [
        { tooth: '13', stage: 4, note: null },
        { tooth: '23', stage: 4, note: null },
      ],
      // Sent back once, with the dentist's marks on two teeth, so the
      // planner's screen has something to show and the walk opens it.
      sent_back: 1,
      tooth_notes: [
        { tooth: '33', note: 'Do not move this one, it is crowned.', round: 1,
          at: new Date('2026-11-25'), by: 'u-22' },
        { tooth: '31', note: 'Too much rotation here.', round: 1,
          at: new Date('2026-11-25'), by: 'u-22' },
      ],
      created_at: new Date('2026-11-24'), created_by: 'u-10' },
    // c-870, ordered, and c-860, delivered. Both were approved on the way.
    { _id: 'pl-7', case_id: 'c-870', case_ref: 'AVM-2026-0870', partner_id: 'p-coastal', dentist_id: 'd-1', version: 1,
      state: 'approved', planner_id: 'u-10', approval_id: 'ap-7', approved_by: 'u-09',
      plan_file_id: 'f-plan-7', upper_count: 20, lower_count: 18, attachments: [],
      created_at: new Date('2026-11-21'), created_by: 'u-10' },
    { _id: 'pl-6', case_id: 'c-860', case_ref: 'AVM-2026-0860', partner_id: 'p-coastal', dentist_id: 'd-1', version: 1,
      state: 'approved', planner_id: 'u-10', approval_id: 'ap-6', approved_by: 'u-09',
      plan_file_id: 'f-plan-6', upper_count: 16, lower_count: 16, attachments: [],
      created_at: new Date('2026-11-15'), created_by: 'u-10' },
    // c-877, being planned. Planted: marked approved with no sealed
    // approval behind it, so nothing may be made from it.
    { _id: 'pl-9', case_id: 'c-877', case_ref: 'AVM-2026-0877', partner_id: 'p-northline', dentist_id: 'd-9', version: 1,
      state: 'approved', planner_id: 'u-10', approval_id: null, approved_by: 'u-09',
      plan_file_id: 'f-plan-9', upper_count: 16, lower_count: 14, attachments: [],
      created_at: new Date('2026-11-18'), created_by: 'u-10' },
    // The planner's working copy, so the whole chain — build it, send it,
    // seal it — can be walked here.
    { _id: 'pl-10', case_id: 'c-877', case_ref: 'AVM-2026-0877', partner_id: 'p-northline', dentist_id: 'd-9', version: 2,
      planner_id: 'u-10', state: 'draft', plan_file_id: null,
      upper_count: null, lower_count: null, attachments: [],
      created_at: new Date('2026-11-26'), created_by: 'u-10' },
  ],
  approvals: [
    { _id: 'ap-1', at: new Date('2026-11-24'), plan_id: 'pl-3', plan_version: 1,
      case_ref: 'AVM-2026-0869', approver_name: 'Dr. A. Rao', approver_registration: 'MH-DC-44120',
      payload_fingerprint: 'seeded', upper_count: 22, lower_count: 20,
      password_reentered: true, actor_id: 'u-22', actor_role: 'dentist',
      created_by: 'u-09', release: '0.1.0-dev' },
    { _id: 'ap-7', at: new Date('2026-11-22'), plan_id: 'pl-7', plan_version: 1,
      case_ref: 'AVM-2026-0870', approver_name: 'Dr. A. Rao', approver_registration: 'MH-DC-44120',
      payload_fingerprint: 'seeded', upper_count: 20, lower_count: 18,
      password_reentered: true, actor_id: 'u-22', actor_role: 'dentist',
      created_by: 'u-09', release: '0.1.0-dev' },
    { _id: 'ap-6', at: new Date('2026-11-16'), plan_id: 'pl-6', plan_version: 1,
      case_ref: 'AVM-2026-0860', approver_name: 'Dr. A. Rao', approver_registration: 'MH-DC-44120',
      payload_fingerprint: 'seeded', upper_count: 16, lower_count: 16,
      password_reentered: true, actor_id: 'u-22', actor_role: 'dentist',
      created_by: 'u-09', release: '0.1.0-dev' },
  ],
  // Every lead says which desk it is on and who sourced it. Without those
  // the desk scope matches nothing, and the call centre's own board came up
  // empty on a portal that was working perfectly well.
  leads: [
    { _id: 'l-1', name: 'Smile Studio', city: 'Nashik', source: 'meta_paid',
      campaign_tag: 'b2b-nov',
      utm: { source: 'facebook', medium: 'paid_social', campaign: 'b2b-nov' },
      gclid: null, fbclid: 'IwAR0SampleClickId',
      email: 'smile.studio@example.com', pin_code: '422001',
      consent_at: new Date('2026-11-27'), consent_method: 'web_form', consent_version: 'v1', state: 'new', territory: 'West', contact_consent: true,
      call_outcomes: [], owner_id: 'u-04', next_follow_up: new Date('2026-12-01'),
      desk: 'bizdev', sourced_by: 'u-04', sourced_desk: 'bizdev',
      created_at: new Date('2026-11-27'), created_by: 'u-04' },
    { _id: 'l-2', name: 'Bright Dental', city: 'Surat', source: 'email_campaign',
      email: 'bright@example.com', pin_code: '395003',
      consent_at: new Date('2026-11-26'), consent_method: 'web_form',
      state: 'contacted', territory: 'West', contact_consent: true, owner_id: 'u-04',
      call_outcomes: [{ at: new Date('2026-11-28'), by: 'u-04', outcome: 'interested' }],
      next_follow_up: new Date('2026-12-02'),
      desk: 'bizdev', sourced_by: 'u-04', sourced_desk: 'bizdev',
      nurtured_by: ['u-04'], nurtured_desks: ['bizdev'],
      created_at: new Date('2026-11-26'), created_by: 'u-04' },
    // Qualified and nobody has been given it yet: what the head opens the
    // screen to deal with.
    { _id: 'l-5', name: 'Orchid Dental', city: 'Thane', source: 'referral_dentist',
      email: 'orchid@example.com', pin_code: '400601',
      firm_name: 'Orchid Dental Supplies LLP', state_name: 'Maharashtra',
      business_type: 'distributor', visit_needed: false,
      consent_at: new Date('2026-11-25'), consent_method: 'phone',
      state: 'qualified', territory: 'West', contact_consent: true, owner_id: 'u-21',
      call_outcomes: [{ at: new Date('2026-11-29'), by: 'u-04', outcome: 'interested' }],
      desk: 'bizdev', sourced_by: 'u-04', sourced_desk: 'bizdev',
      nurtured_by: ['u-04'], nurtured_desks: ['bizdev'],
      created_at: new Date('2026-11-25'), created_by: 'u-04' },
    // The field's own, on the sales desk, so both boards have something on
    // them and the "not your desk" line can be seen.
    { _id: 'l-6', name: 'Deccan Dental Depot', city: 'Pune', source: 'sales_own_lead',
      pin_code: '411001', consent_at: new Date('2026-11-24'), consent_method: 'in_person',
      state: 'contacted', territory: 'West', contact_consent: true, owner_id: 'u-06',
      call_outcomes: [{ at: new Date('2026-11-30'), by: 'u-06', outcome: 'call_back' }],
      desk: 'sales', sourced_by: 'u-06', sourced_desk: 'sales',
      created_at: new Date('2026-11-24'), created_by: 'u-06' },
  ],
  // Every product on every list, which is how the portal now writes them.
  //
  // Two faults lived here until 06-12-2026. The aligner said ₹18,500 — a
  // whole case wearing the name of a unit, so a hundred aligners billed
  // ₹18.5 lakh instead of ₹70,000. And the quantity breaks and the OEM
  // premium (₹675, ₹650, ₹725, ₹765) were figures I invented to make the
  // fixture look real; nobody had agreed any of them. An invented number
  // that looks decided is how the first fault survived, so both are gone.
  //
  // ₹700 is Gaurav's figure. Everything else sits at UNPRICED_PAISE (₹1)
  // and the screen says "Not priced yet". No slabs until he sets them.
  price_lists: [
    { _id: 'prl-1', name: 'Distributor — full supply 2026', customer_type: 'distributor',
      supply_type: 'full', state: 'live', in_force_from: new Date('2026-10-01'),
      rates: devRates(),
      approved_by: 'u-02', created_at: new Date('2026-09-20'), created_by: 'u-18' },
    { _id: 'prl-2', name: 'Distributor — full supply 2026 (revised)', customer_type: 'distributor',
      supply_type: 'full', state: 'draft', in_force_from: new Date('2026-12-01'),
      rates: devRates(),
      created_at: new Date('2026-11-25'), created_by: 'u-18' },
    // A white-label partner buys the same aligners in their own box and pays
    // the OEM premium Gaurav set on 06-12-2026. One live list per box way:
    // the three ways are three prices, and the till looks for the list that
    // matches the account's own box way, so a missing one means that third of
    // the OEM book cannot be sold to at all.
    { _id: 'prl-4', name: 'OEM plain box — full supply 2026', customer_type: 'oem',
      supply_type: 'full', box_level: 'plain', state: 'live',
      in_force_from: new Date('2026-10-01'), rates: devRates('oem', 'plain'),
      approved_by: 'u-02', created_at: new Date('2026-09-20'), created_by: 'u-18' },
    { _id: 'prl-5', name: 'OEM printed box — full supply 2026', customer_type: 'oem',
      supply_type: 'full', box_level: 'printed', state: 'live',
      in_force_from: new Date('2026-10-01'), rates: devRates('oem', 'printed'),
      approved_by: 'u-02', created_at: new Date('2026-09-20'), created_by: 'u-18' },
    { _id: 'prl-6', name: 'OEM custom box — full supply 2026', customer_type: 'oem',
      supply_type: 'full', box_level: 'custom', state: 'live',
      in_force_from: new Date('2026-10-01'), rates: devRates('oem', 'custom'),
      approved_by: 'u-02', created_at: new Date('2026-09-20'), created_by: 'u-18' },
    { _id: 'prl-3', name: 'OEM custom box — phased supply 2026 (superseded)',
      customer_type: 'oem', supply_type: 'phased', box_level: 'custom',
      state: 'superseded', in_force_from: new Date('2026-07-01'),
      rates: devRates('oem', 'custom'), superseded_by: 'prl-6',
      created_at: new Date('2026-06-20'), created_by: 'u-18' },
  ],
  // Offers, 06-12-2026. One running, one drafted and one that was stopped
  // early, so the screen shows all three states and the till has something
  // real to apply.
  offers: [
    { _id: 'of-1', ref: 'OF-2026-001', name: 'December push', state: 'live',
      kind: 'percent', percent: 10, off_paise: 0,
      runs_from: new Date('2026-12-01'), runs_to: new Date('2026-12-31'),
      min_quantity: 100, partner_ids: [], customer_types: ['distributor'],
      box_levels: [], products: [], approved_by: 'u-20',
      created_at: new Date('2026-11-28'), created_by: 'u-20' },
    { _id: 'of-2', ref: 'OF-2026-002', name: 'New year, new chairs', state: 'draft',
      kind: 'per_unit', percent: null, off_paise: 3500,
      runs_from: new Date('2027-01-01'), runs_to: new Date('2027-01-31'),
      min_quantity: null, partner_ids: [], customer_types: [],
      box_levels: [], products: [],
      created_at: new Date('2026-12-04'), created_by: 'u-06' },
    { _id: 'of-3', ref: 'OF-2026-003', name: 'Diwali week', state: 'ended',
      kind: 'percent', percent: 7.5, off_paise: 0,
      runs_from: new Date('2026-10-15'), runs_to: new Date('2026-11-15'),
      min_quantity: null, partner_ids: [], customer_types: [],
      box_levels: [], products: [], approved_by: 'u-20',
      ended_reason: 'the stock it was clearing has gone',
      created_at: new Date('2026-10-10'), created_by: 'u-20' },
  ],
  territories: [
    { _id: 'tr-west', name: 'West', owner_id: 'u-05', target_paise: 400000000, period: '2026-Q4',
      created_at: new Date('2026-10-01'), created_by: 'u-03' },
    { _id: 'tr-south', name: 'South', owner_id: 'u-06', target_paise: 320000000, period: '2026-Q4',
      created_at: new Date('2026-10-01'), created_by: 'u-03' },
  ],
  machines: [
    { _id: 'm-t1', ref: 'Trimmer 1', type: 'trimmer', station: 'trim-1', state: 'running',
      software_version: '2.1.4', calibration_due: new Date('2027-06-30'),
      created_at: new Date(), created_by: 'u-13' },
    { _id: 'm-t2', ref: 'Trimmer 2', type: 'trimmer', station: 'trim-2', state: 'idle',
      software_version: '2.1.4', calibration_due: new Date('2026-10-01'),
      created_at: new Date(), created_by: 'u-13' },
    { _id: 'm-p1', ref: 'Printer 1', type: 'printer', station: 'print-1', state: 'running',
      software_version: '5.2.0', calibration_due: new Date('2027-03-31'),
      created_at: new Date(), created_by: 'u-13' },
  ],
  material_lots: [
    { _id: 'l-b', ref: 'LOT-2611-B', item: 'sheet-0.75', lot_number: 'S-99118',
      supplier: 'Coastal Polymers', received_at: new Date('2026-11-26'),
      quantity: 500, quantity_left: 464, unit: 'sheet', test_certificate: 'tc-b',
      state: 'in_use', created_at: new Date(), created_by: 'u-12' },
    { _id: 'l-a', ref: 'LOT-2611-A', item: 'sheet-0.75', lot_number: 'S-99117',
      supplier: 'Coastal Polymers', received_at: new Date('2026-11-26'),
      quantity: 500, quantity_left: 500, unit: 'sheet', test_certificate: null,
      state: 'received', created_at: new Date(), created_by: 'u-12' },
    { _id: 'l-c', ref: 'LOT-2611-C', item: 'sheet-0.75', lot_number: 'S-99119',
      supplier: 'Coastal Polymers', received_at: new Date('2026-11-24'),
      quantity: 500, quantity_left: 310, unit: 'sheet', test_certificate: 'tc-c',
      state: 'on_hold', state_reason: 'sharp edges reported, Trimmer 1',
      created_at: new Date(), created_by: 'u-12' },
    { _id: 'l-r', ref: 'LOT-2511-D', item: 'resin-a', lot_number: 'R-4410',
      supplier: 'Northline Chemicals', received_at: new Date('2026-10-14'),
      quantity: 60, quantity_left: 4, unit: 'kg', test_certificate: 'tc-r',
      state: 'low', created_at: new Date(), created_by: 'u-12' },
  ],
  stock_items: [
    { _id: 'si-1', code: 'sheet-0.75', name: 'Sheet 0.75mm', unit: 'sheet',
      reorder_level: 200, created_at: new Date(), created_by: 'u-12' },
    { _id: 'si-2', code: 'resin-a', name: 'Resin A', unit: 'kg',
      reorder_level: 10, created_at: new Date(), created_by: 'u-12' },
  ],
  documents: [
    { _id: 'doc-2', number: 'WI-014', title: 'Trimming', version: '2', state: 'superseded',
      station: 'trim-1', approved_by: 'u-13', training_records: [],
      state_reason: 'superseded by version 3',
      created_at: new Date('2026-06-01'), created_by: 'u-13' },
    { _id: 'doc-1', number: 'WI-014', title: 'Trimming', version: '3', state: 'live',
      station: 'trim-1', approved_by: 'u-13',
      training_records: [{ user_id: 'u-14', on: new Date('2026-11-21'), recorded_by: 'u-15' }],
      created_at: new Date(), created_by: 'u-13' },
    { _id: 'doc-3', number: 'WI-021', title: 'Packing and labelling', version: '1', state: 'live',
      station: 'pack-1', approved_by: 'u-13', training_records: [],
      created_at: new Date(), created_by: 'u-13' },
  ],
  batches: [
    { _id: 'bt-1', ref: 'BT-1123', machine_id: 'm-t1', operator_id: 'u-14', station: 'trim-1',
      case_id: 'c-869', lot_ids: ['l-b'], state: 'through_stations', reject_count: 18,
      started_at: new Date('2026-11-28'), created_at: new Date(), created_by: 'u-14' },
    { _id: 'bt-3', ref: 'BT-1131', machine_id: 'm-t1', operator_id: 'u-14', station: 'trim-1',
      case_id: 'c-872', lot_ids: ['l-b'], state: 'printing', reject_count: 0,
      state_changed_at: new Date('2026-12-05'),
      started_at: new Date('2026-12-05'), created_at: new Date(), created_by: 'u-14' },
    { _id: 'bt-2', ref: 'BT-1126', machine_id: 'm-p1', operator_id: 'u-14', station: 'print-1',
      case_id: 'c-884', lot_ids: ['l-b'], state: 'printing', reject_count: 0,
      started_at: new Date('2026-11-30'), created_at: new Date(), created_by: 'u-14' },
  ],
  // The bytes for these are put into the file store below. Every pointer in
  // this sample set — a plan's film, a partner's signed paper — has a record
  // here and bytes behind it, because a screen that offers a player and a
  // download for nothing is a screen nobody can check.
  files: [
    ...PLAN_FILMS.map(({ id, plan_id, partner_id, dentist_id, case_id, on }) => ({
      _id: id, kind: 'setup', state: 'present',
      filename: 'sample-3d-plan.mp4', content_type: 'video/mp4',
      size_bytes: SAMPLE_FILM_MP4.length, sha256: FILM_SHA,
      plan_id, case_id, partner_id, dentist_id, box_id: null, document_id: null,
      note: 'Sample clip. Not a treatment plan.',
      created_at: new Date(`${on}T06:00:00Z`), created_by: 'u-10', release: '0.1.0-dev',
    })),
    ...CASE_RECORDS.map(({ id, case_id, partner_id, dentist_id, view, on }) => ({
      _id: id, kind: 'record', state: 'present',
      filename: `${view}.jpg`, content_type: 'image/jpeg',
      size_bytes: SAMPLE_RECORD_JPG.length, sha256: RECORD_SHA,
      case_id, partner_id, dentist_id, plan_id: null, box_id: null, document_id: null,
      note: 'Sample image. No patient is pictured.',
      created_at: new Date(`${on}T05:00:00Z`), created_by: 'u-07', release: '0.1.0-dev',
    })),
    ...PARTNER_PAPERS.map(({ id, partner_id, paper }) => ({
      _id: id, kind: 'partner_doc', state: 'present',
      filename: `sample-${paper}.pdf`, content_type: 'application/pdf',
      size_bytes: SAMPLE_PAPER_PDF.length, sha256: PAPER_SHA,
      partner_id, case_id: null, plan_id: null, dentist_id: null,
      box_id: null, document_id: `doc-${partner_id}-${paper}`,
      note: 'Sample document. Not a real agreement.',
      created_at: new Date('2026-11-22'), created_by: 'u-05', release: '0.1.0-dev',
    })),
  ],
  quality_results: [
    { _id: 'q-1', at: new Date('2026-11-28'), set_id: 'set-u1', set_ref: 'AVM-2026-0869-U01', result: 'reject',
      defect: 'sharp edge, distal of 16', batch_id: 'bt-1', case_id: 'c-869',
      actor_id: 'u-15', actor_role: 'quality', actor_name: 'Quality Check',
      created_by: 'u-15', release: '0.1.0-dev' },
    { _id: 'q-2', at: new Date('2026-11-28'), set_id: 'set-u2', set_ref: 'AVM-2026-0869-U02', result: 'reject',
      defect: 'sharp edge, distal of 16', batch_id: 'bt-1', case_id: 'c-869',
      actor_id: 'u-15', actor_role: 'quality', actor_name: 'Quality Check',
      created_by: 'u-15', release: '0.1.0-dev' },
    { _id: 'q-3', at: new Date('2026-11-29'), set_id: 'set-u3', set_ref: 'AVM-2026-0869-U03', result: 'pass',
      batch_id: 'bt-1', case_id: 'c-869',
      actor_id: 'u-15', actor_role: 'quality', actor_name: 'Quality Check',
      created_by: 'u-15', release: '0.1.0-dev' },
  ],
  material_issues: [
    { _id: 'mi-1', at: new Date('2026-11-28'), lot_id: 'l-b', lot_ref: 'LOT-2611-B',
      item: 'sheet-0.75', quantity: 36, unit: 'sheet', issued_to_batch: 'bt-1',
      batch_id: 'bt-1', case_id: 'c-869', actor_id: 'u-12', actor_role: 'inventory',
      created_by: 'u-12', release: '0.1.0-dev' },
  ],
  station_scans: [
    { _id: 'ss-1', at: new Date('2026-11-28'), set_id: 'set-u1', set_ref: 'AVM-2026-0869-U01', station: 'trim-1',
      machine_id: 'm-t1', machine_software_version: '2.1.4',
      work_instruction: 'WI-014', work_instruction_version: '3',
      batch_id: 'bt-1', case_id: 'c-869', lot_ids: ['l-b'],
      actor_id: 'u-14', actor_role: 'operator', created_by: 'u-14', release: '0.1.0-dev' },
  ],
  nonconformances: [
    { _id: 'nc-1', ref: 'NC-2026-007', what_happened: '18 trim rejects on Trimmer 1 in one shift',
      batch_id: 'bt-1', state: 'action_set', owner_id: 'u-13', owner_name: 'Manthan G.',
      containment: 'batch held, lot LOT-2611-C put on hold',
      cause: 'blade wear beyond the service interval',
      action: 'blade changed 18-10, interval shortened to 150 hours',
      evidence: [], due_date: new Date('2026-12-05'),
      created_at: new Date('2026-11-28'), created_by: 'u-15' },
  ],
  purchase_orders: [
    { _id: 'po-1', ref: 'PO-2026-0088', vendor_name: 'Coastal Polymers', state: 'approved',
      lines: [{ item: 'sheet-0.75', quantity: 500, unit: 'sheet', rate_paise: 4200, amount_paise: 2100000 }],
      total_paise: 2478000, tax_paise: 378000, approved_by: 'u-02',
      created_at: new Date('2026-11-22'), created_by: 'u-11' },
  ],
  print_orders: [
    { _id: 'po-a', case_id: 'c-869', plan_id: 'pl-3', arch: 'both', set_from: 1, set_to: 18,
      type: 'new', urgency: 'normal', state: 'scheduled',
      needed_by: new Date('2026-12-04'), created_at: new Date(), created_by: 'u-13' },
  ],
  // The trays that order covers. The scans and quality results below name
  // these: `set_id` used to be a free string pointing at nothing.
  sets: ['upper', 'lower'].flatMap((arch) => Array.from({ length: 18 }, (_, i) => ({
    _id: `set-${arch[0]}${i + 1}`,
    ref: `AVM-2026-0869-${arch === 'upper' ? 'U' : 'L'}${String(i + 1).padStart(2, '0')}`,
    print_order_id: 'po-a',
    case_id: 'c-869',
    plan_id: 'pl-3',
    arch,
    number: i + 1,
    made_count: i < 3 ? 1 : 0,
    state: i < 3 ? 'printed' : 'planned',
    created_at: new Date(), created_by: 'u-13',
  }))),
  // A white-label account with its brand halfway through, so the screen
  // has the real thing to show rather than an empty panel.
  brand_kits: [
    { _id: 'bk-1', partner_id: 'p-dentique', version: 1, state: 'draft',
      brand_name: 'Dentique Clear',
      support_contact: '+91 90000 11111',
      logo_file_id: null, artwork_file_id: null,
      colours: [{ name: 'Coastal blue', pantone: '2935 C' }],
      text_lines: ['Dentique Clear, Pune 411001', 'care@dentiqueclear.example'],
      created_at: new Date(), created_by: 'u-05' },
  ],
  goods_receipts: [],
  boxes: [
    { _id: 'bx-449', ref: 'BX-0449', partner_id: 'p-coastal', case_id: 'c-869',
      set_from: 1, set_to: 18, packaging_type: 'standard', pack_photo: null,
      state: 'building', created_at: new Date(), created_by: 'u-16' },
    // On c-860, the delivered case. It used to sit on c-884, which is still
    // waiting for its records: a box handed to a courier for a case that has
    // not been planned is not a thing that can happen.
    { _id: 'bx-453', ref: 'BX-0453', partner_id: 'p-coastal', case_id: 'c-860',
      set_from: 1, set_to: 22, packaging_type: 'standard', pack_photo: 'ph-453',
      weight_grams: 260, waybill: 'BD44120', state: 'handed_over',
      created_at: new Date(), created_by: 'u-16' },
  ],
  consignments: [
    { _id: 'cn-1', ref: 'CN-000124', partner_id: 'p-coastal', box_id: 'bx-453',
      case_id: 'c-860', courier: 'Bluedart', waybill: 'BD44120',
      picked_up_at: new Date('2026-11-29'), delivered_at: null, proof_of_delivery: null,
      created_at: new Date(), created_by: 'u-16' },
  ],
  tracking_events: [
    { _id: 'te-1', at: new Date(), waybill: 'BD44120', courier: 'Bluedart',
      status: 'picked up', location: 'Chennai', courier_at: new Date('2026-11-29'),
      consignment_id: 'cn-1', actor_id: 'u-17', actor_role: 'logistics',
      created_by: 'u-17', release: '0.1.0-dev' },
    { _id: 'te-2', at: new Date(), waybill: 'BD44120', courier: 'Bluedart',
      status: 'in transit', location: 'Bangalore', courier_at: new Date('2026-11-30'),
      consignment_id: 'cn-1', actor_id: 'u-17', actor_role: 'logistics',
      created_by: 'u-17', release: '0.1.0-dev' },
  ],
  // Two blocks of aligners, which is the only thing we invoice. These were
  // raised per case at ₹18,500 until 06-12-2026, against aligners the
  // partner had already paid for in their block — the same trays billed
  // twice.
  //
  // At ₹700 an aligner, flat — the quantity breaks these used (₹675 and
  // ₹650) were figures I invented, not ones Gaurav set, and a made-up rate
  // on a sample invoice is read as the real rate by whoever reads it next.
  //
  // 200 aligners: ₹1,40,000 and ₹1,65,200 with GST at 18%.
  // 500 aligners: ₹3,50,000 and ₹4,13,000 with GST at 18%.
  invoices: [
    { _id: 'inv-1', ref: 'INV-2026-0438', partner_id: 'p-coastal',
      einvoice_number: '112026000438', total_paise: 16520000,
      tax_paise: 2520000, paid_paise: 16520000, state: 'paid',
      created_at: new Date('2026-11-20'), created_by: 'u-18' },
    { _id: 'inv-2', ref: 'INV-2026-0441', partner_id: 'p-coastal',
      einvoice_number: null, total_paise: 41300000,
      tax_paise: 6300000, paid_paise: 0, state: 'raised',
      created_at: new Date('2026-11-29'), created_by: 'u-18' },
  ],
  // A block is bought against the account, so the line names no case.
  invoice_lines: [
    { _id: 'il-1', at: new Date('2026-11-20'), invoice_ref: 'INV-2026-0438',
      partner_id: 'p-coastal', case_ref: null, product: 'aligner',
      description: '200 aligners',
      quantity: 200, rate_paise: 70000, discount_paise: 0, tax_rate: 18,
      tax_paise: 2520000, amount_paise: 16520000, price_list_id: 'prl-1',
      price_list_in_force_from: new Date('2026-10-01'),
      actor_id: 'u-18', actor_role: 'accounts', created_by: 'u-18', release: '0.1.0-dev' },
    { _id: 'il-2', at: new Date('2026-11-29'), invoice_ref: 'INV-2026-0441',
      partner_id: 'p-coastal', case_ref: null, product: 'aligner',
      description: '500 aligners',
      quantity: 500, rate_paise: 70000, discount_paise: 0, tax_rate: 18,
      tax_paise: 6300000, amount_paise: 41300000, price_list_id: 'prl-1',
      price_list_in_force_from: new Date('2026-10-01'),
      actor_id: 'u-18', actor_role: 'accounts', created_by: 'u-18', release: '0.1.0-dev' },
  ],
  // The block, which is what those invoices bought.
  //
  // The dev portal had no credit rows at all until 06-12-2026, so a partner
  // signing in here had an empty block and the release panel refused
  // everything with a shortfall — the one flow a channel partner is for.
  //
  // Two purchases against the two invoices, and one case drawing on them,
  // so the balance on screen is a figure with rows behind it rather than a
  // round number somebody typed.
  aligner_credits: [
    { _id: 'ac-1', at: new Date('2026-11-20'), credit_ref: 'AC-2026-00001',
      partner_id: 'p-coastal', kind: 'purchased', aligners: 200, rate_paise: 70000,
      invoice_ref: 'INV-2026-0438', case_ref: null, arch: null,
      set_from: null, set_to: null, reason: null,
      actor_id: 'u-18', actor_role: 'accounts', actor_name: 'Accounts',
      created_by: 'u-18', release: '0.1.0-dev' },
    { _id: 'ac-2', at: new Date('2026-11-29'), credit_ref: 'AC-2026-00002',
      partner_id: 'p-coastal', kind: 'purchased', aligners: 500, rate_paise: 70000,
      invoice_ref: 'INV-2026-0441', case_ref: null, arch: null,
      set_from: null, set_to: null, reason: null,
      actor_id: 'u-18', actor_role: 'accounts', actor_name: 'Accounts',
      created_by: 'u-18', release: '0.1.0-dev' },
    // Sets 1 to 10 of AVM-2026-0884, both arches: twenty aligners.
    { _id: 'ac-3', at: new Date('2026-12-01'), credit_ref: 'AC-2026-00003',
      partner_id: 'p-coastal', kind: 'consumed', aligners: 20, rate_paise: null,
      invoice_ref: null, case_ref: 'AVM-2026-0884', arch: 'both',
      set_from: 1, set_to: 10, reason: null,
      actor_id: 'u-07', actor_role: 'partner', actor_name: 'Coastal Dental Supplies',
      created_by: 'u-07', release: '0.1.0-dev' },
  ],
  receipts: [
    { _id: 'rc-1', at: new Date('2026-11-25'), receipt_ref: 'RCP-2026-0012',
      partner_id: 'p-coastal', method: 'neft', bank_reference: 'NEFT88120',
      amount_paise: 16520000, matched_to: ['INV-2026-0438'],
      actor_id: 'u-18', actor_role: 'accounts', created_by: 'u-18', release: '0.1.0-dev' },
  ],
  payments: [
    { _id: 'pm-1', partner_id: 'p-coastal', method: 'neft', reference: 'NEFT88120',
      amount_paise: 16520000, received_at: new Date('2026-11-25'),
      matched_to: ['INV-2026-0438'], receipt_ref: 'RCP-2026-0012', state: 'matched',
      created_at: new Date(), created_by: 'u-18' },
  ],
  tickets: [
    { _id: 'tk-1', ref: 'TKT-00231', partner_id: 'p-coastal', type: 'product',
      raised_by: 'u-07', subject: 'Sharp edges on three trays',
      body: 'Distal of 16, box BX-0453.', owner_id: 'u-19',
      respond_by: new Date('2026-12-01'), state: 'with_owner',
      created_at: new Date('2026-11-28'), created_by: 'u-07' },
    { _id: 'tk-2', ref: 'TKT-00232', partner_id: null, type: 'equipment',
      raised_by: 'u-13', subject: 'Trimmer 1 blade change overdue',
      owner_id: null, state: 'open',
      created_at: new Date('2026-11-29'), created_by: 'u-13' },
  ],
  hand_overs: [],
  // The raising of each case and every move it made since. The timeline is
  // built from these; see CASE_HISTORY.
  audit_events: [
    ...Object.entries(CASE_HISTORY).flatMap(([ref, h]) => {
      const rows = [{
        _id: `ae-${ref}-0`, at: new Date(`${h.raised}T04:00:00Z`),
        action: 'create', entity: 'case', entity_ref: ref,
        actor_id: 'u-07', actor_role: 'dentist', actor_name: h.by,
        created_by: 'u-07', release: '0.1.0-dev',
      }];
      let from = 'created';
      h.moves.forEach(([to, on, by], i) => {
        rows.push({
          _id: `ae-${ref}-${i + 1}`, at: new Date(`${on}T05:30:00Z`),
          action: 'case.state', entity: 'case', entity_ref: ref,
          before: from, after: to,
          actor_id: 'u-07', actor_role: 'dentist', actor_name: by,
          created_by: 'u-07', release: '0.1.0-dev',
        });
        from = to;
      });
      return rows;
    }),
  ],
  document_issues: [
    { _id: 'di-1', at: new Date('2026-06-01'), document_number: 'WI-014',
      title: 'Trimming', version: '2', action: 'issued', issued_to_station: 'trim-1',
      approved_by: 'u-13', actor_id: 'u-15', actor_role: 'quality',
      created_by: 'u-15', release: '0.1.0-dev' },
  ],
  refresh_tokens: [], sequences: [],
});

// The reference counters start past the seeded data. Without this a newly
// created partner is handed CP-0001, which already exists here — and in a
// real database the unique index would refuse the insert.
//
// This used to be a hand-written list of how many of each the seed held, and
// it drifted the first time anybody added a record: a fifth partner was
// seeded as CP-0005 while the counter still said four, so the first account
// opened against this portal was handed CP-0005 and quietly operated on the
// seeded one instead. Counting them is the portal's own rule — where a
// figure can be counted from rows that exist, count it — applied to the
// scaffolding that was asserting it instead.
//
// The same applies to any historical import: set every sequence past the
// highest reference already in the data, or the first new record collides.
const highestRef = (prefix) => {
  let top = 0;
  for (const rows of Object.values(store._data)) {
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      if (typeof row?.ref !== 'string' || !row.ref.startsWith(`${prefix}-`)) continue;
      // The last run of digits: CP-0005, AVM-2026-0901 and PT-000004 all end
      // in the number the counter hands out.
      const tail = row.ref.match(/(\d+)$/);
      if (tail) top = Math.max(top, Number(tail[1]));
    }
  }
  return top;
};

for (const [kind, spec] of Object.entries(REFS)) {
  const next = highestRef(spec.prefix);
  if (!next) continue;
  const key = seqKey(kind);
  for (let i = 0; i < next; i += 1) await store.nextSeq(key);
}

/**
 * `--empty` strips everything but the sign-ins.
 *
 * Added 06-12-2026. CI runs the end-to-end suite against a freshly seeded
 * portal with no records in it at all, and three new checks went red there
 * while passing here — they asserted that a row carried its parent, on a
 * portal that had no rows. A check that fires on an empty portal is
 * reporting the portal's emptiness rather than its behaviour, and a red CI
 * run everybody learns to ignore is worse than no check.
 *
 * This is how to find that out before pushing:
 *
 *   PORT=4100 node scripts/dev-no-db.mjs --empty
 */
if (process.argv.includes('--empty')) {
  const keep = new Set(['users', 'sequences']);
  for (const name of Object.keys(store._data)) {
    if (!keep.has(name)) store._data[name] = [];
  }
  // And only the sign-ins that do not point at something just removed. A
  // partner login whose partner record is gone is a state CI never has and
  // the live portal cannot reach, and leaving it in made this flag lie
  // about what it was standing in for.
  store._data.users = (store._data.users ?? [])
    .filter((u) => !u.partner_id && !u.dentist_id);
  console.log(`Started empty: ${store._data.users.length} sign-in(s), no records.`);
}

store.events = [];
store.audit = async (e) => { store.events.push(e); await store.insert('audit_events', e); };

// In memory here, as everything else is. The real portal puts the bytes in
// GridFS, in the Atlas cluster in Mumbai.
const files = memoryFiles();
const once = (bytes, filename, contentType) => async ({ id }) => {
  await files.put(id, Readable.from(bytes), { filename, contentType });
};
for (const f of PLAN_FILMS) await once(SAMPLE_FILM_MP4, 'sample-3d-plan.mp4', 'video/mp4')(f);
for (const f of PARTNER_PAPERS) {
  await once(SAMPLE_PAPER_PDF, `sample-${f.paper}.pdf`, 'application/pdf')(f);
}
for (const f of CASE_RECORDS) {
  await once(SAMPLE_RECORD_JPG, `${f.view}.jpg`, 'image/jpeg')(f);
}

// The two gateways, in their from-memory form.
//
// Added 07-12-2026. Until then the dev portal passed neither, so
// `app.locals.razorpay` and `app.locals.leegality` were null and every route
// that takes money or sends a paper for signature answered 503 — which meant
// the two journeys the portal exists for, a partner paying an invoice and an
// agreement being signed, could not be walked at all before a deploy. The
// fakes were written for exactly this and the unit tests already use them.
// They verify the same signatures the real ones do, so a forged webhook is
// refused here as it would be in production.
const razorpay = memoryGateway({ webhookSecret: 'dev-webhook-secret' });
const leegality = memoryLeegality({ salt: 'dev-salt' });

const app = createApi({
  store,
  files,
  razorpay,
  leegality,
  release: '0.1.0-dev',
  verifyToken: verifyAccess,
  webRoot: path.resolve('apps/web/dist'),
});

mountRoutes(app, { session: { rateLimited: false } });

// Dev-only: stand in for the two things that happen outside the portal —
// somebody paying on Razorpay's page, and somebody signing on Leegality's.
// Each one asks the fake gateway for the body and signature that provider
// would post, and then posts it to the portal's own webhook, so the walk
// goes through the real route, the real signature check and the real amount
// check. Nothing here is reachable on a deployed portal: it is in this
// script, which only ever runs without a database.
app.post('/dev/razorpay-paid', async (req, res) => {
  const { invoiceRef, amountPaise } = req.body ?? {};
  const { body, signature } = razorpay._paid({ invoiceRef, amountPaise });
  const out = await fetch(`http://localhost:${port}/api/payments/razorpay/webhook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-razorpay-signature': signature },
    body,
  });
  res.status(out.status).json(await out.json().catch(() => ({})));
});

app.post('/dev/leegality-signed', async (req, res) => {
  const { body } = leegality._signedBy({ documentId: req.body?.documentId });
  const out = await fetch(`http://localhost:${port}/api/partners/esign/webhook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
  });
  res.status(out.status).json(await out.json().catch(() => ({})));
});


app.finish();

const port = parseInt(process.env.PORT ?? '4000', 10);
app.listen(port, () => console.log(`AVMAligners dev on http://localhost:${port} (no database)`));
