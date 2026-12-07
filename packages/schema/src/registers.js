// The registers.
//
// These are the collections an ISO 13485 auditor reads. Each is written once
// and never changed: the hooks refuse it at the model, and the database user
// that the services connect as holds no update or delete rights on any of
// them. Two locks, because one lock is an intention.
//
// Every register carries `corrects`, which is how a mistake is fixed: a new
// row naming the row it corrects. The wrong row stays where it is.
//
// Certification clauses these serve are named against each one, so that when
// somebody asks "why can't we just edit this", the answer is a clause number
// and not an opinion.

import mongoose from 'mongoose';
import { REGISTERS } from '@avm/core';
import { STAMP, TRACE, appendOnly, paise } from './common.js';

const { Schema } = mongoose;

// What every register has, whatever it records.
const base = () => ({
  ...STAMP,
  at: { type: Date, default: Date.now, required: true, index: true },
  actor_id: { type: String, required: true, index: true },
  actor_role: { type: String, required: true },
  actor_name: { type: String },
  // A correction names the row it corrects, with a reason. Both are required
  // together: a correction with no reason is just a second version.
  // Both halves or neither. The validators sit on the fields rather than in
  // a pre('validate') hook, because a hook is skipped by validateSync() and a
  // rule that only applies on some code paths is not a rule.
  corrects: {
    type: String, default: null, index: true,
    validate: {
      validator(v) { return !this.correction_reason || !!v; },
      message: 'A correction reason needs the row it corrects.',
    },
  },
  correction_reason: {
    type: String, default: null,
    validate: {
      validator(v) { return !this.corrects || !!v; },
      message: 'A correction names the row it corrects and why.',
    },
  },
});

// The registers live in their own database, apart from the operational
// collections. This is not tidiness. The restricted Atlas user that the
// application connects as holds readWrite on the operational database and a
// custom role on this one — insert, find and createIndex, with no update and
// no delete. Those two grants cannot be expressed on one database, because a
// readWrite grant there would simply override the restriction. So the second
// lock on the registers only exists if they are a database of their own.
export const REGISTER_DB = process.env.REGISTER_DB ?? 'avmaligners_registers';

// Kept so the server can compile the same schemas against the registers
// database once mongoose has connected.
export const REGISTER_SCHEMAS = {};

function register(name, collection, fields, { trace = true, indexes = [] } = {}) {
  const schema = new Schema(
    { ...base(), ...(trace ? TRACE : {}), ...fields },
    { collection, versionKey: false, minimize: false },
  );

  // Compound indexes, declared with the register and not added later when a
  // screen gets slow — the same rule the operational collections follow. A
  // single field is indexed on the field itself.
  for (const [spec, opts] of indexes) schema.index(spec, opts ?? {});

  appendOnly(schema, collection);
  REGISTER_SCHEMAS[name] = schema;
  return mongoose.models[name] ?? mongoose.model(name, schema);
}

/**
 * The register models, bound to the registers database.
 *
 * Called once after connecting. The models at module level are compiled on
 * the default connection so the tests can hold them without a database; these
 * are the ones that actually write, and they are the ones the server uses.
 */
export function registersOn(connection) {
  const db = connection.useDb(REGISTER_DB, { useCache: true });
  const out = {};
  for (const [name, schema] of Object.entries(REGISTER_SCHEMAS)) {
    out[name] = db.models[name] ?? db.model(name, schema);
  }
  return {
    R01: out.AuditEvent, R02: out.Approval, R03: out.StationScan,
    R04: out.QualityResult, R05: out.MaterialIssue, R06: out.GoodsReceipt,
    R07: out.HandOver, R08: out.TrackingEvent, R09: out.InvoiceLine,
    R10: out.Receipt, R11: out.DocumentIssue, R12: out.ReleaseLog,
    R13: out.AlignerCredit,
  };
}

// --- R01 · Audit events ----------------------------------------------------
// Who did what, when, with before and after where it matters.
// ISO 13485 4.2.5 · DPDP Act 2023 s.8

export const AuditEvent = register('AuditEvent', 'r01_audit_events', {
  action: { type: String, required: true, index: true },
  entity: { type: String, required: true, index: true },
  entity_id: { type: String, index: true },
  entity_ref: { type: String, index: true },
  before: { type: Schema.Types.Mixed },
  after: { type: Schema.Types.Mixed },
  // Why, where the person gave a reason — a state move, a rejection, a
  // cancellation. Not the same thing as correction_reason, which is why a
  // register row was corrected rather than why the thing itself happened.
  reason: { type: String },
  ip: { type: String },
  // Which of a login's two seats acted (06-12-2026). Normally null, because
  // most logins have one seat. Where a person holds both — a treating dentist
  // who also buys from us — `actor_role` is the seat that acted and this is
  // the seat they signed in under, so "she approved this as the treating
  // dentist" and "she ordered this as the partner" cannot be read as one act
  // by the same role.
  actor_signed_in_as: { type: String, default: null },
  // Which release was running. IEC 62304 wants to know which version of the
  // software produced a record, and after the fact is too late to ask.
  release: { type: String, required: true, index: true },
});

