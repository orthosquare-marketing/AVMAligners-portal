// The operational collections.
//
// These change, which is what separates them from the registers. A case moves
// through its states, a lot runs low, an invoice gets paid. What they never
// do is disappear: the state enum comes from the spine, and no state in the
// spine is "deleted".
//
// Indexes are declared with the field, not added later when the portal gets
// slow. Every one of them exists because a specific screen runs that query:
// the partner's case list, the orthodontist's approval queue, the floor's
// batch board, Accounts' overdue list. An index nobody can name a screen for
// is not here.

import mongoose from 'mongoose';
import {
  LEAD_SOURCES, BUSINESS_TYPES, CONSENT_METHODS, PRACTICE_TYPES,
  MIDLINE_INTENTS, OCCLUSAL_CLASSES, VERTICAL_INTENTS, ARCH_FORMS,
  IPR_INTENTS, ATTACHMENT_INTENTS, STATES, PACKAGING_TYPES,
  ARCHES_TREATED, TREATMENT_GOALS, CROWDING_PLANS, PASSIVE_ARCHES,
  ENGAGEMENT_KINDS, BOX_LEVELS, OFFER_KINDS, RECORD_WANTS,
} from '@avm/core';
import {
  STAMP, TRACE, PARTNER_SCOPE, TERRITORY_SCOPE, STATION_SCOPE,
  softState, paise,
} from './common.js';

const { Schema } = mongoose;

function model(name, collection, fields, indexes = []) {
  const schema = new Schema({ ...STAMP, ...fields }, { collection, versionKey: false });
  schema.set('strict', 'throw');
  for (const [spec, opts] of indexes) schema.index(spec, opts ?? {});
  return mongoose.models[name] ?? mongoose.model(name, schema);
}

// --- access ---------------------------------------------------------------

export const User = model('User', 'users', {
  ...softState('user'),
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  // How to reach them on WhatsApp, and whether they have said we may.
  //
  // Added 06-12-2026 with the notice channels. A lead's consent is recorded
  // with its date, time and method because the DPDP Act asks for it, and a
  // *dentist* — who most of these messages are for — had no such field at
  // all. No consent, no WhatsApp: the bell and the email instead. Never
  // defaulted to true, and `stop` clears it for good.
  whatsapp: { type: String, default: null },
  whatsapp_consent_at: { type: Date, default: null },
  whatsapp_consent_method: { type: String, default: null },
  // Never the password itself, never a temporary password, never a token.
  // A temporary password is returned once in the response that creates the
  // user and is not kept anywhere.
  password_hash: { type: String, required: true, select: false },
  role: { type: String, required: true, index: true },
  level: { type: Number, required: true },
  partner_id: { type: String, default: null, index: true },
  // The dentist record this login belongs to, for a treating dentist. It is
  // what their whole scope hangs on: no dentist_id, no cases, no plans, and
  // nothing to seal.
  dentist_id: { type: String, default: null, index: true },
  // A second seat on one login, added 06-12-2026. A treating dentist who also
  // buys from us holds a partner account and a dentist record, and asked not
  // to have two logins for it. The seat they are sitting in replaces their
  // role for the whole request, so they are never in both at once — the rules
  // are in packages/core/src/rules/seats.js and SECOND_SEATS says which pairs
  // are allowed. Null is the ordinary case.
  second_seat: { type: String, default: null },
  territories: { type: [String], default: [] },
  stations: { type: [String], default: [] },
  // Access beyond the role, one module at a time. The role is the floor and
  // these only ever raise it. Each carries who gave it and why, because
  // "who widened her access, and on whose say-so" is the question an auditor
  // asks and the answer should be on the record, not in somebody's memory.
  grants: {
    type: [new Schema({
      module: { type: String, required: true },
      level: { type: String, required: true, enum: ['view', 'edit'] },
      reason: { type: String, required: true },
      granted_by: { type: String, required: true },
      granted_by_name: { type: String, default: null },
      granted_at: { type: Date, required: true },
    }, { _id: false })],
    default: [],
  },
  last_signed_in_at: { type: Date, default: null },
  // A temporary password is good for one sign-in. Until it is changed, the
  // token carries a flag and the portal lets the person do nothing but change
  // it.
  must_change_password: { type: Boolean, default: false },
  // Repeated wrong passwords lock the account for a while. Both of these are
  // written on every sign-in attempt, so a schema without them means a
  // lockout that quietly never happens.
  failed_sign_ins: { type: Number, default: 0 },
  locked_until: { type: Date, default: null },
}, [
  [{ role: 1, state: 1 }],                     // the user list, filtered
]);

// --- partners -------------------------------------------------------------

export const Partner = model('Partner', 'partners', {
  ...softState('partner'),
  ...TERRITORY_SCOPE,
  ref: { type: String, required: true, unique: true },
  name: { type: String, required: true },
  // Two kinds, settled with Gaurav on 06-12-2026. A **distributor** sells
  // our aligners under our brand; an **OEM** sells them under theirs, which
  // is what white label means here.
  //
  // This used to read `distributor | channel_partner | oem`, on the belief —
  // How this account trades with us — one way or both.
  //
  // This was a single `type`, distributor or oem, with a `box_level` beside
  // it. Gaurav corrected it on 06-12-2026: they are not two kinds of
  // partner, they are two ways of trading, and one firm can do both. The
  // same account can be our distributor, selling AVMSmiles-branded
  // aligners, and an OEM selling the same aligners under its own name.
  //
  // At most one engagement of each kind, and an OEM one carries exactly one
  // box way — "one option per partner, not more than one". `engagementsAreSound`
  // in rules/engagements.js holds both of those, and the route validates
  // with it rather than letting a second OEM row in quietly.
  //
  // Which way a particular case is made and boxed is not read from here: an
  // account holding both would be ambiguous. It is read from the chair the
  // case came from — see `engagement` on the dentist.
  engagements: {
    type: [new Schema({
      kind: { type: String, enum: ENGAGEMENT_KINDS, required: true },
      // The box way, on an OEM engagement only. Null on a distributor,
      // who gets our brand on our box.
      box_level: { type: String, enum: [...BOX_LEVELS, null], default: null },
      since: { type: Date, default: Date.now },
    }, { _id: false })],
    default: [],
  },

  brand_profile: { type: String, default: null },
  city: { type: String, index: true },
  gstin: { type: String, default: null },
  // The papers are not fields. They were two free-text strings, and the
  // go-live guard read them rather than the `esigns` rows below — so an
  // account could go live on the word "yes". A paper is a PDF uploaded
  // against this account and a signed row that came back from Leegality.
  price_list_id: { type: String, default: null },
  credit_limit_paise: paise(),
  payment_terms_days: { type: Number, default: null },   // null until decided
  reviewed_by: { type: String, default: null },
  reviewed_at: { type: Date, default: null },
  review_note: { type: String, default: null },
  supply_type_default: { type: String, enum: ['full', 'phased'], default: 'full' },
  // Where the account came from, and who is credited for it. Copied from the
  // lead at empanelment and never recalculated, because a credit that moves
  // when somebody changes desks is not a credit anybody can be paid on.
  from_lead_id: { type: String, default: null, index: true },
  sourced_by: { type: String, default: null, index: true },
  sourced_desk: { type: String, default: null },
  nurtured_by: { type: [String], default: [] },
  credit_desks: { type: [String], default: [] },
  // Papers sent out for signature, one row per paper per attempt.
  //
  // A row rather than a pair of fields per paper, because a paper can be
  // sent, left unsigned, and sent again — and the history of that is the
  // part somebody asks about later. `document_id` is Leegality's handle and
  // is how a webhook finds its way back here; `file_id` is the signed PDF
  // once it is ours, in the same file store as every other partner paper.
  esigns: {
    type: [{
      _id: false,
      paper: { type: String, enum: ['agreement', 'nda'], required: true },
      document_id: { type: String, required: true },
      state: { type: String, enum: ['sent', 'signed', 'abandoned'], default: 'sent' },
      sent_at: { type: Date, required: true },
      sent_by: { type: String, required: true },
      signed_at: { type: Date, default: null },
      signed_by_name: { type: String, default: null },
      file_id: { type: String, default: null },
      sandbox: { type: Boolean, default: true },
      // A paper signed on paper, outside the portal, and recorded here.
      //
      // Gaurav, 07-12-2026: "for this agreement, you just keep status
      // currently, don't use this upload — make it 100% that agreement went
      // through." Most of these agreements are signed in a room, and the
      // portal has to be able to say so without a PDF.
      //
      // This is deliberately not the free-text field of 05-12-2026 that let
      // an account go live on the word "yes". It is one named person saying,
      // in an audited act, that this paper is signed and they hold it — with
      // who and when kept beside it. The signed copy comes in later, through
      // the e-sign path, and then `file_id` is filled in as usual.
      signed_outside: { type: Boolean, default: false },
      noted_by: { type: String, default: null },
      noted_at: { type: Date, default: null },
      note: { type: String, default: null },
    }],
    default: [],
  },
}, [
  [{ territory: 1, state: 1 }],                // the sales head's partner list
  [{ name: 'text', city: 'text' }],            // the search box
  [{ 'esigns.document_id': 1 }],               // a webhook finding its partner
]);

