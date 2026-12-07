// What the portal says, to whom, and down which channel.
//
// Scoped 06-12-2026 in docs/TURNS-AND-NOTICES.md. The portal held nineteen
// lifecycles and 209 state moves and told nobody about any of them: a
// treating dentist learned their patient's plan was ready to seal by
// signing in and looking, and if they did not sign in the case simply
// stopped with nobody told it had stopped.
//
// Three rules shape everything here.
//
// **A notice is raised when work passes to somebody, not on every move.**
// The person who made the move does not need telling; they pressed the
// button. So the table below is keyed on the move and lists the people on
// the *other* side of it.
//
// **Who is told is a relationship or a role, never a name.** The case's own
// dentist, the partner who holds the account, whoever is on Admin today.
// Three roles sit on Namrata and separate when the posts are filled.
//
// **No patient's name ever leaves the portal.** Inside it, a dentist may
// read their patient's name because scope says so. A WhatsApp message is
// outside the portal and no scope check follows it there, so a notice says
// `AVM-2026-0884` and the patient code and nothing else. The allowlist
// below is the enforcement, and `notices.test.js` is why it stays true.

/** The people a notice can be addressed to. Same vocabulary as turns.js. */
const rel = (field) => `rel:${field}`;
const role = (r) => `role:${r}`;
const self = (field) => `self:${field}`;

/**
 * What may appear in a notice's words.
 *
 * A reference, a code, a count, a date, a waybill, a sum of money. Every
 * one of these is something the portal would print on a box or read down a
 * phone. **A person's name is not on this list and must not be added**: the
 * notice travels by email and WhatsApp, out past every scope check the
 * portal has, and a patient's name in an outbound message cannot be
 * withdrawn once sent.
 *
 * `by` is the only near-exception, and it is a *colleague's* role, not a
 * patient — "sent back by the treating dentist" — so it carries a role
 * name, never a person's.
 */
export const NOTICE_VARS = ['ref', 'patient_code', 'count', 'days', 'waybill', 'courier',
  'amount', 'by', 'reason',
  // Which version of the plan. Asked for by Gaurav on 07-12-2026: "the
  // planner should also get a notification when the dentist approves,
  // especially which plan number and version number was approved."
  //
  // A plan has no reference of its own — its name is the case it belongs to,
  // which is what the dentist and the partner both call it — so the plan
  // number is `ref` and this is the rest of the name. It matters most to the
  // planner, who may have built three setups for one case and whose next
  // question on being told one was approved is always "which one".
  'version'];

/** The three urgencies, and what each one earns. */
export const URGENCIES = ['news', 'action', 'urgent'];

/**
 * Which channels an urgency uses. Decided on the call of 03-12-2026 (§13).
 *
 * The bell always, because nothing should be sendable that is not also
 * visible in the portal. Email when it is somebody's move or something is
 * breaking. WhatsApp for urgent alone — a WhatsApp message interrupts a
 * person wherever they are, and a channel used for everything is a channel
 * people mute, after which it carries nothing.
 */
export function channelsFor(urgency) {
  return {
    bell: true,
    email: urgency === 'action' || urgency === 'urgent',
    whatsapp: urgency === 'urgent',
  };
}

/**
 * Every handover worth telling somebody about, keyed `entity.newState`.
 *
 * `say` is an i18n key with ten languages. `to` is who hears it. A move
 * absent from this table tells nobody, and that is usually right: a batch
 * going from printing to through_stations is the floor's own business and
 * interrupting four people with it is how a bell gets ignored.
 */
