// The home screen.
//
// Decided 03-12-2026: one dashboard per role, and anything needing that
// person's action sits at the very top of it. Extended 04-12-2026 with a
// date range, filters and charts, so a role can analyse rather than only
// glance.
//
// Four rules hold this file together.
//
// **Every figure is counted, never kept.** There is no totals collection and
// nothing to go stale: each figure is a count over rows that exist right
// now. The portal's own rule, applied to the screen most tempted to break
// it — and the reason a filter can be added at all, since a stored total
// could not be re-cut by territory after the fact.
//
// **A block the role may not read is not sent.** Not greyed out, not
// zeroed — absent, so that nothing here can become a way to learn a number
// through a screen that would refuse the records behind it. The check is
// `can()`, the same function every route uses.
//
// **Scope still applies**, so a sales member's home counts their own leads
// and a partner's counts their own cases. One route, eleven dashboards.
//
// **A range is only applied to things that happened.** A case was raised on
// a date and can be counted over a period; a partner being live is a state
// right now and cannot. Mixing the two would let the date filter quietly
// misreport the second kind, so the two travel separately — `period` for
// what happened in the range, `now` for what is true today — and the screen
// says which is which rather than leaving the reader to guess.

import { Router } from 'express';

import {
  can, scopedQuery, isDenied, levelFor, LEAD_SOURCES, TURNS, waitingFor, SETTINGS,
  workingDaysBetween,
} from '@avm/core';

/**
 * The collection behind each lifecycle that carries turns.
 *
 * Named here rather than taken from MODULE_COLLECTION, because that maps a
 * *screen* to a collection and several screens share one. A turn is about a
 * record, so the lifecycle's own name is the right key.
 */
const TURN_COLLECTION = {
  case: 'cases',
  plan: 'plans',
  dentist: 'dentists',
  partner: 'partners',
  print_order: 'print_orders',
  batch: 'batches',
  box: 'boxes',
  nonconformance: 'nonconformances',
  lead: 'leads',
  discount_request: 'discount_requests',
  invoice: 'invoices',
  payment: 'payments',
  ticket: 'tickets',
  brand_kit: 'brand_kits',
};

/** Phase 1 does not issue these, so nothing should be waiting in them. */
const OFF_IN_PHASE_1 = new Set(['tickets', 'material_lots', 'purchase_orders']);

/** Midnight at the start of a day, in the portal's own clock. */
const startOf = (d) => {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
};

/** The moment before the next day begins, so a range includes its last day. */
const endOf = (d) => {
  const x = new Date(d);
  x.setHours(23, 59, 59, 999);
  return x;
};

const daysAgo = (n) => startOf(new Date(Date.now() - n * 24 * 60 * 60 * 1000));

/**
 * The range being looked at.
 *
 * A bad date is not an error worth refusing the whole screen over — it is
 * almost always a half-typed one — so an unreadable value falls back to the
 * default range and the response says which range it actually used. The
 * screen shows that, so nobody analyses a quarter believing it is a month.
 */
function rangeFrom(query) {
  const asked = String(query.range ?? '30d');
  const parse = (v) => {
    const d = new Date(String(v));
    return Number.isNaN(d.getTime()) ? null : d;
  };

  if (asked === 'custom') {
    const from = parse(query.from);
    const to = parse(query.to);
    if (from && to && from <= to) {
      return { key: 'custom', from: startOf(from), to: endOf(to) };
    }
    // Asked for custom and gave nothing usable. Fall back rather than refuse —
    // but say so only when dates were actually sent and could not be read.
    // Choosing "Choose dates" before typing any is not a mistake, and a red
    // line that appears the moment you open the picker trains people to
    // ignore red lines.
    const triedAndFailed = Boolean(query.from || query.to);
    return {
      key: '30d', from: daysAgo(29), to: endOf(new Date()),
      fellBack: triedAndFailed, asked: 'custom',
    };
  }

  const spans = { today: 0, '7d': 6, '30d': 29, '90d': 89, '365d': 364 };
  const span = spans[asked];
  if (span === undefined) {
    return { key: '30d', from: daysAgo(29), to: endOf(new Date()), fellBack: true };
  }
  return { key: asked, from: daysAgo(span), to: endOf(new Date()) };
}

