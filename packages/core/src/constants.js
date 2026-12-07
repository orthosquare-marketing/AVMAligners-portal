// The spine.
//
// Everything the portal is made of is declared here, in one file, as data:
// the logins, what each may reach, the modules and whether they are built,
// the states every record may be in, the evidence registers, and the
// decisions that have not been taken yet.
//
// Rules are pure functions that read this file (see ./rules/). Nothing
// anywhere tests a role by name. Nothing anywhere hard-codes a state string.
// When the business changes, this file changes and the rest follows.
//
// Source: handover pack v2.0, 24-11-2026.

// ---------------------------------------------------------------------------
// 1. Logins
// ---------------------------------------------------------------------------
// Sixteen roles, twenty logins: Business Development, Planning and Production
// each have a head beside the people doing the work, and sales has a member, a
// head and the program head above both desks. A head is a separate login
// rather than a flag because what makes somebody a head here is scope — the
// board instead of a list — and scope is chosen by login.
//
// A role whose chair is empty is still declared. On 02-12-2026 the program
// head covers the Business Development head and the sales head herself; the
// rows stay, so filling them later is a user record and not a rebuild.
//
// There is no dentist, clinic-staff or patient login. A dentist and a patient
// are records, entered by the partner. A channel partner has one login and no
// staff logins; distributor, channel partner and OEM partner are the same
// thing under three names.
//
// level  — a user may create or change only a user whose level is below their
//          own. Equal does not count: an Admin cannot touch another Admin.
// scope  — which ownership rule applies (see ./rules/scope.js).

export const LOGINS = [
  { key: 'super_admin',   no: '01', name: 'Super Admin',               level: 100, scope: 'all' },
  { key: 'admin',         no: '02', name: 'Admin',                     level: 90,  scope: 'all' },
  { key: 'management',    no: '03', name: 'Management',                level: 85,  scope: 'all' },
  { key: 'bizdev',        no: '04', name: 'Business Development',      level: 40,  scope: 'own_enquiries' },
  // The person the Business Development callers report to. The role exists
  // whether or not anybody holds it: on 02-12-2026 the program head covers it
  // herself, and an empty chair is better declared than improvised, because a
  // role invented later is a grid row, a scope and a lifecycle to retrofit.
  // Their scope is the Business Development desk — every lead the desk is
  // working now, and every lead it nurtured, so the desk's credit stays
  // visible after a lead moves on.
  { key: 'bizdev_head',   no: '20', name: 'Business Development — Head', level: 60, scope: 'leads_desk' },
  { key: 'sales_head',    no: '05', name: 'Sales Team — Head',         level: 60,  scope: 'territory' },
  // The person the sales heads report to. Their scope is a territory; hers
  // is the business, so she reads every area the work touches without being
  // able to change anything outside sales. She is not in the access area:
  // logins, the grid and the audit trail stay with Admin and Management.
  { key: 'sales_program_head', no: '19', name: 'Sales — Program Head',  level: 70,  scope: 'all' },
  { key: 'sales_member',  no: '06', name: 'Sales Team — Member',       level: 40,  scope: 'own_records' },
  // Marketing, added 07-12-2026. Gaurav, asked whether the program head
  // should keep running offers or Marketing should have its own login:
  // "Marketing has its own login."
  //
  // One screen, and deliberately one: Offers. The sales area holds two
  // modules and the other is Territories and targets, which is the program
  // head's — so M09 is in NOT_IN_MENU below, which takes it off the menu and
  // refuses its routes. A letter wide enough for the area and a list that
  // narrows it is how this grid says "this screen and not that one"; the
  // alternative was a thirteenth area, and an area is a column on every row.
  //
  // Not in the access area, at any level, like every other role here.
  { key: 'marketing',     no: '23', name: 'Marketing',                 level: 45,  scope: 'own_records' },
  { key: 'partner',       no: '07', name: 'Channel Partner',           level: 20,  scope: 'partner' },
  // The treating dentist — the clinician who actually sees the patient, and
  // from 03-12-2026 the one who seals the medicolegal approval. They work
  // through a channel partner commercially and talk to our planning team
  // clinically, so they are the first outside login that is not a partner.
  //
  // Their scope is their own chair: the patients they treat, those patients'
  // cases, and the plans on them. Not the partner's whole book — a dentist
  // who can read every other dentist's patients through a shared partner
  // account is a patient-data problem, not a convenience.
  { key: 'dentist',       no: '21', name: 'Treating Dentist',          level: 25,  scope: 'own_chair' },
  // The planning lead. Decided 05-12-2026, closing §9 of the 03-12 call.
  //
  // There was a separate Orthodontist login until today, and it was a role
  // nobody held: at AVMAligners the planners *are* orthodontists. It had
  // already lost the one thing that made it distinct — the medicolegal seal
  // went to the treating dentist on 03-12 — and what was left was a planner
  // with a different name and a queue of its own.
  //
  // What the team actually needs is one of the planners carrying the work
  // the others cannot: the difficult cases, the dentists' clinical
  // questions, and sight of everyone's queue. That is this role. Its letters
  // are the planner's exactly; what makes it the lead is scope.
  { key: 'planning_lead', no: '08', name: 'Planning Team — Lead',      level: 55,  scope: 'planning_all' },
  { key: 'planner',       no: '09', name: 'Planning Team — Planner',   level: 45,  scope: 'planning_queue' },
  { key: 'purchase',      no: '10', name: 'Purchase',                  level: 45,  scope: 'stage' },
  { key: 'inventory',     no: '11', name: 'Inventory',                 level: 45,  scope: 'stage' },
  // The whole factory under one head. Added 05-12-2026: Manthan runs
  // inventory, production, manufacturing, quality, dispatch and purchase, and
  // before this the nearest role was Production — Head, which reads quality,
  // stock and dispatch without being able to act in any of them. A head who
  // cannot release his own floor's work is not the head of it.
  //
  // Level 65: above the stage heads he runs, below Management. Scope is
  // 'stage' like the rest of the factory, which reaches every factory record
  // and no partner commercials at all — a factory head has no more business
  // in anybody's money than an operator does.
  { key: 'factory_head',  no: '22', name: 'Factory — Head',           level: 65,  scope: 'stage' },
  { key: 'production_head', no: '12', name: 'Production — Head',       level: 60,  scope: 'stage' },
  { key: 'operator',      no: '13', name: 'Production — Operator',     level: 35,  scope: 'station' },
  { key: 'quality',       no: '14', name: 'Quality Check',             level: 55,  scope: 'stage' },
  { key: 'dispatch',      no: '15', name: 'Dispatch',                  level: 45,  scope: 'stage' },
  { key: 'logistics',     no: '16', name: 'Logistics',                 level: 45,  scope: 'stage' },
  { key: 'accounts',      no: '17', name: 'Accounts',                  level: 55,  scope: 'money' },
  { key: 'support',       no: '18', name: 'Support / Facility',        level: 45,  scope: 'tickets' },
];

// ---------------------------------------------------------------------------
// 2. Areas, and what each login may do in each
// ---------------------------------------------------------------------------
// An area is a span of work, not a screen. Access is tested as a capability
// against an area: never "is this user Accounts", always "may this user
// approve in money".
//
//   FULL  — create, change and approve
//   WRITE — create and change, not approve
//   READ  — see only
//   NONE  — no access at all

export const ACCESS = { NONE: 0, READ: 1, WRITE: 2, FULL: 3 };

/**
 * The books of the business. One letter per area in every `ACCESS_GRID` row.
 *
 * `masters` was added thirteenth on 07-12-2026, and **appended** rather than
 * slotted in beside `access` where it reads better — because the position of
 * an area in this list is the position of its letter in every row, and
 * inserting one would silently shift every role's permissions by a column.
 * A new area goes on the end, always.
 *
 * Why it exists: Gaurav asked that Admin and Super Admin have complete
 * control over the masters. Before this, the masters had no book of their own
 * — the price list lived in money, the packaging in stock, the remake reasons
 * in quality — so the only way to give Admin every master was to give Admin
 * Full on every area, and that would have handed the same row the power to
 * approve a treatment plan and write a patient's clinical record. The seal on
 * a plan is the treating dentist's in law, not ours to lend to an
 * administrator.
 *
 * So the masters become their own book. Admin and Super Admin hold it Full.
 * The people who answer for a particular list keep Write on it through
 * `MASTER_OWNERS`, and everyone else reads what they need and changes
 * nothing.
 */
export const AREAS = [
  'access', 'partners', 'leads', 'sales', 'cases', 'approval',
  'production', 'quality', 'stock', 'dispatch', 'money', 'support',
  'masters',
];

/**
 * The order the menu reads in: the journey, not the grid.
 *
 * `AREAS` above is the order of the twelve letters in every `ACCESS_GRID`
 * row, so it cannot be reordered — moving one area would silently shift
 * every role's permissions by a column. The menu needs a different order
 * anyway, because a person reading the sidebar is not thinking about
 * permissions: they are following a job through the business.
 *
 * So the work's own order, start to finish. An enquiry arrives and a desk
 * works it; it becomes a channel partner; the partner's dentists bring
 * their patients, who have cases, which get treatment plans; a dentist
 * approves one; the factory makes it, quality checks it, dispatch sends it;
 * money follows; support picks up what went wrong. Administration sits at
 * the end, because it is not part of any day's work.
 *
 * A test holds this to exactly the areas in AREAS, so a new area cannot be
 * added to the grid and quietly left out of the menu.
 */
export const JOURNEY = [
  'leads', 'sales', 'partners', 'cases', 'approval',
  'production', 'quality', 'stock', 'dispatch', 'money', 'support',
  // Administration sits at the end because it is not part of any day's work,
  // and the masters sit beside it for the same reason: a list is set up once
  // and then read a thousand times.
  'masters', 'access',
];

/**
 * Modules a role's area letter would offer, that the role has no use for.
 *
 * The grid is twelve letters and a module belongs to an area, so a role that
 * reads production reads every production module. Usually that is right. Now
 * and then it offers somebody a screen they will never open, and a menu with
 * dead entries in it is a menu people stop reading.
 *
 * This only ever takes away. It cannot grant anything the grid does not
 * already give, and `levelFor` applies it after the role and after any grant
 * — so a module listed here is gone from the menu *and* refused by the API,
 * which is the point. A screen hidden from the menu while its routes still
 * answer is the same bug as a screen offered that would be refused, wearing
 * the other coat.
 *
 * Keep it small, and write why beside each one. A long list here means the
 * areas are drawn wrong and the fix is the grid, not this.
 */
export const NOT_IN_MENU = {
  // The four desks work leads; they do not issue the keys that bring leads
  // in. Issuing one is Marketing's, and the program head looks at what each
  // key has brought — see M29 below.
  // M31, the discount approvals, is the programme head's and Management's:
  // she asks for a concession past her own limit and they answer it. The
  // desks have no part in it — a member cannot give a discount at all, and
  // a head's own leads are priced off the same list as everybody's.
  bizdev:          ['M29', 'M31'],
  bizdev_head:     ['M29', 'M31'],
  sales_member:    ['M29', 'M31'],
  sales_head:      ['M29', 'M31'],
  // Marketing holds Write on the sales area so it can draft an offer. The
  // area's other module is Territories and targets, which belongs to the
  // program head — her targets, her territories — so it is taken away by
  // name here. Off the menu and refused by the routes, which is the only
  // version of "hidden" worth having.
  marketing: ['M09', 'M31'],

  // Namrata Dholabhai walked her own menu on 04-12-2026 and named four
  // screens she will never open. She runs the sales programme and
  // coordinates with the factory; she is not in it.
  sales_program_head: [
    // No calibration on a thermoformer, and trimming is by hand. There is
    // nothing on this screen for anybody outside the floor.
    'M15',
    // Nobody raises non-conformances yet: there is no internal auditor to
    // do the audits that produce them.
    'M17',
    // The work instructions stay our side until the quality consultant
    // writes them. Her words: "yeh aapke side pe rehna chahiye."
    'M25',
    // The seal is the treating dentist's. She sees that a plan was approved
    // on the case itself and has no reason to open the approval queue.
    'M12',
    // Print orders, batches and the quality bench looked like somebody
    // else's work from her seat on 07-12-2026, and were taken off — then put
    // straight back, because she asked for those three by name and the test
    // beside this file says so. Sitting in a seat is evidence; what the
    // person in it asked for outranks it.
  ],

  // Every screen below was in somebody's menu and answered "not found" when
  // they opened it. Found on 06-12-2026 by signing in as all twenty-two
  // roles and asking each module for its own records — which is now a test,
  // so this cannot come back.
  //
  // All of them are the same shape: the role has Read on an *area* for a
  // good reason, and the grid is coarse, so it is offered every module in
  // that area including ones scope reaches no record of. The comment on the
  // grid below already says this is the mistake to avoid; these are the
  // ones that got through.

  // Dispatch, logistics, the factory, accounts and support all read cases —
  // dispatch to know where a box goes, accounts to put a reference on an
  // invoice. None of them may read a dentist or a patient, and none should:
  // that is the DPDP position taken on 03-12-2026, that patient identity is
  // held as narrowly as the treatment. The delivery address reaches dispatch
  // on the consignment, which is where it belongs.
  factory_head:    ['M04', 'M27'],
  production_head: ['M04', 'M27'],

  // Dispatch and Logistics, trimmed on 07-12-2026 by sitting in each seat.
  //
  // A dispatcher's menu held eleven screens and two of them were the job:
  // boxes and consignments. The other nine were the factory's and the
  // laboratory's — treatment plans, print orders, batches and stations,
  // machines and calibration, quality check, non-conformance, controlled
  // documents — none of which a dispatcher opens, acts on or is asked
  // about. Cases stay: a box is packed against a case and "which case is
  // this?" is the question a dispatcher asks all day.
  //
  // Logistics is narrower still. They hand parcels to a courier and chase
  // them; they have no reason to look at a case's records, let alone a
  // machine's calibration.
  dispatch:        ['M04', 'M27', 'M11', 'M13', 'M14', 'M15', 'M16', 'M17', 'M25', 'M30'],
  logistics:       ['M04', 'M27', 'M10', 'M11', 'M13', 'M14', 'M15', 'M30'],

  // The factory floor (M30) is the factory head's board and the production
  // head's, plus Admin, Management and the program head who coordinates with
  // them. Everybody else on this list is kept off it for one of two reasons.
  //
  // Purchase, Inventory, the Operator and Quality hold Read on production but
  // no scope reaching a case, so the board would draw itself with every row
  // missing — a screen that opens, says nothing and reports success, which is
  // worse than no screen. Dispatch and Logistics do reach a case, but their
  // own queues are the boxes and the consignments; a factory board is the
  // same nine screens they were trimmed of on 07-12-2026, wearing one coat.
  purchase:        ['M30'],
  inventory:       ['M30'],
  operator:        ['M30'],

  // Accounts also had the consignment list, which is the courier's business
  // and not the ledger's.
  // Accounts, trimmed to the money on 07-12-2026. Gaurav, having walked the
  // seat: "in accounts there are many redundant modules which the accounts
  // team is not interested in — remove them from their view."
  //
  // What goes, and why neither is the accountant's work: the onboarding
  // build (M08) is Sales', the sales head's and Admin's four steps, with no
  // accounts step in it; packing a box (M20) is Dispatch's, and the courier
  // charge that lands on a partner's bill is recorded there on
  // dispatch:update, which Accounts does not hold.
  //
  // Cases (M10) and treatment plans (M11) stay, against the first instinct,
  // and the tests are why. Hiding a module here also refuses its routes —
  // deliberately, so a hidden screen cannot quietly still work — and
  // Accounts reaches a case and a plan **by name**, because an invoice is
  // raised against one: `GET /api/plans/pl-1` as Accounts answers 200 with
  // the plan's case and state and the clinical content masked. Take the
  // module away and that masking becomes dead code and the money screens
  // lose the records they name.
  //
  // So the redundancy Gaurav saw in this seat is a menu question, not an
  // access one: these two want to come off the list of places an accountant
  // browses while still answering when an invoice names one. That needs a
  // "reached by reference, never browsed" level, which is its own change
  // with its own tests — not this list, which only subtracts.
  //
  // What stays, and is the whole of the money and the account it hangs on:
  // partner accounts (M05, where the credit limit and the payment terms
  // live), price lists (M06), invoices and payments (M22), statements (M23)
  // and the aligner credit register (M26).
  accounts:        ['M04', 'M27', 'M21', 'M08', 'M20'],

  // Support answers tickets. A treatment plan is clinical, and support has
  // no scope reaching one.
  support:         ['M04', 'M27', 'M11'],

  // Quality judges what the factory made. Print orders are the laboratory's
  // queue and a packed box is Dispatch's; neither is a thing quality opens.
  // Batches, machines and calibration stay, because a result is written
  // against a batch and a machine out of calibration is the commonest
  // reason a batch is refused.
  quality:         ['M13', 'M20', 'M21', 'M30'],

  // Nothing for the channel partner here, and the note further down says
  // why: `partner: ['M12']` was tried on 06-12-2026 and taken back out,
  // because a partner reads the approval state to know why nothing has been
  // ordered yet. Sitting in the seat on 07-12-2026 the approval screen looks
  // wrong again — a channel partner is commercial and does not approve — and
  // it is the same wrong answer. What it wants is a screen that shows the
  // state without offering the seal, not a 404 on a plan they just read.



  // The planner's scope is the planning queue, which reaches no dentist and
  // no patient record at all — both screens answered 200 with nothing on
  // them, which reads as a portal with no dentists in it rather than as a
  // screen that was never theirs. The treating dentist is named on the case
  // they are planning, which is where a planner needs it.
  //
  // Not the planning lead: she sees both, and does.
  planner:         ['M04', 'M27'],

  // Two entries were tried here on 06-12-2026 and taken back out, which is
  // worth writing down so the next person does not spend the same afternoon.
  //
  // This list does not mean "leave it off the menu". `needsModule` reads it
  // and answers **404 on the route as well** — deliberately, so that a screen
  // which is not yours cannot be confirmed to exist. That makes it the wrong
  // tool for a screen somebody should not be *offered* but whose records they
  // may still read.
  //
  // `partner: ['M12']` was the thinking that a channel partner has no say on
  // a treatment plan, so should not be offered the approval queue. But they
  // hold Read on that area for a real reason — seeing that their dentist has
  // not yet signed off is how they know why nothing has been ordered — and
  // taking the module away turned an honest 403 on the seal into a 404 on a
  // plan they had just read at 200. The portal's own rule already covers the
  // worry: a control the server would refuse is drawn disabled with the
  // reason beside it.
  //
  // A dentist has no use for a list of dentists holding one record:
  // themselves. Gaurav, 07-12-2026, looking at the treating dentist's menu:
  // "that dentist and patient has to be dentist only, na? Why patients
  // there?" — the screen that reads oddly is Dentists, and he is right.
  //
  // This was tried once and reverted, because taking the module away also
  // takes away its routes and a dentist could no longer admit a patient. The
  // cause has since gone: the only thing reaching for `/dentists` on those
  // screens was a fetch in the new-case form whose result was never used, so
  // the list was being loaded to populate nothing. It is deleted, and the
  // dentist's own record still reaches the screens that need it — the server
  // reads it through scope inside the patients and cases routes, which are
  // guarded by their own modules and not by this one.
  //
  // Patients stays. A dentist admits patients and looks them up; that list is
  // their own chair and is the point of the screen.
  dentist: ['M04'],
};