// --- R02 · Approvals -------------------------------------------------------
// Sealed medicolegal approvals. The one register that, if it cannot be
// trusted, makes every tray in the building unsellable.
// ISO 13485 7.3.7 · 7.5.6

export const Approval = register('Approval', 'r02_approvals', {
  case_ref: { type: String, required: true, index: true },
  plan_id: { type: String, required: true, index: true },
  plan_version: { type: Number, required: true },
  approver_name: { type: String, required: true },
  approver_registration: { type: String },         // the dental council number
  // A fingerprint of exactly what was approved. If a count or a setup changes
  // afterwards, the fingerprint no longer matches and the approval is visibly
  // stale rather than quietly covering something it never saw.
  payload_fingerprint: { type: String, required: true },
  upper_count: { type: Number, required: true },
  lower_count: { type: Number, required: true },
  password_reentered: { type: Boolean, required: true },
  /*
   * What the approving dentist confirmed they had looked at.
   *
   * Added 08-12-2026 on Gaurav's instruction. It sits in the register row
   * rather than on the plan because this row is the evidence: a plan can be
   * superseded, and the question asked years later is not "what does the
   * plan say now" but "what did the dentist see and say before they sealed
   * it". One boolean per `APPROVAL_CHECKS` entry, written whether true or
   * false — a tick that was not given is as much a fact as one that was.
   */
  checks: {
    type: new Schema({
      film_watched: { type: Boolean, default: false },
      ipr_reviewed: { type: Boolean, default: false },
      attachments_reviewed: { type: Boolean, default: false },
      patient_shown: { type: Boolean, default: false },
    }, { _id: false }),
    default: () => ({}),
  },
  note: { type: String },
  release: { type: String, required: true },
});

// --- R03 · Station scans ---------------------------------------------------
// Every set through every station, with machine, operator and time.
// ISO 13485 7.5.1 · 7.5.9 (traceability)

export const StationScan = register('StationScan', 'r03_station_scans', {
  set_id: { type: String, required: true, index: true },
  // The name the floor says, kept beside the id. A register row is read
  // years later by somebody who has only the paper in front of them, and
  // "AVM-2026-0884-U07" means something where a database id does not.
  set_ref: { type: String, default: null, index: true },
  station: { type: String, required: true, index: true },
  machine_id: { type: String, required: true, index: true },
  machine_software_version: { type: String },      // traceability down to firmware
  started_at: { type: Date },
  finished_at: { type: Date },
  // The document version that was on the floor at that moment. This is the
  // one most systems miss, and it is the one that makes a recall provable:
  // which instruction were the operators actually following.
  work_instruction: { type: String },
  work_instruction_version: { type: String },
  release: { type: String, required: true },
});

// --- R04 · Quality results -------------------------------------------------
// Pass or reject per set, with the inspector and the reason.
// ISO 13485 8.2.6 · 8.3.2

export const QualityResult = register('QualityResult', 'r04_quality_results', {
  set_id: { type: String, required: true, index: true },
  set_ref: { type: String, default: null, index: true },
  // Which batch the set was in when it was judged.
  //
  // Added 07-12-2026, when `batches.reject_count` was deleted. The batch
  // screen's reject figure used to be a stored counter bumped by one per
  // rejection; it is now counted from these rows, and a register that cannot
  // say which batch a rejection came from cannot answer that. It is evidence
  // in its own right too: "which run produced the sharp edges" is the first
  // question anybody asks of a defect.
  batch_id: { type: String, default: null, index: true },
  result: { type: String, enum: ['pass', 'reject', 'rework'], required: true, index: true },
  defect: { type: String },
  reason: { type: String },
  nonconformance_ref: { type: String, index: true },
  release: { type: String, required: true },
});

// --- R05 · Material issues -------------------------------------------------
// Which lot went into which batch. One row, one question answered: what is
// in this tray.
// ISO 13485 7.5.9

export const MaterialIssue = register('MaterialIssue', 'r05_material_issues', {
  lot_id: { type: String, required: true, index: true },
  lot_ref: { type: String, required: true, index: true },
  item: { type: String, required: true },
  quantity: { type: Number, required: true },
  unit: { type: String, required: true },
  issued_to_batch: { type: String, required: true, index: true },
  release: { type: String, required: true },
});

// --- R06 · Goods receipts --------------------------------------------------
// What actually arrived, with lot numbers and test certificates.
// ISO 13485 7.4.3