export const Dentist = model('Dentist', 'dentists', {
  ...softState('dentist'),
  ...PARTNER_SCOPE,
  // Every record in the portal is called by a reference a person can read
  // aloud, and this one is allocated when the dentist is created.
  ref: { type: String, required: true, unique: true },
  name: { type: String, required: true },
  // The one field that is never optional. A treating dentist seals the
  // medicolegal approval, so the portal has to know they are a registered
  // practitioner — and registration belongs to the person, which is why a
  // visiting consultant with no clinic still has one.
  registration_number: { type: String, required: true },
  state_council: { type: String, required: true },
  // Checked by hand, because there is no national lookup to call. Who
  // checked and when, so the approval means something.
  registration_verified_at: { type: Date, default: null },
  registration_verified_by: { type: String, default: null },
  practice_type: { type: String, enum: PRACTICE_TYPES, default: 'own_clinic' },
  mobile: { type: String, required: true },
  // They sign in now, so this is no longer a nicety.
  email: { type: String, required: true, lowercase: true, trim: true },
  clinic: { type: String },
  clinic_address: { type: String, default: null },
  clinic_gstin: { type: String, default: null },
  qualification: { type: String, default: null },
  years_of_practice: { type: Number, default: null },
  city: { type: String },
  pin_code: { type: String, default: null, index: true },
  // Where the parcel goes. Gaurav's decision of 06-12-2026 is that the
  // treating dentist receives the aligners, not the channel partner, so the
  // clinic is a delivery address and a courier needs a state for it.
  // Chosen from the spine's list rather than typed: a courier matches on
  // the string, and "Orissa" is not a state any of them have.
  //
  // `clinic_state`, not `state`: every record here already has a `state`,
  // which is where it stands in its lifecycle. Calling this one `state` as
  // well quietly replaced that field — a dentist's lifecycle narrowed to
  // the 36 states of India and five tests went red at once, which is the
  // cheap version of finding out.
  clinic_state: { type: String, enum: [...STATES, null], default: null, index: true },
  // Which of their partner's engagements this chair sits under.
  //
  // Gaurav, 06-12-2026: when an account trades both ways, the chair decides
  // which brand a case is made and boxed in — not the person raising it,
  // and not a setting on the case. A dentist supplied under the partner's
  // own name is an OEM chair and everything for them carries the partner's
  // brand; a dentist supplied under ours is a distributor chair.
  //
  // Null where the account holds only one engagement, because then there is
  // nothing to decide and a stored copy could only drift from it.
  // `engagementOfDentist` resolves the two cases together.
  engagement: { type: String, enum: [...ENGAGEMENT_KINDS, null], default: null, index: true },
  // Their own consent to us holding their details, with the time it was
  // given. The same rule as a lead: a tick with no time is not a record.
  consent: { type: Boolean, default: false },
  consent_at: { type: Date, default: null },
  // Raised by the program head when an approval has been sitting too long.
  // Management watches these; Admin still has to do the approving.
  escalated_at: { type: Date, default: null },
  escalated_by: { type: String, default: null },
  escalation_reason: { type: String, default: null },
  // From 03-12-2026 a treating dentist can have a login, because the
  // medicolegal approval is theirs and a seal needs somebody signed in to
  // apply it. The partner asks for one; we issue it. Both halves are
  // recorded, because "who let this clinician into the portal" is a question
  // somebody will ask one day.
  login_requested_at: { type: Date, default: null },
  login_requested_by: { type: String, default: null },
  user_id: { type: String, default: null, index: true },
}, [
  [{ partner_id: 1, state: 1 }],
]);

export const Patient = model('Patient', 'patients', {
  // The chair this patient is treated in.
  //
  // Required from 05-12-2026. It was optional, and nothing filled it, which
  // meant every patient in the portal belonged to a partner and to no
  // clinician. That is not a tidiness point: a treating dentist's scope on
  // patients is a filter on this field, so a patient without one is
  // invisible to the one person who has met them — their cases listed, the
  // patient behind each case unopenable. A patient is not born in the
  // system; somebody's chair admits them.
  dentist_id: { type: String, required: true, index: true },
  ...softState('patient'),
  ...PARTNER_SCOPE,
  ref: { type: String, required: true, unique: true },
  // The clinic's own number for this patient — their file or registration
  // number, in whatever shape that clinic uses.
  //
  // Optional since 07-12-2026. Gaurav, going through the form with Dr.
  // Kanchan: "portal should generate its own code, and this code, that is
  // Dr. Meera's code, should be optional, not mandatory."
  //
  // Right, and the portal was already generating one — `ref`, PT-000001 —
  // which nothing on the screen showed. So the compulsory field was the one
  // the portal could not guarantee: nothing stopped two clinics using the
  // same number, and any shape was accepted. A reference that has to be
  // unique on a tray cannot depend on every clinic picking differently.
  //
  // So `ref` is the code that travels, and this is the dentist's own
  // number, kept beside it so she can find her patient by what she already
  // calls them.
  patient_code: { type: String, default: null },
  // Required right up until a DPDP erasure, which is the one thing allowed to
  // take it away. A flat `required: true` says the name is always there, and
  // the law says it must be possible to remove — so the rule names the
  // exception rather than leaving the erasure to get past it by luck.
  patient_name: {
    type: String,
    required: function () { return !this.erased_at; },
  },
  /**
   * A photograph of the patient's face, for recognising them.
   *
   * Gaurav, 07-12-2026: "sometimes we don't remember name, and facial
   * recognition is better than name recognition." True in a clinic, where
   * the person in the chair is remembered as a face and the file is filed
   * under a name somebody spelled differently.
   *
   * Three things make this different from the clinical photographs, and all
   * three are deliberate.
   *
   * It is **the most identifying data the portal holds**. An intraoral
   * photograph of a stranger identifies nobody; a face identifies them
   * anywhere. So it is classed with the patient's name under redaction —
   * the same readers, no wider — and it is removed by a DPDP erasure along
   * with the name, which is why it sits beside it rather than among the
   * records.
   *
   * It is **optional**. A clinic that would rather not keep faces must be
   * able to run cases without one, and a required face photograph would be
   * collected by people who did not want to collect it.
   *
   * And it is **not a clinical record**. It is not counted towards the
   * records a case needs, it is not what a planner works from, and the
   * retention sweep treats it as part of the patient rather than as a file
   * on a case.
   */
  face_file_id: { type: String, default: null },

  // A date of birth, not a stored age. Treatment runs eighteen months: an
  // age typed in on the first day is wrong for most of it, and a
  // seventeen-year-old becomes eighteen partway through, which changes who
  // consents. The age is worked out when it is needed and never kept.
  date_of_birth: { type: Date, default: null },
  sex: { type: String, enum: ['female', 'male', 'other', null], default: null },
  guardian_name: { type: String, default: null },   // required under 18
  // Who they are to the patient, and how to reach them. A name on its own
  // does not answer either question.
  guardian_relationship: { type: String, default: null },
  guardian_contact: { type: String, default: null },
  consent: { type: Boolean, default: false },
  consent_at: { type: Date, default: null },
  consent_method: { type: String, enum: CONSENT_METHODS, default: null },
  // Which wording they agreed to. Without it there is no showing what was
  // consented to a year later, only that something was.
  consent_version: { type: String, default: null },
  // Set when a DPDP erasure is carried out. The identifying fields go; the
  // treatment and billing record stays, as the law requires.
  erased_at: { type: Date, default: null },
}, [
  // No longer unique: the clinic's own number is optional now, and a unique
  // index over a field that is usually null refuses the second patient
  // without one. `ref` carries the uniqueness, as it always did.
  [{ partner_id: 1, patient_code: 1 }],
]);

/**
 * A white-label partner's brand, as it goes on the box and the tray.
 *
 * Versioned rather than edited. A partner changes its logo, and the boxes
 * printed last month were printed from the old one — so approving a new
 * version supersedes the last, and a box records which version it was
 * printed from. Without that, a reprint six months later quietly uses the
 * current kit and nobody can say which boxes carry the old mark.
 *
 * The fields are the packaging trade's: a vector logo, Pantone codes beside
 * the CMYK values, the exact text to be printed, and the artwork placed on
 * our dieline. The gates it passes are theirs too — see the `brand_kit`
 * lifecycle in the spine.
 */
