// Print orders, batches, station scans and machines.
//
// This is where the chain is actually built. Everything before it is paper;
// from here on there are trays, and a tray that cannot be traced back to an
// approval, a lot and a machine is a tray that cannot be sold.
//
// The scan is the unit of truth. One row per set per station, written to R03
// and never changed, carrying the machine, the operator, the time and the
// version of the work instruction that was on the floor at that moment. That
// last field is the one most systems leave out, and it is the one that makes
// a recall provable rather than merely plausible.

import { Router } from 'express';
import { z } from 'zod';

import { move, makeRef, seqKey, setRef, needsBrandKit, engagementOfDentist, engagementsOf } from '@avm/core';
import { authorize, authorizeMove, withScope, needsModule, notYours } from '../middleware.js';
import { list, create } from '../handlers.js';

const validate = (schema) => (req, res, next) => {
  const r = schema.safeParse(req.body);
  if (!r.success) return next(r.error);
  req.body = r.data;
  next();
};

/** What a guard needs to decide whether a batch may run. Gathered by the
 *  route, because the guards are pure and do not fetch. */
async function batchContext(req, batch) {
  const lotIds = batch.lot_ids ?? [];
  const lots = [];
  for (const id of lotIds) {
    const lot = await req.db.findOne('material_lots', { _id: id });
    if (lot) lots.push(lot);
  }
  const machine = batch.machine_id
    ? await req.db.findOne('machines', { _id: batch.machine_id })
    : null;

  const { rows: results } = await req.db.find(
    'quality_results', { batch_id: String(batch._id) }, { limit: 1000 });

  return { lots, machine, quality_results: results, now: new Date().toISOString() };
}

// ---------------------------------------------------------------------------
// M13 · Print orders
// ---------------------------------------------------------------------------