// One row per login, one letter per area, in AREAS order.
//   F = FULL   W = WRITE   R = READ   - = NONE
//
// A letter here only says what somebody may do. Which records they may do it
// to is scope.js, and both have to allow a thing before it is visible. Ten
// rows in this grid used to name an area that scope reaches no record of —
// Business Development given partners, a sales member given cases and money,
// a channel partner given the factory, Purchase and Production given partner
// money. Each of those was a screen that answered "nothing here" to somebody
// the matrix said could see it, and an empty screen looks like an empty
// system, so none of it was ever reported. The letters below are the ones
// scope can actually deliver, and a test in scope.test.js now fails if the
// two ever drift apart again.
const GRID = {
  super_admin:     'FFFFFFFFFFFFF',
  admin:           'FFRRRRRRRRFFF',
  management:      'RRRRRRRRRRRRR',
  // W on partners, not F. Decided 03-12-2026: where a distributor needs no
  // visit, Business Development closes the lead themselves and raises the
  // account — so they must be able to open one and fill it in. Making it
  // live stays out of reach, which is what W means and what the partner
  // lifecycle's `by` list says in the other direction.
  bizdev:          '-WF----------',
  // The head of the desk may do what the desk may do. What makes the role a
  // head is scope — the desk's whole board instead of one caller's list — not
  // a wider letter here.
  bizdev_head:     '-WF----------',
  // A sales head's scope is their own territories, and scope reaches only
  // partners, leads and territories there. The row used to promise R on
  // cases, production, dispatch, money and support as well, and every one of
  // those screens came back empty, because capability and scope have to
  // agree before anything is visible. The row now says what the scope can
  // actually deliver. Giving a regional head their territory's cases and
  // invoices means scoping those through the partner, which is a change to
  // scope.js, not to this line.
  sales_head:      '-FFF---------',
  sales_program_head: '-FFFRRRRRRRRW',
  sales_member:    '-WWF---------',
  // Write on sales is Offers and nothing else: the area's other module is
  // taken away by name in NOT_IN_MENU. Drafting an offer is a write;
  // *running* one is a lifecycle move, and the offer lifecycle names who.
  marketing:       '---W--------W',
  // Commercial, not clinical. On 03-12-2026 the case itself moved to the
  // treating dentist — they raise it, upload the records and approve the
  // plan — and the partner's part is the account, the money and the
  // delivery.
  //
  // The row still says Write on cases because the partner keeps the roster
  // that lives in that book: their dentists and those dentists' patients.
  // What they may no longer do is raise a case, and that is one act rather
  // than a whole area, so it is in SOLE_AUTHORITY below and not expressed by
  // taking a letter away from this row. Full would be the verb that
  // approves, and that is not theirs either.
  partner:         '-R--WR---RRW-',
  // The treating dentist drives the clinical side end to end: Write on cases
  // to raise one, add the patient and upload the records, and Full on
  // approval because the seal is theirs. Nothing else — a clinician, not a
  // user of the factory.
  dentist:         '----WF-------',
  // The planning lead's letters are the planner's, to the letter. A lead who
  // could do something their team cannot is a lead whose work nobody else
  // can pick up; what the role adds is sight of every planner's queue, and
  // that is scope, not access.
  planning_lead:   '----WR------W',
  planner:         '----WR------R',
  purchase:        '------R-F---R',
  inventory:       '------R-FR--W',
  // Full across the four factory areas he answers for. Including quality:
  // decided 05-12-2026 by Gaurav Kudalkar, against the usual argument that
  // the inspector should be independent of the floor under delivery
  // pressure. The compensating control is R04 — every pass and every
  // rejection is a register row naming the inspector, so a head who passes
  // his own floor's work is doing it on the record.
  factory_head:    '----RRFFFF--W',
  production_head: '----RRFRRR--W',
  operator:        '------W-R---R',
  quality:         '------RFRR--W',
  dispatch:        '----R-RRRF--W',
  logistics:       '----R-R--F--W',
  accounts:        '-R--R----RF-W',
  support:         '-R--R------FR',
};

const LETTER = { F: ACCESS.FULL, W: ACCESS.WRITE, R: ACCESS.READ, '-': ACCESS.NONE };

export const ACCESS_GRID = Object.fromEntries(
  Object.entries(GRID).map(([role, row]) => [
    role,
    Object.fromEntries(AREAS.map((area, i) => [area, LETTER[row[i]]])),
  ]),
);

/**
 * Who owns each master list.
 *
 * Gaurav, 07-12-2026: "I want admin or super admin to have complete control
 * over the masters." They do — both rows hold the masters area Full, and
 * nothing below takes that away. What this table adds is the day-to-day
 * owner: the person who *knows* the fact and is expected to keep it right.
 *
 * Two things decided it. Where a master decides **money**, Management has the
 * say even if somebody else keeps the list — which is why Quality names the
 * remake causes but does not decide which of them a partner pays for. That
 * say is an `approved_by`, not a write letter: Management reads everything in
 * this portal and presses nothing, and their power is in the lifecycle's own
 * `by` lists, exactly as it is for a discount. A test holds that row to
 * nothing but R, and giving them a letter here to express ownership would
 * have broken it for the sake of a word.
 *
 * Where a master decides **who can see what**, it is Admin's alone, which is
 * why the hostname-to-brand map is not Marketing's even though it is about
 * branding.
 *
 * `owners` is who may write it. Admin and Super Admin are deliberately left
 * out of every row: their Full letter already covers all of it, and repeating
 * them twenty times would mean a new master could be added and quietly not
 * be theirs.
 */
export const MASTERS = {
  // Commercial
  products:            { name: 'Products',             owners: ['accounts'] },
  price_lists:         { name: 'Price lists',          owners: ['accounts'], approved_by: ['management'] },
  tax_rates:           { name: 'Tax rates and HSN',    owners: ['accounts'] },
  countries:           { name: 'Countries and currencies', owners: ['accounts'], fixed: ['residency'] },
  credit_limits:       { name: 'Credit limits',        owners: ['accounts'], approved_by: ['management'] },
  cancellation_terms:  { name: 'Cancellation terms',   owners: ['accounts'], approved_by: ['management'] },
  branding_charges:    { name: 'Branding charges',     owners: ['accounts'], approved_by: ['management'] },
  discount_limit:      { name: 'Discount limit',       owners: [], approved_by: ['management'] },
  // Demand
  offers:              { name: 'Offers',               owners: ['marketing'] },
  lead_sources:        { name: 'Lead sources',         owners: ['marketing'] },
  lost_lead_reasons:   { name: 'Lost lead reasons',    owners: ['sales_program_head'] },
  business_types:      { name: 'Business types',       owners: ['sales_program_head'] },
  territories:         { name: 'Territories',          owners: ['sales_program_head'] },
  // Clinical
  treatment_packages:  { name: 'Treatment packages',   owners: ['planning_lead'] },
  prescription_terms:  { name: 'Prescription vocabulary', owners: ['planning_lead'] },
  rejection_reasons:   { name: 'Plan rejection reasons', owners: ['planning_lead'] },
  // Factory
  packaging:           { name: 'Packaging and box levels', owners: ['factory_head', 'production_head'] },
  materials:           { name: 'Materials',            owners: ['factory_head', 'inventory'] },
  machines:            { name: 'Machines',             owners: ['factory_head', 'production_head'] },
  remake_reasons:      { name: 'Remake reasons',       owners: ['quality'], money_by: ['management'] },
  quality_reasons:     { name: 'Quality reject reasons', owners: ['quality'] },
  // Out the door
  couriers:            { name: 'Couriers and pin codes', owners: ['dispatch', 'logistics'] },
  // Administration — Admin's alone, because each decides who sees what.
  document_types:      { name: 'Document types',      owners: [] },
  holidays:            { name: 'Holidays and working days', owners: [] },
  hostname_brands:     { name: 'Hostname to brand',   owners: [] },
  file_kinds:          { name: 'File kinds and caps', owners: [] },
};

export const MASTER_KEYS = Object.keys(MASTERS);

/** Admin and Super Admin hold every master; everyone else holds their own. */
export const MASTER_FULL = ['admin', 'super_admin'];

/**
 * May this role change this master?
 *
 * Admin and Super Admin: always. An owner: their own. Anybody else: no, and
 * the screen says whose it is rather than only refusing — a person who is
 * told "Accounts keep this one" goes to Accounts, and a person told only
 * "not allowed" comes back to us.
 */
export const mayWriteMaster = (role, key) =>
  MASTER_FULL.includes(role) || Boolean(MASTERS[key]?.owners?.includes(role));

/** Whose list is it, for the sentence beside a disabled control. */
export const masterOwners = (key) => MASTERS[key]?.owners ?? [];

// ---------------------------------------------------------------------------
// 3. Reserved permissions
// ---------------------------------------------------------------------------
// These belong to Super Admin alone and cannot be granted to another role,
// not even by a Super Admin. The grant path itself refuses.

export const RESERVED = ['roles:update', 'settings:update', 'records:delete'];

// ---------------------------------------------------------------------------
// Sole authority
// ---------------------------------------------------------------------------
// A handful of acts belong to exactly one login and to nobody else, however
// senior. The access grid cannot say this: it gives Super Admin Full in every
// area, which is right for everything except these.
//
// "Quality Check passes or rejects every set. Nobody else may." An inspector
// who can be overruled by a manager is not an inspector, and an auditor
// reading a pass signed by the production head will ask why.
//
// Kept here as data, so no route ever tests a role by name.

export const SOLE_AUTHORITY = {
  'quality:judge': 'quality',          // pass or reject a set
  // The medicolegal approval. It moved from our in-house orthodontist to the
  // treating dentist on 03-12-2026, which is where the clinical and legal
  // responsibility for a patient actually sits: the dentist examined them,
  // the dentist answers for the treatment. Our orthodontist advises and can
  // be asked, but no longer signs.
  'approval:seal': 'dentist',
  // Moving a lead between the two desks. A lead the field found and the call
  // centre then nurtured is credited to both, so whoever may move it decides
  // who is paid for it. That is one person's call, and on 02-12-2026 it was
  // put with the program head rather than with either desk.
  'leads:transfer': 'sales_program_head',
  // Raising a case. The clinician who examined the patient opens the case,
  // because everything that follows — the records, the prescription, the
  // approval — is theirs to answer for. The partner keeps the account and
  // the roster; it does not start treatment.
  'case:raise': 'dentist',
};

export function hasSoleAuthority(user, act) {
  const who = SOLE_AUTHORITY[act];
  if (!who) return { ok: true };
  if (user?.role === who) return { ok: true };
  return {
    ok: false,
    code: 'SOLE_AUTHORITY',
    reason: `${act.split(':')[1]} is for ${LOGINS.find((l) => l.key === who)?.name ?? who} alone. Nobody else may, at any level.`,
  };
}

// ---------------------------------------------------------------------------
// 4. Modules
// ---------------------------------------------------------------------------
// Every module the portal will have, whether or not it exists yet. A module
// with built: false is visible in the product as a named, dated gap, not
// hidden until someone writes it. This is what makes the roadmap honest:
// a partner signing in can see what is coming, and nobody has to maintain a
// separate plan.
//
// phase — the build order. Phase 1 is the walking skeleton.

/**
 * The collection each module is really about.
 *
 * Needed because access has two axes that are easy to confuse: a capability
 * says whether you may read this kind of thing at all, and scope says which
 * records of it are yours. A grant raises the first. If the second never
 * reaches the collection, the grant would give nothing at all — so the grant
 * is refused rather than quietly doing nothing.
 */
export const MODULE_COLLECTION = {
  M01: 'users', M02: 'users', M03: 'audit_events',
  M04: 'dentists', M05: 'partners', M06: 'price_lists', M07: 'leads',
  M08: 'partners', M09: 'territories', M10: 'cases', M11: 'plans',
  M12: 'plans', M13: 'print_orders', M14: 'batches', M15: 'machines',
  M16: 'quality_results', M17: 'nonconformances', M18: 'material_lots',
  M19: 'purchase_orders', M20: 'boxes', M21: 'consignments',
  M22: 'invoices', M23: 'invoice_lines', M24: 'tickets', M25: 'documents',
  M26: 'aligner_credit', M27: 'patients', M28: 'offers',
  M29: 'lead_sources', M30: 'cases', M31: 'discount_requests',
};

export const MODULES = [
  { key: 'M01', name: 'Sign-in and users',        area: 'access',     phase: 1, built: true  },
  { key: 'M02', name: 'Roles and permissions',    area: 'access',     phase: 1, built: true  },
  { key: 'M03', name: 'Audit trail',              area: 'access',     phase: 1, built: true  },
  { key: 'M04', name: 'Dentists',                 area: 'cases',      phase: 1, built: true  },
  // Split from M04 on 06-12-2026. A dentist and a patient are different
  // things to go looking for — "which dentists does this partner have" and
  // "find this patient" are not the same question, and one screen holding
  // both tables meant neither could be searched or sorted on its own.
  { key: 'M27', name: 'Patients',                 area: 'cases',      phase: 1, built: true  },
  { key: 'M05', name: 'Channel partner accounts', area: 'partners',   phase: 1, built: true  },
  { key: 'M06', name: 'Price lists',              area: 'money',      phase: 2, built: true  },
  { key: 'M07', name: 'Enquiries and leads',      area: 'leads',      phase: 2, built: true  },
  { key: 'M08', name: 'Onboarding and approval',  area: 'partners',   phase: 2, built: true  },
  { key: 'M09', name: 'Territories and targets',  area: 'sales',      phase: 2, built: true  },
  { key: 'M10', name: 'Cases and records',        area: 'cases',      phase: 2, built: true  },
  { key: 'M11', name: 'Treatment plans',          area: 'cases',      phase: 2, built: true  },
  { key: 'M12', name: 'Medicolegal approval',     area: 'approval',   phase: 2, built: true  },
  { key: 'M13', name: 'Print orders',             area: 'production', phase: 3, built: true  },
  { key: 'M14', name: 'Batches and stations',     area: 'production', phase: 3, built: true  },
  { key: 'M15', name: 'Machines and calibration', area: 'production', phase: 3, built: true  },
  { key: 'M16', name: 'Quality check',            area: 'quality',    phase: 3, built: true  },
  { key: 'M17', name: 'Non-conformance',          area: 'quality',    phase: 3, built: true  },
  { key: 'M18', name: 'Stock and material lots',  area: 'stock',      phase: 3, built: true  },
  { key: 'M19', name: 'Purchase',                 area: 'stock',      phase: 3, built: true  },
  { key: 'M20', name: 'Boxes and packing',        area: 'dispatch',   phase: 4, built: true  },
  { key: 'M21', name: 'Consignments',             area: 'dispatch',   phase: 4, built: true  },
  { key: 'M22', name: 'Invoices and payments',    area: 'money',      phase: 4, built: true  },
  { key: 'M23', name: 'Statements',               area: 'money',      phase: 4, built: true  },
  { key: 'M24', name: 'Tickets',                  area: 'support',    phase: 4, built: true  },
  { key: 'M25', name: 'Controlled documents',     area: 'quality',    phase: 4, built: true  },
  // Added 05-12-2026. The partner's block of aligners: what it bought, what
  // it has spent, what is left. Phase 1, because nothing can be released for
  // production without it.
  { key: 'M26', name: 'Aligner credit',           area: 'money',      phase: 1, built: true  },
  // Added 06-12-2026. Gaurav: "if there are clear offers going on, on our
  // portal... then that discount can be automatically added", and "running
  // offers can be configured by marketing team".
  //
  // In the **sales** area rather than money, because an offer is a
  // commercial instrument and not a bill — and because money write would
  // hand whoever runs offers the invoice book as well.
  //
  // Who owns it: the marketing team. Asked on 07-12-2026 whether the program
  // head should keep running offers or Marketing should have its own login,
  // Gaurav said "Marketing has its own login" — so there is one, and the
  // lifecycle gives it the move that makes an offer live.
  //
  // It was the program head's for a day, which is what the grid is for: the
  // whole change was a row in ACCESS_GRID, a line in LOGINS and a name in
  // the lifecycle's `by` list.
  { key: 'M28', name: 'Offers',                   area: 'sales',      phase: 1, built: true  },
  // Where leads come from, 07-12-2026.
  //
  // Gaurav: "marketing has to connect the sources to the portal — Facebook
  // or Meta, then Google, then websites — then Namrata should get all the
  // leads from these sources and she should be able to see from which
  // source the lead is coming."
  //
  // Until today the portal could not receive a lead from outside at all.
  // Every lead had to be typed in by the call centre, so a Meta lead form,
  // a Google form and the website had nowhere to post to, and the source on
  // a lead was whatever the person typing it remembered. This is the screen
  // where Marketing issues a key per source and sees what each one has
  // brought in.
  { key: 'M29', name: 'Lead sources',             area: 'sales',      phase: 1, built: true  },
  // The factory head's own screen, added 07-12-2026. He ran six departments
  // off six screens and did the join in his head; this is one row per case
  // in the factory, each department's stage counted from its own rows, and
  // the seven-day clock read off the audit trail. It reads; it never moves
  // anything.
  { key: 'M30', name: 'Factory floor',            area: 'production', phase: 3, built: true  },
  // Where a discount deeper than the programme head's own limit is asked
  // for and answered. Added 07-12-2026 with that limit.
  { key: 'M31', name: 'Discount approvals',       area: 'sales',      phase: 1, built: true  },
];