export const BrandKit = model('BrandKit', 'brand_kits', {
  ...softState('brand_kit'),
  ...PARTNER_SCOPE,
  version: { type: Number, required: true, default: 1 },
  // The brand name exactly as it is to be printed. Not the account's name:
  // an account is "Coastal Dental Supplies Pvt Ltd" and the box says
  // "Coastal Clear".
  brand_name: { type: String, required: true },
  // Vector. The guard refuses a kit that has none.
  logo_file_id: { type: String, default: null },
  // A second logo for where the first will not read.
  //
  // Added after looking at how brands are actually handed to printers: the
  // commonest thing a supplier has to send back is a logo that exists in
  // one version only. Our box is white, but the printed areas are not all
  // white, and a full-colour mark on a dark panel either disappears or has
  // to be adapted — and adapting somebody's logo without being asked is the
  // other thing suppliers are told never to do.
  logo_reversed_file_id: { type: String, default: null },
  // How small it may go, and how much space it must keep around it. Held as
  // the partner states them, in millimetres, because they are rules about
  // their mark and not ours to invent.
  logo_min_mm: { type: Number, default: null },
  logo_clear_space_mm: { type: Number, default: null },
  // What must never be done to it: stretched, recoloured, rotated.
  logo_prohibited: { type: String, default: null },
  // The dieline we issued, so the artwork can be checked against the
  // template it was supposed to be drawn on.
  dieline_file_id: { type: String, default: null },
  artwork_file_id: { type: String, default: null },
  proof_file_id: { type: String, default: null },
  sample_photo_file_id: { type: String, default: null },
  // Brand-critical colours. A Pantone code is the only thing that survives a
  // press; CMYK is what it is approximated by when it has to be.
  colours: {
    type: [{
      _id: false,
      name: { type: String, required: true },
      pantone: { type: String, default: null },
      cmyk: { type: String, default: null },
    }],
    default: [],
  },
  // The lines printed on the box: address, website, support number, any
  // regulatory wording. Held as given, because they are printed as given.
  text_lines: { type: [String], default: [] },
  // What the dentist sees and rings. Ours never appears on a white-label
  // account.
  support_contact: { type: String, default: null },
  // The partner's confirmation that the marks, fonts and images it has
  // given us are theirs to give.
  //
  // We print this. A logo supplied by a partner that turns out to be
  // somebody else's is our press run and our name on the box, so the
  // declaration is kept with who made it and when — the same shape as every
  // other declaration in this portal.
  rights_declared_by: { type: String, default: null },
  rights_declared_at: { type: Date, default: null },

  // The one person who signs off production.
  //
  // The failure this prevents is not a missing approval; it is three people
  // sending different corrections and the press not knowing which is final.
  // One named approver, given by the partner, and the sign-off is theirs.
  approver_name: { type: String, default: null },
  approver_contact: { type: String, default: null },

  // The prepress report, in words the partner can act on.
  prepress_note: { type: String, default: null },
  rejected_reason: { type: String, default: null },
  approved_at: { type: Date, default: null },
  approved_by: { type: String, default: null },
}, [
  [{ partner_id: 1, version: -1 }],
  [{ partner_id: 1, state: 1 }],
]);

// --- leads and sales ------------------------------------------------------

export const Lead = model('Lead', 'leads', {
  ...softState('lead'),
  ...TERRITORY_SCOPE,
  name: { type: String, required: true },
  city: { type: String },
  phone: { type: String },
  // Stage one, added 03-12-2026: what the ad or the website form knows
  // before anybody has spoken to them.
  email: { type: String, lowercase: true, trim: true, default: null },
  // Six digits. Held as a string: a pin code is an identifier, not a number,
  // and 110001 must never become 110001.0 or lose a leading zero.
  pin_code: { type: String, default: null, index: true },
  source: { type: String, enum: LEAD_SOURCES, index: true },
  // Only when source is 'other'. The whole point of 'other' is that it says
  // what it was instead of swallowing it.
  source_note: { type: String, default: null },
  // The key this lead arrived on, where it came from outside (07-12-2026).
  // Null on a lead somebody typed in, which is how the two are told apart
  // long after the campaign is over.
  from_source_ref: { type: String, default: null, index: true },
  // What the person wrote in the form, kept as they wrote it. A form's
  // message box is often the only thing that says what they actually want.
  intake_note: { type: String, default: null },
  campaign_tag: { type: String, index: true },
  // The campaign's own words for itself. Stored as given: a UTM is evidence
  // of where somebody came from, and a tidied-up UTM is no longer evidence.
  utm: {
    source: { type: String, default: null },
    medium: { type: String, default: null },
    campaign: { type: String, default: null, index: true },
    term: { type: String, default: null },
    content: { type: String, default: null },
  },
  // Google's and Meta's click identifiers. Without them a partner who signed
  // cannot be reported back to the platform that found them, so the
  // platforms keep optimising for form fills instead of for partners.
  gclid: { type: String, default: null },
  fbclid: { type: String, default: null },
  // Stage two, filled in on the qualifying call rather than by a form.
  firm_name: { type: String, default: null },
  state_name: { type: String, default: null },
  business_type: { type: String, enum: BUSINESS_TYPES, default: null },
  // Whether this distributor wants a visit. The decision to act on it is the
  // Business Development head's — see rules/desk.js — but the caller is the
  // one who hears it said, so the caller records it.
  visit_needed: { type: Boolean, default: null },
  score: { type: Number, default: 0 },
  contact_consent: { type: Boolean, default: false },
  // A tick is not a record of consent. These three say when it was given,
  // how, and — for a web form — which wording they actually saw.
  consent_at: { type: Date, default: null },
  consent_method: { type: String, enum: CONSENT_METHODS, default: null },
  consent_version: { type: String, default: null },
  call_outcomes: { type: [Schema.Types.Mixed], default: [] },
  next_follow_up: { type: Date, default: null, index: true },
  accepted_by: { type: String, default: null },
  // Who the desk's head handed this lead to, and when. The name itself is
  // owner_id, as it is on every record; these two say it was given rather
  // than simply typed in by whoever is on it.
  assigned_at: { type: Date, default: null },
  assigned_by: { type: String, default: null },
  lost_reason: { type: String, default: null },
  // Which desk is working this lead now: 'bizdev' for a lead marketing sent
  // in, 'sales' for one the field went out and found. Only the program head
  // changes it.
  desk: { type: String, enum: ['bizdev', 'sales'], default: 'bizdev', index: true },
  // Credit. Whoever sourced the lead keeps that credit whatever happens to it
  // afterwards; every desk that nurtured it shares the credit. Both travel on
  // to the partner account when the lead is empanelled.
  sourced_by: { type: String, default: null, index: true },
  sourced_desk: { type: String, default: null },
  nurtured_by: { type: [String], default: [] },
  nurtured_desks: { type: [String], default: [] },
  desk_moved_at: { type: Date, default: null },
  desk_moved_by: { type: String, default: null },
  desk_move_reason: { type: String, default: null },
}, [
  [{ state: 1, next_follow_up: 1 }],           // the call centre's day
  [{ owner_id: 1, state: 1 }],                 // a sales member's list
  [{ desk: 1, state: 1 }],                     // a desk's board
]);

// --- cases and plans ------------------------------------------------------