export function printOrderRoutes() {
  const r = Router();
  r.use(needsModule('M13'), withScope('print_orders'));

  r.get('/', authorize('production', 'read'),
    list({
      filterable: ['state', 'urgency'],
      with: ['case', 'patient'],
      byRef: { case: { from: 'cases', key: 'case_id' } },
      sort: { needed_by: 1 },
    }));

  /**
   * Raising an order. The plan is checked here as well as at the batch,
   * because a single check is a single thing to forget, and this is the first
   * moment anybody could start making something.
   */
  r.post('/', authorize('production', 'create'),
    validate(z.object({
      case_id: z.string().min(1),
      plan_id: z.string().min(1),
      arch: z.enum(['upper', 'lower', 'both']),
      set_from: z.number().int().min(1),
      set_to: z.number().int().min(1),
      type: z.enum(['new', 'refinement', 'remake']),
      needed_by: z.coerce.date().nullish(),
      urgency: z.enum(['normal', 'urgent']).default('normal'),
    })),
    async (req, res, next) => {
      try {
        if (req.body.set_to < req.body.set_from) {
          return res.status(400).json({ error: 'The last set cannot come before the first.' });
        }

        const plan = await req.db.findOne('plans', { _id: req.body.plan_id });
        if (!plan) return res.status(400).json({ error: 'No such plan.' });

        // The rule nothing works around.
        if (plan.state !== 'approved') {
          return res.status(409).json({
            error: 'Nothing is made for this case: its plan has no medicolegal approval.',
            code: 'GUARD',
          });
        }
        if (!plan.approval_id) {
          return res.status(409).json({
            error: 'This plan is marked approved but carries no sealed approval, which cannot be trusted.',
            code: 'GUARD',
          });
        }

        // The plan has to be this case's plan. Nothing checked that, so an
        // order could name case A and case B's approved plan — and then the
        // factory would make case B's trays against case A's record.
        if (String(plan.case_id) !== String(req.body.case_id)) {
          return res.status(409).json({
            error: 'That plan belongs to a different case.',
            code: 'GUARD',
          });
        }
        const theCase = await req.db.findOne('cases', { _id: req.body.case_id });
        if (!theCase) return res.status(400).json({ error: 'No such case.' });

        // The second gate on a white-label account. Trays and boxes for one
        // of these carry the partner's brand, so there has to be a brand to
        // carry — and an approved one, not a draft somebody is still
        // arguing about. The alternative is plain boxes that have to be
        // unpacked and done again.
        // Which brand goes on this, and is there one to put on it.
        //
        // Read from the **chair**, not the account: since 06-12-2026 one
        // partner can trade both ways, so "is this white label" has no
        // answer without knowing whose dentist the case came from. A chair
        // that does not say, on an account that trades both ways, is
        // refused rather than guessed — a box printed in the wrong brand is
        // unpacked and done again.
        const owner = await req.db.findOne('partners', { _id: theCase.partner_id });
        const chair = await req.db.findOne('dentists', { _id: theCase.dentist_id });
        // Only where the ambiguity is real. An account trading a single way
        // has nothing to decide, and one the portal cannot find at all is a
        // different fault from an undecided chair — refusing there would
        // turn a missing record into a production stoppage.
        if (engagementsOf(owner).length > 1 && !engagementOfDentist(owner, chair)) {
          return res.status(409).json({
            error: 'This account trades both as a distributor and as an OEM, and this '
              + 'chair does not say which way it is supplied. Set that on the dentist '
              + 'before anything is made for them.',
            code: 'GUARD',
          });
        }
        if (needsBrandKit(owner, chair)) {
          const kit = await req.db.findOne('brand_kits', {
            partner_id: String(owner._id), state: 'approved',
          });
          if (!kit) {
            return res.status(409).json({
              error: 'This is a white-label account with no approved brand kit. Nothing is printed in a brand nobody has signed off.',
              code: 'GUARD',
            });
          }
        }

        return create({
          entity: 'print_order',
          refKind: null,
          scopeField: null,
          // The rows for every tray this order covers, written with the
          // order itself. They are planned and unmade; what they give us
          // from this moment is a set that can be scanned, checked, packed
          // and asked about by name — and a count of what an order covers
          // that is the rows rather than a number somebody increments.
          after: async (rq, order) => {
            const { arch, set_from, set_to } = rq.body;
            const arches = arch === 'both' ? ['upper', 'lower'] : [arch];
            const now = new Date();
            for (const side of arches) {
              for (let n = set_from; n <= set_to; n += 1) {
                const ref = setRef(theCase.ref, side, n);
                // A remake order for trays that already exist is the same
                // trays coming round again, not new ones — upper seven of
                // this case is upper seven however many times it is made.
                // So the row is attached to the new order rather than
                // duplicated, which is also what makes this write safe to
                // repeat.
                const already = await rq.db.findOne('sets', { ref });
                if (already) {
                  await rq.db.update('sets', { _id: already._id }, {
                    print_order_id: String(order._id),
                    plan_id: String(plan._id),
                    state: 'planned',
                    state_changed_at: now,
                    state_changed_by: rq.user.id,
                    updated_at: now,
                    updated_by: rq.user.id,
                  });
                  continue;
                }
                await rq.db.insert('sets', {
                  ref,
                  print_order_id: String(order._id),
                  case_id: String(theCase._id),
                  plan_id: String(plan._id),
                  arch: side,
                  number: n,
                  made_count: 0,
                  state: 'planned',
                  state_changed_at: now,
                  state_changed_by: rq.user.id,
                  created_at: now,
                  created_by: rq.user.id,
                  updated_at: now,
                  updated_by: rq.user.id,
                });
              }
            }
          },
        })(req, res, next);
      } catch (e) { next(e); }
    });

  r.post('/:ref/state', authorizeMove('production'),
    validate(z.object({ to: z.string().min(1), reason: z.string().optional() })),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('print_orders', req.scoped({ _id: req.params.ref }));
        if (!found) return notYours(res);

        const plan = found.plan_id ? await req.db.findOne('plans', { _id: found.plan_id }) : null;
        const { rows: lots } = await req.db.find('material_lots', { state: 'in_use' }, { limit: 50 });

        const out = move('print_order', found, req.body.to, req.user, {
          reason: req.body.reason,
          plan,
          lots,
          // Counted from the trays that exist, not from a field. An order
          // with nothing made against it has every set still `planned`.
          sets_made: (await req.db.find('sets', {
            print_order_id: String(found._id), state: { $ne: 'planned' },
          }, { limit: 1000 })).total,
          quality_results: [],
        });
        if (!out.ok) {
          const status = out.code === 'NOT_YOURS_TO_MOVE' ? 403 : 409;
          return res.status(status).json({ error: out.reason, code: out.code });
        }

        const updated = await req.db.update('print_orders', { _id: found._id }, {
          ...out.patch, updated_at: new Date(), updated_by: req.user.id,
        });
        await req.audit(out.audit.action, 'print_order', found._id, {
          before: out.audit.before, after: out.audit.after, reason: req.body.reason,
        });
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  return r;
}

// ---------------------------------------------------------------------------
// M14 · Batches and station scans
// ---------------------------------------------------------------------------

export function batchRoutes() {
  const r = Router();
  r.use(needsModule('M14'), withScope('batches'));

  /**
   * How many sets this batch had rejected.
   *
   * Counted from R04, the quality register, and never stored. It *was*
   * stored — `batches.reject_count`, bumped by one each time quality
   * rejected a set — and the fifty-case run on 07-12-2026 called it what it
   * is: a second copy of a figure the rows already answer, against the rule
   * that where a figure can be counted it is counted. One increment lost to
   * a failed write, or one rejection reversed, and the stored number and the
   * real one part company with nothing on any screen to say which is right.
   *
   * Two hops, because the register names the set and the set names the
   * batch: the sets in this batch, then the reject rows against those sets.
   * The register is the evidence; this is a reading of it.
   */
  const countRejects = async (req, batches) => {
    if (!batches.length) return;
    const ids = batches.map((b) => String(b._id));
    const { rows: rejects } = await req.db.find(
      'quality_results', { batch_id: { $in: ids }, result: 'reject' }, { limit: 5000 });
    const tally = new Map();
    for (const q of rejects) {
      const key = String(q.batch_id);
      tally.set(key, (tally.get(key) ?? 0) + 1);
    }
    for (const b of batches) b.reject_count = tally.get(String(b._id)) ?? 0;
  };

  r.get('/', authorize('production', 'read'),
    list({
      filterable: ['state', 'machine_id', 'station'],
      sort: { started_at: -1 },
      enrich: countRejects,
    }));

  r.get('/:ref', authorize('production', 'read'), async (req, res, next) => {
    try {
      const found = await req.db.findOne('batches', req.scoped({ ref: req.params.ref }));
      if (!found) return notYours(res);

      const { rows: scans } = await req.db.find(
        'station_scans', { batch_id: String(found._id) }, { limit: 1000, sort: { at: 1 } });

      await countRejects(req, [found]);
      res.json({ ...req.redact(found), scans: scans.map((s) => req.redact(s)) });
    } catch (e) { next(e); }
  });

  r.post('/', authorize('production', 'create'),
    validate(z.object({
      machine_id: z.string().min(1),
      station: z.string().min(1),
      print_order_id: z.string().min(1),
      // Material is issued after the batch is opened, so this may be empty.
      lot_ids: z.array(z.string()).default([]),
    })),
    async (req, res, next) => {
      try {
        // A batch that points at no print order is a batch nothing can be
        // traced back through, which is the one thing this record exists for.
        const order = await req.db.findOne('print_orders', {
          $or: [{ _id: req.body.print_order_id }, { ref: req.body.print_order_id }],
        });
        if (!order) return res.status(400).json({ error: 'No such print order.' });
        if (!['scheduled', 'printing', 'quality'].includes(order.state)) {
          return res.status(409).json({
            error: `This print order is ${order.state}. A batch runs an order that has been scheduled.`,
            code: 'GUARD',
          });
        }

        const machine = await req.db.findOne('machines', {
          $or: [{ _id: req.body.machine_id }, { ref: req.body.machine_id }],
        });
        if (!machine) return res.status(400).json({ error: 'No such machine.' });

        req.body.print_order_id = String(order._id);
        req.body.machine_id = String(machine._id);
        // The case comes from the order and from nowhere else. It used to
        // be `req.body.case_id ?? order.case_id`, so a caller could send a
        // case its order never named and the batch would carry it — a batch
        // claiming work on a case that has no order behind it.
        req.body.case_id = order.case_id ?? null;

        const seq = await req.db.nextSeq(seqKey('batch'));
        req.body.ref = makeRef('batch', seq);
        req.body.operator_id = req.user.id;
        return create({ entity: 'batch', refKind: null, scopeField: null })(req, res, next);
      } catch (e) { next(e); }
    });

  /**
   * Issuing material. Writes R05 — which lot went into which batch — because
   * that single row is what turns "a lot went bad" into a list of exactly the
   * cases affected, instead of an afternoon of reconciliation.
   */
  r.post('/:ref/issue', authorize('stock', 'update'),
    validate(z.object({
      lot_id: z.string().min(1),
      quantity: z.number().positive(),
      unit: z.string().min(1),
    })),
    async (req, res, next) => {
      try {
        const batch = await req.db.findOne('batches', req.scoped({ ref: req.params.ref }));
        if (!batch) return notYours(res);

        const lot = await req.db.findOne('material_lots', { _id: req.body.lot_id });
        if (!lot) return res.status(400).json({ error: 'No such lot.' });
        if (lot.state !== 'in_use' && lot.state !== 'low') {
          return res.status(409).json({
            error: `Lot ${lot.ref} is ${lot.state} and cannot go into a batch.`,
            code: 'GUARD',
          });
        }
        if ((lot.quantity_left ?? 0) < req.body.quantity) {
          return res.status(409).json({
            error: `Lot ${lot.ref} has ${lot.quantity_left} ${lot.unit} left, less than the ${req.body.quantity} asked for.`,
          });
        }

        await req.db.insert('material_issues', {
          at: new Date(),
          lot_id: String(lot._id),
          lot_ref: lot.ref,
          item: lot.item,
          quantity: req.body.quantity,
          unit: req.body.unit,
          issued_to_batch: String(batch._id),
          batch_id: String(batch._id),
          case_id: batch.case_id ?? null,
          actor_id: req.user.id,
          actor_role: req.user.role,
          actor_name: req.user.name,
          created_by: req.user.id,
          release: req.release,
        });

        const left = (lot.quantity_left ?? 0) - req.body.quantity;
        await req.db.update('material_lots', { _id: lot._id }, {
          quantity_left: left,
          updated_at: new Date(),
          updated_by: req.user.id,
        });

        const lotIds = [...new Set([...(batch.lot_ids ?? []), String(lot._id)])];
        const updated = await req.db.update('batches', { _id: batch._id }, {
          lot_ids: lotIds, updated_at: new Date(), updated_by: req.user.id,
        });

        await req.audit('material.issue', 'batch', batch.ref, { after: lot.ref });
        res.status(201).json({ ...req.redact(updated), issued: req.body.quantity, left });
      } catch (e) { next(e); }
    });

  /**
   * A scan. One row per set per station, into R03, never changed.
   *
   * The work instruction and its version go on the row. A year from now,
   * "which instruction were the operators following when this tray was made"
   * has an answer, and it is not somebody's memory of which folder was on
   * the bench.
   */
  r.post('/:ref/scan', authorize('production', 'update'),
    validate(z.object({
      set_id: z.string().min(1),
      station: z.string().min(1),
      started_at: z.coerce.date().nullish(),
      finished_at: z.coerce.date().nullish(),
    })),
    async (req, res, next) => {
      try {
        const batch = await req.db.findOne('batches', req.scoped({ ref: req.params.ref }));
        if (!batch) return notYours(res);

        if (batch.state === 'held') {
          return res.status(409).json({
            error: 'This batch is on hold. Nothing goes through a station until it is released.',
            code: 'GUARD',
          });
        }
        if (batch.state === 'closed') {
          return res.status(409).json({ error: 'This batch is closed.', code: 'GUARD' });
        }

        const machine = await req.db.findOne('machines', { _id: batch.machine_id });
        if (!machine) return res.status(400).json({ error: 'This batch has no machine.' });
        if (machine.calibration_due && new Date(machine.calibration_due) < new Date()) {
          return res.status(409).json({
            error: `Machine ${machine.ref} is past its calibration date.`,
            code: 'GUARD',
          });
        }

        // Whatever instruction is live for this station right now.
        // The tray being scanned has to exist, and has to belong to the
        // order this batch is working. `set_id` was a free string checked
        // against nothing: a scan could name a set belonging to no order, no
        // batch and no case, and the register — which is permanent evidence
        // — would keep it.
        const tray = await req.db.findOne('sets', {
          $or: [{ _id: req.body.set_id }, { ref: req.body.set_id }],
        });
        if (!tray) return res.status(400).json({ error: 'No such set.' });
        if (String(tray.print_order_id) !== String(batch.print_order_id)) {
          return res.status(409).json({
            error: `Set ${tray.ref} belongs to a different print order.`,
            code: 'GUARD',
          });
        }

        const instruction = await req.db.findOne('documents', {
          station: req.body.station, state: 'live',
        });

        const scan = await req.db.insert('station_scans', {
          at: new Date(),
          set_id: String(tray._id),
          set_ref: tray.ref,
          station: req.body.station,
          machine_id: String(machine._id),
          machine_software_version: machine.software_version ?? null,
          started_at: req.body.started_at ?? null,
          finished_at: req.body.finished_at ?? null,
          work_instruction: instruction?.number ?? null,
          work_instruction_version: instruction?.version ?? null,
          batch_id: String(batch._id),
          case_id: batch.case_id ?? null,
          lot_ids: batch.lot_ids ?? [],
          set_ids: [String(tray._id)],
          actor_id: req.user.id,
          actor_role: req.user.role,
          actor_name: req.user.name,
          created_by: req.user.id,
          release: req.release,
        });

        await req.audit('station.scan', 'batch', batch.ref, { after: req.body.station });
        res.status(201).json(req.redact(scan));
      } catch (e) { next(e); }
    });

  // A batch is run by production and judged by quality, and the lifecycle
  // names both. The route asks for the write in either book and lets the
  // lifecycle's own `by` list decide, so an inspector can stop the line and
  // close a checked batch without being able to run one.
  r.post('/:ref/state',
    authorizeMove('production'),
    validate(z.object({ to: z.string().min(1), reason: z.string().optional() })),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('batches', req.scoped({ ref: req.params.ref }));
        if (!found) return notYours(res);

        const ctx = { ...(await batchContext(req, found)), reason: req.body.reason };
        const out = move('batch', found, req.body.to, req.user, ctx);
        if (!out.ok) {
          const status = out.code === 'NOT_YOURS_TO_MOVE' ? 403 : 409;
          return res.status(status).json({ error: out.reason, code: out.code });
        }

        const patch = { ...out.patch, updated_at: new Date(), updated_by: req.user.id };
        if (req.body.to === 'printing') patch.started_at = new Date();
        if (req.body.to === 'closed') patch.closed_at = new Date();

        const updated = await req.db.update('batches', { _id: found._id }, patch);
        await req.audit(out.audit.action, 'batch', found.ref, {
          before: out.audit.before, after: out.audit.after, reason: req.body.reason,
        });
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  return r;
}

// ---------------------------------------------------------------------------
// M15 · Machines
// ---------------------------------------------------------------------------

export function machineRoutes() {
  const r = Router();
  r.use(needsModule('M15'), withScope('machines'));

  r.get('/', authorize('production', 'read'),
    list({ filterable: ['state', 'type', 'station'], sort: { ref: 1 } }));

  r.post('/', authorize('production', 'approve'),
    validate(z.object({
      ref: z.string().min(2),
      type: z.enum(['printer', 'former', 'trimmer', 'cure']),
      station: z.string().min(1),
      software_version: z.string().nullish(),
      calibration_due: z.coerce.date().nullish(),
      next_service: z.coerce.date().nullish(),
    })),
    create({ entity: null, refKind: null, scopeField: null, initialState: 'idle' }));

  /** Calibration and service. Recorded against the machine, because a tray
   *  made on an uncalibrated machine is a tray with a question over it. */
  r.post('/:ref/calibrate', authorize('production', 'approve'),
    validate(z.object({
      calibrated_on: z.coerce.date(),
      next_due: z.coerce.date(),
      software_version: z.string().nullish(),
      note: z.string().optional(),
    })),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('machines', req.scoped({ ref: req.params.ref }));
        if (!found) return notYours(res);

        const updated = await req.db.update('machines', { _id: found._id }, {
          calibration_due: req.body.next_due,
          last_service: req.body.calibrated_on,
          software_version: req.body.software_version ?? found.software_version,
          updated_at: new Date(),
          updated_by: req.user.id,
        });
        await req.audit('machine.calibrate', 'machine', found.ref, {
          before: found.calibration_due, after: req.body.next_due,
        });
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  return r;
}