// ---------------------------------------------------------------------------
// 5. Lifecycles
// ---------------------------------------------------------------------------
// There is no delete. A cancelled case, a scrapped set and a retired machine
// are states. Every record carries state, state_changed_at, state_changed_by
// and state_reason.
//
// from  — the states a move may start in
// to    — the state it ends in
// by    — the logins that may make the move (a capability test still applies)
// needs — a guard that must pass first (see ./rules/guards.js)

// ---------------------------------------------------------------------------
// The two desks
// ---------------------------------------------------------------------------
// A lead reaches the business down one of two roads. Marketing runs campaigns
// at channel partners and the answers land with Business Development, who
// call them. Sales go out and find distributors themselves. Both roads end at
// the same door — an empanelment the program head approves — so both are the
// same record, with a field saying which desk is on it.
//
// Keeping it one record is what makes shared credit possible: a lead the
// field sourced and the call centre nurtured carries both names, and neither
// desk has to argue the case afterwards from a spreadsheet.

export const DESK = {
  bizdev: ['bizdev', 'bizdev_head'],
  sales: ['sales_member', 'sales_head'],
};

// The program head sits above both and is on neither: she can see and move
// anything, which is why she is not listed in either desk.
export const BOTH_DESKS = 'sales_program_head';

const DESKS = [...DESK.bizdev, ...DESK.sales, BOTH_DESKS];

/**
 * Where an enquiry came from.
 *
 * A fixed list, decided 03-12-2026, because `source` was a free-text box and
 * "meta", "Meta", "FB" and "facebook ad" are four different sources in every
 * report that counts them. The names of the platforms are not translated —
 * Facebook is Facebook in all ten languages — so only the words around them
 * carry a key.
 *
 * `other` is deliberate and carries a note box. Without it everything that
 * does not fit is forced into the nearest wrong source, and the report stops
 * meaning anything at all.
 */
export const LEAD_SOURCES = [
  'facebook_paid', 'facebook_organic',
  'instagram_paid', 'instagram_organic',
  'meta_paid', 'google_paid',
  'website',
  'linkedin_paid', 'linkedin_organic',
  'whatsapp',
  'referral_partner', 'referral_dentist',
  'trade_show',
  'inbound_call',
  'email_campaign',
  'walk_in',
  'sales_own_lead',
  'other',
];

/**
 * How a dentist practises.
 *
 * Decided 03-12-2026. A visiting consultant has no clinic of their own, and
 * a form that insists on one turns them away at the door. The registration
 * number is compulsory for all three, because it belongs to the person and
 * not to the premises.
 */
export const PRACTICE_TYPES = ['own_clinic', 'visiting_consultant', 'other_clinic'];

/** What kind of business the enquiry is. Asked on the qualifying call. */
export const BUSINESS_TYPES = [
  'distributor', 'dental_clinic', 'dental_chain', 'lab', 'other',
];

/**
 * How consent to be contacted was given.
 *
 * The tick alone is not a record of consent: the DPDP Act asks what they
 * agreed to and how. The time comes with it, and for a web form the version
 * of the wording they saw.
 */
export const CONSENT_METHODS = [
  'web_form', 'phone', 'whatsapp', 'in_person', 'email', 'imported',
];

/**
 * The prescription, as a sheet rather than a sentence.
 *
 * It was one free-text box until 05-12-2026. A planner read that box and
 * built a treatment from it, and the ways that goes wrong are quiet: a
 * sentence that says "correct the midline" without saying which way, a
 * crowding case where nobody wrote down which teeth must not be touched, an
 * implant the planner only learns about when the dentist rejects the plan.
 * Invisalign, Spark and ClearCorrect all ask for these as fields, and the
 * reason is the same in each: a field that was not filled in is visible,
 * and a sentence that was never written is not.
 *
 * The lists below are the clinical vocabulary. They are here in the spine
 * rather than in the screen so the planner's queue, the dentist's form and
 * any later report all read from one list — and so adding a term is one
 * line, in one place, with ten translations beside it.
 */

// Angle's classification, for the canine and the molar relationship, given
// per side because the two sides differ in most real mouths.
export const OCCLUSAL_CLASSES = ['class_1', 'class_2', 'class_3'];

// What to do about the overbite and the overjet. Not a measurement: the
// measurement belongs to the scan, and what the planner needs is the
// dentist's intention.
export const VERTICAL_INTENTS = ['maintain', 'increase', 'decrease'];

export const ARCH_FORMS = ['maintain', 'expand', 'constrict'];

// Which way the midline is to move, and in which arch. 'maintain' is a real
// answer and the common one, which is why it is on the list rather than
// left as an empty box.
export const MIDLINE_INTENTS = ['maintain', 'move_left', 'move_right'];

// Interproximal reduction: whether the planner may take enamel between the
// teeth to make room, and how freely. This is the one a dentist most often
// means to restrict and most often forgets to write down.
export const IPR_INTENTS = ['none', 'as_needed', 'anterior_only', 'posterior_only'];

export const ATTACHMENT_INTENTS = ['as_needed', 'minimal', 'none'];

// Where a crossbite is, if there is one. More than one may be true.
export const CROSSBITE_SITES = ['anterior', 'posterior_left', 'posterior_right'];

// --- the five Gaurav added on 08-12-2026 ----------------------------------
//
// Checked against what the major systems actually ask rather than invented.
// Align's own prescription guidance prompts for whether there is enough
// overjet to treat one arch only, whether the posterior occlusion is to be
// maintained as it is, and whether crowding is to be resolved by expansion,
// by IPR or by extraction. Its glossary defines the last two outright: a
// pontic is "a temporary false tooth that the Provider creates in an
// aligner", and a passive aligner is "an aligner that prevents the teeth on
// one arch from moving while the opposite arch receives active treatment".
//
// All five optional, like the rest of the sheet. What "enough to plan from"
// means is the `prescription_present` guard's job, because it is a clinical
// judgement and it will change.

/*
 * The teeth, numbered the way the rest of dentistry numbers them.
 *
 * FDI two-digit notation, which is the ISO 3950 standard and what every
 * aligner system, every OPG report and every Indian dental school uses: the
 * first digit is the quadrant, clockwise from the patient's upper right as
 * the clinician faces them, and the second is the tooth, counting out from
 * the midline. So 11 is the upper right central incisor and 48 is the lower
 * right wisdom tooth.
 *
 * Written in drawing order, not numeric order: left to right across the page
 * as a clinician sees the patient. That is what the chart on screen has to
 * look like, and a list in numeric order would draw each arch back to front.
 *
 * Gaurav, 08-12-2026, on how the planner should raise a point about IPR:
 * "there has to be ... what you can say infographic interface so that
 * through that interface actually it can show which are the teeth actually
 * that planner is really speaking about". Text like "0.3mm between 31 and
 * 32" is read wrong; a picture of the teeth is not.
 */
export const FDI_UPPER = [
  '18', '17', '16', '15', '14', '13', '12', '11',
  '21', '22', '23', '24', '25', '26', '27', '28',
];
export const FDI_LOWER = [
  '48', '47', '46', '45', '44', '43', '42', '41',
  '31', '32', '33', '34', '35', '36', '37', '38',
];
export const FDI_TEETH = [...FDI_UPPER, ...FDI_LOWER];

/*
 * Where enamel can be taken: the contact between two neighbouring teeth.
 *
 * IPR is not done *on* a tooth, it is done *between* two of them, which is
 * the whole reason a planner typing tooth numbers is read wrong. There are
 * 15 contacts in each arch — 16 teeth, so 15 gaps — and the one across the
 * midline (11 against 21, 41 against 31) is a real contact and is in the
 * list.
 *
 * Each contact is written in drawing order — the tooth on the left of the
 * chart first — so that one gap has exactly one name. Not numeric order:
 * the upper arch runs 18 down to 11 and then out again, so the contact
 * between the upper right canine and lateral incisor is `13-12`. What
 * matters is that it is always the same way round. Without that,
 * `['31','32']` and `['32','31']` are two rows for one gap, and a chart
 * shows the amount twice.
 */
const contactsAlong = (arch) => arch.slice(0, -1).map((t, i) => [t, arch[i + 1]]);
export const FDI_CONTACTS = [...contactsAlong(FDI_UPPER), ...contactsAlong(FDI_LOWER)];

/** The one name a contact has: `18-17`, `11-21`. */
export const contactKey = (a, b) => {
  const found = FDI_CONTACTS.find(
    ([x, y]) => (x === String(a) && y === String(b)) || (x === String(b) && y === String(a)),
  );
  return found ? `${found[0]}-${found[1]}` : null;
};

/*
 * What the treating dentist ticks before the seal goes on.
 *
 * Gaurav, 08-12-2026, agreeing the list: "it strengthens the medicolegal
 * record." The approval is already the dentist's alone (`SOLE_AUTHORITY`);
 * these say what they looked at before giving it, and they are written into
 * the approval register row rather than onto the plan, because the register
 * row is the evidence and a plan can be superseded.
 *
 * Deliberately short. A checklist long enough to be tedious is a checklist
 * that gets ticked without being read, which is worse than none: it turns
 * "I did not check that" into a signed statement that they did.
 */
export const APPROVAL_CHECKS = ['film_watched', 'ipr_reviewed', 'attachments_reviewed', 'patient_shown'];

// Which arches are being treated. The commonest first question on any
// prescription form, and the portal had no field for it at all: a planner
// reading a case could not tell a single-arch case from a both-arch one
// except by inference from the counts, which are the planner's own output.
export const ARCHES_TREATED = ['both', 'upper_only', 'lower_only'];

// How far the treatment is meant to go. 'full' is everything; 'limited' is
// the front teeth or one specific complaint, which is a different job and a
// different number of trays, and a planner who assumes the wrong one plans
// the wrong case.
export const TREATMENT_GOALS = ['full', 'limited'];

// How room is to be made. The dentist's call and not the planner's, because
// each answer has a cost the patient agreed to or did not: enamel taken
// between the teeth, an arch widened, or a tooth out.
//
// 'planner_to_decide' is a real answer and belongs on the list — many
// dentists do leave it to us — but it has to be said rather than left blank,
// because a blank is indistinguishable from not having thought about it.
export const CROWDING_PLANS = ['expansion', 'ipr', 'extraction', 'planner_to_decide'];

// Which arch, if either, is to be held still while the other is treated.
export const PASSIVE_ARCHES = ['none', 'upper', 'lower'];

/**
 * What planning can ask a treating dentist for.
 *
 * A short closed list, not free text, because the point of the list is that
 * the dentist can read it at a glance and know what to go and take. "Records
 * incomplete" is what a phone call leaves behind; "cephalogram" is something
 * a nurse can be sent for.
 *
 * It is not `FILE_KINDS`. Every one of these arrives as the same `record`
 * kind — a photograph and an OPG are both an image hanging off the case —
 * so the upload side has one kind and the asking side needs six names. The
 * two lists answer different questions and one would not serve both:
 * FILE_KINDS says what the portal will accept and how big it may be, this
 * says what a planner is short of. `other` carries a note, which is
 * required with it, because "something else" on its own asks the dentist to
 * guess.
 */
export const RECORD_WANTS = [
  'intraoral_photos',
  'extraoral_photos',
  'opg',
  'cephalogram',
  'scan',
  'other',
];