export const Case = model('Case', 'cases', {
  ...softState('case'),
  ...PARTNER_SCOPE,
  ...TRACE,
  ref: { type: String, required: true, unique: true },
  patient_id: { type: String, required: true },
  dentist_id: { type: String, required: true },
  supply_type: { type: String, enum: ['full', 'phased'], required: true },
  product: { type: String, required: true },
  // The dentist's instruction to the planning team, as a sheet.
  //
  // Free text until 05-12-2026, which meant a planner reading a sentence and
  // guessing at what it left out. The box is still here and still useful —
  // there is always something that does not fit a field — but it is no
  // longer the only thing, and it is no longer what the guard checks.
  //
  // Nothing here is required by the schema. The guard decides what "complete
  // enough to plan" means, because that is a clinical judgement that will
  // change, and a required field in a database is a migration when it does.
  prescription: { type: String, default: null },          // the notes box
  rx: {
    // What the dentist wants done, per arch and per side where it differs.
    chief_concern: { type: String, default: null },

    // The three Dr. Kanchan asked for on 07-12-2026, which the portal had
    // nowhere to put. Everything else on her mandatory list already exists
    // somewhere and is not copied here: the patient's name is the patient's,
    // the doctor's name and clinic address are the dentist's, and the
    // registration date is when the case was raised.
    //
    // How many aligners the dentist expects. The planner cannot know what
    // the patient has been quoted, and a plan that comes back at twice the
    // number is a conversation in the chair rather than a correction here.
    aligners_expected: { type: Number, default: null },
    // The clinic's own reference for this patient's file, so a dentist
    // ringing up can quote the number on the paper in front of them rather
    // than ours.
    case_paper_no: { type: String, default: null },
    // Anything the dentist wants to say that the fields do not ask for.
    // Dr. Kanchan: "if the doctor wants to mention anything, they can add it
    // in the additional instructions." Deliberately free text — the point of
    // it is to catch what no field anticipated.
    additional_instructions: { type: String, default: null },
    midline_upper: { type: String, enum: [...MIDLINE_INTENTS, null], default: null },
    midline_lower: { type: String, enum: [...MIDLINE_INTENTS, null], default: null },
    canine_right: { type: String, enum: [...OCCLUSAL_CLASSES, null], default: null },
    canine_left: { type: String, enum: [...OCCLUSAL_CLASSES, null], default: null },
    molar_right: { type: String, enum: [...OCCLUSAL_CLASSES, null], default: null },
    molar_left: { type: String, enum: [...OCCLUSAL_CLASSES, null], default: null },
    overbite: { type: String, enum: [...VERTICAL_INTENTS, null], default: null },
    overjet: { type: String, enum: [...VERTICAL_INTENTS, null], default: null },
    arch_form_upper: { type: String, enum: [...ARCH_FORMS, null], default: null },
    arch_form_lower: { type: String, enum: [...ARCH_FORMS, null], default: null },
    crossbite: { type: [String], default: [] },           // CROSSBITE_SITES
    ipr: { type: String, enum: [...IPR_INTENTS, null], default: null },
    attachments: { type: String, enum: [...ATTACHMENT_INTENTS, null], default: null },
    // Teeth the planner must not move, in FDI notation — an implant, a
    // bridge abutment, an ankylosed tooth. The single most expensive thing
    // to find out late, which is why it is a field and not a sentence.
    do_not_move: { type: [String], default: [] },
    extractions: { type: [String], default: [] },
    // The five Gaurav added on 08-12-2026, checked against what the major
    // systems ask rather than invented. See the lists in the spine.
    //
    // Which arches are being treated. The commonest first question on any
    // prescription form, and there was no field for it: a planner could not
    // tell a single-arch case from a both-arch one except by inference from
    // the tray counts, which are their own output.
    arches: { type: String, enum: [...ARCHES_TREATED, null], default: null },
    // Full correction, or the front teeth and one complaint. A different
    // job and a different number of trays.
    goal: { type: String, enum: [...TREATMENT_GOALS, null], default: null },
    // How room is made: enamel between the teeth, a wider arch, or a tooth
    // out. The dentist's call, because each has a cost the patient agreed
    // to or did not.
    crowding_plan: { type: String, enum: [...CROWDING_PLANS, null], default: null },
    // Which arch is held still while the other is treated.
    passive_arch: { type: String, enum: [...PASSIVE_ARCHES, null], default: null },
    // Where a false tooth goes in the tray, in FDI notation. Same shape as
    // `do_not_move` and for the same reason: a list of teeth is a field, not
    // a sentence in the notes box that a planner may or may not read.
    pontics: { type: [String], default: [] },
  },
  // Where the patient was actually seen, and the dentist's affirmation that
  // what is on this case is correct. Both added 03-12-2026. The declaration
  // is the difference between a clause in an agreement and evidence: it
  // names a person, a login and a time.
  place_of_treatment: { type: String, default: null },
  declared_by: { type: String, default: null },
  declared_at: { type: Date, default: null },
  // The records themselves are in the files collection, counted when they
  // are needed. The case used to carry a list of their names, which nothing
  // checked against anything: a case could say it had records while the
  // drawer was empty.
  planner_id: { type: String, default: null, index: true },
  // Which tray the patient is actually on, and when the dentist last said so.
  //
  // Asked for after the fit-and-remake SOP of 07-12-2026, where it is the
  // fact the whole fault rule rests on. Align's warranty covers a mid-course
  // correction unless there has been a change in treatment plan, patient
  // compliance or dental anatomy — and without knowing which tray the
  // patient is on, compliance cannot be told from a plan that is wrong. Every
  // disputed remake then becomes one person's word against another's.
  //
  // Three fields and not one. The number is useless without the date it was
  // said on, because the question is always "where should they have been by
  // now", and the arch is separate because an upper and a lower do not
  // advance together once one of them has been held back a step.
  //
  // Not computed from the approval date and a two-week cycle. That would give
  // a figure that is always available and sometimes wrong, which is worse
  // than one that is sometimes missing and always true — and the gap between
  // planned and actual is exactly the thing being measured, so a portal that
  // guessed the actual would be marking its own homework.
  upper_tray: { type: Number, default: null, min: 0, max: 120 },
  lower_tray: { type: Number, default: null, min: 0, max: 120 },
  tray_said_at: { type: Date, default: null },
  tray_said_by: { type: String, default: null },
  // No `cost_paise` here, and that is the point. It was declared and nothing
  // in the portal or the seed ever wrote it, so every reader saw a dash —
  // including Accounts, who may read our money and for whom an unwritten
  // field masks exactly as neatly as a withheld one. The figure is counted
  // from the invoice lines in R09, which is where the money is and what a
  // dispute would be settled by. See `withCost` in routes/cases.js.
  needed_by: { type: Date, default: null },
}, [
  [{ partner_id: 1, state: 1, created_at: -1 }],   // the partner's case list
  [{ state: 1, needed_by: 1 }],                    // the planning queue
]);

export const Plan = model('Plan', 'plans', {
  ...softState('plan'),
  ...PARTNER_SCOPE,
  ...TRACE,
  version: { type: Number, required: true, default: 1 },
  // The treating dentist whose case this plan is on, copied from the case
  // when the plan is made. The seal is theirs from 03-12-2026, so a plan has
  // to be reachable by them, and scope is a filter on one collection — it
  // cannot reach through to the case to find out whose chair this is.
  dentist_id: { type: String, default: null, index: true },
  // The case's reference, copied when the plan is made. Every screen that
  // lists plans has to name the case, and the only thing it is allowed to
  // show a person is the reference — never the id the database happens to
  // use. Without this on the plan, those screens had nothing else to print.
  case_ref: { type: String, default: null },
  planner_id: { type: String, required: true, index: true },
  // The 3D plan itself, uploaded. This was `setup_file`, a text field
  // holding a name somebody typed — and a dentist cannot seal a
  // medicolegal approval on a file name. They have to watch the plan, and
  // show it to the patient in the chair.
  //
  // Held as a pointer, not counted from the files that exist, which is the
  // opposite of how a case's records work — and deliberately so. Any record
  // is a record, so counting them is right. A plan is not like that: the
  // dentist approves one film, the approval seals that film's id, and a
  // planner who uploads a revision must not silently become the thing that
  // was approved. So the planner says which file is the plan, and changing
  // it breaks the approval fingerprint, which is the point.
  plan_file_id: { type: String, default: null },
  /*
   * The IPR chart, as points on a tooth chart rather than a shape nobody
   * agreed.
   *
   * It was `Mixed`, filled from a JSON textarea on the planner's form, and
   * rendered by a component that tried three different field names in turn
   * and fell back to printing the raw JSON. That is what a free-form field
   * becomes: every writer invents a shape and every reader guesses.
   *
   * Now one row per interproximal contact: which gap (`13-12`, named the one
   * way `contactKey` names it), how much enamel in millimetres, and at which
   * tray stage it is to be done. That is what every aligner system specifies
   * and what the dentist has to agree to before the seal.
   */
  ipr_chart: {
    type: [new Schema({
      between: { type: String, required: true },   // a contact key: '13-12'
      mm: { type: Number, required: true },
      stage: { type: Number, required: true },
    }, { _id: false })],
    default: undefined,
  },
  /*
   * Which teeth get an attachment, and at which stage.
   *
   * A tooth and a stage, and nothing else. What kind of attachment it is
   * belongs to the planning software's own vocabulary, and inventing a list
   * of kinds here would be inventing a master nobody asked for.
   */
  attachments: {
    type: [new Schema({
      tooth: { type: String, required: true },
      stage: { type: Number, required: true },
      note: { type: String, default: null },
    }, { _id: false })],
    default: [],
  },
  /*
   * What the treating dentist said about a particular tooth when sending the
   * plan back.
   *
   * Gaurav, 08-12-2026: "the dentist taps a tooth and leaves a note when
   * sending a plan back, so the planner knows exactly what to change." It
   * saves the most back-and-forth of anything on that screen, because
   * "please revise the lower arch" and "do not move 33" are the same
   * sentence to a planner reading it cold.
   *
   * Append-only, and each note carries the round it was written in. A plan
   * can go back more than once, and overwriting the last round's notes would
   * obscure what was previously recorded — which is the one thing 21 CFR
   * 11.10(e) does not allow and the one thing a planner needs, because the
   * second send-back is usually about whether the first was acted on.
   */
  tooth_notes: {
    type: [new Schema({
      tooth: { type: String, required: true },
      note: { type: String, required: true },
      round: { type: Number, required: true },
      at: { type: Date, required: true },
      by: { type: String, required: true },
    }, { _id: false })],
    default: [],
  },
  // How many times this plan has been sent back. The round a tooth note
  // belongs to, and the only thing that tells a planner whether a note is
  // from this round or the last one.
  sent_back: { type: Number, default: 0 },
  staging: { type: Schema.Types.Mixed, default: null },
  upper_count: { type: Number, default: null },
  lower_count: { type: Number, default: null },
  // Points at R02. A plan in state 'approved' with no approval_id is the
  // fault the guards exist to catch, and it is never written by this system.
  approval_id: { type: String, default: null },
  approved_by: { type: String, default: null, index: true },
  // When it was sealed. R02 is the record of the approval; this is the plan's
  // own copy of the moment, so a queue can be sorted without reading the
  // register.
  approved_at: { type: Date, default: null },
  superseded_by: { type: String, default: null },
}, [
  [{ state: 1, updated_at: 1 }],               // the orthodontist's queue
  [{ case_id: 1, version: -1 }],
]);