export const NOTICES = {
  // --- the case, which is the spine of the business ----------------------
  'case.records_complete': [
    { to: role('planner'), say: 'notice.recordsComplete', module: 'M11', urgency: 'action' },
    { to: role('planning_lead'), say: 'notice.recordsComplete', module: 'M11', urgency: 'news' },
  ],
  'case.released': [
    { to: role('production_head'), say: 'notice.caseReleased', module: 'M13', urgency: 'action' },
    { to: role('factory_head'), say: 'notice.caseReleased', module: 'M13', urgency: 'news' },
  ],
  'case.in_production': [
    { to: rel('dentist_id'), say: 'notice.beingMade', module: 'M10', urgency: 'news' },
    { to: rel('partner_id'), say: 'notice.beingMade', module: 'M10', urgency: 'news' },
  ],
  // The parcel goes to the dentist's clinic — Gaurav's decision of
  // 06-12-2026 — so the dentist is the one who needs the waybill, and the
  // partner is told because they own the account.
  'case.dispatched': [
    { to: rel('dentist_id'), say: 'notice.dispatched', module: 'M10', urgency: 'news' },
    { to: rel('partner_id'), say: 'notice.dispatched', module: 'M10', urgency: 'news' },
  ],
  'case.delivered': [
    { to: rel('dentist_id'), say: 'notice.delivered', module: 'M10', urgency: 'action' },
    { to: rel('partner_id'), say: 'notice.delivered', module: 'M10', urgency: 'news' },
  ],
  'case.cancelled': [
    { to: rel('dentist_id'), say: 'notice.caseCancelled', module: 'M10', urgency: 'action' },
    { to: rel('partner_id'), say: 'notice.caseCancelled', module: 'M10', urgency: 'action' },
  ],

  // --- the plan, and the two handovers nobody could see ------------------
  // The most important notice in the portal. A dentist is in a clinic with
  // a patient, not in here, and nothing downstream can start until this is
  // done.
  // The planner asked the lead to look at this one before the dentist does.
  // Added 07-12-2026 with the optional review: a queue nobody is told about
  // is a queue nobody works, and the whole case for making the review
  // optional was that it stays short enough to be worked.
  'plan.with_lead': [
    { to: role('planning_lead'), say: 'notice.planWithLead', module: 'M11', urgency: 'action' },
  ],
  'plan.waiting_approval': [
    { to: rel('dentist_id'), say: 'notice.planWaiting', module: 'M12', urgency: 'action' },
    // And the planner hears that it got past the lead, when it went that
    // way. They are the one waiting to know.
    {
      to: rel('planner_id'),
      say: 'notice.planPassedByLead',
      module: 'M11',
      urgency: 'news',
      // Only when the lead passed it on. A planner who pressed the button
      // themselves is not told they pressed it.
      from: ['with_lead'],
    },
  ],
  // A plan the dentist did not choose. Its planner is told which one won,
  // because the next question after "not that one" is always "which one".
  'plan.not_chosen': [
    { to: rel('planner_id'), say: 'notice.planNotChosen', module: 'M11', urgency: 'news' },
  ],
  // Sealed. The partner must now order, and until they do nothing is made
  // and nobody is told — which is exactly what was happening.
  'plan.approved': [
    { to: rel('partner_id'), say: 'notice.planApprovedOrderIt', module: 'M10', urgency: 'action' },
    { to: rel('planner_id'), say: 'notice.planApproved', module: 'M11', urgency: 'news' },
  ],
  // Sent back. The reason is the whole point of the message.
  'plan.draft': [
    { to: rel('planner_id'), say: 'notice.planSentBack', module: 'M11', urgency: 'action' },
    { to: role('planning_lead'), say: 'notice.planSentBack', module: 'M11', urgency: 'news' },
  ],

  // --- the floor's file handover ------------------------------------------
  // "The production team will get the notification that particular case has
  // sent for the printing." Urgent rather than news: the floor cannot start
  // until it has the files, and a planner who has sent them is waiting.
  'set_generation.sent_for_printing': [
    { to: role('production_head'), say: 'notice.setsSentForPrinting', module: 'M13', urgency: 'action' },
    { to: role('factory_head'), say: 'notice.setsSentForPrinting', module: 'M13', urgency: 'news' },
  ],
  // And back the other way, which is the half nobody could see before: the
  // floor saying it has them, so the planner stops wondering.
  'set_generation.received': [
    { to: rel('opened_by'), say: 'notice.setsReceived', module: 'M11', urgency: 'news' },
  ],

  // --- the roster --------------------------------------------------------
  'dentist.proposed': [
    { to: role('admin'), say: 'notice.dentistProposed', module: 'M04', urgency: 'action' },
  ],
  'dentist.active': [
    { to: rel('partner_id'), say: 'notice.dentistApproved', module: 'M04', urgency: 'action' },
  ],
  'dentist.declined': [
    { to: rel('partner_id'), say: 'notice.dentistDeclined', module: 'M04', urgency: 'action' },
    { to: role('sales_program_head'), say: 'notice.dentistDeclined', module: 'M04', urgency: 'news' },
  ],

  // --- the account -------------------------------------------------------
  'partner.proposed': [
    { to: role('admin'), say: 'notice.partnerProposed', module: 'M08', urgency: 'action' },
  ],
  'partner.live': [
    { to: self('_id'), say: 'notice.accountLive', module: 'M04', urgency: 'action' },
    { to: role('sales_program_head'), say: 'notice.accountLive', module: 'M04', urgency: 'news' },
  ],
  'partner.on_hold': [
    { to: role('sales_program_head'), say: 'notice.accountOnHold', module: 'M08', urgency: 'urgent' },
  ],

  // --- the floor ---------------------------------------------------------
  'batch.held': [
    { to: role('production_head'), say: 'notice.batchHeld', module: 'M14', urgency: 'urgent' },
    { to: role('factory_head'), say: 'notice.batchHeld', module: 'M14', urgency: 'news' },
  ],
  'set.rejected': [
    // A rejected tray is a remake, and a remake moves a date somebody has
    // already promised a patient.
    { to: role('production_head'), say: 'notice.setRejected', module: 'M14', urgency: 'urgent' },
  ],
  'print_order.ready_to_pack': [
    { to: role('dispatch'), say: 'notice.readyToPack', module: 'M20', urgency: 'action' },
  ],
  'nonconformance.open': [
    { to: rel('owner_id'), say: 'notice.ncRaised', module: 'M17', urgency: 'action' },
    { to: role('production_head'), say: 'notice.ncRaised', module: 'M17', urgency: 'news' },
  ],
  'nonconformance.cause_found': [
    { to: role('production_head'), say: 'notice.ncNeedsAction', module: 'M17', urgency: 'action' },
  ],

  // --- the courier -------------------------------------------------------
  'box.in_transit': [
    { to: rel('partner_id'), say: 'notice.inTransit', module: 'M21', urgency: 'news' },
  ],
  // The one courier event worth interrupting somebody for: a patient has an
  // appointment that now has nothing to fit.
  'box.returned': [
    { to: role('dispatch'), say: 'notice.parcelReturned', module: 'M21', urgency: 'urgent' },
    { to: rel('partner_id'), say: 'notice.parcelReturned', module: 'M21', urgency: 'urgent' },
  ],

  // --- money -------------------------------------------------------------
  'invoice.sent': [
    { to: rel('partner_id'), say: 'notice.invoiceSent', module: 'M23', urgency: 'action' },
  ],
  'invoice.overdue': [
    { to: rel('partner_id'), say: 'notice.invoiceOverdue', module: 'M23', urgency: 'urgent' },
    { to: role('accounts'), say: 'notice.invoiceOverdue', module: 'M23', urgency: 'news' },
  ],
  'payment.receipted': [
    { to: rel('partner_id'), say: 'notice.paymentReceipted', module: 'M23', urgency: 'news' },
  ],

  // --- the lead desk -----------------------------------------------------
  'lead.with_sales': [
    { to: rel('owner_id'), say: 'notice.leadForYou', module: 'M07', urgency: 'action' },
  ],
  'lead.won': [
    { to: role('sales_program_head'), say: 'notice.leadWon', module: 'M07', urgency: 'news' },
  ],

  // --- the white-label box -----------------------------------------------
  'brand_kit.proof': [
    { to: rel('partner_id'), say: 'notice.proofReady', module: 'M27', urgency: 'action' },
  ],
  'brand_kit.approved': [
    { to: role('admin'), say: 'notice.boxApproved', module: 'M27', urgency: 'news' },
  ],
};