/** How many days the range covers, for choosing a sensible bucket. */
const spanDays = (r) => Math.max(1, Math.round((r.to - r.from) / 86400000));

/**
 * Group dated rows into buckets across the range.
 *
 * Days for a short range, weeks for a long one, so a chart is never a
 * thousand bars nor three. Every bucket in the range is returned, including
 * the empty ones — a line that skips its quiet weeks is a line that lies
 * about the shape of the work.
 */
function overTime(rows, field, range) {
  const days = spanDays(range);
  const byWeek = days > 70;
  const step = byWeek ? 7 : 1;
  const buckets = [];

  for (let at = new Date(range.from); at <= range.to; at.setDate(at.getDate() + step)) {
    buckets.push({ at: new Date(at), value: 0 });
  }
  if (!buckets.length) return { bucket: byWeek ? 'week' : 'day', rows: [] };

  for (const row of rows) {
    const when = row[field] ? new Date(row[field]) : null;
    if (!when || Number.isNaN(when.getTime())) continue;
    const offset = Math.floor((startOf(when) - range.from) / 86400000);
    const i = Math.floor(offset / step);
    if (i >= 0 && i < buckets.length) buckets[i].value += 1;
  }

  return {
    // `bucket`, not `kind`: the chart already has a kind, and spreading this
    // after it would have quietly renamed every line chart to 'day'.
    bucket: byWeek ? 'week' : 'day',
    rows: buckets.map((b) => ({ at: b.at, value: b.value })),
  };
}