// --- production -----------------------------------------------------------

export const PrintOrder = model('PrintOrder', 'print_orders', {
  ...softState('print_order'),
  ...TRACE,
  arch: { type: String, enum: ['upper', 'lower', 'both'], required: true },
  set_from: { type: Number, required: true },
  set_to: { type: Number, required: true },
  type: { type: String, enum: ['new', 'refinement', 'remake'], required: true },
  needed_by: { type: Date, index: true },
  urgency: { type: String, enum: ['normal', 'urgent'], default: 'normal' },
  // `sets_made` was a stored count of rows that did not exist. The rows
  // exist now, in `sets`, so the figure is counted from them.
}, [
  [{ state: 1, needed_by: 1 }],                // the production schedule
]);

/**
 * One aligner set: one tray, one arch, one stage of one case.
 *
 * Added 05-12-2026. The factory made these, scanned them at every station
 * and passed or rejected them, and the portal had no record of one. A set
 * was a number range on its parents and a free-text string on two register
 * rows, so nothing could answer which order a set belonged to, or whether
 * every set in an order had been scanned, or which box a rejected one went
 * into.
 *
 * The rows come into existence when the print order is raised: the order
 * says "upper 4 to 18" and the fifteen rows appear, planned and unmade. From
 * then on "how many sets does this order cover" is counted rather than kept,
 * which is why `sets_made` is gone from the order.
 */
export const AlignerSet = model('AlignerSet', 'sets', {
  ...softState('set'),
  // No partner and no dentist on a tray, deliberately, for the same reason
  // the print order carries neither: the floor is told which case it is
  // making, not whose money is behind it. The case is the way through to
  // both for anybody who may see them.
  ...TRACE,
  // Its case, its arch and its stage: AVM-2026-0884-U07. Not a sequence of
  // its own — this is the name the floor says, and the name marked on the
  // tray, so the thing in a technician's hand and the thing on the screen
  // match.
  ref: { type: String, required: true, unique: true },
  print_order_id: { type: String, required: true, index: true },
  arch: { type: String, enum: ['upper', 'lower'], required: true },
  // The stage within the arch. Not unique on its own: upper 7 and lower 7
  // are two different trays.
  number: { type: Number, required: true },
  // How many times this tray has been made. A remake is the same set coming
  // round again, so the count lives here rather than in a second record that
  // would have to be tied back to this one.
  made_count: { type: Number, default: 0 },
  rejected_reason: { type: String, default: null },
}, [
  [{ print_order_id: 1, arch: 1, number: 1 }, { unique: true }],
  [{ case_id: 1, state: 1 }],                  // the case's trays
  // No index on batch_id here: TRACE already declares one, and asking
  // MongoDB to build the same index twice is an error rather than a no-op.
]);

export const Batch = model('Batch', 'batches', {
  ...softState('batch'),
  ...STATION_SCOPE,
  ...TRACE,
  ref: { type: String, required: true, unique: true },
  machine_id: { type: String, required: true, index: true },
  operator_id: { type: String, required: true, index: true },
  started_at: { type: Date },
  closed_at: { type: Date },
  models_count: { type: Number, default: 0 },
  // No reject_count here. It was a stored counter bumped once per rejection;
  // the batch screen counts the R04 register rows instead, because a figure
  // that can be counted is counted. Removed 07-12-2026.
  // Which print order the batch is working through.
  print_order_id: { type: String, default: null, index: true },
}, [
  [{ state: 1, started_at: -1 }],              // the floor board
  [{ lot_ids: 1 }],                            // "which batches used this lot"
]);

export const Machine = model('Machine', 'machines', {
  ...softState('machine'),
  state_reason: { type: String, default: null },
  ...STATION_SCOPE,
  ref: { type: String, required: true, unique: true },
  type: { type: String, enum: ['printer', 'former', 'trimmer', 'cure'], required: true },
  hours_run: { type: Number, default: 0 },
  last_service: { type: Date, default: null },
  next_service: { type: Date, default: null, index: true },
  calibration_due: { type: Date, default: null, index: true },
  // Traceability extended to the software version, as the architecture says.
  // A tray made on firmware 2.1 and a tray made on 2.2 are not the same tray
  // if 2.2 changed a cure time.
  software_version: { type: String, default: null },
});

// --- stock and purchase ---------------------------------------------------

export const MaterialLot = model('MaterialLot', 'material_lots', {
  ...softState('material_lot'),
  ref: { type: String, required: true, unique: true },
  item: { type: String, required: true, index: true },
  lot_number: { type: String, required: true },
  supplier: { type: String, required: true },
  received_at: { type: Date, required: true },
  expiry: { type: Date, default: null, index: true },
  quantity: { type: Number, required: true },
  quantity_left: { type: Number, required: true },
  unit: { type: String, required: true },
  test_certificate: { type: String, default: null },
  location: { type: String },
}, [
  [{ item: 1, state: 1, expiry: 1 }],          // issue the oldest first
]);

export const StockItem = model('StockItem', 'stock_items', {
  code: { type: String, required: true, unique: true },
  name: { type: String, required: true },
  unit: { type: String, required: true },
  reorder_level: { type: Number, required: true },
  location: { type: String },
});

export const PurchaseOrder = model('PurchaseOrder', 'purchase_orders', {
  ...softState('purchase_order'),
  state_reason: { type: String, default: null },
  ref: { type: String, required: true, unique: true },
  vendor_name: { type: String, required: true, index: true },
  requisition_ref: { type: String, index: true },
  lines: { type: [Schema.Types.Mixed], default: [] },
  total_paise: paise(),
  tax_paise: paise(),
  delivery_date: { type: Date },
  approved_by: { type: String, default: null },
});

// --- dispatch -------------------------------------------------------------

export const Box = model('Box', 'boxes', {
  ...softState('box'),
  ...PARTNER_SCOPE,
  ...TRACE,
  ref: { type: String, required: true, unique: true },
  set_from: { type: Number, required: true },
  set_to: { type: Number, required: true },
  // One of the spine's box types, not free text. It was free text, and the
  // sample data already held 'carton' and 'standard' for the same thing.
  // The dimensions hang off the type (see PACKAGING), because a courier
  // prices the freight on them and typing them per parcel is three more
  // numbers to get wrong.
  packaging_type: { type: String, enum: PACKAGING_TYPES, required: true },
  // Which version of the partner's brand this box was printed from, on a
  // white-label account. The version and not a copy of the artwork: a
  // reprint six months later would otherwise quietly use the current kit,
  // and nobody could say which boxes carry the old logo.
  brand_kit_version: { type: Number, default: null },
  pack_photo: { type: String, default: null },
  weight_grams: { type: Number, default: null },
  waybill: { type: String, default: null, index: true },
}, [
  [{ partner_id: 1, state: 1 }],               // the partner's box tracker
  [{ state: 1, updated_at: -1 }],              // the dispatch bench
]);

export const Consignment = model('Consignment', 'consignments', {
  ...PARTNER_SCOPE,
  ...TRACE,
  ref: { type: String, required: true, unique: true },
  courier: { type: String, required: true, index: true },
  waybill: { type: String, required: true, unique: true },
  // Who it actually went to, and where.
  //
  // An aligner is a medical device, and 21 CFR 820.160(b) says a
  // distribution record must include "the name and address of the initial
  // consignee", the identification and quantity shipped, the date shipped,
  // and any control numbers. The portal had three of the four — the sets in
  // the box, `picked_up_at`, and the waybill and set references — and not
  // the consignee at all. Nothing anywhere recorded where a parcel was
  // sent, which means the portal could not answer the first question of any
  // recall or any courier dispute.
  //
  // Copied from the treating dentist at handover and never read live
  // afterwards, for the same reason the freight beside it is decided once
  // and written down: a clinic that moves in March would otherwise rewrite
  // where a parcel went in December. The dentist's own record stays
  // correctable, so fixing it puts the next parcel right without touching
  // the history of the last one.
  consignee_name: { type: String, default: null },
  consignee_address: { type: String, default: null },
  consignee_city: { type: String, default: null },
  consignee_state: { type: String, default: null },
  consignee_pin: { type: String, default: null },
  picked_up_at: { type: Date, default: null },
  delivered_at: { type: Date, default: null },
  proof_of_delivery: { type: String, default: null },
  claim_ref: { type: String, default: null },
  // What is in the box, in money. Added 06-12-2026 with Gaurav's freight
  // rule: we bear the courier cost at ₹5,000 or more and the partner pays
  // the actual cost below it, so the value is what sorts a consignment into
  // one half or the other.
  //
  // Written once, at hand-over, rather than recounted later. A declared
  // value goes on the waybill and the waybill is evidence: a figure that
  // changes afterwards because a price list changed would contradict the
  // paper the courier holds.
  goods_value_paise: paise(),
  // Who bears the freight on this one, decided by rules/freight.js from the
  // value above. Kept on the record because it is what the invoice and the
  // courier booking both read, and because a rule re-run in March against a
  // changed threshold would give a different answer about a parcel that has
  // already gone.
  freight_borne_by: { type: String, default: null, enum: ['us', 'partner', null] },
  // What the courier actually billed. Null until their bill arrives — "actual
  // courier cost" means the actual cost, and an estimate on a partner's
  // invoice is a figure they cannot check and we cannot defend.
  courier_charge_paise: paise(),
  courier_charge_at: { type: Date, default: null },
  freight_invoice_ref: { type: String, default: null },
}, [
  [{ courier: 1, delivered_at: 1 }],           // the logistics follow-up list
]);