/**
 * The words a notice needs, taken only from fields that may travel.
 *
 * Everything not on NOTICE_VARS is dropped here rather than relied upon not
 * to be referenced. A template asking for a name gets nothing, and the test
 * refuses the template outright — belt and braces, because this is the one
 * mistake in the portal that cannot be taken back.
 */
export function varsFor(row, extra = {}) {
  const all = {
    // Whichever of these the record actually has. A plan carries no `ref` of
    // its own — its human name is the case it belongs to, which is what a
    // dentist and a partner both call it — and a notice without a reference
    // is a message saying something happened to one of your cases.
    ref: row?.ref ?? row?.number ?? row?.case_ref ?? null,
    patient_code: row?.patient_code ?? null,
    waybill: row?.waybill ?? null,
    courier: row?.courier ?? null,
    reason: row?.state_reason ?? null,
    version: row?.version ?? null,
    ...extra,
  };

  const out = {};
  for (const k of NOTICE_VARS) if (all[k] !== null && all[k] !== undefined) out[k] = all[k];
  return out;
}

/**
 * Every notice a move raises, before recipients are resolved to people.
 *
 * Returns `[{ to, say, urgency, channels, vars }]`. Resolving `to` into user
 * ids needs the database and so belongs in the api package; keeping it out
 * of here is what lets this be tested without one.
 */