export const LIFECYCLES = {
  lead: {
    start: 'new',
    states: ['new', 'contacted', 'qualified', 'with_sales', 'won', 'lost'],
    moves: [
      // Both desks work leads. Business Development works what marketing
      // sends in; sales works what the field goes out and finds. The lead
      // carries which desk is on it, and a person may only move a lead their
      // own desk holds — see rules/desk.js. So the names below open the move
      // to both desks without letting either reach into the other's board.
      { from: ['new'], to: 'contacted', by: DESKS },
      { from: ['contacted'], to: 'qualified', by: DESKS, needs: ['lead_has_outcome'] },
      // Two roads out of qualified, decided 03-12-2026.
      //
      // The distributor needs a visit: the lead crosses to the sales desk,
      // and only the program head makes that crossing — see mayTransfer. By
      // the time this move is made the lead is already on the sales desk, so
      // the names here are the sales desk's own.
      { from: ['qualified'], to: 'with_sales', by: ['sales_head', 'sales_member', 'sales_program_head'], needs: ['lead_accepted'] },
      { from: ['with_sales'], to: 'won', by: ['sales_head', 'sales_member', 'sales_program_head'] },
      // No visit needed: Business Development closes it themselves, without
      // the lead ever touching sales. The desk rule still applies, so this
      // only reaches a lead their own desk holds, and the call history has
      // to be there — a lead cannot be won by somebody who never rang it.
      { from: ['qualified'], to: 'won', by: ['bizdev', 'bizdev_head', 'sales_program_head'], needs: ['lead_has_outcome'] },
      { from: ['new', 'contacted', 'qualified', 'with_sales'], to: 'lost', by: DESKS, needs: ['reason_given'] },
    ],
  },

  partner: {
    start: 'in_onboarding',
    states: ['in_onboarding', 'proposed', 'live', 'on_hold', 'dormant', 'closed'],
    moves: [
      // Empanelment, in two signatures as of 03-12-2026.
      //
      // It has moved twice. Until 02-12-2026 it was Admin's alone and the
      // sales side could only hand the file over. On 02-12 the program head
      // was given the move and nobody signed after her. On 03-12 Gaurav put
      // Admin back at the end: the program head *proposes* the account and
      // Admin makes it live. Two people, two steps, neither able to do both.
      //
      // The names here are roles and not people, which is the whole point.
      // Three roles sit on one person today, so the sales member's road —
      // member, head, program head — collapses into one review and one
      // proposal. The day a real Sales Head is appointed the steps come
      // apart on their own and nothing here changes.
      { from: ['in_onboarding'], to: 'proposed', by: ['sales_program_head'], needs: ['onboarding_reviewed', 'documents_complete'] },
      // Admin alone, and the papers are checked a second time. Nothing can
      // edit the account once it has left onboarding, so this cannot catch a
      // document removed in between — it catches the one proposed through a
      // route nobody has written yet, which is what a second check is for.
      { from: ['proposed'], to: 'live', by: ['admin'], needs: ['documents_complete'] },
      // Sent back, with a reason the program head can read and act on. This
      // is the whole of Admin's refusal: there is no 'rejected' state,
      // because a refused account is one still being onboarded.
      { from: ['proposed'], to: 'in_onboarding', by: ['admin'], needs: ['reason_given'] },
      { from: ['live'], to: 'on_hold', by: ['admin'], needs: ['reason_given'] },
      { from: ['on_hold'], to: 'live', by: ['admin'], needs: ['reason_given'] },
      { from: ['live', 'on_hold'], to: 'dormant', by: ['admin'] },
      { from: ['in_onboarding', 'proposed', 'live', 'on_hold', 'dormant'], to: 'closed', by: ['admin'], needs: ['reason_given'] },
    ],
  },

  // A dentist is a record, not a user. It exists so a case has a treating
  // dentist on it. It never has a login.
  // A dentist is proposed by the partner who found them and approved by
  // Admin — decided 03-12-2026. Approving means somebody at our end has
  // checked the Dental Council registration number is real, because this is
  // the person who seals the medicolegal approval. There is no national
  // lookup for it, so a human does it and says so.
  dentist: {
    start: 'proposed',
    states: ['proposed', 'active', 'inactive', 'declined'],
    moves: [
      { from: ['proposed'], to: 'active', by: ['admin'], needs: ['registration_checked'] },
      { from: ['proposed'], to: 'declined', by: ['admin'], needs: ['reason_given'] },
      { from: ['active'], to: 'inactive', by: ['partner', 'admin'] },
      { from: ['inactive'], to: 'active', by: ['partner', 'admin'] },
    ],
  },

  // A patient is a record too, entered by the partner. 'erased' is a DPDP
  // erasure request carried out: the identifying fields go, the treatment and
  // billing records stay as the law requires.
  patient: {
    start: 'active',
    states: ['active', 'in_treatment', 'complete', 'erased'],
    moves: [
      { from: ['active'], to: 'in_treatment', by: ['partner'] },
      { from: ['in_treatment'], to: 'complete', by: ['partner'] },
      { from: ['active', 'in_treatment', 'complete'], to: 'erased', by: ['admin'], needs: ['reason_given'] },
    ],
  },

  case: {
    start: 'created',
    states: ['created', 'records_complete', 'in_planning', 'approved', 'released',
             'in_production', 'dispatched', 'delivered', 'in_treatment', 'closed', 'cancelled'],
    moves: [
      // The dentist who examined the patient is the one who can say the
      // records are complete, because they are the records they took.
      { from: ['created'], to: 'records_complete', by: ['dentist'], needs: ['records_present', 'prescription_present'] },
      { from: ['records_complete'], to: 'in_planning', by: ['planner', 'admin'] },
      { from: ['in_planning'], to: 'approved', by: ['dentist'], needs: ['plan_approved'] },
      // Two gates, not one. Decided 05-12-2026, from the meeting of the day
      // before: the dentist's seal says the treatment is sound, and the
      // channel partner's release says it is paid for. They are different
      // people answering different questions, and neither answer stands in
      // for the other — a dentist cannot commit the partner's money, and a
      // partner cannot approve a treatment plan.
      //
      // `released` is a stage on the board, not the fact underneath it. Asked
      // for by Namrata Dholabhai on 04-12-2026 and decided on 05-12: a case
      // waiting on the partner's go-ahead has to be visible as such, because
      // the people chasing it read a board and not a ledger.
      //
      // What actually happened is still the rows in R13 naming the arch and
      // the sets, because a partner releases twenty sets of a forty-set plan
      // and the rest two months later, and a state can only be entered once.
      // So the state is entered on the first release, and `partner_released`
      // reads the rows on both moves below: the label catches up to the fact
      // and can never get ahead of it.
      { from: ['approved'], to: 'released', by: ['partner', 'admin'], needs: ['plan_approved', 'partner_released'] },
      { from: ['released'], to: 'in_production', by: ['production_head', 'factory_head'], needs: ['plan_approved', 'partner_released'] },
      { from: ['in_production'], to: 'dispatched', by: ['dispatch', 'factory_head'], needs: ['quality_passed'] },
      // Delivered is the courier's word; in_treatment is the clinic's. They
      // were one state until 05-12-2026, which meant a box sitting in a
      // clinic's reception for a week looked exactly like a patient wearing
      // the trays — and the two are chased by different people.
      { from: ['dispatched'], to: 'delivered', by: ['logistics', 'dispatch', 'partner'], needs: ['proof_present'] },
      { from: ['delivered'], to: 'in_treatment', by: ['dentist', 'partner'] },
      { from: ['in_treatment'], to: 'closed', by: ['dentist', 'admin'] },
      { from: ['created', 'records_complete', 'in_planning'], to: 'cancelled', by: ['admin', 'dentist'], needs: ['reason_given'] },
    ],
  },

  plan: {
    start: 'draft',
    //
    // `second_review` was removed on 05-12-2026 — Namrata Dholabhai: nobody
    // gives a second review on a plan, the planning team's own orthodontists
    // produce it and no one else looks before the treating dentist does. A
    // state nothing ever enters is a state people learn to click past.
    //
    // `with_lead` brings the review back on 07-12-2026, and it is not the
    // same thing. Gaurav, laying out the nineteen steps he wants walked,
    // asked for a planning-lead approval before the dentist sees a plan —
    // and, asked whether that should replace the direct route or sit beside
    // it, chose **optional**. That is the difference that answers Namrata:
    // the old state was compulsory, so a queue existed whether or not
    // anybody worked it. This one is entered only when a planner decides
    // this particular plan wants another pair of eyes — a first case from a
    // new dentist, a difficult rotation, a junior planner's first weeks.
    // A queue that is empty because nobody needed it today is honest; a
    // queue that is empty because the step is ceremonial is the one that
    // teaches people to click past.
    //
    // Both roads out of `draft` are therefore kept, and the planner picks.
    //
    // `not_chosen` is the other half of the same conversation. Gaurav wants
    // several plans alive at once for one patient, with the dentist picking
    // the best — so a plan can now lose rather than be replaced. It is
    // distinct from `superseded`, which is what happens to a plan that was
    // already **approved** and is then set aside. A plan that was never
    // chosen was never sealed, and the two must not be told apart only by
    // reading a date.
    states: ['draft', 'with_lead', 'waiting_approval', 'approved', 'superseded', 'not_chosen'],
    moves: [
      // Straight to the dentist — the ordinary road, unchanged.
      { from: ['draft'], to: 'waiting_approval', by: ['planner'], needs: ['setup_present', 'counts_present'] },

      // Or via the lead, when the planner wants it looked at first. The same
      // two guards: a lead should not be sent a plan with no setup on it
      // either.
      { from: ['draft'], to: 'with_lead', by: ['planner'], needs: ['setup_present', 'counts_present'] },

      // The lead passes it to the dentist, or sends it back saying why. The
      // planner is deliberately absent from both: a planner who could pull
      // a plan back out of the lead's queue, or wave it past, would be
      // deciding by other means — the same reasoning that keeps the planner
      // out of the dentist's two moves below.
      { from: ['with_lead'], to: 'waiting_approval', by: ['planning_lead', 'admin', 'super_admin'] },
      {
        from: ['with_lead'],
        to: 'draft',
        by: ['planning_lead', 'admin', 'super_admin'],
        needs: ['reason_given'],
      },

      // The treating dentist decides. Sending a plan back for rework is part
      // of deciding, so it is theirs too — a planner who could pull back a
      // plan the dentist is reading would be deciding by other means.
      { from: ['waiting_approval'], to: 'approved', by: ['dentist'], needs: ['sealed_approval'] },
      { from: ['waiting_approval'], to: 'draft', by: ['dentist'], needs: ['reason_given'] },
      { from: ['approved'], to: 'superseded', by: ['dentist'], needs: ['reason_given'] },

      // Losing an option. Made by the route when the dentist approves a
      // sibling, never pressed by hand — but it is a move like any other, so
      // it is written here where every other move is, and the dentist is
      // named because it is their choice that causes it.
      {
        from: ['waiting_approval', 'with_lead', 'draft'],
        to: 'not_chosen',
        by: ['dentist', 'admin', 'super_admin'],
        needs: ['reason_given'],
      },
    ],
  },

  print_order: {
    start: 'raised',
    states: ['raised', 'scheduled', 'printing', 'quality', 'ready_to_pack', 'packed', 'cancelled'],
    moves: [
      { from: ['raised'], to: 'scheduled', by: ['production_head', 'factory_head'] },
      { from: ['scheduled'], to: 'printing', by: ['production_head', 'factory_head', 'operator'], needs: ['plan_approved', 'material_available'] },
      { from: ['printing'], to: 'quality', by: ['operator', 'production_head', 'factory_head'] },
      { from: ['quality'], to: 'ready_to_pack', by: ['quality', 'factory_head'], needs: ['quality_passed'] },
      { from: ['ready_to_pack'], to: 'packed', by: ['dispatch', 'factory_head'] },
      { from: ['raised', 'scheduled'], to: 'cancelled', by: ['production_head', 'factory_head'], needs: ['reason_given', 'nothing_made'] },
    ],
  },

  // A white-label partner's brand kit: what goes on their box and their
  // tray, and the gates it passes before anything is printed.
  //
  // The gates are the packaging trade's, not ours. A prepress check with a
  // written report, then a digital proof, then a physical sample printed on
  // production material, then written sign-off. Each one catches a different
  // class of fault, and the reason they are all here is that the alternative
  // is a print run nobody can use and an argument about who pays for it.
  //
  // A kit is versioned rather than edited: a partner changes its logo, and
  // the boxes printed last month were printed from the old one. Approving a
  // new version supersedes the last.
  brand_kit: {
    start: 'draft',
    states: ['draft', 'prepress', 'proof', 'sample', 'approved', 'superseded'],
    moves: [
      { from: ['draft'], to: 'prepress', by: ['partner', 'admin', 'sales_program_head'], needs: ['brand_assets_present'] },
      // Ours to judge: the check is on our prepress, and its report is what
      // the partner is given to fix.
      { from: ['prepress'], to: 'proof', by: ['admin', 'sales_program_head'], needs: ['prepress_passed'] },
      { from: ['prepress'], to: 'draft', by: ['admin', 'sales_program_head'], needs: ['reason_given'] },
      // The partner approves what it will be judged by.
      { from: ['proof'], to: 'sample', by: ['partner', 'admin'], needs: ['brand_proof_present'] },
      { from: ['proof'], to: 'draft', by: ['partner', 'admin'], needs: ['reason_given'] },
      { from: ['sample'], to: 'approved', by: ['partner', 'admin'], needs: ['sample_approved'] },
      { from: ['sample'], to: 'draft', by: ['partner', 'admin'], needs: ['reason_given'] },
      { from: ['approved'], to: 'superseded', by: ['admin', 'sales_program_head'], needs: ['reason_given'] },
    ],
  },

  // An aligner set: one tray, for one arch, at one stage of one case.
  //
  // Added 05-12-2026. The factory made these, scanned them at every station
  // and passed or rejected them, and the portal had no record of one — a set
  // was a number range on its parents and a free-text string on two register
  // rows. So nothing could answer which order a set belonged to, or whether
  // every set in an order had been scanned.
  //
  // A rejected set that is remade comes back round to `printed` rather than
  // becoming a new row: it is the same tray number for the same patient, and
  // keeping it as one record is what makes "how often do we remake upper
  // seven" a question with an answer.
  set: {
    start: 'planned',
    states: ['planned', 'printed', 'checked', 'packed', 'rejected'],
    moves: [
      { from: ['planned'], to: 'printed', by: ['operator', 'production_head', 'factory_head'] },
      { from: ['printed'], to: 'checked', by: ['quality', 'factory_head'] },
      { from: ['printed', 'checked'], to: 'rejected', by: ['quality', 'factory_head'], needs: ['reason_given'] },
      // The remake. Same set, round again.
      { from: ['rejected'], to: 'printed', by: ['operator', 'production_head', 'factory_head'], needs: ['reason_given'] },
      { from: ['checked'], to: 'packed', by: ['dispatch', 'factory_head'] },
    ],
  },

  batch: {
    start: 'open',
    states: ['open', 'printing', 'through_stations', 'checked', 'closed', 'held'],
    moves: [
      // The Production Head is named beside the operator because in phase 1
      // there is no operator login: the head runs the floor and makes these
      // moves. The operator stays in the list so that turning the role back
      // on in phase 2 is a user record and not a change here.
      { from: ['open'], to: 'printing', by: ['operator', 'production_head', 'factory_head'], needs: ['material_available', 'machine_fit'] },
      { from: ['printing'], to: 'through_stations', by: ['operator', 'production_head', 'factory_head'] },
      { from: ['through_stations'], to: 'checked', by: ['quality', 'factory_head'] },
      { from: ['checked'], to: 'closed', by: ['quality', 'production_head', 'factory_head'] },
      { from: ['open', 'printing', 'through_stations', 'checked'], to: 'held', by: ['quality', 'production_head', 'factory_head'], needs: ['reason_given'] },
      { from: ['held'], to: 'through_stations', by: ['production_head', 'factory_head'], needs: ['reason_given'] },
    ],
  },

  material_lot: {
    start: 'received',
    states: ['received', 'in_use', 'low', 'exhausted', 'on_hold', 'scrapped'],
    moves: [
      { from: ['received'], to: 'in_use', by: ['inventory', 'factory_head'], needs: ['lot_released'] },
      { from: ['in_use'], to: 'low', by: ['inventory', 'factory_head'] },
      { from: ['in_use', 'low'], to: 'exhausted', by: ['inventory', 'factory_head'] },
      { from: ['received', 'in_use', 'low'], to: 'on_hold', by: ['quality', 'production_head', 'factory_head', 'inventory'], needs: ['reason_given'] },
      { from: ['on_hold'], to: 'in_use', by: ['quality', 'factory_head'], needs: ['reason_given'] },
      { from: ['on_hold'], to: 'scrapped', by: ['quality', 'factory_head'], needs: ['reason_given'] },
    ],
  },

  box: {
    start: 'building',
    states: ['building', 'closed', 'handed_over', 'in_transit', 'delivered', 'returned', 'lost'],
    moves: [
      { from: ['building'], to: 'closed', by: ['dispatch', 'factory_head'], needs: ['quality_passed', 'pack_photo_present'] },
      { from: ['closed'], to: 'handed_over', by: ['dispatch', 'factory_head'], needs: ['waybill_present'] },
      { from: ['handed_over'], to: 'in_transit', by: ['logistics'] },
      { from: ['in_transit'], to: 'delivered', by: ['logistics'], needs: ['proof_present'] },
      { from: ['in_transit', 'delivered'], to: 'returned', by: ['logistics'], needs: ['reason_given'] },
      // A parcel the courier cannot account for.
      //
      // Until 07-12-2026 the only endings were delivered and returned, so a
      // box that simply stopped scanning had nowhere to go: it sat in
      // transit for ever, the dentist was told it was on its way, and the
      // cost of the courier's losses could not be put in front of the
      // courier at renewal because nothing counted them.
      //
      // `dispatch` as well as `logistics`, because dispatch is who chases
      // the waybill and who raises the claim. A reason is required and it is
      // the waybill's own story: the last scan and its date.
      //
      // Transit is ours to carry under the fit-and-remake SOP, so a remake
      // follows from this state and is attributable to the loss rather than
      // to the factory — which is what keeps the factory's own failure rate
      // honest.
      {
        from: ['handed_over', 'in_transit'],
        to: 'lost',
        // `factory_head` beside `dispatch` because every move the floor can
        // make, the head can make too — a rule a test holds, and which
        // caught this list the first time it ran with dispatch alone.
        by: ['dispatch', 'factory_head', 'logistics', 'admin', 'super_admin'],
        needs: ['reason_given'],
      },
    ],
  },

  invoice: {
    start: 'raised',
    states: ['raised', 'filed', 'sent', 'part_paid', 'paid', 'overdue', 'cancelled'],
    moves: [
      { from: ['raised'], to: 'filed', by: ['accounts'], needs: ['einvoice_number'] },
      { from: ['filed'], to: 'sent', by: ['accounts'] },
      { from: ['sent', 'overdue', 'part_paid'], to: 'part_paid', by: ['accounts'] },
      { from: ['sent', 'part_paid', 'overdue'], to: 'paid', by: ['accounts'], needs: ['fully_matched'] },
      { from: ['sent', 'part_paid'], to: 'overdue', by: ['accounts'] },
      { from: ['raised', 'filed', 'sent'], to: 'cancelled', by: ['accounts', 'admin'], needs: ['reason_given', 'replacement_named'] },
    ],
  },

  payment: {
    start: 'received',
    states: ['received', 'unmatched', 'matched', 'receipted', 'refunded'],
    moves: [
      { from: ['received'], to: 'unmatched', by: ['accounts'] },
      { from: ['received', 'unmatched'], to: 'matched', by: ['accounts'] },
      { from: ['matched'], to: 'receipted', by: ['accounts'] },
      { from: ['matched'], to: 'unmatched', by: ['accounts'], needs: ['reason_given'] },
      { from: ['receipted'], to: 'refunded', by: ['accounts', 'admin'], needs: ['reason_given'] },
    ],
  },

  // A price list is drafted by Accounts and made live by Admin. The access
  // grid cannot express that on its own — both hold Full in money — so the
  // rule lives here, as data, rather than as a role name inside a route.
  /**
   * An offer runs for a period and then stops.
   *
   * Drafting is open to the sales area; making one live is the Sales Program
   * Head's alone, because a live offer discounts every sale it covers and
   * that is a commercial decision with one owner. Ending one early is hers
   * too. An offer that has run its course needs nobody: the dates do it, and
   * `ended` is for stopping one before its end date.
   */
  /**
   * A key that brings leads in from outside.
   *
   * Two states, because the only thing that ever happens to a key is that
   * it stops being trusted. Revoking one does not touch the leads it has
   * already brought in: they came from a source that was live at the time,
   * and rewriting that would be rewriting where a partner came from.
   */
  /**
   * A discount deeper than the programme head may give on her own word.
   *
   * Gaurav's case, 07-12-2026: a partner orders three or four hundred
   * aligners and asks for a special rate; Namrata cannot give it alone, so
   * she asks Management, and Management says go ahead. Three states, because
   * that is the whole of it — asked, answered one way or the other.
   *
   * Management answers it, not Admin: this is a commercial concession, and
   * Admin's business is who may use the portal. They hold Read on sales
   * rather than Write, which is exactly what `authorizeMove` is for — the
   * people who move a record along rarely own its book.
   *
   * A decline needs a reason. An approval does not: "go ahead" is a complete
   * answer, and demanding a sentence for a yes trains people to type "ok".
   *
   * There is no `spent` state, though an approval can only be used once.
   * Accounts raises the invoice and holds nothing at all in sales, so they
   * could not make that move — the structural test said so the moment it was
   * written, and it was right. Using an approval is not a decision anybody
   * takes: it is a consequence of a sale, so the sale writes the invoice's
   * reference onto the record and the rule looks for an approval that has
   * none.
   */
  discount_request: {
    start: 'asked',
    states: ['asked', 'approved', 'declined'],
    moves: [
      { from: ['asked'], to: 'approved', by: ['management', 'super_admin'] },
      { from: ['asked'], to: 'declined', by: ['management', 'super_admin'], needs: ['reason_given'] },
    ],
  },

  /**
   * Planning asking the treating dentist for a record it has not got.
   *
   * Gaurav, 07-12-2026: "if the orthodontist or the planning team needs any
   * records like any missing OPGs or any cephalograms, they can enter it and
   * it will be then shown on the treating dentist screen."
   *
   * What it replaces is a phone call, and the reason it is a record rather
   * than a message is that a phone call leaves the case looking idle. A
   * planner waiting on a ceph and a planner who has not started look
   * identical from every other seat in the business, so the case gets chased
   * for a delay that is nobody's fault and the dentist hears about it second
   * hand.
   *
   * The dentist closes it, not the planner. They are the one who knows they
   * have uploaded the thing, and making them wait for planning to tick a box
   * puts a second delay inside the fix for the first. Planning can withdraw
   * a request it no longer needs — the usual case being that the record was
   * there all along, under a name nobody looked under.
   */
  /**
   * Set generation: the planner turning an approved plan into printable
   * stage files, and handing them to the floor.
   *
   * Gaurav, 07-12-2026: "once the plan is approved by the treating dentist
   * the notification will be received by the planner that the plan is
   * approved. Once the approved plan, then it will be sent for set
   * generation. In set generation, they will be preparing the sets as per
   * the plan... we will upload that as a folder or a zip file... then send
   * for printing, and the production team will get the notification that
   * particular case has sent for the printing. And after receiving file
   * from the production, they should mention that they have received the
   * file."
   *
   * Three states because there are three facts, and the middle one is the
   * one the portal could not previously hold: the files have been sent and
   * the floor has not said they have them. That gap is where a case goes
   * quiet — the planner believes it is with production, production has not
   * looked, and nobody is wrong. `received` is the floor saying so in their
   * own words, which is why it is their move and not a timer.
   *
   * It is deliberately not the print order. A print order is scheduling and
   * material on the floor; this is a file handover, and it happens before
   * the partner has released anything. Folding the two together would make
   * the handover wait on the money.
   */
  set_generation: {
    start: 'generating',
    states: ['generating', 'sent_for_printing', 'received', 'cancelled'],
    moves: [
      {
        from: ['generating'],
        to: 'sent_for_printing',
        by: ['planner', 'planning_lead', 'admin', 'super_admin'],
        needs: ['set_files_present'],
      },
      {
        from: ['sent_for_printing'],
        to: 'received',
        // Not the operator. An operator has no read on cases at all — by
        // design, because a station sees the tray and not the patient — so
        // they could never have made this move, and the test that holds
        // every `by` list against the grid said so the first time it ran.
        // Receiving a file handover is a supervisor's act anyway, and in
        // phase 1 the operator login is not even issued.
        by: ['production_head', 'factory_head', 'admin', 'super_admin'],
      },
      {
        from: ['generating', 'sent_for_printing'],
        to: 'cancelled',
        by: ['planner', 'planning_lead', 'admin', 'super_admin'],
        needs: ['reason_given'],
      },
    ],
  },

  record_request: {
    start: 'open',
    states: ['open', 'provided', 'withdrawn'],
    moves: [
      { from: ['open'], to: 'provided', by: ['dentist', 'partner', 'super_admin', 'admin'] },
      {
        from: ['open'],
        to: 'withdrawn',
        by: ['planner', 'planning_lead', 'super_admin', 'admin'],
        needs: ['reason_given'],
      },
    ],
  },

  /**
   * A question the planner asks the treating dentist, mid-plan.
   *
   * Added 08-12-2026. Gaurav, on whether the planner has any way to raise a
   * point about IPR with the dentist: today the planner can ask for missing
   * records, and the dentist can approve a whole plan or send it back. There
   * was nothing in between.
   *
   * So a small doubt — "is IPR on the lower anteriors acceptable here?" —
   * had two bad answers. Guess, and find out at the approval. Or build the
   * whole plan and have it sent back, which costs a round of work and a week.
   *
   * It is deliberately not a record request. That asks for a file from a
   * closed list, because the point of the list is that a dentist can read it
   * at a glance and send a nurse. This asks a question and takes a sentence
   * back, and neither end of it can be a list.
   *
   * The case does not move while they talk. It is still in planning and
   * still the planner's turn — the question is part of planning, not a
   * suspension of it — which is why there is no state here that stops the
   * clock on the case.
   *
   * `answered`, not `closed`: what matters a year later in a remake dispute
   * is that the dentist was asked and what they said, and a word that only
   * means the conversation stopped would not carry that.
   */
  clinical_query: {
    start: 'open',
    states: ['open', 'answered', 'withdrawn'],
    moves: [
      { from: ['open'], to: 'answered', by: ['dentist', 'super_admin', 'admin'], needs: ['answer_given'] },
      {
        from: ['open'],
        to: 'withdrawn',
        by: ['planner', 'planning_lead', 'super_admin', 'admin'],
        needs: ['reason_given'],
      },
    ],
  },

  lead_source: {
    start: 'live',
    states: ['live', 'revoked'],
    moves: [
      { from: ['live'], to: 'revoked', by: ['marketing', 'admin'], needs: ['reason_given'] },
    ],
  },

  // An offer: Marketing writes it, Management lets it out.
  //
  // It went draft → live in one move until 07-12-2026, when Gaurav said:
  // "marketing is putting any kind of offer, na, that offer has to be
  // approved as well by management." He is right, and the reason is the size
  // of the thing: an offer is a discount given to everybody at once, with no
  // ceiling on it, while Namrata asking 8% off one order needs Management's
  // word. The small concession was guarded and the large one was not.
  //
  // So `submitted` sits between them, and it is the same shape as the
  // discount request beside it — Management holds **read** on sales and makes
  // the move through `authorizeMove`, because Management reads everything in
  // this portal and presses nothing. A decline sends it back to draft with a
  // reason, so Marketing can fix it rather than start again.
  offer: {
    start: 'draft',
    states: ['draft', 'submitted', 'live', 'ended'],
    moves: [
      // Marketing finishes it and sends it up. Soundness is checked here, at
      // the moment it leaves their hands, rather than only at the end: an
      // offer that cannot go live should not reach Management's queue.
      { from: ['draft'], to: 'submitted', by: ['marketing'], needs: ['offer_is_sound'] },
      // Management's word. Running one is Marketing's work, from 07-12-2026:
      // "Marketing has its own login." It was the program head's for a day,
      // because there was no Marketing login to give it to.
      { from: ['submitted'], to: 'live', by: ['management', 'super_admin'], needs: ['offer_is_sound'] },
      // Sent back, with the reason Marketing needs in order to fix it.
      { from: ['submitted'], to: 'draft', by: ['management', 'super_admin'], needs: ['reason_given'] },
      // Stopping one early is Marketing's too — and the program head's, who
      // owns the commercial side and should not have to find somebody to
      // turn a running discount off. Everything else about an offer stays
      // with the people who made it.
      { from: ['live'], to: 'ended', by: ['marketing', 'sales_program_head'], needs: ['reason_given'] },
      { from: ['draft', 'submitted'], to: 'ended', by: ['marketing', 'sales_program_head', 'sales_head'], needs: ['reason_given'] },
    ],
  },

  // Three records that carried states with nothing governing them.
  //
  // Found by the fifty-case run on 07-12-2026 (W2). Each had a state enum
  // written out by hand in the model and no lifecycle here at all — so for
  // these three there was no table saying who may move what to where, and
  // the answer was whatever a route happened to allow. A purchase order
  // could be approved by whoever could reach the route.
  //
  // They are out of phase in phase 1, which is why nobody noticed. A record
  // that is switched off and ungoverned becomes a record that is switched on
  // and ungoverned, and by then it has rows in it.

  machine: {
    start: 'idle',
    states: ['idle', 'running', 'service', 'retired'],
    moves: [
      { from: ['idle'], to: 'running', by: ['operator', 'production_head', 'factory_head'] },
      { from: ['running'], to: 'idle', by: ['operator', 'production_head', 'factory_head'] },
      // Taking a machine out of the line stops work, so it needs a sentence.
      { from: ['idle', 'running'], to: 'service', by: ['production_head', 'factory_head'], needs: ['reason_given'] },
      { from: ['service'], to: 'idle', by: ['production_head', 'factory_head'], needs: ['reason_given'] },
      // Retiring one is the head's alone, and there is no way back: a
      // retired machine's batches must stay readable under its own name.
      { from: ['idle', 'service'], to: 'retired', by: ['factory_head'], needs: ['reason_given'] },
    ],
  },

  purchase_order: {
    start: 'draft',
    states: ['draft', 'approved', 'placed', 'part_received', 'received', 'cancelled'],
    moves: [
      // Purchase raise it; it is money leaving, so somebody else approves.
      { from: ['draft'], to: 'approved', by: ['management', 'factory_head', 'super_admin'] },
      { from: ['approved'], to: 'placed', by: ['purchase', 'factory_head'] },
      { from: ['placed'], to: 'part_received', by: ['inventory', 'factory_head'] },
      { from: ['placed', 'part_received'], to: 'received', by: ['inventory', 'factory_head'] },
      { from: ['draft', 'approved', 'placed'], to: 'cancelled', by: ['purchase', 'factory_head', 'management'], needs: ['reason_given'] },
    ],
  },

  controlled_document: {
    start: 'draft',
    states: ['draft', 'approved', 'live', 'superseded', 'withdrawn'],
    moves: [
      { from: ['draft'], to: 'approved', by: ['quality', 'factory_head', 'management'] },
      { from: ['approved'], to: 'live', by: ['quality', 'factory_head'] },
      // A live document is never edited; a new version supersedes it, so the
      // copy somebody worked to last month is still readable.
      { from: ['live'], to: 'superseded', by: ['quality', 'factory_head'], needs: ['reason_given'] },
      { from: ['draft', 'approved', 'live'], to: 'withdrawn', by: ['quality', 'factory_head', 'management'], needs: ['reason_given'] },
    ],
  },

  // A price list: Accounts write it, Management let it out.
  //
  // Same change as the offer above, same day, same reason. Gaurav: "that has
  // to be there." A price list is every rate every partner is charged, so one
  // person moving it to live on their own was the largest unguarded act in
  // the portal — and until today that person was Admin, who does not set
  // prices and should not be the one deciding a rate is right.
  //
  // A live list is never edited: a new one is drafted and supersedes it, so
  // an invoice raised last month still reconciles against the list it was
  // raised from. That is what `superseded` is for.
  price_list: {
    start: 'draft',
    states: ['draft', 'submitted', 'live', 'superseded'],
    moves: [
      // Accounts propose. Admin is named beside them because in phase 1 there
      // is no Accounts login, exactly as the Production Head stands in for
      // the operator on the floor; the name leaves when the login arrives.
      { from: ['draft'], to: 'submitted', by: ['accounts', 'admin'], needs: ['has_rates'] },
      { from: ['submitted'], to: 'live', by: ['management', 'super_admin'], needs: ['has_rates'] },
      { from: ['submitted'], to: 'draft', by: ['management', 'super_admin'], needs: ['reason_given'] },
      // Retiring a live list is not a price decision — the new list replacing
      // it has already been past Management — so it stays with the people who
      // keep the lists.
      { from: ['live'], to: 'superseded', by: ['accounts', 'admin'], needs: ['reason_given'] },
    ],
  },

  ticket: {
    start: 'open',
    states: ['open', 'acknowledged', 'with_owner', 'resolved', 'closed', 'reopened'],
    moves: [
      { from: ['open', 'reopened'], to: 'acknowledged', by: ['support'] },
      { from: ['acknowledged'], to: 'with_owner', by: ['support'] },
      { from: ['acknowledged', 'with_owner'], to: 'resolved', by: ['support'] },
      { from: ['resolved'], to: 'closed', by: ['support'] },
      { from: ['closed'], to: 'reopened', by: ['support', 'partner'], needs: ['within_reopen_window'] },
    ],
  },

  nonconformance: {
    start: 'open',
    states: ['open', 'contained', 'cause_found', 'action_set', 'checked', 'closed'],
    moves: [
      { from: ['open'], to: 'contained', by: ['quality', 'production_head', 'factory_head'] },
      { from: ['contained'], to: 'cause_found', by: ['quality', 'production_head', 'factory_head'] },
      { from: ['cause_found'], to: 'action_set', by: ['production_head', 'factory_head'] },
      { from: ['action_set'], to: 'checked', by: ['quality', 'factory_head'] },
      { from: ['checked'], to: 'closed', by: ['quality', 'factory_head'], needs: ['evidence_present'] },
    ],
  },

  user: {
    start: 'invited',
    states: ['invited', 'active', 'disabled'],
    moves: [
      { from: ['invited'], to: 'active', by: ['*'] },
      // An invitation can be withdrawn before it is used. Without this, a
      // login sent to the wrong address carries a live temporary password
      // that nobody can turn off until the wrong person signs in with it.
      { from: ['invited'], to: 'disabled', by: ['admin', 'super_admin'], needs: ['level_below'] },
      { from: ['active'], to: 'disabled', by: ['admin', 'super_admin'], needs: ['level_below'] },
      { from: ['disabled'], to: 'active', by: ['admin', 'super_admin'], needs: ['level_below'] },
    ],
  },

  // The retention lifecycle, and it governs every uploaded file and not only
  // a scan: a photograph of a patient's mouth is the same kind of thing as
  // their STL under the DPDP Act, and giving each kind its own lifecycle
  // would be four chances to forget one.
  //
  // A file is deleted by the sweep, not by a person pressing a button on a
  // record somebody else is relying on. `held` is the exception: a file
  // somebody has asked us to keep — a complaint, a dispute, a regulator —
  // stops moving until that is lifted.
  scan_file: {
    start: 'uploaded',
    // 'expired', not 'deleted': the record stays — what was uploaded, by
    // whom and when is part of the case history — and only the bytes go.
    // Nothing in this portal is deleted, and a state called deleted on a row
    // that survives is a lie that a schema test rightly refuses.
    // 'withdrawn' is not 'expired' and the difference is the whole point.
    // Expired means the retention run took the bytes at 180 days. Withdrawn
    // means a person uploaded the wrong thing and said so. A year later
    // those are two different facts about the same case, and collapsing
    // them would lose the one somebody actually asks about.
    //
    // Added 07-12-2026 on Gaurav's instruction: "an upload which already did
    // but never committed, or if that has to be changed before any other
    // party is getting on that — that is doable if that is not causing any
    // harm." It is the commonest harmless mistake in the portal and there
    // was no way back from it.
    states: ['uploaded', 'archived', 'flagged', 'held', 'expired', 'withdrawn'],
    moves: [
      { from: ['uploaded'], to: 'archived', by: ['*'] },
      // Only from `uploaded`. Once a file has been archived, flagged or held
      // it is somebody else's business, and once it is held it is evidence.
      { from: ['uploaded'], to: 'withdrawn', by: ['*'], needs: ['reason_given'] },
      { from: ['archived'], to: 'flagged', by: ['*'] },
      { from: ['flagged'], to: 'held', by: ['admin'], needs: ['reason_given'] },
      { from: ['uploaded', 'archived'], to: 'held', by: ['admin'], needs: ['reason_given'] },
      { from: ['held'], to: 'archived', by: ['admin'], needs: ['reason_given'] },
      { from: ['flagged'], to: 'expired', by: ['*'] },
    ],
  },
};