// --- money ----------------------------------------------------------------

export const Invoice = model('Invoice', 'invoices', {
  ...softState('invoice'),
  ...PARTNER_SCOPE,
  ...TRACE,
  ref: { type: String, required: true, unique: true },
  einvoice_number: { type: String, default: null },
  total_paise: paise({ required: true }),
  tax_paise: paise(),
  paid_paise: paise(),
  due_date: { type: Date, index: true },
  cancelled_reason: { type: String, default: null },
  replaced_by: { type: String, default: null },
  // Somebody said out loud that nothing replaces this one. Its own field
  // rather than an empty `replaced_by`, because a blank there means nobody
  // was asked — every invoice cancelled before 06-12-2026 has one.
  no_replacement: { type: Boolean, default: false },
  // The Razorpay page this invoice can be paid on. The id is kept so that a
  // second request returns the link already issued rather than a second one,
  // and so a payment arriving on a link can be traced back to the invoice it
  // was raised for. Nothing about a card is here, or could be: the payer
  // types that on Razorpay's page and it never reaches this portal.
  pay_link_id: { type: String, default: null },
  pay_link_url: { type: String, default: null },
  pay_link_at: { type: Date, default: null },
}, [
  [{ partner_id: 1, state: 1, due_date: 1 }],  // the statement, and the chase list
  [{ state: 1, due_date: 1 }],                 // the overdue screen
]);

export const Payment = model('Payment', 'payments', {
  ...softState('payment'),
  ...PARTNER_SCOPE,
  method: { type: String, required: true },
  reference: { type: String, index: true },
  amount_paise: paise({ required: true }),
  received_at: { type: Date, required: true, index: true },
  matched_to: { type: [String], default: [] },
  receipt_ref: { type: String, default: null },
}, [
  [{ partner_id: 1, state: 1 }],
]);

export const PriceList = model('PriceList', 'price_lists', {
  // `softState`, like every other record. These four lines were written out
  // by hand here with the states listed literally, which is the one thing
  // `softState` exists to prevent: adding `submitted` to the lifecycle on
  // 07-12-2026 left mongoose refusing the state the spine had just allowed,
  // and the route answered 500 to a move it was entitled to make.
  ...softState('price_list'),
  name: { type: String, required: true },
  // Which way of trading this list prices. Constrained as of 06-12-2026:
  // it was a free string, and when `channel_partner` became `distributor`
  // the live lists kept the old word, matched nothing, and every block sale
  // was refused with "there is no live price list". Nothing complained at
  // write time because nothing was checking — so the failure surfaced at
  // the till, which is the worst place to find it.
  customer_type: { type: String, required: true, enum: ENGAGEMENT_KINDS },
  supply_type: { type: String, required: true, enum: ['full', 'phased'] },
  // Which box way this OEM list prices, added 06-12-2026 with Gaurav's OEM
  // premium: plain ₹770, printed ₹805, custom ₹805 plus its own branding
  // charges. Null on a distributor list, because our box carries our brand
  // and there is nothing to choose.
  //
  // A field on the list rather than a multiplier at the till: the invoice
  // names the list it priced from, and a premium worked out at the moment of
  // sale is arithmetic nobody can point at in March.
  box_level: { type: String, default: null, enum: [...BOX_LEVELS, null] },
  in_force_from: { type: Date, required: true, index: true },
  rates: { type: [Schema.Types.Mixed], default: [] },
  acknowledged_by: { type: [String], default: [] },
  // Who finished it and sent it up, and who let it out. Two fields rather
  // than one from 07-12-2026, when a price list stopped going from draft to
  // live in a single move: the person who proposes a rate and the person who
  // approves it are different people, and an approval that cannot name both
  // is not evidence of anything.
  submitted_by: { type: String, default: null },
  approved_by: { type: String, default: null },
  // Named on the list it replaced, so an old invoice can always be traced to
  // the list that was in force when it was raised.
  superseded_by: { type: String, default: null },
}, [
  [{ customer_type: 1, supply_type: 1, box_level: 1, state: 1, in_force_from: -1 }],
]);

/**
 * An offer: a discount the portal applies by itself while it runs.
 *
 * Gaurav, 06-12-2026: "if there are clear offers going on, on our portal...
 * then that discount can be automatically added." Every narrowing field is a
 * list, and an empty list means everybody — an offer for the whole book is
 * the ordinary kind, and a list of every partner goes stale the next time an
 * account is opened.
 *
 * The rules are in packages/core/src/rules/offers.js, and the lifecycle makes
 * publishing the Sales Program Head's alone.
 */
export const Offer = model('Offer', 'offers', {
  ...softState('offer'),
  ...TRACE,
  ref: { type: String, required: true, unique: true },
  name: { type: String, required: true },
  kind: { type: String, required: true, enum: OFFER_KINDS },
  // One of these, by `kind`. Both are kept rather than one mixed field, so a
  // percentage can never be read as paise: 10 meaning 10% and 10 meaning ten
  // paise in the same column is a fault waiting for a quiet afternoon.
  percent: { type: Number, default: null },
  off_paise: paise(),
  // A bundle: a fixed price for a fixed number of aligners, rather than a
  // rate per unit off the list. Gaurav's Christmas offer, 07-12-2026 — "buy
  // 300 aligners for ₹1,75,000 plus get a 3D scanner free". The quantity is
  // exact, not a floor: one bundle is one order and one gift, which is also
  // the only reading under which "a scanner free" has an obvious meaning.
  bundle_quantity: { type: Number, default: null },
  // Zero when this is not a bundle, the same way `off_paise` is zero when
  // the offer is a percentage: money in this portal is a whole number of
  // paise and null is not one.
  bundle_paise: paise(),
  // What comes free with it, and how many we hold. The gift is a real thing
  // in a store: aligners we print, a scanner we do not. When the last one is
  // promised the offer closes itself — decided by Gaurav the same day, asked
  // outright: "offer should close when this scanner runs out."
  //
  // How many have gone is never stored. It is counted from the invoice lines
  // that name this offer, which is the rule this portal holds everywhere: a
  // second copy of a count is a count that can drift from the rows it
  // describes.
  gift_item: { type: String, default: null },
  gift_held: { type: Number, default: null },
  runs_from: { type: Date, required: true, index: true },
  // Required, deliberately. An offer with no end runs for ever, and the one
  // thing everybody forgets is to turn a discount off.
  runs_to: { type: Date, required: true, index: true },
  min_quantity: { type: Number, default: null },
  partner_ids: { type: [String], default: [] },
  customer_types: { type: [String], default: [] },
  box_levels: { type: [String], default: [] },
  products: { type: [String], default: [] },
  ended_reason: { type: String, default: null },
  approved_by: { type: String, default: null },
}, [
  [{ state: 1, runs_from: 1, runs_to: 1 }],    // the live-offers lookup at the till
]);

// A territory is a label scope uses, with a target against it.
export const Territory = model('Territory', 'territories', {
  name: { type: String, required: true, unique: true },
  owner_id: { type: String, default: null, index: true },
  target_paise: paise(),
  period: { type: String, required: true, index: true },
});

// --- what the portal says to people ---------------------------------------
//
// One row per person per thing they were told. Added 06-12-2026; before it
// the portal held 209 state moves and told nobody about any of them.
//
// A record rather than a register, because a notice is read and then marked
// read — a register row never changes. What was *sent* is a different
// question and is answered by the audit trail, which records the sending.
//
// It carries a key and its variables, not a finished sentence, so the same
// notice reads in the language the person has chosen whenever they open it —
// and so that nothing stores a built sentence that could outlive a wording
// change. `vars` is held to the notice allowlist in rules/notices.js: a
// reference, a patient code, a count, a waybill, a sum. Never a name.

/**
 * What the portal would have sent, had it been sending.
 *
 * Gaurav, 07-12-2026: "Emails, WhatsApp you pretend." So they are pretended,
 * and the pretending is written down — to whom, by which channel, with the
 * exact words — rather than disappearing. A pilot can then read the wording
 * before anybody receives it, and answer "was the dentist told?" without a
 * single message having left the building.
 *
 * It keeps no patient name, for the same reason a real email keeps none: a
 * message that leaves the portal travels past every check the portal has,
 * and the outbox is where those messages are composed. `blocked` says why
 * one would not have arrived even if we had been sending — usually that the
 * person has no address on file, which is worth knowing before go-live
 * rather than after.
 */
