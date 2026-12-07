// Guards: the conditions a move has to meet.
//
// Each guard is a pure function of (record, context) returning the usual
// { ok, code, reason }. It reads nothing, writes nothing and calls nothing.
// That is what makes every refusal in this system demonstrable in a test with
// no database: give the guard a record with the fault and read the sentence
// it produces.
//
// A guard that needs a setting nobody has decided refuses with UNDECIDED and
// names the setting. It does not guess.

import { SETTINGS, PHASE, guardInPhase } from '../constants.js';
import { offerIsSound } from './offers.js';
import { allow, deny, CODES } from './result.js';

const g = (reason) => deny(CODES.GUARD, reason);

export const GUARDS = {
  // --- universal -----------------------------------------------------------

  reason_given: (rec, ctx) =>
    ctx?.reason && String(ctx.reason).trim().length >= 5
      ? allow()
      : g('This change needs a reason of at least five characters, and it is kept with the record.'),

  // The dentist's answer to a planner's question. Longer than a reason,
  // because "ok" is not an answer a planner can plan from and is not an
  // answer that settles anything in a remake dispute a year later.
  answer_given: (rec, ctx) =>
    ctx?.answer && String(ctx.answer).trim().length >= 5
      ? allow()
      : g('Write an answer the planner can act on. A word on its own settles nothing.'),

  // --- leads ---------------------------------------------------------------

  lead_has_outcome: (rec) =>
    rec?.call_outcomes?.length
      ? allow()
      : g('A lead cannot be qualified before anybody has spoken to it.'),

  lead_accepted: (rec) =>
    rec?.accepted_by
      ? allow()
      : g('The sales owner has not accepted this lead yet, so it cannot be handed over.'),

  // --- dentists ------------------------------------------------------------

  // Approving a dentist is saying their Dental Council registration is real.
  // There is no national register to call, so a person checks it and records
  // that they did; this guard is what makes that step unskippable rather
  // than merely expected.
  registration_checked: (rec) => {
    if (!rec?.registration_number) {
      return g('This dentist has no registration number on file, so there is nothing to check.');
    }
    return rec?.registration_verified_at
      ? allow()
      : g('Nobody has confirmed this registration number yet. Check it against the state council first.');
  },

  // --- partners ------------------------------------------------------------

  onboarding_reviewed: (rec) =>
    rec?.reviewed_by
      ? allow()
      : g('The sales head has not reviewed this onboarding.'),

  // Counted from the papers that were actually signed, not from two text
  // boxes beside them.
  //
  // Until 05-12-2026 this read `agreement` and `nda` — free text typed into
  // the create form — so typing the word "yes" into each took an account
  // live with nothing signed. The portal already held the real thing all
  // along: one `esigns` row per paper per attempt, carrying Leegality's
  // document handle, who sent it, when it was signed and the file id of the
  // signed PDF. The guard simply was not looking at it.
  //
  // Same rule as a case's records and a box's pack photograph: where a fact
  // can be counted from the rows that exist, count it. A label beside the
  // evidence is a second copy, and the day the two disagree is the day an
  // account goes live on a paper nobody signed.
  // 07-12-2026: a paper signed in a room counts too, where somebody has
  // said so themselves and the trail holds who and when (`signed_outside`).
  // That is not the free-text field this comment is about: it is an audited
  // act by a named person, and the signed copy still arrives later.
  documents_complete: (rec) => {
    const signed = (rec?.esigns ?? []).filter(
      (e) => e.state === 'signed' && (e.file_id || e.signed_outside),
    );
    const gaps = [];
    if (!rec?.gstin) gaps.push('a GSTIN');
    for (const paper of ['agreement', 'nda']) {
      if (!signed.some((e) => e.paper === paper)) gaps.push(`a signed ${paper}`);
    }
    return gaps.length === 0
      ? allow()
      : g(`This account cannot go live without: ${gaps.join(', ')}.`);
  },

  // --- white label ---------------------------------------------------------

  // A kit does not go for checking half-built. Named one by one rather than
  // "incomplete", because a refusal that says which thing is missing is the
  // difference between one round trip and five.
  brand_assets_present: (rec) => {
    const gaps = [];
    if (!rec?.brand_name?.trim()) gaps.push('the brand name as it is to be printed');
    if (!rec?.logo_file_id) gaps.push('the logo, as vector');
    if (!rec?.artwork_file_id) gaps.push('the box artwork on our dieline');
    if (!rec?.colours?.length) gaps.push('at least one brand colour');
    if (!rec?.support_contact?.trim()) gaps.push('the support contact the dentist will see');
    // A logo in one version only is the commonest thing a printer sends
    // back: the box is white, the printed panels are not, and adapting
    // somebody's mark without being asked is not ours to do.
    if (!rec?.logo_reversed_file_id) gaps.push('a reversed or single-colour logo, for the panels that are not white');
    // We print this, so somebody has to say it is theirs to print.
    if (!rec?.rights_declared_at) gaps.push('the confirmation that these marks and fonts are theirs to give');
    // One named approver. Three people sending different corrections is the
    // failure that stops a press, not a missing signature.
    if (!rec?.approver_name?.trim()) gaps.push('the one person who signs off production');
    return gaps.length === 0
      ? allow()
      : g(`This kit cannot go for checking without: ${gaps.join(', ')}.`);
  },

  // Our prepress check, and the note is the evidence it happened. A pass
  // with nothing written is somebody clicking through.
  prepress_passed: (rec) =>
    rec?.prepress_note?.trim()
      ? allow()
      : g('A prepress check is not passed without a written report.'),

  // Not `proof_present`, which is the courier's proof of delivery. Guard
  // names are one list across the whole portal, and two different proofs
  // under one name is a consignment's rule quietly deciding whether a box
  // of aligners can be printed.
  brand_proof_present: (rec) =>
    rec?.proof_file_id
      ? allow()
      : g('There is no digital proof to send. Upload it before asking for a printed sample.'),

  sample_approved: (rec) =>
    rec?.sample_photo_file_id
      ? allow()
      : g('A printed sample is approved on the sample, not on the proof. Upload the photograph of it.'),

  // Nothing is made in a partner's name without an approved kit. The second
  // gate for a white-label order: plain boxes somebody has to unpack and
  // redo is the outcome this prevents.
  brand_approved: (rec, ctx) =>
    ctx?.brand_kit?.state === 'approved'
      ? allow()
      : g('This is a white-label account with no approved brand kit. Nothing is printed in a brand nobody has signed off.'),

  // --- cases and plans -----------------------------------------------------

  // Counted from the files that exist, not from a list of names kept beside
  // them. The case used to carry a `records` array of strings that nothing
  // checked against anything: a case could say it had records while the
  // drawer was empty, which is the exact shape of fault this portal's rule
  // about counting rather than copying exists to prevent.
  records_present: (rec, ctx) =>
    (ctx?.record_count ?? 0) > 0
      ? allow()
      : g('No records have been uploaded for this case.'),

  // What "enough of a prescription to plan from" means.
  //
  // Deliberately not "every field filled in". Most of the sheet has a safe
  // default — a midline the dentist did not mention is one they want left
  // alone, and so is an arch form. Insisting on all of it would turn the
  // form into something people click through, which is worse than a short
  // form answered honestly.
  //
  // Four things have no safe default, and they are what this asks for:
  //
  //   the chief concern — what the patient came in for. A plan built
  //   without it can be technically correct and still not what was wanted.
  //
  //   the canine and molar relationship, both sides — the diagnosis. A
  //   planner cannot infer it from a photograph reliably, and the two sides
  //   differ in most real mouths.
  //
  //   IPR — whether enamel may be taken between the teeth. Assuming "as
  //   needed" would have us removing tooth the dentist never sanctioned,
  //   and it cannot be put back.
  //
  //   attachments — whether they may be bonded at all. Same argument: a
  //   patient who was told there would be none, and finds there are, is a
  //   complaint the record cannot answer.
  prescription_present: (rec) => {
    const rx = rec?.rx ?? {};
    const concern = rx.chief_concern || rec?.prescription;
    if (!concern) {
      return g('This case has no chief concern written down, so nobody can plan it.');
    }

    // The clinical findings are not demanded of the dentist.
    //
    // They were, until 07-12-2026 — the canine and molar relationship on
    // both sides, then IPR, then attachments, each refused with a sentence
    // about why it mattered. Dr. Kanchan, who plans these cases, said on the
    // call what she actually needs: the chief complaint, the expected number
    // of aligners, the photographs and the OPG. "Clinical findings regarding
    // the canine relationship, molar relationship, all these things are not
    // mandatory. If the doctor wants to mention anything they can add it in
    // the additional instructions."
    //
    // She is right, and the old guard had the cost backwards. A planner can
    // read the occlusion off an OPG and intraoral photographs; that is what
    // they are for. What a planner cannot do is invent a chief complaint or
    // guess how many aligners the dentist has quoted the patient. Forcing
    // twelve dropdowns before a case can move does not produce a better
    // prescription — it produces a dentist picking the first option in each
    // to get past the screen, and a planner reading findings that were never
    // examined. A field left blank is visibly blank; a field filled in to
    // get past a gate looks exactly like a finding.
    //
    // So they stay on the form, clearly optional, and the guard asks for the
    // two things only the dentist can supply.
    if (!rx.aligners_expected) {
      return g('Say roughly how many aligners this case is expected to need. '
        + 'The planner cannot know what the patient has been quoted.');
    }
    return allow();
  },

  setup_present: (rec) =>
    rec?.plan_file_id
      ? allow()
      : g('A plan cannot go for approval until the 3D plan is uploaded. The dentist approves what they can watch.'),

  /**
   * The zip of stage files is on the record before it goes to the floor.
   *
   * Counted from the files that exist, like every other record count in this
   * portal — the set generation does not keep a list of file names and nor
   * does the case. `ctx.setFiles` is the count, fetched by the route that
   * knows how.
   */
  set_files_present: (rec, ctx) => (
    (ctx?.setFiles ?? 0) > 0
      ? allow()
      : g('Upload the generated sets before sending them for printing. '
        + 'The floor cannot print a case it has no files for.')
  ),

  counts_present: (rec) =>
    Number.isInteger(rec?.upper_count) && Number.isInteger(rec?.lower_count)
      ? allow()
      : g('A plan cannot go for approval without the set counts for both arches.'),

  // The rule nothing works around: no set is made for a case with no
  // approval. It is checked at the plan, at the print order and at the batch,
  // because a single check is a single thing to forget.
  plan_approved: (rec, ctx) => {
    const plan = ctx?.plan ?? rec;
    if (plan?.state !== 'approved') {
      return g('Nothing is made for this case: its plan has no medicolegal approval.');
    }
    if (!plan?.approval_id) {
      return g('This plan is marked approved but carries no sealed approval, which cannot be trusted.');
    }
    return allow();
  },

  // The second gate. The dentist's seal says the treatment is sound; this
  // says the channel partner has committed to paying for it, by releasing
  // named sets against the block of aligners it bought.
  //
  // It reads the ledger rather than a flag on the case, because the release
  // and the debit have to be the same fact. A flag could be set with no row
  // behind it, and then the factory is making trays nobody paid for while
  // the account still shows a full block.
  partner_released: (rec, ctx) => {
    const rows = (ctx?.credit_rows ?? []).filter((r) => r.kind === 'consumed');
    if (!rows.length) {
      return g('The channel partner has not released any sets on this case yet, '
        + 'so there is nothing to make. Releasing sets spends the aligners they bought.');
    }
    return allow();
  },

  // An approval is personal. The password is re-entered at that moment, and
  // what was approved is fingerprinted so a later edit is detectable.
  sealed_approval: (rec, ctx) => {
    if (SETTINGS.approval_needs_password && !ctx?.password_reentered) {
      return g('An approval needs the password re-entered at the moment of approving.');
    }
    if (!ctx?.approver_name) {
      return g('An approval records the name of the person approving.');
    }
    if (!ctx?.payload_fingerprint) {
      return g('An approval records a fingerprint of exactly what was approved.');
    }

    /*
     * And what they looked at before giving it.
     *
     * Gaurav, 08-12-2026, agreeing the checklist: "it strengthens the
     * medicolegal record." It is asked for here rather than left to the
     * screen, because a tick the server does not check is decoration.
     *
     * Only the things that are on this plan are asked about. A plan with no
     * IPR points has nothing to review, and demanding the tick anyway would
     * teach the dentist that these ticks are a formality — and the moment
     * they are a formality, "I did not check that" has been turned into a
     * signed statement that they did, which is worse than having no
     * checklist at all.
     *
     * `patient_shown` is deliberately not demanded. Whether the patient has
     * seen the plan is a fact that can be false, and a gate on it would be a
     * gate that gets passed by ticking something untrue. It is recorded as
     * given, either way, in the register row.
     */
    const ticked = ctx?.checks ?? {};
    if (!ticked.film_watched) {
      return g('Confirm you have watched the 3D plan. The approval is of what is in it.');
    }
    if ((rec?.ipr_chart ?? []).length && !ticked.ipr_reviewed) {
      return g('This plan takes enamel between the teeth. Confirm you have reviewed the IPR chart.');
    }
    if ((rec?.attachments ?? []).length && !ticked.attachments_reviewed) {
      return g('This plan bonds attachments. Confirm you have reviewed which teeth they go on.');
    }
    return allow();
  },

  // --- production and quality ---------------------------------------------

  material_available: (rec, ctx) => {
    const lots = ctx?.lots ?? [];
    if (!lots.length) return g('No material lot has been issued against this batch.');
    const bad = lots.filter((l) => l.state !== 'in_use' && l.state !== 'low');
    if (bad.length) {
      return g(`Lot ${bad[0].ref ?? bad[0]._id} is ${bad[0].state} and cannot go into a batch.`);
    }
    return allow();
  },

  machine_fit: (rec, ctx) => {
    const m = ctx?.machine;
    if (!m) return g('No machine has been named for this batch.');
    if (m.state !== 'running' && m.state !== 'idle') {
      return g(`Machine ${m.ref ?? m._id} is ${m.state} and cannot be used.`);
    }
    if (m.calibration_due && ctx?.now && new Date(m.calibration_due) < new Date(ctx.now)) {
      return g(`Machine ${m.ref ?? m._id} is past its calibration date.`);
    }
    return allow();
  },

  lot_released: (rec) =>
    rec?.test_certificate
      ? allow()
      : g('A lot is not released into use without its test certificate.'),

  quality_passed: (rec, ctx) => {
    const results = ctx?.quality_results ?? [];
    if (!results.length) return g('Quality Check has not looked at this yet.');
    const failed = results.filter((r) => r.result !== 'pass');
    if (failed.length) {
      return g(`${failed.length} set${failed.length === 1 ? '' : 's'} did not pass quality.`);
    }
    return allow();
  },

  nothing_made: (rec, ctx) =>
    (ctx?.sets_made ?? 0) === 0
      ? allow()
      : g('This order cannot be cancelled: sets have already been made against it.'),

  evidence_present: (rec) =>
    rec?.evidence?.length
      ? allow()
      : g('A non-conformance closes only with evidence that the action worked.'),

  // --- dispatch ------------------------------------------------------------

  // The photograph itself, not a note saying one was taken.
  pack_photo_present: (rec, ctx) =>
    (ctx?.pack_photo_count ?? 0) > 0
      ? allow()
      : g('A box is not closed without a photograph of what went into it.'),

  waybill_present: (rec) =>
    rec?.waybill
      ? allow()
      : g('A box is not handed over without a waybill number.'),

  proof_present: (rec) =>
    rec?.proof_of_delivery
      ? allow()
      : g('A consignment is not marked delivered without proof of delivery.'),

  // --- offers --------------------------------------------------------------

  /**
   * An offer is checked before it goes live, not when it is applied.
   *
   * An unsound offer that reached `live` would silently cover nothing, and
   * nobody would find out until a partner asked why they had not had their
   * discount — by which time the offer has expired and the sale is invoiced.
   */
  offer_is_sound: (rec) => {
    const r = offerIsSound(rec);
    return r.ok ? allow() : r;
  },

  // --- money ---------------------------------------------------------------

  /**
   * An e-invoice number is demanded only where e-invoicing applies to the
   * billing entity — `SETTINGS.einvoicing`, which explains the threshold.
   *
   * With it off this guard allows the move, so an ordinary GST tax invoice
   * can be filed and sent with nothing typed. With it on, nothing about the
   * old refusal changes. `ctx.einvoicing` overrides the setting, which is how
   * the test exercises the demanding half while the portal runs with it off:
   * a gate nobody can make fire is not a gate.
   */
  einvoice_number: (rec, ctx) => {
    const required = ctx?.einvoicing ?? SETTINGS.einvoicing;
    if (!required) return allow();
    return rec?.einvoice_number
      ? allow()
      : g('This invoice has no e-invoice number yet.');
  },

  fully_matched: (rec, ctx) => {
    const paid = ctx?.matched_paise ?? 0;
    const due = rec?.total_paise ?? 0;
    return paid >= due
      ? allow()
      : g(`This invoice is not fully paid: ${paid} of ${due} paise matched.`);
  },

  /**
   * A cancelled invoice says what takes its place — including when nothing does.
   *
   * It demanded a replacement outright until 06-12-2026, which assumed every
   * cancellation is a re-issue. Most are. But an invoice raised in error has
   * no replacement, and the guard left no way to say so: the only way past it
   * was to name an invoice that does not exist, which is worse than the gap
   * it was guarding. Found trying to cancel a one-rupee test invoice, and it
   * is the same wall in front of a wrongly-raised real one.
   *
   * So there are two honest answers now and the caller must give one of them.
   * Saying "nothing replaces this" is a deliberate act that goes on the
   * record beside the reason; it is not a default and cannot be reached by
   * leaving a field blank.
   */
  replacement_named: (rec, ctx) => {
    if (ctx?.replacement_ref) return allow();
    if (ctx?.no_replacement === true) return allow();
    return g(
      'A cancelled invoice names the invoice that replaces it, '
      + 'or says plainly that nothing does.',
    );
  },

  // --- money, continued ----------------------------------------------------

  has_rates: (rec) =>
    rec?.rates?.length
      ? allow()
      : g('A price list with no rates cannot go live.'),

  // --- support -------------------------------------------------------------

  within_reopen_window: (rec, ctx) => {
    const days = SETTINGS.ticket_reopen_days;
    if (days === null) return deny(CODES.UNDECIDED, 'ticket_reopen_days has not been decided.');
    if (!rec?.closed_at || !ctx?.now) return g('This ticket has no closing date.');
    const span = (new Date(ctx.now) - new Date(rec.closed_at)) / 86400000;
    return span <= days
      ? allow()
      : g(`A ticket reopens within ${days} days of closing. This one closed ${Math.floor(span)} days ago.`);
  },

  // --- users ---------------------------------------------------------------

  level_below: (rec, ctx) =>
    ctx?.level_ok
      ? allow()
      : deny(CODES.LEVEL, 'Nobody manages a user at or above their own level.'),
};

/**
 * Run a named list of guards, in order, and return the first refusal.
 * Order matters: the cheapest and most obvious refusal should come first, so
 * the sentence a person reads is the one that actually helps them.
 */
export function runGuards(names = [], record, context = {}) {
  const stoodDown = [];
  for (const name of names) {
    const guard = GUARDS[name];
    if (!guard) {
      return deny(CODES.GUARD, `There is no guard called ${name}.`);
    }
    // A guard whose module is out of this phase has nothing to look at: in
    // phase 1 there is no stock, so material_available would stop every
    // batch for a reason nobody could act on. It stands down here rather
    // than inside the guard, so the guard itself stays a pure function that
    // the tests can still exercise in full — and the standing down is
    // recorded, so a check switched off on purpose never reads later as a
    // check that ran and found nothing wrong.
    if (!guardInPhase(name)) {
      stoodDown.push(name);
      continue;
    }
    const r = guard(record, context);
    if (!r.ok) return r;
  }
  return stoodDown.length
    ? allow({ guards_stood_down: stoodDown, phase: PHASE })
    : allow();
}