// ---------------------------------------------------------------------------
// 5a. Files
// ---------------------------------------------------------------------------
// Six places in the portal said "file" and stored a string. These are the
// kinds, what may be uploaded as each, and how big one may be.
//
// The caps are not arbitrary and they are not advice: the whole portal runs
// on a 512 MB Atlas tier as of 03-12-2026, shared with every record in it,
// and a database that fills up stops being able to write the audit trail.
// So a cap refused here is cheaper than a cluster that is full.
//
// `mime` is the list a browser is allowed to send. It is checked against the
// bytes' own signature as well, because a content type in a request header
// is a claim by whoever is uploading.

// ---------------------------------------------------------------------------
// States of India, and what a parcel is packed in
// ---------------------------------------------------------------------------
// Added 06-12-2026, scoping Shiprocket. Both are here rather than in a route
// for the same reason everything else is: a list that lives in two places
// becomes two different lists.

/**
 * The 28 states and 8 union territories, as a courier expects to see them.
 *
 * A dentist's clinic is where the aligners go — Gaurav's decision of
 * 06-12-2026, that the treating dentist receives the parcel and not the
 * channel partner. A parcel needs a state, and a state derived from a pin
 * code is a guess about a real door. So it is a field, and this is the list
 * it is chosen from.
 *
 * Spelt as the Post Office and the couriers spell them. Not a place for
 * "Orissa" or "Pondicherry": a courier's system matches on these strings.
 */