export const Outbox = model('Outbox', 'outbox', {
  at: { type: Date, default: Date.now, required: true, index: true },
  channel: { type: String, enum: ['email', 'whatsapp'], required: true, index: true },
  to_user_id: { type: String, default: null, index: true },
  to: { type: String, default: null },
  notice_key: { type: String, default: null, index: true },
  subject: { type: String, default: null },
  body: { type: String, default: null },
  blocked: { type: String, default: null },
}, [
  [{ channel: 1, at: -1 }],
]);

export const Notice = model('Notice', 'notices', {
  // Whose it is. Scope keys on this, and on nothing else: see rules/scope.js,
  // where notices are answered above the role switch so that full access to
  // the portal is not access to somebody's messages.
  to_user_id: { type: String, required: true, index: true },
  say: { type: String, required: true },
  vars: { type: Schema.Types.Mixed, default: {} },
  urgency: { type: String, enum: ['news', 'action', 'urgent'], required: true, index: true },
  // What it is about, so the bell can open the record it names. The
  // reference, never the id, is what a person reads.
  entity: { type: String, required: true },
  entity_id: { type: String, default: null },
  ref: { type: String, default: null, index: true },
  module: { type: String, default: null },
  at: { type: Date, default: Date.now, required: true, index: true },
  read_at: { type: Date, default: null, index: true },
  // When each channel actually took it. Null means it was never attempted or
  // there was no account configured — the difference is in the audit trail.
  // A failed send is not retried from here: a notice is in the bell whatever
  // happens to the other two, which is why the bell is always on.
  // Why a channel that would normally have carried this was not used.
  // `white_label_chair` on 06-12-2026: a dentist supplied in their own box
  // gets the bell and nothing that leaves the portal, because an email gives
  // us away by the address it comes from. Null on an ordinary notice.
  //
  // Recorded rather than inferred, because "was this dentist told by email"
  // is a question somebody will ask about one particular message, and the
  // rule may have changed by the time they ask.
  withheld: { type: String, default: null },
  emailed_at: { type: Date, default: null },
  whatsapped_at: { type: Date, default: null },
}, [
  [{ to_user_id: 1, read_at: 1, at: -1 }],   // the bell's own query
]);

// --- support --------------------------------------------------------------

export const Ticket = model('Ticket', 'tickets', {
  ...softState('ticket'),
  ...TRACE,
  ref: { type: String, required: true, unique: true },
  partner_id: { type: String, default: null, index: true },   // null for a staff ticket
  type: { type: String, required: true, index: true },
  raised_by: { type: String, required: true },
  subject: { type: String, required: true },
  body: { type: String },
  owner_id: { type: String, default: null, index: true },
  respond_by: { type: Date, default: null, index: true },
  resolution: { type: String, default: null },
  closed_at: { type: Date, default: null },
}, [
  [{ state: 1, respond_by: 1 }],               // the support queue by response target
]);

export const NonConformance = model('NonConformance', 'nonconformances', {
  ...softState('nonconformance'),
  ...TRACE,
  ref: { type: String, required: true, unique: true },
  what_happened: { type: String, required: true },
  containment: { type: String, default: null },
  cause: { type: String, default: null },
  action: { type: String, default: null },
  owner_id: { type: String, default: null, index: true },
  // The owner's name beside their id. Quality raises these and has no
  // business in the user list, so without this the screen has only an id.
  owner_name: { type: String, default: null },
  due_date: { type: Date, default: null, index: true },
  evidence: { type: [String], default: [] },
});

export const ControlledDocument = model('ControlledDocument', 'documents', {
  ...softState('controlled_document'),
  state_reason: { type: String, default: null },
  number: { type: String, required: true },
  title: { type: String, required: true },
  version: { type: String, required: true },
  approved_by: { type: String, default: null },
  // The station the live version is issued to.
  station: { type: String, default: null, index: true },
  review_date: { type: Date, default: null, index: true },
  training_records: { type: [Schema.Types.Mixed], default: [] },
}, [
  [{ number: 1, version: 1 }, { unique: true }],
]);

// --- the reference counter ------------------------------------------------
// One document per series. A reference is allocated with a single atomic
// findOneAndUpdate, so two people creating a case at the same moment cannot
// be handed AVM-2026-0884 twice.

// --- sessions -------------------------------------------------------------
// Only the hash of a refresh token, never the token. A stolen database gives
// nobody a working session. Each token works once: refreshing revokes the
// one used and issues a new one.

export const RefreshToken = model('RefreshToken', 'refresh_tokens', {
  user_id: { type: String, required: true, index: true },
  token_hash: { type: String, required: true, unique: true },
  // Indexed below as a TTL index. Asking for a plain index here as well means
  // two different definitions of expires_at_1, and whichever is built second
  // is refused — which used to stop the whole process from starting.
  expires_at: { type: Date, required: true },
  revoked_at: { type: Date, default: null },
}, [
  // MongoDB removes expired sessions on its own, so nothing has to remember
  // to tidy them up.
  [{ expires_at: 1 }, { expireAfterSeconds: 0 }],
]);

export const Sequence = model('Sequence', 'sequences', {
  key: { type: String, required: true, unique: true },
  next: { type: Number, required: true, default: 1 },
});



// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------
// One record per uploaded file. The bytes are in GridFS, in the same Atlas
// cluster in Mumbai; this is everything the portal needs to know about them
// without opening one.
//
// It carries the scope keys of whatever it hangs off — the case, the plan,
// the box, the partner — because scope is a filter on one collection and
// cannot reach through to the parent to ask whose file this is. Copying them
// here is what lets a dentist see their own patients' photographs and nobody
// else's.
//
// The lifecycle is `scan_file`, and it governs every kind: under the DPDP Act
// a photograph of somebody's mouth is the same kind of thing as their STL,
// and four lifecycles would be four chances to forget one.
export const FileRecord = model('FileRecord', 'files', {
  // The same id the bytes are stored under in GridFS, so one value finds
  // both and there is no second table mapping one to the other.
  _id: { type: String },
  ...softState('scan_file'),
  ...PARTNER_SCOPE,
  ...TRACE,
  kind: { type: String, required: true, index: true },
  filename: { type: String, required: true },
  content_type: { type: String, required: true },
  size_bytes: { type: Number, required: true },
  // Computed as the bytes went past on the way in. What makes it possible to
  // say later whether what is stored is still what was uploaded.
  sha256: { type: String, required: true },

  // What it hangs off. Exactly one of these is set, and which one is decided
  // by the kind — see FILE_KINDS.of in the spine.
  case_id: { type: String, default: null, index: true },
  plan_id: { type: String, default: null, index: true },
  box_id: { type: String, default: null, index: true },
  document_id: { type: String, default: null, index: true },

  // Carried for scope, not for display.
  dentist_id: { type: String, default: null, index: true },

  // A note from whoever uploaded it: "upper arch, 14-11-2026".
  note: { type: String, default: null },

  /**
   * Which scan of this case this is, and whether it is the one to work from.
   *
   * Dr. Kanchan, 07-12-2026: "in case there are multiple versions of scans
   * uploaded, there should be identification of which version has to be
   * taken care of." A case can collect several — a rescan after a poor
   * impression, an updated arch, a second file the clinic sent to be safe —
   * and a planner opening a drawer of four STL files with the same name has
   * to ring somebody to find out which is current.
   *
   * `version` counts up per case and per kind, assigned on upload so that a
   * person reading a list sees v1, v2, v3 in the order they arrived. Exactly
   * one carries `use_this`: the newest, unless somebody says otherwise,
   * because the usual reason for a second scan is that the first was wrong.
   * Older versions are never deleted — the superseded scan is part of the
   * case history, and a plan built from v1 must stay explicable after v2
   * arrives.
   */
  version: { type: Number, default: null },
  use_this: { type: Boolean, default: false, index: true },


  // Set when the retention sweep removes the bytes. The record stays — what
  // was uploaded, by whom and when is part of the case history, and only the
  // file itself expires.
  bytes_removed_at: { type: Date, default: null },
  hold_reason: { type: String, default: null },
}, [
  [{ case_id: 1, kind: 1, created_at: -1 }],   // a case's records, newest first
  [{ state: 1, created_at: 1 }],               // the retention sweep
  [{ dentist_id: 1, created_at: -1 }],         // a dentist's own uploads
]);


/**
 * Where leads come from, and the key that lets them in.
 *
 * 07-12-2026. Until today the portal could not receive a lead from outside
 * at all: every one had to be typed in by the call centre, so a Meta lead
 * form, a Google form and the website had nowhere to post, and the source
 * on a lead was whatever the person typing it remembered. Gaurav: "marketing
 * has to connect the sources to the portal, then Namrata should get all the
 * leads from these sources and she should be able to see from which source
 * the lead is coming."
 *
 * One row per connected source. The key is never stored: only its SHA-256
 * and its last four characters, which is what the screen shows so somebody
 * can tell two keys apart. The key itself is returned once when the source
 * is made, exactly like a temporary password — and for the same reason,
 * which is that a secret a system can read back is a secret that leaks.
 */
