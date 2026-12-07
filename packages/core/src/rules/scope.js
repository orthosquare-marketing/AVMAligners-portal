// Scope: which records, not what actions.
//
// Scope is a query fragment. It is spread into the database query itself, so a
// record outside a user's scope is never fetched, never redacted, never
// hidden by the interface — it simply is not in the result. A direct request
// for one by id returns 404, so its existence is not revealed either.
//
// The important property is that it fails closed. An unknown role, a missing
// partner id, a role whose scope was never written: all of them return a
// fragment that matches nothing, never {}. A bug here is an empty page, not a
// leak.

import { byKey } from '../constants.js';

// A fragment that can never match. Used whenever we are not certain.
export const MATCH_NOTHING = { _scope_denied: true };

export function isDenied(fragment) {
  return fragment && fragment._scope_denied === true;
}

/**
 * @param {{role: string, id?: string, partner_id?: string, territories?: string[], stations?: string[]}} user
 * @param {string} collection  which collection is being queried
 * @returns {object} a query fragment to spread into the find
 */
export function scopeFor(user, collection) {
  if (!user || !user.role) return MATCH_NOTHING;

  const role = byKey[user.role];
  if (!role) return MATCH_NOTHING;

  // A notice is addressed to one person, and that is the whole of its scope.
  //
  // This sits above the switch on purpose. Super Admin and Admin carry
  // `scope: 'all'`, so without it the first case below would hand them every
  // bell in the portal — including a treating dentist's, whose notices name
  // their patients' case references. Nobody reads anybody else's messages
  // here, at any level, for the same reason the access area is never granted
  // to another role: full access to the portal is not an invitation into
  // somebody's inbox.
  if (collection === 'notices') {
    if (!user.id) return MATCH_NOTHING;
    return { to_user_id: user.id };
  }

  switch (role.scope) {
    // Super Admin, Admin, Management. Management is held to read-only by
    // access.js, not by scope: it sees everything, and may press nothing.
    case 'all':
      return {};

    // A channel partner sees only its own account: its dentists, patients,
    // cases, boxes, invoices and tickets. Never another partner, never our
    // costs, never the factory.
    case 'partner':
      if (!user.partner_id) return MATCH_NOTHING;
      if (!PARTNER_VISIBLE.includes(collection)) return MATCH_NOTHING;
      // The partner's own account record is the partner, so it is matched by
      // its id. Everything else it owns carries partner_id. Getting this
      // wrong is quiet rather than loud — the query simply matches nothing
      // and the partner sees an empty list where its own account should be —
      // which is exactly why it is written down here rather than assumed.
      if (collection === 'partners') return { _id: user.partner_id };
      return { partner_id: user.partner_id };

    // A sales head sees every partner and lead in the territories they own.
    case 'territory':
      if (!user.territories?.length) return MATCH_NOTHING;
      if (!SALES_VISIBLE.includes(collection)) return MATCH_NOTHING;
      // An offer belongs to no territory. Without this the fragment below
      // would ask for `territory: { $in: [...] }` on a record that has no
      // such field, and every offer would be invisible to the very roles
      // that draft and run them.
      if (collection === 'offers' || collection === 'lead_sources') return {};
      // A territory record is named by the territory, not tagged with one.
      if (collection === 'territories') return { name: { $in: user.territories } };
      return { territory: { $in: user.territories } };

    // A sales member sees what they own, and keeps seeing a lead they
    // sourced after the program head moves it to the Business Development
    // desk. They cannot work it there — rules/desk.js refuses that — but the
    // credit is theirs and a lead that disappears the moment somebody else
    // picks it up is a lead nobody reports honestly again.
    case 'own_records':
      if (!user.id) return MATCH_NOTHING;
      if (!SALES_VISIBLE.includes(collection)) return MATCH_NOTHING;
      // Nobody owns an offer, so a sales member sees all of them — and may
      // draft one that only the program head can run.
      if (collection === 'offers' || collection === 'lead_sources') return {};
      if (collection === 'leads') {
        return { $or: [{ owner_id: user.id }, { sourced_by: user.id }] };
      }
      return { owner_id: user.id };

    // Business Development sees the leads on its own desk while they are
    // being worked, which keeps the call centre's board clear of the field's
    // outbound list — plus, whatever state it is in and whichever desk it is
    // on, any lead that is theirs or that they brought in.
    //
    // That second half arrived with the 03-12-2026 road: where a distributor
    // needs no visit, the caller closes the lead themselves and opens the
    // account. Without it the lead vanished from their screen at the moment
    // they won it, which is the one moment they have a reason to look at it.
    // The account they raised is theirs to see for the same reason, and only
    // theirs: raising one does not make the desk's whole book visible.
    case 'own_enquiries':
      if (!user.id) return MATCH_NOTHING;
      if (!BIZDEV_VISIBLE.includes(collection)) return MATCH_NOTHING;
      if (collection === 'partners') return { owner_id: user.id };
      // Three ways a lead is on this person's screen, and the desk pins only
      // the first of them.
      //
      // The whole clause used to sit under `desk: 'bizdev'`, so a lead left
      // the caller's screen the moment the programme head sent it across for
      // a visit — including one they had sourced themselves. Walking the
      // desks on 07-12-2026 found it, and the repo disagreed with itself:
      // CLAUDE.md says "whoever sourced it keeps seeing it wherever it
      // goes", the scope test said the caller's board stays clear and only
      // the desk head keeps sight. Put to Gaurav the same day, who decided
      // the caller keeps seeing it. The two tests that held the old answer
      // now hold this one.
      return {
        $or: [
          // the desk's open board, which keeps the call centre's screen
          // clear of the field's outbound list
          { desk: 'bizdev', state: { $in: ['new', 'contacted', 'qualified'] } },
          // mine to work, in whatever state and on whichever desk
          { owner_id: user.id },
          // and what I brought in, for as long as it exists
          { sourced_by: user.id },
        ],
      };

    // The head of the Business Development desk sees the desk's whole board,
    // in every state, plus the leads the desk nurtured and handed on — those
    // are the desk's shared credit, and a head who cannot see them cannot
    // answer for the month. The same credit is what reaches the accounts:
    // the ones this desk sourced or nurtured, and no others.
    case 'leads_desk':
      if (!BIZDEV_VISIBLE.includes(collection)) return MATCH_NOTHING;
      if (collection === 'partners') {
        return { $or: [{ sourced_desk: 'bizdev' }, { credit_desks: 'bizdev' }] };
      }
      return { $or: [{ desk: 'bizdev' }, { nurtured_desks: 'bizdev' }] };

    // A planner sees cases assigned to them, plus anything in a planning
    // state that nobody has picked up.
    case 'planning_queue':
      if (!user.id) return MATCH_NOTHING;
      if (!PLANNING_VISIBLE.includes(collection)) return MATCH_NOTHING;
      // The people a case is about, rather than the work itself.
      //
      // This filter is case-shaped — a planner's own queue, plus anything
      // unclaimed in a planning state — and until 07-12-2026 it was handed
      // to every collection a planner can see, `patients` and `dentists`
      // among them. Neither has a `planner_id` or those states, so the
      // database was asked about fields that are not there and honestly
      // answered that nothing matched.
      //
      // Nothing failed. The planner's case list simply showed an empty
      // Dentist column, and a planner who cannot see which dentist to send a
      // plan to has to go and ask somebody. That is the same shape of fault
      // as the machine search that looked for a `name` no machine has: a
      // query that works, finds nothing, and looks like an empty table.
      //
      // So the people are not narrowed. The planning lead above them already
      // returns everything for exactly these collections, and the lead's
      // letters are deliberately the planner's to the letter — what makes
      // one a lead is seeing the team's queue, not seeing more patients.
      // `plans` and the two records that hang off one are not narrowed
      // either, and that was a real hole rather than an oversight.
      //
      // The filter below is case-shaped: own queue, plus anything unclaimed
      // in `records_complete` or `in_planning`. A **plan** is never in either
      // of those states — its own are draft, waiting_approval, approved and
      // superseded — so for plans the whole `$or` collapsed to
      // `planner_id === me`, and a planner could not see an approved plan at
      // all. Which is the one they need most: sets are generated from a
      // sealed plan, so set generation was unreachable for the very seat
      // that does it, and the plan a colleague had built was invisible to
      // everybody but its author.
      //
      // Found on 07-12-2026 by the set-generation tests failing with "not
      // found" on a plan sitting right there in the fixtures. It had been
      // true since the planner's scope was written, and it failed the usual
      // way: a query that works, matches nothing, and reads as an empty
      // table.
      //
      // `files` is deliberately NOT in that list, though it looks like it
      // belongs there. A file's scope being narrow to the point of matching
      // nothing is what makes the files router fall through to checking the
      // parent, which is the real gate — widen it and `findFile` stops
      // falling through, and a planner reaches the bytes of a file on
      // somebody else's case. Tried on 07-12-2026 and the files tests said
      // so immediately, which is exactly what they are for.
      //
      // Not narrowed, for the same reason as the people above: the planning
      // lead returns everything for exactly these collections, and what
      // makes somebody a lead is seeing the team's queue, not seeing more
      // plans. A planning team of two in which neither can see the other's
      // work is not a team. The real gate on a file is its parent, which
      // the files router checks on every request — a file has never been
      // reachable by knowing its id.
      if (collection === 'patients' || collection === 'dentists'
        || collection === 'plans' || collection === 'approvals'
        || collection === 'record_requests' || collection === 'set_generations'
        || collection === 'clinical_queries') return {};
      return {
        $or: [
          { planner_id: user.id },
          { state: { $in: ['records_complete', 'in_planning'] } },
        ],
      };

    // The orthodontist sees every plan waiting for approval, and every plan
    // they have approved. Not drafts: a draft is the planner's working copy.
    // The treating dentist sees their own chair and nothing else: the
    // patients they treat, those patients' cases, and the plans on them.
    //
    // Deliberately not the partner's whole book. A dentist works through a
    // partner commercially, but a dentist who could read every other
    // dentist's patients because they share a distributor is a patient-data
    // problem wearing a convenience's clothes. They see their own record so
    // the screen can show who they are signed in as.
    case 'own_chair':
      if (!user.dentist_id) return MATCH_NOTHING;
      if (!DENTIST_VISIBLE.includes(collection)) return MATCH_NOTHING;
      if (collection === 'dentists') return { _id: user.dentist_id };
      return { dentist_id: user.dentist_id };

    // The planning lead sees the whole team's work, which is the only thing
    // that makes them the lead — the letters are the planner's exactly.
    // Without this they would see their own queue like anybody else and
    // could not answer for a case sitting on somebody's desk.
    case 'planning_all':
      if (!PLANNING_VISIBLE.includes(collection)) return MATCH_NOTHING;
      return {};

    // The factory stages see every record in their own stage, and no partner
    // money or commercials at all.
    case 'stage':
      if (!FACTORY_VISIBLE.includes(collection)) return MATCH_NOTHING;
      return {};

    // An operator sees their own station.
    case 'station':
      if (!user.stations?.length) return MATCH_NOTHING;
      if (!FACTORY_VISIBLE.includes(collection)) return MATCH_NOTHING;
      return { station: { $in: user.stations } };

    // Accounts sees every invoice, payment and statement, and no clinical
    // content beyond the case reference.
    case 'money':
      if (!MONEY_VISIBLE.includes(collection)) return MATCH_NOTHING;
      return {};

    // Support sees every ticket and asset, and a case only where a ticket
    // links to one.
    case 'tickets':
      if (!SUPPORT_VISIBLE.includes(collection)) return MATCH_NOTHING;
      return {};

    default:
      return MATCH_NOTHING;
  }
}