export function noticesFor(entity, to, row, extra = {}) {
  const spec = NOTICES[`${entity}.${to}`] ?? [];
  if (!spec.length) return [];

  const vars = varsFor(row, extra);

  return spec
    // `from` narrows a rule to the road the record arrived by.
    //
    // A state can be reached two ways and mean two different things to the
    // same reader. `plan.waiting_approval` is the case that needed it: a
    // planner sending their own plan straight to the dentist does not want
    // to be told they did it, but a planner whose plan has just been passed
    // on by the planning lead very much does. Same state, same recipient,
    // opposite answers — and the only thing telling them apart is where it
    // came from.
    //
    // Rules without `from` are unchanged, so this narrows nothing that was
    // not asked to be narrowed.
    .filter((n) => !n.from || n.from.includes(extra.from))
    .map((n) => ({
    to: n.to,
    say: n.say,
    // Which screen *this recipient* should land on, which is not the same
    // for everybody: a sealed plan sends the partner to their cases to
    // order it and the planner to their own queue.
    module: n.module ?? null,
    urgency: n.urgency,
    channels: channelsFor(n.urgency),
    vars,
    entity,
    state: to,
    entity_id: row?._id ?? null,
    ref: vars.ref ?? null,
  }));
}

/** Does this notice reach anybody at all? Used to keep the table honest. */
export const noticeHolders = (entity, to) =>
  (NOTICES[`${entity}.${to}`] ?? []).map((n) => n.to);

export { rel as noticeRel, role as noticeRole, self as noticeSelf };

/**
 * The two sentences a chase uses, so the allowlist check covers them too.
 *
 * Not in NOTICES, because a chase is not raised by a state move — it is
 * raised by a record *not* moving, which only a scheduled run can notice.
 * But it travels down the same three channels and through the same
 * allowlist, so it is named here rather than invented in the script.
 */
export const CHASE_SAYS = {
  chase: { say: 'notice.stillWaiting', urgency: 'action' },
  escalate: { say: 'notice.stuck', urgency: 'urgent' },
};

/**
 * A notice's words, with its variables in.
 *
 * One implementation, because there are three places that render a notice —
 * the bell, the morning digest, and whatever sends the email — and three
 * copies of this would word the same notice three ways.
 *
 * **A sentence missing its fact is dropped, not left as a stub.** Found
 * 06-12-2026 by reading the dispatch notice: a case row carries no waybill
 * of its own, so "The aligners have been dispatched. Waybill {waybill}.
 * {ref}" rendered as *"The aligners have been dispatched. Waybill .
 * AVM-2026-0869"* — a dangling clause that reads like a bug to the dentist
 * and is one. Stripping the braces alone is not enough; the words around
 * them have to go too.
 *
 * So the rule is one fact per sentence, and a sentence still holding an
 * unfilled variable after substitution is removed whole. It makes an
 * optional fact safe to promise: the waybill is there when there is one and
 * silent when there is not.
 */
export function sentence(template, vars = {}) {
  let out = String(template ?? '');
  for (const [k, v] of Object.entries(vars)) {
    if (v === null || v === undefined || v === '') continue;
    out = out.replaceAll(`{${k}}`, String(v));
  }

  // Split on sentence ends, keeping them, and drop any piece that still
  // wants something it never got.
  //
  // The danda — `।`, and its double `॥` — ends a sentence in Devanagari and
  // in Bengali, and is the full stop in the Hindi, Marathi, Bengali and
  // Punjabi rows of this portal's string table. Written with only `.!?`
  // this returned an **empty string** for every one of those: the whole
  // notice was one piece, the piece held an unfilled variable, and the piece
  // was dropped. Nine of the ten languages would have shipped blank notices
  // while English read perfectly.
  const ENDS = '.!?\u0964\u0965';
  const pieces = out.match(new RegExp(`[^${ENDS}]+[${ENDS}]*\\s*`, 'g')) ?? [out];
  return pieces
    .filter((piece) => !/\{[a-z_]+\}/.test(piece))
    .join('')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