export const STATES = [
  'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh',
  'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jharkhand', 'Karnataka',
  'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya',
  'Mizoram', 'Nagaland', 'Odisha', 'Punjab', 'Rajasthan', 'Sikkim',
  'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand',
  'West Bengal',
  'Andaman and Nicobar Islands', 'Chandigarh',
  'Dadra and Nagar Haveli and Daman and Diu', 'Delhi', 'Jammu and Kashmir',
  'Ladakh', 'Lakshadweep', 'Puducherry',
];

/**
 * What a case is packed in, and how big that is.
 *
 * `packaging_type` was a free-text string, and the sample data already held
 * two spellings of the same thing — 'carton' in one place and 'standard' in
 * another. Nobody noticed, because nothing compared them.
 *
 * The dimensions matter now: a courier refuses a booking without length,
 * breadth and height, and the freight is priced on them. So they are a
 * property of the box type rather than something typed per parcel — the
 * floor picks a box and the numbers follow.
 *
 * **The numbers are not set.** They are the real outside measurements of
 * the real boxes, and a guess here is a wrong freight charge on every
 * parcel for ever. Manthan measures them; until he does, the portal says
 * which box is missing its size rather than inventing one.
 */
export const PACKAGING = {
  pouch:    { name: 'Pouch',        note: 'A few trays, for a phased supply.',  cm: null },
  standard: { name: 'Standard box', note: 'A full set.',                        cm: null },
  kit:      { name: 'Starter kit',  note: 'A full set with the starter kit.',   cm: null },
};

export const PACKAGING_TYPES = Object.keys(PACKAGING);

/**
 * The two kinds of channel partner, and nothing in between.
 *
 * Settled with Gaurav on 06-12-2026. The enum used to read
 * `distributor | channel_partner | oem`, which offered three choices for two
 * things: "channel partner" is the umbrella both of the others sit under, so
 * anybody picking it had said nothing at all.
 *
 * A **distributor** sells our aligners under our brand. An **OEM** sells
 * them under theirs — which is what white label means here, and why it is
 * read off this field rather than stored a second time beside it.
 */
/**
 * The ways one channel partner can trade with us.
 *
 * Gaurav, 06-12-2026, correcting what was built: these are not two kinds of
 * partner, they are two ways of trading, and **one account can hold both**.
 * The same firm can be our distributor, selling AVMSmiles-branded aligners,
 * and an OEM selling the same aligners under their own name.
 *
 * - **distributor** — our brand on the aligners and the box.
 * - **oem** — their brand, in one of the three box ways in `BOX_LEVELS`.
 *
 * At most one of each per account, and an OEM engagement carries exactly one
 * box way — his words: "one option per partner, not more than one". So an
 * account holds one engagement or two, never three, and never two of a kind.
 *
 * `PARTNER_TYPES` was the old single field and is gone. A partner has no
 * type now; it has engagements, and asking which one a thing belongs to is a
 * question about the chair it came from — see `engagementOfDentist`.
 */
export const ENGAGEMENT_KINDS = ['distributor', 'oem'];

/**
 * How much of an OEM's own brand goes on the box.
 *
 * Gaurav's three ways, 06-12-2026, and the amount of process behind each is
 * very different — which is the whole reason this is a field and not a
 * boolean:
 *
 * - **plain** — a plain white box. No brand kit at all, nothing to approve,
 *   nothing to print. The partner puts their own sticker on it if they want
 *   one.
 * - **printed** — the same white box with the partner's details printed on
 *   it. Needs the brand name, the text lines and a support contact; needs no
 *   logo, no dieline, no artwork and no printed sample, because there is no
 *   artwork to get wrong.
 * - **custom** — their own box: logo, colours, their template. The full
 *   chain from the packaging trade — dieline, artwork, prepress check,
 *   digital proof, physical sample, written sign-off — because this is the
 *   one where a mistake is a reprint.
 *
 * A distributor has no level: our brand goes on their box.
 */
export const BOX_LEVELS = ['plain', 'printed', 'custom'];

/**
 * Branding is a property of the standard box alone.
 *
 * Gaurav's decision of 06-12-2026. A pouch goes out for a phased supply and
 * a starter kit is its own thing; neither is printed for anybody, whatever
 * the partner's level says. So an OEM on `custom` ordering a pouch gets a
 * plain pouch, and production must not sit waiting for artwork that was
 * never going to exist.
 */
export const BRANDABLE_PACKAGING = ['standard'];

/**
 * What an OEM pays over a distributor, per box way.
 *
 * Gaurav, 06-12-2026: "OEM prices have to be a little bit on a higher side",
 * then the three ways — "10% will be higher charges for white box and 15%
 * higher charges for ordinary text black and white white box. And for
 * customization, the charges of the ordinary box will apply plus branding —
 * 100 rupees extra and 5000 rupees for template."
 *
 * So, against ₹700 an aligner for a distributor:
 *
 *   plain    +10%  →  ₹770
 *   printed  +15%  →  ₹805
 *   custom   +15%  →  ₹805, and the ₹5,000 template fee and ₹100 a box on
 *                     top — those are BRANDING_CHARGES and stay separate.
 *                     "So custom branding is different issue."
 *
 * These percentages are how the figures were **derived**, written down so
 * that the day he changes the base rate anybody can see where ₹770 came
 * from. They are not applied at sale time: an OEM box way has its own price
 * list and the invoice names the list it priced from, which is what lets a
 * December invoice still be explained in March. A premium computed at the
 * till would be arithmetic nobody can point at afterwards.
 */
export const OEM_PREMIUM = { plain: 0.10, printed: 0.15, custom: 0.15 };

/**
 * The price list a sale should look for.
 *
 * A distributor's list names no box way, because our box carries our brand
 * and there is nothing to choose. An OEM's does, because the three ways are
 * three different prices.
 */
export function priceListKeyFor({ customer_type: kind, supply_type: supply, box_level: box }) {
  const key = { customer_type: kind, supply_type: supply };
  // Named only for an OEM. A distributor list carries no box way, so asking
  // for `box_level: null` would be asking for a field to be *present and
  // null* — which every list written before 06-12-2026 does not have, so the
  // till would find none of them and refuse every sale. The same shape as the
  // `channel_partner` fault earlier the same day: a query that stopped
  // matching rows nobody had changed.
  if (kind === 'oem') key.box_level = box ?? null;
  return key;
}

/**
 * What a partner pays us for carrying their brand.
 *
 * Gaurav's decision of 06-12-2026: "They have one fixed price they have to
 * opt for — this for template work — and there will be a per box extra
 * charge, aligner box, that they have to pay." ₹5,000 and ₹100.
 *
 * Both sit on `custom` and nowhere else, which is his wording too: of the
 * three ways, it was the third — "customised branding, and for that we'll be
 * charging him some additional amount". A plain box carries nothing, and a
 * printed one is our own white box with their words on it, which he has not
 * put a price on. Neither is given one here: an invented charge is money we
 * would be taking from somebody.
 *
 * Why a setup fee and a per-box charge and not one or the other: the two
 * costs are different in kind. Drawing a die-line, proofing it and running a
 * sample is work done once however many boxes follow. The print run is a
 * cost per box. One number for both would overcharge the small partner and
 * undercharge the large one.
 *
 * The setup fee is charged once per account, at the moment the template work
 * is accepted — the brand kit's approval. A later version of the same kit is
 * not a second fee: he said one fixed price, and so it is one.
 *
 * The per-box charge is billed at hand-over, because that is the first
 * moment a box certainly exists and certainly went. Billing it on the
 * aligner block cannot work: a block is a count of aligners, and how many
 * boxes those aligners will be sent in is not known on the day they are
 * bought.
 */
/**
 * What we sell a channel partner, besides the aligner itself.
 *
 * Scoped 06-12-2026, when Gaurav asked what a partner would be paying for
 * and the honest answer was "aligners, and nothing else the portal knows
 * about". A partner buys more than trays — the plan behind them, the
 * refinements when teeth move differently, the retainer at the end, the
 * freight, a scanner — and none of it could be put on an invoice, because
 * the only product the portal had a name for was `aligner`.
 *
 * So this is the list of names. It is deliberately a list in the spine and
 * not free text on a price list: the rate box asked for a product by typing
 * until today, which means `retainer` and `Retainer` and `retianer` were
 * three different products and two of them could never be sold. The same
 * shape as the `customer_type` fault found an hour earlier, waiting to
 * happen again.
 *
 * `unit` is what one of the thing is, in the partner's words, so an invoice
 * line reads as something a person would say out loud.
 */
export const PRODUCTS = {
  aligner:            { unit: 'per aligner (one arch)', of: 'aligners' },
  treatment_plan:     { unit: 'per case',               of: 'planning' },
  plan_revision:      { unit: 'per revision',           of: 'planning' },
  refinement:         { unit: 'per aligner',            of: 'aligners' },
  replacement_tray:   { unit: 'per tray',               of: 'aligners' },
  retainer:           { unit: 'per arch',               of: 'aligners' },
  express_production: { unit: 'per case',               of: 'service' },
  freight:            { unit: 'per consignment',        of: 'service' },
  starter_kit:        { unit: 'per kit',                of: 'goods' },
  scanner:            { unit: 'per scanner',            of: 'goods' },
  training:           { unit: 'per session',            of: 'service' },
};

export const PRODUCT_KEYS = Object.keys(PRODUCTS);

/**
 * A rate nobody has decided yet.
 *
 * Gaurav's instruction on 06-12-2026, having just been shown what an
 * undecided number does when it is left looking plausible: put the new
 * services in at one rupee until he prices them.
 *
 * One rupee is the right placeholder precisely because it is absurd. The
 * fault found an hour earlier was ₹18,500 for one aligner — a number that
 * looked like a price, sat in the sample data, was seeded onto the live
 * database, and would have billed a partner ₹18.5 lakh for a block of a
 * hundred. Nobody questioned it because it looked decided.
 *
 * Nothing costs one rupee. So every screen that shows a rate marks this one
 * as not yet priced, and nobody can mistake it for a decision.
 */
export const UNPRICED_PAISE = 100;

export const BRANDING_CHARGES = {
  plain:   { setup_paise: 0,      per_box_paise: 0 },
  printed: { setup_paise: 0,      per_box_paise: 0 },
  custom:  { setup_paise: 500000, per_box_paise: 10000 },
};

/** The two things a branding charge can be, as they are named on a bill. */
export const BRANDING_PRODUCTS = {
  setup: 'brand_setup',
  per_box: 'brand_box',
};

/** The box types nobody has measured yet. Empty when Manthan has been round. */
export const UNMEASURED = PACKAGING_TYPES.filter((k) => !PACKAGING[k].cm);

/**
 * The HSN and SAC code for every product, and the GST rate that goes with it.
 *
 * Written in on 07-12-2026 at Gaurav's instruction — "write those proper
 * e-invoicing items in the portal, then we'll show to the CA, get it
 * confirmed, and then only we'll go live" — and every row is therefore marked
 * `ca: false`. **Not one of these numbers is confirmed.** They are my reading
 * of the schedules, I am not a tax adviser, and a GST rate applied wrongly
 * does not fail loudly: it mis-bills every invoice, quietly, correctly
 * formatted, for as long as nobody checks.
 *
 * Until today the portal had no codes at all and a bare `tax_rate = 18`
 * default parameter in pricing.js. Both halves of that were wrong. An invoice
 * must carry an HSN or SAC code whether or not e-invoicing is switched on;
 * and 18% is almost certainly wrong for the aligners themselves, which is the
 * line that matters most because it is nearly all of the revenue.
 *
 * The one to put in front of the CA first: **aligners**. Orthodontic and
 * dental appliances sit under heading 9021, and 9021 is a concessional
 * heading — the rate there is well below 18%. If that is right, the portal
 * has been quoting aligners with roughly thirteen points of tax too much. I
 * have written 5% below because that is my reading, and marked it unconfirmed
 * like the rest; it is the single number on this list worth an hour of the
 * CA's time.
 *
 * `rate` is the whole-number GST percentage. `kind` is 'hsn' for goods and
 * 'sac' for services, because an invoice line names one or the other and not
 * both. `ca` turns true only when a human who is a tax adviser has said so,
 * one row at a time.
 */
export const TAX_CODES = {
  // Goods.
  aligner:            { kind: 'hsn', code: '9021', rate: 5,  proposed_rate: 5,  ca: false, note: 'orthodontic appliance under 9021, a concessional heading' },
  refinement:         { kind: 'hsn', code: '9021', rate: 5,  proposed_rate: 5,  ca: false, note: 'more aligners, same heading as the aligner' },
  replacement_tray:   { kind: 'hsn', code: '9021', rate: 5,  proposed_rate: 5,  ca: false, note: 'one aligner, same heading' },
  retainer:           { kind: 'hsn', code: '9021', rate: 5,  proposed_rate: 5,  ca: false, note: 'an appliance, same heading' },
  starter_kit:        { kind: 'hsn', code: '9021', rate: 5,  proposed_rate: 5,  ca: false, note: 'if the kit is mostly appliances; a mixed kit may need splitting' },
  scanner:            { kind: 'hsn', code: '9018', rate: 18, proposed_rate: 18, ca: false, note: 'dental instrument — a different heading from the aligner' },
  // Services.
  treatment_plan:     { kind: 'sac', code: '998313', rate: 18, proposed_rate: 18, ca: false, note: 'planning — a service even though it produces a clinical document' },
  plan_revision:      { kind: 'sac', code: '998313', rate: 18, proposed_rate: 18, ca: false, note: 'same service as the plan' },
  express_production: { kind: 'sac', code: '998898', rate: 18, proposed_rate: 18, ca: false, note: 'a charge for speed, not for goods' },
  training:           { kind: 'sac', code: '999293', rate: 18, proposed_rate: 18, ca: false, note: "training of the partner's people" },
  freight:            { kind: 'sac', code: '996511', rate: 18, proposed_rate: 18, ca: false, note: 'goods transport; the rate can follow the principal supply where it is bundled' },
};

/**
 * The rows where my reading differs from what the portal bills today.
 *
 * Empty since 07-12-2026, when Gaurav said: "GST you apply as per your
 * understanding, we will correct them later." So the aligner and its
 * relatives now bill at 5% rather than 18%, which is my reading of heading
 * 9021 and **not advice** — I am not a tax adviser. `ca: false` still stands
 * on every row, and `TAX_UNCONFIRMED` being empty is still the condition for
 * calling this settled. What has changed is which way the portal is wrong if
 * I am wrong: it now under-collects rather than over-charges, and an
 * under-collection is a figure to make up, where an over-charge is money
 * taken from a partner that has to be given back.
 *
 * This is the list to put in front of the CA, and the reason `rate` and
 * `proposed_rate` are two fields rather than one. `rate` is what the portal
 * charges right now and is unchanged by any of this — moving live arithmetic
 * onto an unconfirmed number of mine is exactly the mistake that mis-bills
 * every invoice. `proposed_rate` is what I think it should be. When the CA
 * confirms a row, its `rate` becomes its `proposed_rate` and `ca` becomes
 * true, one row at a time, and the tests that assert today's figures will
 * fail loudly and have to be updated deliberately.
 */
export const TAX_DISPUTED = Object.entries(TAX_CODES)
  .filter(([, t]) => t.rate !== t.proposed_rate)
  .map(([k]) => k);

export const DEFAULT_TAX_RATE = 18;

/** The tax rate to bill this product at. */
export const taxRateFor = (product) => TAX_CODES[product]?.rate ?? DEFAULT_TAX_RATE;

/** The HSN or SAC code an invoice line must carry. */
export const taxCodeFor = (product) => TAX_CODES[product]?.code ?? null;

/**
 * Every product whose code or rate the CA has not yet confirmed.
 *
 * Empty is the condition for going live. While it is not empty, the invoice
 * screen says so above the figures, in the same spirit as `UNPRICED_PAISE`:
 * a number that looks decided is more dangerous than a number that is
 * obviously missing.
 */