// Which collections each scope may reach at all. A collection absent from the
// list is refused outright, which is why adding a collection without thinking
// about who sees it produces an empty page rather than an accident.

// What a treating dentist's screens reach. No partner, no commercials, no
// factory: a clinician reads the clinical record and seals the approval.
// The clinical record and nothing else: their own dentist record, the cases
// on their chair, and the plans on those cases. Patients are read through
// their cases rather than directly — a patient can move between dentists over
// the years, and a filter on one collection cannot express "whose chair is
// this patient in now" without writing a second copy that drifts.
// `clinical_queries` sits in exactly the same places as `record_requests`
// and for exactly the same reasons, added 08-12-2026 — and this comment is
// why it was put in all four lists in the same breath as the model rather
// than afterwards.
// `record_requests` sits beside `files` in each of these lists, and for the
// same reason: both hang off a case, neither has a scope field of its own,
// and whoever can see the case is exactly who should see them. A planner
// asks the dentist for a missing OPG; the dentist answers it on their own
// case panel. Added 07-12-2026 with the request itself — and left out of
// these lists first, which made every read return nothing at all rather than
// refuse, which is this portal's favourite way to break.
const DENTIST_VISIBLE = ['dentists', 'patients', 'cases', 'plans', 'files', 'record_requests',
  'clinical_queries'];

