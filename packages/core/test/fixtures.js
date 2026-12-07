// Sample data, with faults planted on purpose.

/** Papers actually signed, which is what the go-live guard counts now. A
 *  partner with none of these cannot be made live however complete the rest
 *  of the record looks. */
export const signedPapers = (papers, who = 'u-05') => papers.map((paper) => ({
  paper,
  document_id: `doc-${paper}`,
  state: 'signed',
  sent_at: new Date('2026-11-20'),
  sent_by: who,
  signed_at: new Date('2026-11-22'),
  signed_by_name: 'Sample Signatory',
  file_id: `f-${paper}`,
  sandbox: true,
}));

//
// Sample data only — no real patient, clinic or partner data anywhere in this
// repository. The names here are invented and reused across every screen book
// so the whole system reads as one business.
//
// Several of these records are deliberately broken: a case with no
// prescription, a plan marked approved with no sealed approval, a lot on hold,
// a machine past calibration, an invoice with no e-invoice number. They are
// what make the refusals demonstrable rather than asserted — a test can hand
// the guard the fault and read the sentence a person would see.

export const USERS = {
  super:        { id: 'u-01', role: 'super_admin' },
  admin:        { id: 'u-02', role: 'admin' },
  management:   { id: 'u-03', role: 'management' },
  bizdev:       { id: 'u-04', role: 'bizdev' },
  salesHead:    { id: 'u-05', role: 'sales_head', territories: ['west', 'south'] },
  salesMember:  { id: 'u-06', role: 'sales_member' },
  programHead:  { id: 'u-23', role: 'sales_program_head' },
  partnerA:     { id: 'u-07', role: 'partner', partner_id: 'p-coastal' },
  partnerB:     { id: 'u-08', role: 'partner', partner_id: 'p-northline' },
  planningLead: { id: 'u-09', role: 'planning_lead' },
  dentist:      { id: 'u-22', role: 'dentist', dentist_id: 'd-1' },
  planner:      { id: 'u-10', role: 'planner' },
  purchase:     { id: 'u-11', role: 'purchase' },
  inventory:    { id: 'u-12', role: 'inventory' },
  prodHead:     { id: 'u-13', role: 'production_head' },
  operator:     { id: 'u-14', role: 'operator', stations: ['trim-1'] },
  quality:      { id: 'u-15', role: 'quality' },
  dispatch:     { id: 'u-16', role: 'dispatch' },
  logistics:    { id: 'u-17', role: 'logistics' },
  accounts:     { id: 'u-18', role: 'accounts' },
  support:      { id: 'u-19', role: 'support' },

  // A sales head who owns no territory. Scope must fail closed for this one,
  // not fall back to everything.
  salesHeadNoTerritory: { id: 'u-20', role: 'sales_head', territories: [] },
  // A partner login with no partner account attached. Same.
  partnerNoAccount:     { id: 'u-21', role: 'partner' },
};

export const PARTNERS = {
  coastal: {
    _id: 'p-coastal', ref: 'Coastal Dental Supplies', territory: 'south',
    state: 'in_onboarding', reviewed_by: 'u-05', reviewed_at: new Date('2026-11-28'),
    gstin: '33AAAAA0000A1Z5', esigns: signedPapers(['agreement', 'nda']),
  },
  // Reviewed, but the non-disclosure agreement is missing. Cannot go live.
  dentique: {
    _id: 'p-dentique', ref: 'Dentique', territory: 'west',
    state: 'in_onboarding', reviewed_by: 'u-05', reviewed_at: new Date('2026-11-28'),
    gstin: '27BBBBB0000B1Z5', esigns: signedPapers(['agreement']),
  },
  // Nobody has reviewed this one at all.
  smilenest: {
    _id: 'p-smilenest', ref: 'SmileNest', territory: 'west',
    state: 'in_onboarding', reviewed_by: null,
    gstin: '27CCCCC0000C1Z5', esigns: signedPapers(['agreement', 'nda']),
  },
};