/**
 * A discount deeper than the Sales Programme Head may give on her own word.
 *
 * From Gaurav's case on 07-12-2026: a channel partner orders three or four
 * hundred aligners in one go and asks for a special rate. She may give up to
 * `SETTINGS.discount_limit_sales_head` herself; past that she asks
 * Management, and until they answer, Accounts cannot bill it.
 *
 * It holds what was asked for, not what was charged. The sale writes its own
 * line in the register with the rate that was actually used, and this record
 * is the authority that line points back to — which is why the approval is
 * marked `spent` when it is used, rather than being left to be used twice.
 */
export const DiscountRequest = model('DiscountRequest', 'discount_requests', {
  ...softState('discount_request'),
  ref: { type: String, required: true, unique: true },
  // A string, like every other partner_id in this file: ids in this portal
  // are the store's own, and an ObjectId here would refuse every row the
  // rest of the system writes.
  partner_id: { type: String, required: true, index: true },
  // Both rates, in paise. `list_rate_paise` is what that quantity would be
  // charged without this concession — the slab, or a running offer where one
  // beats it — so the depth of the discount can be read off the record a
  // year later without going to find which price list was live.
  quantity: { type: Number, required: true, min: 1 },
  rate_paise: paise({ required: true, min: 0 }),
  list_rate_paise: paise({ required: true, min: 0 }),
  // Why the partner is asking, in her words. Required: a concession with no
  // argument behind it is one Management cannot answer.
  reason: { type: String, required: true },
  asked_by: { type: String, required: true },
  decided_by: { type: String, default: null },
  decided_at: { type: Date, default: null },
  // The invoice that used it, once it has been used.
  spent_on_ref: { type: String, default: null },
  ...TRACE,
}, [
  [{ partner_id: 1, state: 1 }],
  [{ state: 1, created_at: -1 }],
]);

/**
 * Set generation: an approved plan turned into printable stage files and
 * handed to the floor.
 *
 * It hangs off the plan, and off the case through it. The counts are copied
 * from the plan when the generation is opened rather than read through it
 * every time, because this is the one place the two can legitimately differ:
 * a planner generating sets from an approved plan works to the counts the
 * dentist sealed, and if a later plan supersedes it the trays already
 * generated were still made to the old ones. A copy that is allowed to
 * differ is not a copy that can drift — it is the record of what was made.
 */
export const SetGeneration = model('SetGeneration', 'set_generations', {
  ...softState('set_generation'),
  ref: { type: String, required: true, unique: true },
  case_id: { type: String, required: true, index: true },
  plan_id: { type: String, required: true },
  case_ref: { type: String, default: null },
  upper_count: { type: Number, default: null, min: 0, max: 120 },
  lower_count: { type: Number, default: null, min: 0, max: 120 },
  // What the planner wants the floor to know. Not required: most handovers
  // have nothing to say beyond the files.
  note: { type: String, default: null },
  opened_by: { type: String, required: true },
  // Who on the floor said they had the files, and when. These are not the
  // state trace: `state_changed_by` is whoever made the last move, which is
  // the same person only until somebody cancels after receipt.
  received_by: { type: String, default: null },
  received_at: { type: Date, default: null },
  ...TRACE,
}, [
  // `plan_id` on its own is not listed: the model helper already indexes
  // every `*_id` field, and declaring it again is a duplicate the database
  // refuses at start-up. Only the compound ones belong here.
  [{ case_id: 1, state: 1 }],
  [{ state: 1, created_at: -1 }],
]);

/**
 * Planning asking the treating dentist for a record it has not got.
 *
 * It hangs off the case, and that is where its scope comes from: whoever can
 * see the case can see what planning is waiting for, and nobody else. There
 * is no scope field of its own, for the same reason a file has none — a
 * second copy of "whose is this" is a second copy that can disagree with the
 * first.
 *
 * `wants` is a list because a planner short of a ceph is usually short of
 * the OPG too, and two requests for one phone call is two things for the
 * dentist to close.
 */
export const RecordRequest = model('RecordRequest', 'record_requests', {
  ...softState('record_request'),
  ref: { type: String, required: true, unique: true },
  case_id: { type: String, required: true, index: true },
  wants: {
    type: [{ type: String, enum: RECORD_WANTS }],
    required: true,
    validate: {
      validator: (v) => Array.isArray(v) && v.length > 0,
      message: 'A record request has to name at least one record.',
    },
  },
  // What exactly, in the planner's words. Required where `wants` includes
  // `other`, checked at the route: a schema cannot see one field from
  // another cleanly enough to be worth it, and the route has to refuse it
  // with a sentence anyway.
  note: { type: String, default: null },
  asked_by: { type: String, required: true },
  // Who closed it, when, and why are not fields here. `softState` already
  // carries `state_changed_by`, `state_changed_at` and `state_reason`, and
  // every move this record has is a closure — provided, or withdrawn — so a
  // `closed_by` beside them would be a second copy of the same fact, which
  // is the one thing this portal has decided not to keep.
  ...TRACE,
}, [
  [{ case_id: 1, state: 1 }],
  [{ state: 1, created_at: -1 }],
]);

/**
 * A question the planner asks the treating dentist, mid-plan.
 *
 * Added 08-12-2026, on Gaurav's instruction. The planner could ask for a
 * missing file and the dentist could approve or reject a whole plan, and
 * there was nothing in between — so a small doubt about IPR had to be
 * guessed at or turned into a wasted round of planning.
 *
 * Not a record request wearing a different hat. That names files from a
 * closed list so a dentist can read it at a glance and send a nurse. This
 * is a sentence and an answer, and neither end of it can be a list.
 */
export const ClinicalQuery = model('ClinicalQuery', 'clinical_queries', {
  ...softState('clinical_query'),
  ...PARTNER_SCOPE,
  ref: { type: String, required: true, unique: true },
  case_id: { type: String, required: true, index: true },
  // The dentist whose answer is wanted, copied from the case when the
  // question is asked — the same reason the plan carries one. Scope is a
  // filter on one collection and cannot reach through to the case to find
  // out whose chair this is.
  dentist_id: { type: String, default: null, index: true },
  // The question, and the answer. Both plain sentences, because the whole
  // point is that neither end fits a list.
  question: { type: String, required: true },
  answer: { type: String, default: null },
  /*
   * Which teeth the question is about.
   *
   * Gaurav, 08-12-2026, on the IPR question specifically: there has to be an
   * interface "so that through that interface actually it can show which are
   * the teeth actually that planner is really speaking about". So the planner
   * taps them on the chart and the dentist sees them marked, instead of both
   * of them reading tooth numbers out of a sentence.
   *
   * Optional. Plenty of real questions are about the whole case — "has this
   * patient agreed to wear retainers?" — and demanding a tooth would have
   * the planner picking one to get past the screen.
   */
  teeth: { type: [String], default: [] },
  // Which plan it is about, where there is one. A query raised before any
  // plan exists is still a legitimate question about the case.
  plan_id: { type: String, default: null, index: true },
  asked_by: { type: String, required: true },
  // No `answered_by` or `answered_at`: `softState` already carries
  // `state_changed_by` and `state_changed_at`, and the only move that
  // reaches `answered` is the answering. A second copy of the same fact is
  // the one thing this portal has decided not to keep.
  ...TRACE,
}, [
  [{ case_id: 1, state: 1 }],
  [{ state: 1, created_at: -1 }],
]);

export const LeadSource = model('LeadSource', 'lead_sources', {
  ...softState('lead_source'),
  ref: { type: String, required: true, unique: true },
  // What Marketing calls it: "Meta — aligner partners, Dec", "Website
  // enquiry form". Theirs to name, because theirs to recognise.
  name: { type: String, required: true },
  // Which of the portal's own sources a lead from this key is recorded as.
  // Named here rather than taken from the request, so a key cannot claim to
  // be a different channel than the one it was issued for.
  source: { type: String, enum: LEAD_SOURCES, required: true },
  // The desk a lead from this key lands on. Marketing's leads go to the
  // call centre unless somebody says otherwise.
  desk: { type: String, enum: ['bizdev', 'sales'], default: 'bizdev' },
  territory: { type: String, default: null },
  key_sha256: { type: String, required: true },
  key_last4: { type: String, required: true },
  last_used_at: { type: Date, default: null },
  ...TRACE,
}, [
  [{ key_sha256: 1 }],          // the intake, finding its source
  [{ state: 1, source: 1 }],
]);

// Declared after the models it names, which now includes FileRecord — and
// that is the point of it being one list: a model that exists but is not in
// here is a model no route can reach, and it fails as "No model for files"
// a long way from the omission.
export const ALL_RECORDS = {
  User, Partner, BrandKit, Dentist, Patient, Lead, Case, Plan, PrintOrder, AlignerSet, Batch,
  Machine, MaterialLot, StockItem, PurchaseOrder, Box, Consignment,
  Invoice, Payment, PriceList, Offer, Ticket, NonConformance, ControlledDocument,
  Territory, RefreshToken, Sequence, FileRecord, Notice, Outbox, LeadSource, DiscountRequest,
  RecordRequest, SetGeneration, ClinicalQuery,
};