const PARTNER_VISIBLE = [
  'partners', 'dentists', 'patients', 'cases', 'plans', 'boxes', 'files', 'record_requests',
  'set_generations', 'clinical_queries',
  'consignments', 'invoices', 'payments', 'tickets',
  // `price_lists` was here until 07-12-2026 and had never worked. Every
  // other collection a partner owns carries `partner_id`, which is the
  // fragment below; a price list does not, and never has — it is keyed by
  // customer type, supply type and box way, and one list serves every
  // partner of that shape. So the query asked for a field the records do not
  // have, matched nothing, and the partner's price screen was empty from the
  // day it was built. Exactly the quiet failure the note above warns about,
  // in the same function.
  //
  // Their rates are theirs to see, so they are served from their own
  // account — `GET /partners/:ref/rates` — which knows the three things that
  // pick the right list and is scoped to their account like everything else.
  // A fragment here could not have done it without copying the account's
  // customer type onto the login, which is a second copy that drifts.
  // Its own invoice lines and receipts, so it can read its own statement.
  'invoice_lines', 'receipts', 'tracking_events',
  // Its own aligner block: what it bought and what it has spent. A partner
  // that cannot read this cannot tell why a release was refused.
  'aligner_credits',
  // Its own brand, on a white-label account. The partner approves the proof
  // and the printed sample, so it has to be able to read them.
  'brand_kits',
];