export const GoodsReceipt = register('GoodsReceipt', 'r06_goods_receipts', {
  purchase_order_ref: { type: String, required: true, index: true },
  vendor_name: { type: String, required: true },
  item: { type: String, required: true },
  lot_ref: { type: String, required: true, index: true },
  quantity: { type: Number, required: true },
  unit: { type: String, required: true },
  condition: { type: String, enum: ['good', 'damaged', 'short', 'rejected'], required: true },
  test_certificate: { type: String, default: null },
  expiry: { type: Date },
  release: { type: String, required: true },
});

// --- R07 · Hand-overs -----------------------------------------------------
// Box to courier, with waybill and manifest. Where our custody ends.

export const HandOver = register('HandOver', 'r07_hand_overs', {
  box_ref: { type: String, required: true, index: true },
  courier: { type: String, required: true },
  waybill: { type: String, required: true, index: true },
  manifest_ref: { type: String, index: true },
  weight_grams: { type: Number },
  packaging_type: { type: String },
  pack_photo: { type: String },
  received_by: { type: String },
  release: { type: String, required: true },
});

// --- R08 · Tracking events ------------------------------------------------
// Courier scans and proof of delivery. Written by the courier poller, which
// is why it is a register and not a field on the consignment: the same
// consignment collects many of these and none of them may be overwritten
// when the next one arrives.

export const TrackingEvent = register('TrackingEvent', 'r08_tracking_events', {
  waybill: { type: String, required: true, index: true },
  courier: { type: String, required: true },
  status: { type: String, required: true },
  location: { type: String },
  courier_at: { type: Date, required: true },
  proof_of_delivery: { type: String },
  release: { type: String, required: true },
});

// --- R09 · Invoice lines --------------------------------------------------
// Each line as billed, with the price list that was in force. A price list
// changing next month must not change what last month's invoice says, which
// is why the rate is copied here and not looked up.
//
// The price list is not required, as of 06-12-2026. Not every charge comes
// off one: the brand template fee and the per-box branding charge are fixed
// figures in the spine, and naming a price list on those lines would be
// naming a document that has never carried them. `lineIsSound` below is
// what holds the evidence requirement where it belongs — on a line that was
// priced off a list, which is every aligner we sell.

export const InvoiceLine = register('InvoiceLine', 'r09_invoice_lines', {
  invoice_ref: { type: String, required: true, index: true },
  partner_id: { type: String, required: true, index: true },
  case_ref: { type: String, index: true },
  product: { type: String, required: true },
  description: { type: String },
  quantity: { type: Number, required: true },
  rate_paise: paise({ required: true }),
  discount_paise: paise(),
  // The offer that took the money off, where one did. Added 06-12-2026: a
  // discount on a register row has to name its authority, the same way a
  // rate names the price list it came from — otherwise "why is this ₹630"
  // has no answer three months later.
  offer_ref: { type: String, default: null, index: true },
  tax_rate: { type: Number, required: true },
  tax_paise: paise({ required: true }),
  amount_paise: paise({ required: true }),
  price_list_id: { type: String },
  price_list_in_force_from: { type: Date },
  release: { type: String, required: true },
});

// --- R10 · Receipts -------------------------------------------------------
// Money received, matched against invoices. A wrong match is reversed with a
// new row, never edited.

export const Receipt = register('Receipt', 'r10_receipts', {
  receipt_ref: { type: String, required: true, index: true },
  partner_id: { type: String, required: true, index: true },
  method: { type: String, enum: ['neft', 'rtgs', 'upi', 'cheque', 'cash', 'razorpay', 'adjustment'], required: true },
  bank_reference: { type: String },
  amount_paise: paise({ required: true }),
  matched_to: { type: [String], default: [] },     // invoice refs
  reverses: { type: String, default: null, index: true },
  release: { type: String, required: true },
});

// --- R11 · Document issues ------------------------------------------------
// Which version of a work instruction was on the floor, and when. The clause
// that most paper systems fail: a superseded instruction must be provably
// withdrawn, not just replaced in a folder.
// ISO 13485 4.2.4

export const DocumentIssue = register('DocumentIssue', 'r11_document_issues', {
  document_number: { type: String, required: true, index: true },
  title: { type: String, required: true },
  version: { type: String, required: true },
  action: { type: String, enum: ['issued', 'withdrawn', 'reissued'], required: true },
  issued_to_station: { type: String, index: true },
  approved_by: { type: String, required: true },
  supersedes_version: { type: String, default: null },
  release: { type: String, required: true },
});

// --- R12 · Release log ----------------------------------------------------
// Every software version released. IEC 62304 asks what was running when a
// record was made; every other register carries a `release`, and this is
// what those point at.
// IEC 62304 5.8 · ISO 13485 4.1.6 (validation of software)