export const CASES = {
  // Complete and ready to plan.
  ok: {
    _id: 'c-884', ref: 'AVM-2026-0884', partner_id: 'p-coastal',
    state: 'created', prescription: 'rx-884',
    rx: { chief_concern: 'Crowding, upper anteriors', aligners_expected: 24, canine_right: 'class_1', canine_left: 'class_1', molar_right: 'class_1', molar_left: 'class_1', ipr: 'as_needed', attachments: 'as_needed' },
    patient_name: 'Sample Patient A', cost_paise: 1850000,
  },
  // No prescription sheet at all. Cannot be marked records complete.
  noRx: {
    _id: 'c-901', ref: 'AVM-2026-0901', partner_id: 'p-coastal',
    state: 'created', prescription: null,
  },
  // Nothing uploaded at all.
  noRecords: {
    _id: 'c-877', ref: 'AVM-2026-0877', partner_id: 'p-northline',
    state: 'created', prescription: 'rx-877',
    rx: { chief_concern: 'Crowding, upper anteriors', aligners_expected: 24, canine_right: 'class_1', canine_left: 'class_1', molar_right: 'class_1', molar_left: 'class_1', ipr: 'as_needed', attachments: 'as_needed' },
  },
  inPlanning: {
    _id: 'c-869', ref: 'AVM-2026-0869', partner_id: 'p-coastal',
    state: 'in_planning', planner_id: 'u-10', prescription: 'rx-869',
    rx: { chief_concern: 'Crowding, upper anteriors', aligners_expected: 24, canine_right: 'class_1', canine_left: 'class_1', molar_right: 'class_1', molar_left: 'class_1', ipr: 'as_needed', attachments: 'as_needed' },
  },
};

export const PLANS = {
  // Ready for the treating dentist to seal.
  waiting: {
    _id: 'pl-1', case_id: 'c-869', state: 'waiting_approval',
    plan_file_id: 'f-plan-1', upper_count: 18, lower_count: 16,
  },
  // A draft with no setup. Cannot go for approval.
  bareDraft: {
    _id: 'pl-2', case_id: 'c-884', state: 'draft',
    plan_file_id: null, upper_count: null, lower_count: null,
  },
  // Properly approved, with a sealed approval behind it.
  approved: {
    _id: 'pl-3', case_id: 'c-869', state: 'approved',
    approval_id: 'ap-1', approved_by: 'u-09',
    plan_file_id: 'f-plan-1', upper_count: 18, lower_count: 16,
  },
  // Marked approved but carrying no sealed approval. This is the fault the
  // whole chain exists to catch: it must not be possible to make a set from
  // it, and the refusal must say why in plain words.
  approvedUnsealed: {
    _id: 'pl-4', case_id: 'c-884', state: 'approved',
    approval_id: null, approved_by: 'u-09',
    plan_file_id: 'f-plan-2', upper_count: 20, lower_count: 20,
  },
};

export const LOTS = {
  // Refused at goods receipt: no test certificate, so it is not released.
  refused: {
    _id: 'l-a', ref: 'LOT-2611-A', state: 'received',
    item: 'sheet-0.75', test_certificate: null,
  },
  inUse: {
    _id: 'l-b', ref: 'LOT-2611-B', state: 'in_use',
    item: 'sheet-0.75', test_certificate: 'tc-b',
  },
  onHold: {
    _id: 'l-c', ref: 'LOT-2611-C', state: 'on_hold',
    item: 'sheet-0.75', test_certificate: 'tc-c',
  },
};

export const MACHINES = {
  trimmer1: {
    _id: 'm-t1', ref: 'Trimmer 1', state: 'running', station: 'trim-1',
    calibration_due: '2026-12-31',
  },
  // Past its calibration date. Nothing may run on it.
  trimmer2: {
    _id: 'm-t2', ref: 'Trimmer 2', state: 'idle', station: 'trim-2',
    calibration_due: '2026-10-01',
  },
};

export const INVOICES = {
  // No e-invoice number yet, so it cannot be filed.
  raised: {
    _id: 'i-1', ref: 'INV-2026-0441', partner_id: 'p-coastal',
    state: 'raised', einvoice_number: null, total_paise: 1850000,
  },
  sent: {
    _id: 'i-2', ref: 'INV-2026-0438', partner_id: 'p-coastal',
    state: 'sent', einvoice_number: '112026000438', total_paise: 1240000,
  },
};

export const BOXES = {
  // Being built, with no pack photograph. Cannot be closed.
  building: {
    _id: 'b-449', ref: 'BX-0449', partner_id: 'p-coastal',
    state: 'building', pack_photo: null, machine_id: 'm-t1',
  },
  closed: {
    _id: 'b-453', ref: 'BX-0453', partner_id: 'p-coastal',
    state: 'closed', pack_photo: 'ph-453', waybill: null,
  },
};

export const TICKETS = {
  // The partner complaint about sharp edges, closed and then reopened within
  // the window.
  closedRecently: {
    _id: 't-1', ref: 'TKT-00231', partner_id: 'p-coastal',
    state: 'closed', closed_at: '2026-11-25T00:00:00.000Z',
  },
  // Closed long ago. Past the reopening window.
  closedLongAgo: {
    _id: 't-2', ref: 'TKT-00188', partner_id: 'p-northline',
    state: 'closed', closed_at: '2026-09-01T00:00:00.000Z',
  },
};

export const NOW = '2026-11-30T09:00:00.000Z';