const PLANNING_VISIBLE = ['cases', 'plans', 'patients', 'dentists', 'approvals', 'files',
  'record_requests', 'set_generations', 'clinical_queries'];

const FACTORY_VISIBLE = [
  'cases', 'plans', 'print_orders', 'batches', 'sets', 'machines',
  'material_lots', 'stock_items', 'purchase_orders', 'goods_receipts',
  'requisitions', 'boxes', 'consignments', 'quality_results',
  'nonconformances', 'documents', 'files',
  // The planner's file handover. The floor does not own it and cannot open
  // one, but the move that says "we have the files" is theirs, so they have
  // to be able to read it.
  'set_generations',
  // The registers the factory writes and reads back. They carry no partner
  // commercials, so a station can see them without seeing anybody's money.
  'station_scans', 'material_issues', 'goods_receipts',
  'hand_overs', 'tracking_events', 'document_issues',
];

const MONEY_VISIBLE = [
  'invoices', 'payments', 'statements', 'price_lists', 'partners',
  'cases', 'purchase_orders', 'boxes',
  // An invoice is raised against an approved plan and the route asks for the
  // plan by name, so Accounts has to be able to find it. The clinical content
  // of a plan — the prescription, the setup, the notes — is masked for this
  // role, so what they get is the plan's existence, its case and its state.
  'plans',
  // The money registers. An invoice line and a receipt are evidence, and
  // Accounts reads them back to build a statement.
  'invoice_lines', 'receipts',
  // Accounts sells the blocks of aligners and reads back what is left.
  'aligner_credits',
];

// The audit trail. Only the three roles with 'all' scope reach it, which is
// the same set the access grid gives any access to at all.
// Territories and targets. A sales head sees their own; Admin and Management
// see all of them.
// `offers` added 06-12-2026. An offer is a global commercial instrument, not
// one partner's record, so the sales roles see all of them — and the
// territory and own-records scopes below return {} for it rather than a
// fragment, because there is nothing to narrow it by.
// `lead_sources` added 07-12-2026 with the lead intake. Like an offer, a
// source belongs to nobody in particular — it is one connected channel, and
// the question "which key brought this lead in" has one answer for everybody
// — so the fragments below return {} for it rather than narrowing by owner.
const SALES_VISIBLE = ['territories', 'leads', 'partners', 'offers', 'lead_sources'];

// What the Business Development desk reaches. Leads, and the partner
// accounts that came out of them — not territories, which are the sales
// desk's own division of the country and nothing the call centre sets.
const BIZDEV_VISIBLE = ['leads', 'partners'];

const SUPPORT_VISIBLE = [
  'tickets', 'assets', 'partners', 'cases', 'boxes', 'nonconformances',
  'consignments',
];

/**
 * Build the whole query: the caller's own filter plus the scope fragment.
 * Scope goes on last and cannot be overwritten by the filter, because a
 * filter that could widen scope is the same bug as no scope at all.
 */
export function scopedQuery(user, collection, filter = {}) {
  const scope = scopeFor(user, collection);
  if (isDenied(scope)) return MATCH_NOTHING;
  return { ...filter, ...scope };
}