export const ReleaseLog = register('ReleaseLog', 'r12_release_log', {
  version: { type: String, required: true, unique: true, index: true },
  commit: { type: String, required: true },
  released_at: { type: Date, required: true },
  released_by: { type: String, required: true },
  changes: { type: [String], default: [] },
  validation_evidence: { type: String },           // where the test run is kept
  rollback_of: { type: String, default: null },
}, { trace: false });

// --- R13 · Aligner credit -------------------------------------------------
// What a channel partner bought and what it has spent. The balance on the
// account is the sum of these rows and is stored nowhere, so this register is
// not a copy of the figure — it is the figure.
//
// Why a register rather than an operational collection: a row here is the
// evidence that a partner paid for a block of aligners, or that twenty sets
// were drawn against it. An editable balance is an argument waiting to
// happen, and the one with the money at stake is on the other side of it.
// A mistake is corrected by another row with a reason, which is what
// `corrects` and `correction_reason` on the base are for.
//
// ISO 13485 7.5.1 · 4.2.5

export const AlignerCredit = register('AlignerCredit', 'r13_aligner_credits', {
  credit_ref: { type: String, required: true, index: true },
  partner_id: { type: String, required: true, index: true },
  // purchased and credited add to the block; consumed and written_off take
  // from it. The sign belongs to the kind, in rules/credit.js, so it cannot
  // disagree with a stored sign — there is no stored sign.
  kind: { type: String, enum: ['purchased', 'consumed', 'credited', 'written_off'], required: true },
  // Always positive. One aligner is one tray for one arch.
  aligners: { type: Number, required: true, min: 1 },
  // Which of the account's engagements this block was bought under.
  //
  // The balance is one pool for the account — an aligner is an aligner,
  // whatever brand it ends up shipping in. But a distributor block and an
  // OEM block are priced from different lists, so a row has to say which
  // one priced it or nobody can reconcile it with its own invoice. Null on
  // a correction, which moves aligners and no money.
  engagement: { type: String, enum: ['distributor', 'oem', null], default: null },

  // On a purchase: what the partner agreed to pay per aligner, and the
  // invoice it was billed on. The rate differs per deal and is copied here
  // rather than looked up, for the same reason an invoice line copies its
  // rate — next quarter's negotiation must not rewrite this quarter's block.
  // Null, not zero, where no rate applies. A consumption has no rate of its
  // own, and zero would read as aligners given away free — which is a real
  // thing that happens and must stay tellable from a rate nobody set.
  rate_paise: paise({
    default: null,
    validate: {
      validator: (v) => v === null || Number.isInteger(v),
      message: 'Money is held as a whole number of paise.',
    },
  }),
  invoice_ref: { type: String, default: null, index: true },

  // On a consumption: which case, which arch and which sets went. Nothing
  // else records a release, so these are not a second copy of anything.
  case_ref: { type: String, default: null, index: true },
  arch: { type: String, enum: ['upper', 'lower', 'both', null], default: null },
  set_from: { type: Number, default: null },
  set_to: { type: Number, default: null },

  // Required by the rules for a credited or a written_off row. Kept for any
  // kind, because a purchase with a note explaining an odd rate is worth
  // more than a tidy table.
  reason: { type: String, default: null },
  release: { type: String, required: true },
}, { indexes: [[{ partner_id: 1, at: -1 }], [{ case_ref: 1, kind: 1 }]] });

// ---------------------------------------------------------------------------

export const ALL_REGISTERS = {
  R01: AuditEvent,
  R02: Approval,
  R03: StationScan,
  R04: QualityResult,
  R05: MaterialIssue,
  R06: GoodsReceipt,
  R07: HandOver,
  R08: TrackingEvent,
  R09: InvoiceLine,
  R10: Receipt,
  R11: DocumentIssue,
  R12: ReleaseLog,
  R13: AlignerCredit,
};

/**
 * The collection name a route asks the store for, and the register model that
 * answers it. Declared here rather than in the server so that the server and
 * the test harness read the same list: the harness validates every register
 * row a request writes, and a mapping it did not know about is a row nobody
 * checks until a real database refuses it.
 */
export const REGISTER_COLLECTIONS = {
  audit_events: 'R01',
  approvals: 'R02',
  station_scans: 'R03',
  quality_results: 'R04',
  material_issues: 'R05',
  goods_receipts: 'R06',
  hand_overs: 'R07',
  tracking_events: 'R08',
  invoice_lines: 'R09',
  receipts: 'R10',
  document_issues: 'R11',
  aligner_credits: 'R13',
};

/** The spine declares the registers. This is the list of them. If the two
 *  ever disagree, one of them is a lie — so a test checks. */
export const REGISTER_KEYS = REGISTERS.map((r) => r.key);