/** Count rows by one of their fields, biggest first, with the rest folded in. */
function byField(rows, field, { top = 8, known = null } = {}) {
  const counts = new Map();
  for (const row of rows) {
    const key = row[field] ?? 'unknown';
    if (known && !known.includes(key) && key !== 'unknown') continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const all = [...counts.entries()]
    .map(([label, value]) => ({ label, value }))
    .sort((a, b) => b.value - a.value);

  if (all.length <= top) return all;
  const head = all.slice(0, top);
  const rest = all.slice(top).reduce((n, x) => n + x.value, 0);
  // The tail is folded rather than dropped, so the bars still add up to the
  // total above them. A chart whose parts do not sum to its own headline is
  // worse than no chart.
  //
  // It goes last and not in its sorted place. Twenty-one roles with one
  // login each fold into a bar of eleven, which then sorts to the top and
  // reads as the biggest thing on the chart — when all it says is "lots of
  // small ones". Kept at the bottom it is a footnote, which is what it is.
  return rest ? [...head, { label: 'rest', value: rest }] : head;
}

export function homeRoutes() {
  const r = Router();

  r.get('/', async (req, res, next) => {
    try {
      if (!req.user) return res.status(401).json({ error: 'Not signed in.' });
      const u = req.user;
      const mayRead = (area) => can(u, area, 'read').ok;
      // Whether this seat actually has the screen, not merely read access to
      // the area behind it. Added 07-12-2026: Accounts holds dispatch at
      // read level for the charges that reach an invoice, so the new box
      // and parcel tiles appeared on the accountant's home — two figures
      // about somebody else's day, on the seat Gaurav had just asked to
      // clear of other people's work. A tile you cannot open a screen about
      // is the same redundancy one step earlier.
      const hasScreen = (key) => levelFor(u, key).level > 0;

      // "Waiting on you" means on you.
      //
      // Found on 07-12-2026 by walking the whole chain: the programme head's
      // home listed four things waiting on her and three were other
      // people's — a payment with no invoice (the accountant's), a box with
      // no pack photograph (the dispatcher's), a case past seven days in the
      // factory (Manthan's). She can read all three areas, which is why they
      // reached her, and reading an area is not holding the work.
      //
      // The lifecycle turns below already answer this properly, through
      // `waitingFor`. These hand-written lines have no turn to ask, so each
      // one names its own people, the way the escalation line already did.
      const isFor = (...roles) => [...roles, 'super_admin'].includes(u.role);

      const range = rangeFrom(req.query);
      const inRange = { $gte: range.from, $lte: range.to };

      // The filters this person actually asked for, kept so the screen can
      // show what it is showing. An empty string means "all", which is what
      // an unset select sends.
      const picked = {
        territory: req.query.territory ? String(req.query.territory) : null,
        source: req.query.source ? String(req.query.source) : null,
      };

      // One scope per collection: a home screen spans books, and each count
      // has to be narrowed by the rule for the book it comes from. A
      // collection this role cannot reach returns null and the caller leaves
      // that piece out — the same answer the records themselves would give.
      const scope = (collection, filter = {}) => {
        const q = scopedQuery(u, collection, filter);
        return isDenied(q) ? null : q;
      };
      const rowsOf = async (collection, filter = {}, opts = { limit: 4000 }) => {
        const q = scope(collection, filter);
        if (!q) return null;
        return (await req.db.find(collection, q, opts)).rows;
      };

      const period = [];   // things that happened inside the range
      const now = [];      // things that are true today, whatever the range
      const charts = [];
      const waiting = [];  // never filtered: what is waiting is waiting
      const blocks = [];

      // Which filters are worth offering this person. Offering one that
      // narrows nothing they can see is a control that does nothing.
      const filters = [];

      // ---- access -------------------------------------------------------
      if (mayRead('access')) {
        const users = (await req.db.find('users', {}, { limit: 4000 })).rows;
        const live = users.filter((x) => x.state !== 'disabled');
        const staff = live.filter((x) => !x.partner_id && !x.dentist_id).length;

        now.push({ key: 'logins', value: live.length, note: { staff, outside: live.length - staff } });

        const events = (await req.db.find('audit_events', { at: inRange }, { limit: 4000 })).rows;
        const signedIn = new Set(events.filter((e) => e.action === 'sign_in').map((e) => e.actor_id));
        // Not "signed in now": the portal issues refresh tokens and records
        // no last-seen, so anything called "now" would be a guess dressed as
        // a count. Over a range, distinct people who signed in is a fact.
        period.push({ key: 'signedIn', value: signedIn.size });
        period.push({
          key: 'failedSignIns',
          value: events.filter((e) => e.action === 'sign_in.failed').length,
          tone: 'warn',
        });

        charts.push({
          key: 'loginsByRole',
          kind: 'bar',
          // Twenty-one roles exist, so a fold is almost certain here; twelve
          // keeps every role anybody actually holds above the line.
          rows: byField(live, 'role', { top: 12 }),
          labels: 'role',
        });

        // An unused invitation is not a lifecycle turn — nobody is holding
        // a record, the person simply never arrived — so it stays a line of
        // its own here rather than being forced into the turns table.
        const neverUsed = live.filter((x) => x.state === 'invited').length;
        if (neverUsed) waiting.push({ key: 'invitesUnused', count: neverUsed, module: 'M01' });

        blocks.push({
          key: 'recentAccess',
          rows: (await req.db.find(
            'audit_events',
            {
              entity: { $in: ['user', 'role'] },
              action: { $nin: ['sign_in', 'sign_in.failed', 'sign_out'] },
            },
            { limit: 6, sort: { at: -1 } },
          )).rows.map((e) => ({
            at: e.at, action: e.action, who: e.actor_name ?? null, what: e.entity_ref ?? null,
          })),
        });
      }

      // ---- partners -----------------------------------------------------
      const partnerFilter = picked.territory ? { territory: picked.territory } : {};
      const partners = await rowsOf('partners', partnerFilter);
      // A channel partner's own scope on `partners` is their own account and
      // nothing else, so counting them tells them "Live channel partners: 1"
      // and "Accounts opened: 0" — a tally of themselves, which is noise
      // dressed as a figure. Found 06-12-2026 by reading the partner's own
      // dashboard. The same applies to a dentist and the dentist count.
      const countsOthers = u.role !== 'partner';

      if (partners && mayRead('partners') && countsOthers) {
        const live = partners.filter((p) => p.state === 'live');
        now.push({ key: 'partnersLive', value: live.length });
        now.push({
          key: 'partnersOnboarding',
          value: partners.filter((p) => ['in_onboarding', 'proposed'].includes(p.state)).length,
        });
        period.push({
          key: 'partnersAdded',
          value: partners.filter((p) => p.created_at >= range.from && p.created_at <= range.to).length,
        });

        charts.push({ key: 'partnersByState', kind: 'bar', rows: byField(partners, 'state'), labels: 'state' });


        // Territory is only worth offering where there is more than one.
        const territories = [...new Set(partners.map((p) => p.territory).filter(Boolean))].sort();
        if (territories.length > 1) {
          filters.push({ key: 'territory', values: territories, labels: 'plain' });
          charts.push({ key: 'partnersByTerritory', kind: 'bar', rows: byField(partners, 'territory'), labels: 'plain' });
        }
      }

      // ---- cases and dentists, which live in the cases area ---------------
      //
      // Split on 07-12-2026. The whole block hung off `dentists`, so a role
      // that may read cases but not the dentist register — the planner, for
      // one — lost every case figure as well, and opened a home with a date
      // filter and nothing under it. The dentist register is one collection
      // in this area, not the key to it.
      const dentists = await rowsOf('dentists');
      if (dentists && mayRead('cases')) {
        // An escalation is a flag on a proposed dentist rather than a state
        // of its own, so it cannot be read off the turns table. It is shown
        // to whoever holds the turn on that dentist — Admin — and to the
        // Program Head who raised it, and to nobody else.
        const escalated = dentists.filter((d) => d.state === 'proposed' && d.escalated_at);
        if (escalated.length && ['admin', 'super_admin', 'sales_program_head', 'management'].includes(u.role)) {
          waiting.push({ key: 'escalations', count: escalated.length, module: 'M04', tone: 'warn' });
        }

        // A dentist's scope on `dentists` is their own record, so this read
        // "Active dentists: 1" on their own screen.
        if (u.role !== 'dentist') {
          now.push({ key: 'activeDentists', value: dentists.filter((d) => d.state === 'active').length });
        }

      }

      if (mayRead('cases')) {
        const cases = await rowsOf('cases') ?? [];
        const raised = cases.filter((c) => c.created_at >= range.from && c.created_at <= range.to);
        period.push({ key: 'casesRaised', value: raised.length });
        now.push({ key: 'casesOpen', value: cases.filter((c) => !['closed', 'cancelled'].includes(c.state)).length });

        charts.push({ key: 'casesOverTime', kind: 'line', ...overTime(raised, 'created_at', range) });
        charts.push({ key: 'casesByState', kind: 'bar', rows: byField(cases, 'state'), labels: 'state' });

        // Partners with nothing raised in the range. The quiet failure this
        // portal is least likely to notice on its own.
        if (partners) {
          const busy = new Set(raised.map((c) => String(c.partner_id)));
          const quiet = partners.filter((p) => p.state === 'live' && !busy.has(String(p._id)));
          if (quiet.length) {
            blocks.push({
              key: 'quietPartners',
              rows: quiet.slice(0, 6).map((p) => ({ ref: p.ref, name: p.name })),
              more: Math.max(0, quiet.length - 6),
            });
          }
        }
      }

      // ---- offers, which is Marketing's whole desk -------------------------
      //
      // Marketing was given its own login on 07-12-2026 with one screen on
      // it, and a home screen that said nothing at all — a date filter above
      // an empty page. What they need on a Monday is which offers are
      // running, which end this week, and what is still in draft.
      const offers = await rowsOf('offers');
      if (offers && mayRead('sales') && hasScreen('M28')) {
        const live = offers.filter((o) => o.state === 'live');
        now.push({ key: 'offersLive', value: live.length });
        now.push({ key: 'offersDraft', value: offers.filter((o) => o.state === 'draft').length });

        // An offer that ends while nobody is looking is a price that changes
        // without anybody deciding to change it.
        const week = new Date(Date.now() + 7 * 86400000);
        const ending = live.filter((o) => o.runs_to && new Date(o.runs_to) <= week);
        if (ending.length) {
          blocks.push({
            key: 'offersEnding',
            rows: ending.slice(0, 6).map((o) => ({ ref: o.ref, name: o.name, at: o.runs_to })),
            more: Math.max(0, ending.length - 6),
          });
        }
        charts.push({ key: 'offersByState', kind: 'bar', rows: byField(offers, 'state'), labels: 'state' });
      }

      // ---- the quality bench ------------------------------------------------
      const results = await rowsOf('quality_results');
      if (results && mayRead('quality') && hasScreen('M16')) {
        const judged = results.filter((q) => q.at >= range.from && q.at <= range.to);
        period.push({ key: 'setsJudged', value: judged.length });
        period.push({
          key: 'setsRejected',
          value: judged.filter((q) => q.result === 'reject').length,
          tone: 'warn',
        });
        charts.push({ key: 'qualityByResult', kind: 'bar', rows: byField(judged, 'result'), labels: 'plain' });

        // What was rejected and why, named. A rate tells quality how the
        // week went; a defect tells them what to go and look at.
        const defects = byField(judged.filter((q) => q.result === 'reject'), 'defect');
        if (defects.length) {
          charts.push({ key: 'qualityByDefect', kind: 'bar', rows: defects, labels: 'plain' });
        }
      }

      const machines = await rowsOf('machines');
      if (machines && mayRead('quality') && hasScreen('M15')) {
        const due = machines.filter(
          (m) => m.calibration_due && new Date(m.calibration_due) <= range.to);
        now.push({ key: 'machinesDue', value: due.length, tone: due.length ? 'warn' : undefined });
      }

      // ---- the money ------------------------------------------------------
      //
      // Added 07-12-2026. There was no money block at all: the home screen
      // covered access, partners, cases and leads and nothing else, so the
      // accountant opened a dashboard with no money on it and the channel
      // partner one with nothing they owed. Gaurav, on the accountant's
      // seat: "you want accountant to see the money, and that is what your
      // primary task should be."
      //
      // Scope does the rest. The same block counts the whole book for
      // Accounts and one account's own for a partner, because every row
      // below has been through `scopedQuery` — one block, two dashboards,
      // and no second copy to keep in step.
      const invoices = await rowsOf('invoices');
      if (invoices && mayRead('money') && hasScreen('M22')) {
        const owed = (i) => Math.max(0, (i.total_paise ?? 0) - (i.paid_paise ?? 0));
        const open = invoices.filter((i) => !['paid', 'cancelled'].includes(i.state));
        const outstandingPaise = open.reduce((sum, i) => sum + owed(i), 0);
        const overdue = open.filter((i) => i.state === 'overdue'
          || (i.due_date && new Date(i.due_date) < range.to));

        now.push({ key: 'moneyOutstanding', value: outstandingPaise, unit: 'paise' });
        now.push({ key: 'invoicesOpen', value: open.length });
        now.push({
          key: 'moneyOverdue',
          value: overdue.reduce((sum, i) => sum + owed(i), 0),
          unit: 'paise',
          tone: overdue.length ? 'warn' : undefined,
        });

        const raisedIn = invoices.filter(
          (i) => i.created_at >= range.from && i.created_at <= range.to);
        period.push({ key: 'invoicesRaised', value: raisedIn.length });
        period.push({
          key: 'invoicedValue',
          value: raisedIn.reduce((sum, i) => sum + (i.total_paise ?? 0), 0),
          unit: 'paise',
        });

        charts.push({ key: 'invoicesByState', kind: 'bar', rows: byField(invoices, 'state'), labels: 'state' });

        // The oldest unpaid ones, named, because "₹4,13,000 outstanding" is
        // a number and "INV-2026-0441, 29 days" is something to do today.
        const oldest = [...open].sort(
          (a, b) => new Date(a.created_at) - new Date(b.created_at)).slice(0, 6);
        if (oldest.length) {
          blocks.push({
            key: 'oldestUnpaid',
            rows: oldest.map((i) => ({
              ref: i.ref,
              name: i.ref,
              value: owed(i),
              unit: 'paise',
              days: Math.max(0, Math.round((Date.now() - new Date(i.created_at)) / 86400000)),
            })),
            more: Math.max(0, open.length - oldest.length),
          });
        }
      }

      // What was actually collected, which is the figure an accountant is
      // asked for and the one a partner checks against their own bank.
      const receipts = await rowsOf('payments');
      if (receipts && mayRead('money') && hasScreen('M22')) {
        const inRangeReceipts = receipts.filter(
          (p) => p.created_at >= range.from && p.created_at <= range.to);
        // The same number, named from where the reader sits.
        //
        // Gaurav, 07-12-2026, looking at Coastal Dental Supplies' own home:
        // "there is a channel partner, and on his screen I can see collected
        // four lakh ninety five thousand six hundred. So what is this
        // collected? Since he is a channel partner, that is the spent
        // amount. For Namrata it is collected, not for the channel partner."
        //
        // Exactly right, and it is the kind of mistake that only shows up
        // when somebody sits in the other chair. "Collected" is our word for
        // our side of the table: the money came in. The partner's scope
        // already means the figure is their own receipts and nobody else's,
        // so the number was never wrong — the label was written by the
        // people who receive the money and shown to the people who send it.
        //
        // A partner reading "Collected ₹4,95,600" on their own screen has to
        // work out whose collection it is before they can read their own
        // payments, and some of them will read it as money owed to them.
        const theirOwnMoney = isFor('partner');
        period.push({
          key: theirOwnMoney ? 'moneyPaid' : 'moneyCollected',
          value: inRangeReceipts.reduce((sum, p) => sum + (p.amount_paise ?? 0), 0),
          unit: 'paise',
        });
        charts.push({
          key: theirOwnMoney ? 'paidOverTime' : 'collectedOverTime',
          kind: 'line',
          ...overTime(inRangeReceipts, 'created_at', range),
        });

        // A payment that reached the bank and found no invoice is the one
        // thing in the money that nobody is told about by any other screen.
        const unmatched = receipts.filter((p) => !p.invoice_id && p.state !== 'reversed');
        if (unmatched.length && isFor('accounts', 'admin')) {
          waiting.push({ key: 'paymentsUnmatched', count: unmatched.length, module: 'M22', tone: 'warn' });
        }
      }

      // ---- dispatch --------------------------------------------------------
      //
      // Also new on 07-12-2026, and the reason a dispatcher's home said
      // nothing at all: there was no block for the area their whole day is
      // in. Four screens' worth of menu and an empty dashboard above it.
      // What a channel partner sees of dispatch, which is not what dispatch
      // sees.
      //
      // Gaurav, 07-12-2026, on Coastal Dental Supplies' own home: "remove
      // the handed to the courier, because channel partner has nothing to do
      // with the courier... instead make it dispatched. So he should see a
      // count of the cases dispatched and the cases delivered."
      //
      // A box and a consignment are our packing and our courier contract. A
      // partner has a case, and the two questions they have about it are
      // whether it has left us and whether it has arrived. Counting boxes on
      // their screen asks them to learn our units before they can read their
      // own position — and "handed to the courier" is a sentence about an
      // act they are not party to.
      //
      // So the same two facts, counted off their own cases, which is the
      // thing they already think in.
      const partnerReads = isFor('partner');
      const theirCases = partnerReads ? (await rowsOf('cases') ?? []) : [];
      if (partnerReads && hasScreen('M10')) {
        period.push({
          key: 'casesDispatched',
          value: theirCases.filter((c) => c.state === 'dispatched'
            && c.state_changed_at >= range.from && c.state_changed_at <= range.to).length,
        });
        period.push({
          key: 'casesDelivered',
          value: theirCases.filter((c) => c.state === 'delivered'
            && c.state_changed_at >= range.from && c.state_changed_at <= range.to).length,
        });
      }

      const boxes = await rowsOf('boxes');
      if (!partnerReads && boxes && mayRead('dispatch') && hasScreen('M20')) {
        now.push({ key: 'boxesBuilding', value: boxes.filter((b) => b.state === 'building').length });
        now.push({ key: 'boxesClosed', value: boxes.filter((b) => b.state === 'closed').length });
        period.push({
          key: 'boxesHandedOver',
          value: boxes.filter((b) => b.state === 'handed_over'
            && b.updated_at >= range.from && b.updated_at <= range.to).length,
        });
        charts.push({ key: 'boxesByState', kind: 'bar', rows: byField(boxes, 'state'), labels: 'state' });

        // A box being built with no photograph on it cannot be closed, and
        // the dispatcher finds that out by pressing a disabled button. Here
        // it is before they go looking.
        const noPhoto = boxes.filter((b) => b.state === 'building' && !b.pack_photo);
        if (noPhoto.length && isFor('dispatch', 'factory_head', 'admin')) {
          waiting.push({ key: 'boxesNoPhoto', count: noPhoto.length, module: 'M20' });
        }
      }

      const consignments = await rowsOf('consignments');
      if (!partnerReads && consignments && mayRead('dispatch') && hasScreen('M21')) {
        const out = consignments.filter((c) => !['delivered', 'returned', 'lost'].includes(c.state));
        now.push({ key: 'consignmentsOut', value: out.length });
        period.push({
          key: 'consignmentsDelivered',
          value: consignments.filter((c) => c.state === 'delivered'
            && c.updated_at >= range.from && c.updated_at <= range.to).length,
        });
        charts.push({ key: 'consignmentsByState', kind: 'bar', rows: byField(consignments, 'state'), labels: 'state' });
      }

      // ---- the factory floor ---------------------------------------------
      //
      // Added 07-12-2026 with M30. The factory head's home said how many
      // batches were running and nothing about whether the factory was
      // keeping its promise, which is the one number he is asked for. Both
      // figures are counted off the cases themselves, and the clock is read
      // from when each was released — so a case that has moved on since does
      // not look newer than it is.
      const inFactory = await rowsOf('cases', { state: { $in: ['released', 'in_production'] } });
      if (inFactory && mayRead('production') && hasScreen('M30')) {
        now.push({ key: 'casesInFactory', value: inFactory.length });

        const releases = (await rowsOf('audit_events', { entity: 'case', after: 'released' },
          { limit: 4000 })) ?? [];
        const releasedOn = new Map();
        for (const e of releases) {
          const at = e.at ?? e.created_at;
          if (!at) continue;
          const had = releasedOn.get(e.entity_ref);
          if (!had || new Date(at) < new Date(had)) releasedOn.set(e.entity_ref, at);
        }
        const day = 24 * 60 * 60 * 1000;
        const overdue = inFactory.filter((c) => {
          // The audit trail first, for every state. A case sitting in
          // `released` usually carries `state_changed_at` saying exactly
          // when — but not always: anything seeded, imported or moved before
          // that field existed has none, and reading it first made those
          // cases ageless. The board said nothing was late while the turn
          // list beside it said one case was twenty days old.
          const took = releasedOn.get(String(c.ref))
            ?? c.state_changed_at ?? c.updated_at ?? c.created_at;
          if (!took) return false;
          // Working days, as on the factory floor itself. The two used to
          // disagree: this one counted calendar days, so a case could be
          // flagged late here and be inside its promise on the floor.
          return workingDaysBetween(took, Date.now()) > SETTINGS.factory_days;
        });
        now.push({ key: 'casesPastFactoryDays', value: overdue.length, tone: 'warn' });
        if (overdue.length && isFor('factory_head', 'production_head', 'admin')) {
          waiting.push({ key: 'casesPastFactoryDays', count: overdue.length, module: 'M30' });
        }
      }

      // ---- leads ---------------------------------------------------------
      const leadFilter = picked.source ? { source: picked.source } : {};
      const leads = await rowsOf('leads', leadFilter);
      if (leads && mayRead('leads')) {
        const came = leads.filter((l) => l.created_at >= range.from && l.created_at <= range.to);
        period.push({ key: 'leadsIn', value: came.length });
        period.push({ key: 'leadsWon', value: came.filter((l) => l.state === 'won').length });
        now.push({ key: 'leadsOpen', value: leads.filter((l) => !['won', 'lost'].includes(l.state)).length });

        charts.push({ key: 'leadsOverTime', kind: 'line', ...overTime(came, 'created_at', range) });
        charts.push({ key: 'leadsByState', kind: 'bar', rows: byField(leads, 'state'), labels: 'state' });
        charts.push({
          key: 'leadsBySource',
          kind: 'bar',
          rows: byField(came, 'source', { known: LEAD_SOURCES }),
          labels: 'source',
        });

        filters.push({ key: 'source', values: LEAD_SOURCES, labels: 'source' });
      }

      // ---- whose turn it is ---------------------------------------------
      //
      // Rebuilt 06-12-2026. Everything above counts; this part obliges.
      //
      // The old list was pushed to from inside each area's block, which
      // meant it was derived from **what the role may read** rather than
      // from what the role owes. Six roles were told to approve five
      // dentists and only Admin may approve one; the dentist, the planner,
      // the partner and the production head — the four people whose whole
      // job is a queue — were each told nothing was waiting on them.
      //
      // So the list now comes from `waitingFor`, which reads the turn off
      // each record's own state and relationships, and keeps only the turns
      // this person actually holds. Every row it reads has already been
      // through `scope`, so a turn can never name a record its reader may
      // not see.
      //
      // Collections out of phase are skipped: their routes answer 503 and a
      // turn pointing at a screen that refuses to open is the same defect
      // in a new place.
      const turnRows = {};
      for (const entity of Object.keys(TURNS)) {
        const collection = TURN_COLLECTION[entity];
        if (!collection || OFF_IN_PHASE_1.has(collection)) continue;
        // Only the states that are somebody's move are worth reading.
        const states = Object.keys(TURNS[entity]);
        const rows = await rowsOf(collection, { state: { $in: states } }, { limit: 2000 });
        if (rows?.length) turnRows[entity] = rows;
      }

      for (const line of waitingFor(u, turnRows)) waiting.push(line);

      res.json({
        role: u.role,
        on: new Date(),
        range: {
          key: range.key,
          // What was asked for, which is not always what was used. The
          // screen needs this to keep the date fields on display while they
          // are still being filled in.
          asked: range.asked ?? range.key,
          from: range.from,
          to: range.to,
          fellBack: range.fellBack ?? false,
        },
        applied: picked,
        filters,
        waiting,
        period,
        now,
        charts: charts.filter((c) => c.rows?.length),
        blocks,
      });
    } catch (e) { next(e); }
  });

  return r;
}