export const TAX_UNCONFIRMED = Object.keys(TAX_CODES).filter((k) => !TAX_CODES[k].ca);

/** A product the portal sells but has no tax code for at all. */
export const TAX_MISSING = Object.keys(PRODUCTS).filter((k) => !TAX_CODES[k]);

/**
 * Which products may be put on an invoice today.
 *
 * Gaurav, 07-12-2026: "the items which we are going to invoice, can we have a
 * toggle bar so that we can enable or disable them?" Yes — and the switch has
 * to be data rather than a line of code, because the whole point is to turn
 * something off on a Tuesday afternoon without waiting for a deployment.
 *
 * So: the row below is what the portal ships with, and Accounts or Admin can
 * override any of it from the products master. `sellableProducts` folds the
 * two together, and nothing else in the portal is allowed to decide this on
 * its own.
 *
 * Three things the toggle deliberately does **not** do, because each would be
 * a quiet way to lose money or rewrite history:
 *
 * - It does not touch an invoice that already exists. A line raised last week
 *   stays exactly as it was raised, with the rate and code of that day.
 * - It does not cancel work in flight. A case already released keeps the
 *   product it was released against.
 * - It cannot turn off the aligner itself. That is the business; a toggle
 *   able to switch it off is a toggle somebody switches off by accident at
 *   five o'clock, and then no partner can order anything.
 */
export const ALWAYS_SELLABLE = ['aligner'];

export const PRODUCTS_SELLABLE = {
  aligner:            true,
  treatment_plan:     true,
  plan_revision:      true,
  refinement:         true,
  replacement_tray:   true,
  retainer:           true,
  express_production: true,
  freight:            true,
  starter_kit:        true,
  // Off at the start: the scanner only ever goes out as the Christmas
  // offer's free item, and until somebody prices it as a thing we sell, an
  // enabled line with no price is a line waiting to be billed at one rupee.
  scanner:            false,
  training:           true,
};

/**
 * May this product be put on an invoice?
 *
 * `overrides` is what the products master holds — `{ scanner: true }` and so
 * on. Pass it from the row; leave it out and the shipped default answers.
 */
export const isSellable = (product, overrides = {}) => {
  if (ALWAYS_SELLABLE.includes(product)) return true;
  if (!PRODUCTS[product]) return false;
  return overrides[product] ?? PRODUCTS_SELLABLE[product] ?? false;
};

/** Everything that may be invoiced today, in the order the master lists it. */
export const sellableProducts = (overrides = {}) =>
  Object.keys(PRODUCTS).filter((k) => isSellable(k, overrides));

/** May this role flip one of those switches? */
export const mayToggleProduct = (role) => mayWriteMaster(role, 'products');

// ---------------------------------------------------------------------------
// 6b. Why a tray was remade, what a cancellation costs, and whose country
// ---------------------------------------------------------------------------
// Added 07-12-2026, while writing the fifty demo cases (docs/FIFTY-CASES.md).
// Three of those cases could not be written at all, because the portal had
// nowhere to record the answer — and in each one the missing answer is the one
// that gets argued about on a telephone call weeks later.

/**
 * Why a tray was remade, and who pays for it.
 *
 * The set lifecycle already brings a rejected tray round to `printed` again,
 * which answers *how often* we remake. It does not answer *whose fault* or
 * *who pays*, and those are the two things a remake is actually about.
 *
 * Every lab that publishes a remake policy publishes exactly this table —
 * a cause, a side, and whether the customer is charged. Keeping it as a
 * master rather than a free-text reason means the money follows the cause
 * automatically, and that "how much did our own faults cost us last quarter"
 * is a question with an answer.
 *
 * `draws_credit` is the whole point: a lab fault must not take a tray out of
 * the partner's block. A dentist's change of mind must.
 */
export const REMAKE_REASONS = {
  // Ours.
  print_defect:      { side: 'lab',     draws_credit: false },
  trim_error:        { side: 'lab',     draws_credit: false },
  wrong_stage:       { side: 'lab',     draws_credit: false },
  material_fault:    { side: 'lab',     draws_credit: false },
  failed_check:      { side: 'lab',     draws_credit: false },
  // The clinic's.
  prescription_change: { side: 'dentist', draws_credit: true },
  rescan_required:     { side: 'dentist', draws_credit: true },
  // The patient's.
  tray_lost:         { side: 'patient', draws_credit: true },
  tray_damaged:      { side: 'patient', draws_credit: true },
  // Nobody's, and not the partner's to pay for: the courier's, and it goes
  // to a claim rather than onto a bill.
  lost_in_transit:   { side: 'transit', draws_credit: false },
  damaged_in_transit:{ side: 'transit', draws_credit: false },
};

export const REMAKE_REASON_KEYS = Object.keys(REMAKE_REASONS);
export const REMAKE_SIDES = ['lab', 'dentist', 'patient', 'transit'];

/** Does this remake reason take a tray out of the partner's block? */
export const remakeDrawsCredit = (reason) =>
  REMAKE_REASONS[reason]?.draws_credit ?? true;

/**
 * What a cancellation costs, by how far the case had got.
 *
 * Gaurav's standing policy is that we always win and never lose, and the
 * international norm says the same thing more precisely: produced stages are
 * billable, unproduced ones are not. A partner who cancels before anything is
 * printed owes nothing; one who cancels with half the trays in a box owes for
 * the half that exists.
 *
 * Held here so that the figure is the same for every partner, and so that the
 * screen can show it **before** the cancellation is confirmed. A cancellation
 * whose cost appears afterwards is a dispute, not a decision.
 *
 * `billable` is what is charged; `planning_fee` covers the planner's work,
 * which is real even when no tray was ever printed.
 */
export const CANCELLATION_TERMS = {
  // Nothing has been done. Nothing is owed.
  draft:          { billable: 'none',            planning_fee: false },
  records_ready:  { billable: 'none',            planning_fee: false },
  // A planner has built a treatment. That work happened.
  in_planning:    { billable: 'none',            planning_fee: true },
  plan_sent:      { billable: 'none',            planning_fee: true },
  approved:       { billable: 'none',            planning_fee: true },
  // The factory has it. Trays that exist are billable; the rest are not.
  released:       { billable: 'produced_stages', planning_fee: true },
  in_production:  { billable: 'produced_stages', planning_fee: true },
  // It has left the building. There is nothing left to cancel.
  dispatched:     { billable: 'whole_case',      planning_fee: true },
};

/**
 * Where a partner is, and in what money they are billed.
 *
 * An OEM partner outside India is ordinary in this trade, and two things must
 * not be confused when one appears:
 *
 * - their **commercial** records can be in their own currency, held as an
 *   integer in that currency's smallest unit, exactly as paise are held;
 * - their patients' **clinical** records stay in an Indian region regardless,
 *   because that obligation is ours under the DPDP Act and does not move with
 *   the partner.
 *
 * `residency` says so on every row, so that nobody reads an overseas partner
 * as permission to put scans elsewhere.
 */
export const COUNTRIES = {
  IN: { name: 'India',                currency: 'INR', unit: 'paise',  symbol: '₹',  residency: 'india' },
  AE: { name: 'United Arab Emirates', currency: 'AED', unit: 'fils',   symbol: 'AED', residency: 'india' },
  GB: { name: 'United Kingdom',       currency: 'GBP', unit: 'pence',  symbol: '£',  residency: 'india' },
  US: { name: 'United States',        currency: 'USD', unit: 'cents',  symbol: '$',  residency: 'india' },
  SG: { name: 'Singapore',            currency: 'SGD', unit: 'cents',  symbol: 'S$', residency: 'india' },
  AU: { name: 'Australia',            currency: 'AUD', unit: 'cents',  symbol: 'A$', residency: 'india' },
};

export const COUNTRY_CODES = Object.keys(COUNTRIES);
export const HOME_COUNTRY = 'IN';

/** Is this partner billed in something other than rupees? */
export const isExport = (country) => Boolean(country) && country !== HOME_COUNTRY;

/**
 * In whose capacity a consent was given.
 *
 * The patient record already carries the guardian's name, relationship and
 * contact, which is right while the patient is a minor and wrong the day
 * they are not. A consent held as fields on the patient cannot record that a
 * sixteen-year-old turned eighteen halfway through treatment: overwriting the
 * guardian loses who consented to what was already done, and leaving them
 * means the case carries a consent that belongs to nobody.
 *
 * So consent becomes a row with a capacity and a date, and the guardian's row
 * stays as history beside the patient's own.
 */
/**
 * The days the factory does not work.
 *
 * Found by the fifty-case run on 07-12-2026 (W4): `factory_days` is seven and
 * the clock counted seven *calendar* days, so a case released on the Friday
 * before a long weekend was late by the portal's reckoning before the floor
 * had had three working days on it. A board that cries late is a board the
 * floor learns to ignore, which is worse than no board.
 *
 * Sunday is the weekly off. The dated list is the master Admin keeps; the
 * few below are the fixed national holidays, as a floor under it, so the
 * clock is never worse than calendar days even on a portal where nobody has
 * filled the master in yet.
 *
 * Dates are MM-DD because these recur. Anything that moves year to year —
 * Diwali, Eid, Holi, a state holiday, the factory's own shutdown — belongs in
 * the master, which is why there is one.
 */
export const WEEKLY_OFF = [0];                   // Sunday

export const FIXED_HOLIDAYS = [
  '01-26',   // Republic Day
  '05-01',   // Maharashtra Day / Labour Day
  '08-15',   // Independence Day
  '10-02',   // Gandhi Jayanti
  '12-25',   // Christmas Day
];

const monthDay = (d) =>
  `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * Is the factory open on this day?
 *
 * `holidays` is the dated list from the master, as 'YYYY-MM-DD' strings.
 * Leave it out and the fixed national days above answer on their own.
 */
export const isWorkingDay = (date, holidays = []) => {
  const d = new Date(date);
  if (WEEKLY_OFF.includes(d.getDay())) return false;
  if (FIXED_HOLIDAYS.includes(monthDay(d))) return false;
  const iso = d.toISOString().slice(0, 10);
  return !holidays.includes(iso);
};

/**
 * Working days between two moments, which is what the factory promise means.
 *
 * Counts the days *after* the start up to and including the end, so a case
 * released on a Monday and finished on the Tuesday has taken one working day.
 */
export const workingDaysBetween = (from, to, holidays = []) => {
  const start = new Date(from);
  const end = new Date(to);
  if (!(start instanceof Date) || Number.isNaN(start.getTime())) return 0;
  if (end <= start) return 0;
  let days = 0;
  const cursor = new Date(start);
  cursor.setHours(0, 0, 0, 0);
  const last = new Date(end);
  last.setHours(0, 0, 0, 0);
  while (cursor < last) {
    cursor.setDate(cursor.getDate() + 1);
    if (isWorkingDay(cursor, holidays)) days += 1;
  }
  return days;
};

export const CONSENT_CAPACITIES = ['guardian', 'self'];
export const ADULT_AGE = 18;

export const FILE_KINDS = {
  record: {
    name: 'Patient record',
    of: 'case',
    max_bytes: 25 * 1024 * 1024,
    mime: ['image/jpeg', 'image/png', 'image/heic', 'application/pdf'],
    note: 'Intraoral and extraoral photographs, OPG and ceph.',
  },
  /**
   * The intraoral scan. STL, or a zip of them.
   *
   * Gaurav, 07-12-2026, having first asked for links and then thought better
   * of it: "ignore that link part. No Google link, no Drive link, no
   * WeTransfer link — only solid formats like STL or zip. That is only
   * permissible."
   *
   * That is the right call and worth recording as a decision rather than a
   * list of MIME types. A link is somebody else's server: WeTransfer's dies
   * in a week, a Drive folder can be moved or its sharing revoked, and a
   * case whose only scan is a dead link is a case nobody can replan six
   * months later when the clinic has deleted their copy. A scan held as
   * bytes is a scan we still have.
   *
   * Several scans on one case are versions of each other — see `version` and
   * `use_this` on the file record — because a rescan supersedes rather than
   * joins.
   */
  scan: {
    name: 'Intraoral scan',
    of: 'case',
    max_bytes: 150 * 1024 * 1024,
    mime: ['model/stl', 'application/sla', 'application/octet-stream', 'application/zip'],
    note: 'STL, or a zip of them. Links are not accepted — the portal holds the scan itself.',
  },
  video: {
    name: 'Video',
    of: 'case',
    max_bytes: 200 * 1024 * 1024,
    mime: ['video/mp4', 'video/quicktime', 'video/x-matroska'],
    note: 'Clinical video. The largest thing the portal accepts, by far.',
  },
  setup: {
    name: '3D treatment plan',
    of: 'plan',
    // Video added 06-12-2026. This kind already meant "what the planner
    // produced and the dentist is asked to approve", but allowed only
    // models and PDFs — and a dentist does not approve a plan by opening an
    // STL. They watch it, and they show it to the patient in the chair. So
    // the film is the primary thing and the model travels alongside it.
    //
    // Not a second kind beside this one: two file kinds meaning the same
    // thing is the second copy that drifts, and somebody would eventually
    // upload to one while the guard read the other.
    max_bytes: 250 * 1024 * 1024,
    mime: ['video/mp4', 'video/quicktime', 'video/webm',
           'model/stl', 'application/sla', 'application/octet-stream',
           'application/zip', 'application/pdf'],
    note: 'What the dentist watches, and shows the patient. Video, or the 3D model itself.',
  },
  /**
   * The generated sets, as the planner hands them to the floor.
   *
   * Gaurav, 07-12-2026: "we will upload that as a folder or a zip file for
   * the next step in the set generation section." A folder is not a thing a
   * browser can upload, so it is a zip — which is what everybody already
   * makes of a folder of STLs anyway, and it keeps the stage files for one
   * case in one object rather than forty loose uploads nobody can tell apart.
   *
   * It hangs off the plan, like the setup film, because that is what it was
   * generated from: a case can have two approved plans in its history and
   * the floor must never be in doubt which one the trays came off.
   */
  set_files: {
    name: 'Generated sets',
    of: 'plan',
    max_bytes: 250 * 1024 * 1024,
    mime: ['application/zip', 'application/x-zip-compressed', 'application/octet-stream'],
    note: 'One zip of the stage files, upper and lower. A folder has to be zipped first.',
  },
  pack_photo: {
    name: 'Pack photograph',
    of: 'box',
    max_bytes: 15 * 1024 * 1024,
    mime: ['image/jpeg', 'image/png', 'image/heic'],
    note: 'What was in the box as it was closed. A box does not close without one.',
  },
  document: {
    name: 'Controlled document',
    of: 'document',
    max_bytes: 30 * 1024 * 1024,
    mime: ['application/pdf'],
    note: 'Work instructions and procedures, as issued.',
  },
  partner_doc: {
    name: 'Partner paper',
    of: 'partner',
    max_bytes: 30 * 1024 * 1024,
    mime: ['application/pdf', 'image/jpeg', 'image/png'],
    note: 'Onboarding papers: agreement, registration, tax.',
  },

  // --- white label ---------------------------------------------------------
  //
  // A white-label partner's brand goes on the box and on the tray, and these
  // three kinds are what it is built from. The types are narrow on purpose,
  // and they come from the packaging trade's own standards rather than from
  // us: a logo that arrives as a JPEG cannot be printed at any size, and
  // finding that out at the press is a reprint somebody pays for.
  brand_logo: {
    name: 'Brand logo',
    of: 'brand_kit',
    max_bytes: 20 * 1024 * 1024,
    // Vector only. A raster logo has one size and the box has several.
    mime: ['application/postscript', 'application/illustrator', 'application/pdf',
           'image/svg+xml', 'application/eps', 'image/x-eps'],
    note: 'Vector only — .ai, .eps, .pdf or .svg. A JPEG cannot be printed at box size.',
  },
  brand_artwork: {
    name: 'Box artwork',
    of: 'brand_kit',
    max_bytes: 60 * 1024 * 1024,
    mime: ['application/postscript', 'application/illustrator', 'application/pdf',
           'application/eps', 'image/x-eps'],
    note: 'The artwork placed on our dieline, print-ready: CMYK, 3–5 mm bleed, fonts outlined.',
  },
  brand_proof: {
    name: 'Proof',
    of: 'brand_kit',
    max_bytes: 30 * 1024 * 1024,
    mime: ['application/pdf', 'image/jpeg', 'image/png'],
    note: 'The digital proof, and the photograph of the printed sample.',
  },
  dieline: {
    name: 'Dieline',
    of: 'brand_kit',
    max_bytes: 20 * 1024 * 1024,
    mime: ['application/postscript', 'application/illustrator', 'application/pdf'],
    note: 'Ours, issued to the partner. Cut, fold, bleed and safe-zone lines, and never rescaled.',
  },
};

export const FILE_KIND_KEYS = Object.keys(FILE_KINDS);

// How full the database may get before uploads stop. Below this the portal
// keeps working and says it is nearly full; above it, uploads are refused
// and everything else still runs — which is the point of refusing early
// rather than finding out when a write fails.
export const STORAGE = {
  // The free Atlas tier. Change this with the tier, in one place.
  budget_bytes: 512 * 1024 * 1024,
  warn_at: 0.75,
  refuse_at: 0.90,
};

// ---------------------------------------------------------------------------
// 6. Registers
// ---------------------------------------------------------------------------
// A register is evidence. It is written once and never updated or deleted —
// enforced in the model (append-only hooks) and again by a database user that
// holds no update or delete rights on these collections.
//
// A correction is a new row that names the row it corrects. This is what an
// ISO 13485 auditor reads, and what makes the chain hold.

export const REGISTERS = [
  { key: 'R01', name: 'Audit events',      area: 'access',     holds: 'Who did what, when, with before and after where it matters.' },
  { key: 'R02', name: 'Approvals',         area: 'approval',   holds: 'Sealed medicolegal approvals with a fingerprint of the payload.' },
  { key: 'R03', name: 'Station scans',     area: 'production', holds: 'Every set through every station, with machine, operator and time.' },
  { key: 'R04', name: 'Quality results',   area: 'quality',    holds: 'Pass or reject per set, with the inspector and the reason.' },
  { key: 'R05', name: 'Material issues',   area: 'stock',      holds: 'Which lot went into which batch.' },
  { key: 'R06', name: 'Goods receipts',    area: 'stock',      holds: 'What arrived, with lot numbers and test certificates.' },
  { key: 'R07', name: 'Hand-overs',        area: 'dispatch',   holds: 'Box to courier, with waybill and manifest.' },
  { key: 'R08', name: 'Tracking events',   area: 'dispatch',   holds: 'Courier scans and proof of delivery.' },
  { key: 'R09', name: 'Invoice lines',     area: 'money',      holds: 'Each line as billed, with the price list in force.' },
  { key: 'R10', name: 'Receipts',          area: 'money',      holds: 'Money received, matched against invoices.' },
  { key: 'R11', name: 'Document issues',   area: 'quality',    holds: 'Which version of a work instruction was on the floor, and when.' },
  { key: 'R12', name: 'Release log',       area: 'access',     holds: 'Every software version released, per IEC 62304.' },
  // Added 05-12-2026, with the aligner credit model. A partner buys a block
  // of aligners and draws sets against it; these rows are both halves of
  // that, and the balance is their sum rather than a field anybody can edit.
  { key: 'R13', name: 'Aligner credit',    area: 'money',      holds: 'Aligners bought and aligners spent, per partner.' },
];

// ---------------------------------------------------------------------------
// 7. Settings
// ---------------------------------------------------------------------------
// A setting that is null has not been decided. The code never substitutes a
// guess: a guard that needs an undecided number refuses and says which
// decision is missing. This is deliberate — a plausible default buried in the
// code is worse than a visible gap, because nobody ever comes back to it.

export const SETTINGS = {
  // Decided
  currency: 'INR',
  money_unit: 'paise',          // every amount is an integer number of paise
  date_format: 'DD-MM-YYYY',
  brand: 'AVMSmiles',
  product: 'AVMAligners',
  region: 'india',              // DPDP: data does not leave the Indian region
  /**
   * How long a patient's records are kept.
   *
   * Two years, decided by Gaurav on 07-12-2026, raised from 180 days. The
   * old figure was a placeholder from before anybody asked what the law
   * wants, and it was the one open question that could not be fixed
   * afterwards: six months after the first real case was uploaded, a real
   * patient's scans and plan would have been deleted, and there is no
   * getting them back.
   *
   * Flagged a fortnight before the sweep, so somebody can put a hold on a
   * record that must be kept longer — a case under query, a complaint, a
   * treatment still running. A file on hold is never swept, whatever this
   * number says.
   *
   * Archived after 90 days rather than 30: on a two-year retention, pushing
   * a file out of the hot store after a month is premature, because a case
   * is often still in treatment then and its records still being opened.
   */
  scan_retention_days: 730,      // two years
  scan_flag_days: 716,           // a fortnight's notice before the sweep
  scan_archive_days: 90,
  ticket_reopen_days: 7,
  // The factory's promise: seven days from the partner's release to the box
  // leaving. Said in the call of 07-12-2026 and held here rather than in the
  // floor screen, because the number is a commitment and both the board that
  // flags late work and anybody who quotes a date must read the same one.
  factory_days: 7,
  approval_needs_password: true,
  // Leegality charges per document on the basic plan. Decided 05-12-2026:
  // the channel partner bears it, at empanelment, and pays through a
  // Razorpay link before the papers go out. Held as a setting rather than
  // written into the flow, because who bears a cost is a commercial
  // decision and the day it changes should be a settings change.
  signing_fee_borne_by: 'partner',   // 'partner' | 'us'

  /**
   * Whether an invoice must carry a government e-invoice number (an IRN)
   * before it can be filed and sent.
   *
   * Decided false, 06-12-2026. Gaurav: "No, no, we are not above 5 crores."
   * E-invoicing is compulsory for business-to-business invoices once the
   * billing entity's annual turnover crosses ₹5 crore, and it is a property
   * of the entity, not of the invoice — a small invoice from a large firm
   * needs one and a large invoice from a small firm does not. So this is one
   * setting for the whole portal and not a field on an invoice.
   *
   * Until today the portal demanded the number anyway, which meant **no
   * invoice could be sent or paid at all** without somebody first typing a
   * number the entity has no way to obtain. That was the gate that stopped
   * the test payment.
   *
   * It is held here rather than deleted, because the day turnover crosses the
   * threshold this flips back to true and the gate returns with it. A number
   * entered while this is false is still kept on the invoice.
   *
   * Gaurav is confirming the entity and its turnover with his CA. This is a
   * tax matter and I am not a tax adviser: the figure above is the threshold
   * as I understand it, not advice.
   */
  einvoicing: false,                 // true once turnover crosses ₹5 crore

  /**
   * The consignment value at or above which we bear the freight.
   *
   * Gaurav, 06-12-2026. Asked who pays the courier he said we do — then
   * "that has to have some minimum value, like 5000 rupees", and below it the
   * partner pays "actual courier cost". So ₹5,000, and the rule is in
   * rules/freight.js.
   *
   * A setting rather than a number in the flow, because who bears a cost is
   * a commercial decision and the day it changes should be a settings change
   * — the same reasoning as signing_fee_borne_by above.
   */
  freight_borne_by_us_above_paise: 500000,     // ₹5,000

  /**
   * How much the Sales Programme Head may take off a sale on her own word.
   *
   * Decided by Gaurav on 07-12-2026, from the case he put: a channel partner
   * orders three or four hundred aligners at once and asks for a special
   * rate. "Namrata can give up to 7%." Anything deeper is Management's to
   * approve, and until they do, Accounts cannot bill it.
   *
   * Taken off the rate that quantity would otherwise be charged — the slab,
   * or a running offer where one beats it — not off the headline list price,
   * because a four-hundred order is already on a better slab and 7% of the
   * headline would quietly be a far bigger concession than she was given.
   */
  discount_limit_sales_head: 0.07,

  // Not decided — see docs/handover/11-decisions-log.md
  /**
   * How much unpaid invoice a new account may carry: nothing.
   *
   * Gaurav, 07-12-2026: "We are not giving credit to partners. If that is
   * mandatory then set it 0." Zero is the honest number, and it matches what
   * the aligner ledger has said from the start — money in first, goods drawn
   * down after.
   *
   * It is no longer a gate on ordering. A partner orders whatever they like
   * through their own door; the order raises an invoice and the aligners
   * appear in their block when that invoice is paid. A limit would have been
   * the wrong instrument anyway: it caps how much credit is extended, and
   * the answer here is that none is.
   */
  credit_limit_default: 0,
  /**
   * How long a partner has to pay. Nothing: due on receipt.
   *
   * Set from standard practice on 07-12-2026, Gaurav: "use all standard
   * practice and go ahead, I will alter them later."
   *
   * Zero is not a guess here, it is the only figure consistent with the
   * decision made an hour earlier. No credit is extended to any partner, and
   * an account's own order is not credited until its invoice is paid — so an
   * invoice carrying thirty days' terms would promise something the ordering
   * door does not allow, and a due date a month out would start a reminder
   * clock on money the portal is already holding the aligners against.
   *
   * The day credit terms are offered to somebody, this is where they are
   * set, and a partner's own `payment_terms_days` already overrides it.
   */
  payment_terms_days: 0,            // due on receipt

  /**
   * How much of a batch quality inspects: all of it.
   *
   * Every aligner is made for one patient, to one prescription, and is worn
   * in their mouth. A sampling plan is how you inspect interchangeable
   * units — a thousand identical screws, where the ones you did not look at
   * are the same as the ones you did. Trays are not interchangeable: the
   * untested one is a different shape from every other, and the patient who
   * gets it is the one person it was made for.
   *
   * So 1.0, and the floor already works this way — R04 carries a pass or a
   * rejection per set, not per batch. This setting now says out loud what
   * the register has been recording all along, rather than leaving a number
   * that might one day be read as permission to check one tray in ten.
   */
  quality_sample_rate: 1.0,         // every set, not a sample

  /**
   * Days past due before an invoice is called overdue: seven.
   *
   * Ordinary commercial practice, and it is a grace on the *reminder*, not
   * on the money. It exists so that a payment in transit on a Friday does
   * not make somebody chase a partner on Monday for a sum already sent —
   * the commonest way a collections process annoys the people paying it.
   */
  overdue_grace_days: 7,

  /**
   * How long there is to claim for a parcel lost or damaged in transit: 30
   * days from the date of dispatch.
   *
   * The ordinary window Indian carriers work to, and the figure matters in
   * one direction only: it is the date after which we cannot recover a loss
   * from the courier, so the portal must raise it while there is still time.
   * A claim window set too long is a claim filed too late and refused.
   */
  courier_claim_window_days: 30,

  /**
   * How long before a material lot expires that the floor is warned: 90 days.
   *
   * Long enough to use up what is left or order a replacement, which is the
   * whole point — a warning that arrives the week a lot expires tells the
   * floor about a problem it can no longer avoid. Sheet stock is bought in
   * quantity and turns over slowly, so the notice has to be a season rather
   * than a fortnight.
   */
  lot_expiry_warning_days: 90,
  /**
   * What Leegality actually charges per document. Still null, deliberately.
   *
   * The five settings above were set from standard practice on 07-12-2026 at
   * Gaurav's word — "use all standard practice and go ahead, I will alter
   * them later" — and this one was left out of that, because it is not the
   * same kind of number.
   *
   * The others are our own operating choices: how long we wait before
   * chasing, how early we warn the floor, how much of a batch we inspect.
   * Getting one wrong costs us a conversation. This one is a charge passed
   * straight on to the partner, who bears the signing fee, and a figure
   * invented here is money taken from somebody on the strength of my guess
   * at a vendor's price list. Standard practice has nothing to say about
   * what Leegality charges; only Leegality does.
   *
   * So it stays null, the portal says the fee has not been set rather than
   * billing one, and it needs the rate off the plan.
   */
  signing_fee_paise: null,          // D08
};

export const UNDECIDED = Object.entries(SETTINGS)
  .filter(([, v]) => v === null)
  .map(([k]) => k);

// ---------------------------------------------------------------------------
// 8. References
// ---------------------------------------------------------------------------
// A reference a person can read aloud down a telephone line. No database ids
// in front of anyone: a partner quotes AVM-2026-0884, the floor quotes
// LOT-2611-B, and both find exactly one record.

export const REFS = {
  case:         { prefix: 'AVM',  shape: 'AVM-YYYY-NNNN',  width: 4 },
  partner:      { prefix: 'CP',   shape: 'CP-NNNN',        width: 4 },
  dentist:      { prefix: 'DR',   shape: 'DR-NNNNN',       width: 5 },
  patient:      { prefix: 'PT',   shape: 'PT-NNNNNN',      width: 6 },
  lot:          { prefix: 'LOT',  shape: 'LOT-DDMM-A',     width: 1, alpha: true },
  batch:        { prefix: 'BT',   shape: 'BT-NNNN',        width: 4 },
  box:          { prefix: 'BX',   shape: 'BX-NNNN',        width: 4 },
  invoice:      { prefix: 'INV',  shape: 'INV-YYYY-NNNN',  width: 4 },
  offer:        { prefix: 'OF',   shape: 'OF-YYYY-NNN',    width: 3 },
  // A connected lead source. Short, because it is read off a screen and
  // typed into somebody else's form configuration.
  lead_source:  { prefix: 'LS',   shape: 'LS-NNN',         width: 3 },
  // Not DR: that is a dentist, and two kinds of record answering to the
  // same prefix is how somebody ends up reading the wrong one out on a call.
  discount_request: { prefix: 'DSC', shape: 'DSC-YYYY-NNN', width: 3 },
  record_request: { prefix: 'RR', shape: 'RR-YYYY-NNNN', width: 4 },
  set_generation: { prefix: 'SG', shape: 'SG-YYYY-NNNN', width: 4 },
  receipt:      { prefix: 'RCP',  shape: 'RCP-YYYY-NNNN',  width: 4 },
  ticket:       { prefix: 'TKT',  shape: 'TKT-NNNNN',      width: 5 },
  nonconformance: { prefix: 'NC', shape: 'NC-YYYY-NNN',    width: 3 },
  purchase_order: { prefix: 'PO', shape: 'PO-YYYY-NNNN',   width: 4 },
  requisition:  { prefix: 'PR',   shape: 'PR-YYYY-NNNN',   width: 4 },
  clinical_query: { prefix: 'CQ', shape: 'CQ-YYYY-NNNN',   width: 4 },
  consignment:  { prefix: 'CN',   shape: 'CN-NNNNNN',      width: 6 },
  // A ledger row, bought or spent. The year is in the shape because a
  // partner's block is a thing that belongs to a financial year in
  // conversation, and nobody reads these aloud without one.
  aligner_credit: { prefix: 'AC', shape: 'AC-YYYY-NNNNN',  width: 5 },
  // A set is not allocated a number of its own. Its name is its case, its
  // arch and its stage — AVM-2026-0884-U07 is "upper seven of case
  // AVM-2026-0884". Deterministic, so it cannot be handed out twice;
  // readable aloud, which is the rule for every reference here; and it is
  // what gets marked on the tray, so the thing in a technician's hand and
  // the thing on the screen carry the same name. `setRef` builds it.
  set:          { prefix: '',     shape: 'AVM-YYYY-NNNN-A00', width: 2, derived: true },
};

/**
 * The name of one tray: its case, its arch, its stage.
 *
 * @param {string} caseRef   AVM-2026-0884
 * @param {'upper'|'lower'} arch
 * @param {number} number    the stage, 1-based
 */
export function setRef(caseRef, arch, number) {
  const side = arch === 'lower' ? 'L' : 'U';
  return `${caseRef}-${side}${String(number).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------
// 9. Lookups
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// 8a. What is in phase 1
// ---------------------------------------------------------------------------
// Decided 03-12-2026: the portal goes live without money, stock or the
// support desk. The code for all of it stays exactly where it is, tests and
// all — this is a list, not a demolition, and phase 2 is this list getting
// shorter. Nothing is deleted, because a module deleted in December is a
// module rebuilt in March.
//
// What this does: the modules below are out of every menu, their routes
// refuse, and their logins cannot be issued. What it does not do: pretend
// they were never built. A route that refuses says which phase it is waiting
// for, so nobody spends an afternoon debugging a 404 that is a decision.

export const PHASE = 1;

export const OUT_OF_PHASE = {
  modules: [
    // The money area came into phase 1 on 05-12-2026. Cases are booked in
    // phase 1 and a booked case is money owed, so invoicing could not wait
    // for phase 4 without the portal being unable to charge for the work it
    // was already doing.
    //
    // All three together, because they do not work apart. An invoice is
    // raised against a live price list — no list, and the route refuses
    // every invoice, so M22 without M06 is a module that cannot be used. A
    // statement is worked out from the invoice lines and receipts, so it
    // costs no new storage and answers the first question a partner asks
    // after an invoice arrives.
    'M18',  // Stock and material lots
    'M19',  // Purchase
    'M24',  // Tickets              — support / facility
  ],
  logins: [
    // Accounts came in with the money area: somebody has to set the rates
    // and receipt the money, and leaving it to Admin means the one role
    // that can do everything is the role doing the books.
    'inventory',
    'purchase',
    'operator',   // the Production Head covers the floor in phase 1
    'support',
  ],
  // Guards that cannot be satisfied because the records they look for live
  // in a module that is out. They do not quietly pass: they say so, and the
  // sentence names the phase, so a thing that was switched off on purpose
  // never reads as a thing that is broken.
  guards: ['material_available'],
};

export const inPhase = (moduleKey) => !OUT_OF_PHASE.modules.includes(moduleKey);
export const loginInPhase = (role) => !OUT_OF_PHASE.logins.includes(role);
export const guardInPhase = (guard) => !OUT_OF_PHASE.guards.includes(guard);

export const LOGIN_KEYS = LOGINS.map((l) => l.key);
export const byKey = Object.fromEntries(LOGINS.map((l) => [l.key, l]));
export const moduleByKey = Object.fromEntries(MODULES.map((m) => [m.key, m]));

export function isBuilt(moduleKey) {
  return moduleByKey[moduleKey]?.built === true;
}

export function modulesFor(area) {
  return MODULES.filter((m) => m.area === area);
}
