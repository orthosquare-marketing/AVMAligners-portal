// Stock, material lots and purchase.
//
// A lot is the unit that matters. Everything the factory makes is traced back
// to one, which is why a lot is never released into use without its test
// certificate and never deleted however long it has been exhausted — the lot
// stays searchable forever, because a tray made from it is in somebody's
// mouth for eighteen months.

import { Router } from 'express';
import { z } from 'zod';

import { move, makeRef , seqKey } from '@avm/core';
import { authorize, authorizeMove, withScope, needsModule, notYours } from '../middleware.js';
import { list, create } from '../handlers.js';

const validate = (schema) => (req, res, next) => {
  const r = schema.safeParse(req.body);
  if (!r.success) return next(r.error);
  req.body = r.data;
  next();
};

const rupeesToPaise = (rupees) => Math.round(Number(rupees) * 100);

// ---------------------------------------------------------------------------
// M18 · Stock and material lots
// ---------------------------------------------------------------------------

export function lotRoutes() {
  const r = Router();
  r.use(needsModule('M18'), withScope('material_lots'));

  r.get('/', authorize('stock', 'read'),
    // Oldest first, so the lot nearest its expiry is the one issued next.
    list({ filterable: ['state', 'item', 'supplier'], sort: { expiry: 1 } }));

  r.get('/:ref', authorize('stock', 'read'), async (req, res, next) => {
    try {
      const found = await req.db.findOne('material_lots', req.scoped({ ref: req.params.ref }));
      if (!found) return notYours(res);
      res.json(req.redact(found));
    } catch (e) { next(e); }
  });

  r.post('/:ref/state', authorizeMove('stock'),
    validate(z.object({ to: z.string().min(1), reason: z.string().optional() })),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('material_lots', req.scoped({ ref: req.params.ref }));
        if (!found) return notYours(res);

        const out = move('material_lot', found, req.body.to, req.user, { reason: req.body.reason });
        if (!out.ok) {
          const status = out.code === 'NOT_YOURS_TO_MOVE' ? 403 : 409;
          return res.status(status).json({ error: out.reason, code: out.code });
        }

        const updated = await req.db.update('material_lots', { _id: found._id }, {
          ...out.patch, updated_at: new Date(), updated_by: req.user.id,
        });
        await req.audit(out.audit.action, 'material_lot', found.ref, {
          before: out.audit.before, after: out.audit.after, reason: req.body.reason,
        });
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  return r;
}

export function stockItemRoutes() {
  const r = Router();
  r.use(needsModule('M18'), withScope('stock_items'));

  /**
   * How much is actually on the shelf.
   *
   * Counted from the lots, every time, rather than kept as a running total on
   * the item. A running total is a second place the truth lives: it drifts
   * the first time a receipt or an issue does not update it, and a shortage
   * list built on a drifted number is worse than no list, because people
   * trust it. The lots already carry what is left of each of them, so the
   * item's figure is their sum and cannot disagree with them.
   *
   * Only the states that are actually on the shelf count. A lot on hold or
   * scrapped is in the building and not available, which is the distinction
   * that matters when somebody is deciding whether to order more.
   */
  const ON_SHELF = ['received', 'in_use', 'low'];

  async function onHandByItem(req) {
    const { rows } = await req.db.find('material_lots', req.scoped({}), { limit: 1000 });
    const total = {};
    for (const lot of rows) {
      if (!ON_SHELF.includes(lot.state)) continue;
      total[lot.item] = (total[lot.item] ?? 0) + (lot.quantity_left ?? 0);
    }
    return total;
  }

  r.get('/', authorize('stock', 'read'), async (req, res, next) => {
    try {
      const [{ rows, total }, onHand] = await Promise.all([
        req.db.find('stock_items', req.scoped({}), { limit: 500, sort: { name: 1 } }),
        onHandByItem(req),
      ]);
      res.json({
        rows: rows.map((s) => ({ ...req.redact(s), on_hand: onHand[s.code] ?? 0 })),
        total,
      });
    } catch (e) { next(e); }
  });

  /** What needs ordering. Worked out here rather than left to somebody
   *  noticing, because the day stores notices is usually the day production
   *  stops. */
  r.get('/low', authorize('stock', 'read'), async (req, res, next) => {
    try {
      const [{ rows }, onHand] = await Promise.all([
        req.db.find('stock_items', req.scoped({}), { limit: 500 }),
        onHandByItem(req),
      ]);
      const low = rows
        .map((s) => ({
          code: s.code, name: s.name, unit: s.unit,
          on_hand: onHand[s.code] ?? 0, reorder_level: s.reorder_level ?? 0,
        }))
        .filter((s) => s.on_hand <= s.reorder_level);
      res.json({ rows: low, total: low.length });
    } catch (e) { next(e); }
  });

  r.post('/', authorize('stock', 'create'),
    validate(z.object({
      code: z.string().min(1),
      name: z.string().min(2),
      unit: z.string().min(1),
      reorder_level: z.number().nonnegative(),
      location: z.string().optional(),
    })),
    create({ entity: null, refKind: null, scopeField: null }));   // a stock item has no lifecycle

  return r;
}

// ---------------------------------------------------------------------------
// M19 · Purchase
// ---------------------------------------------------------------------------

export function purchaseRoutes() {
  const r = Router();
  r.use(needsModule('M19'), withScope('purchase_orders'));

  r.get('/', authorize('stock', 'read'),
    list({ filterable: ['state', 'vendor_name'], sort: { created_at: -1 } }));

  r.post('/', authorize('stock', 'create'),
    validate(z.object({
      vendor_name: z.string().min(2),
      requisition_ref: z.string().nullish(),
      lines: z.array(z.object({
        item: z.string().min(1),
        quantity: z.number().positive(),
        unit: z.string().min(1),
        rupees_each: z.number().nonnegative(),
      })).min(1),
      tax_rupees: z.number().nonnegative().default(0),
      delivery_date: z.coerce.date().nullish(),
    })),
    async (req, res, next) => {
      try {
        const now = new Date();
        const year = now.getFullYear();
        const seq = await req.db.nextSeq(seqKey('purchase_order', now));
        req.body.ref = makeRef('purchase_order', seq, { year });

        req.body.lines = req.body.lines.map((l) => ({
          item: l.item,
          quantity: l.quantity,
          unit: l.unit,
          rate_paise: rupeesToPaise(l.rupees_each),
          amount_paise: rupeesToPaise(l.rupees_each) * l.quantity,
        }));
        req.body.tax_paise = rupeesToPaise(req.body.tax_rupees);
        delete req.body.tax_rupees;
        req.body.total_paise = req.body.lines.reduce((t, l) => t + l.amount_paise, 0)
          + req.body.tax_paise;

        return create({ entity: null, refKind: null, scopeField: null, initialState: 'draft' })(req, res, next);
      } catch (e) { next(e); }
    });

  /** Approval. A capital purchase is Management's; everything else is Admin's.
   *  The threshold is an undecided setting, so until somebody decides it, any
   *  order above nothing needs the higher approval — which is the safe way
   *  round for a number nobody has set. */
  r.post('/:ref/approve', authorize('stock', 'approve'),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('purchase_orders', req.scoped({ ref: req.params.ref }));
        if (!found) return notYours(res);
        if (found.state !== 'draft') {
          return res.status(409).json({ error: 'Only a draft is approved.', code: 'WRONG_STATE' });
        }

        const updated = await req.db.update('purchase_orders', { _id: found._id }, {
          state: 'approved',
          state_changed_at: new Date(),
          state_changed_by: req.user.id,
          approved_by: req.user.id,
          updated_at: new Date(),
          updated_by: req.user.id,
        });
        await req.audit('purchase_order.approve', 'purchase_order', found.ref, { after: 'approved' });
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  /**
   * Goods receipt. Writes R06, and makes the lot.
   *
   * A lot arrives in 'received', not 'in_use'. It takes a deliberate release,
   * and the release needs the test certificate. Material that turns up
   * without its paperwork sits in stores until the paperwork does.
   */
  r.post('/:ref/receive', authorize('stock', 'update'),
    validate(z.object({
      item: z.string().min(1),
      lot_number: z.string().min(1),
      quantity: z.number().positive(),
      unit: z.string().min(1),
      condition: z.enum(['good', 'damaged', 'short', 'rejected']),
      test_certificate: z.string().nullish(),
      expiry: z.coerce.date().nullish(),
      location: z.string().optional(),
    })),
    async (req, res, next) => {
      try {
        const po = await req.db.findOne('purchase_orders', req.scoped({ ref: req.params.ref }));
        if (!po) return notYours(res);
        if (po.state === 'draft') {
          return res.status(409).json({
            error: 'Nothing is received against an unapproved order.', code: 'WRONG_STATE',
          });
        }

        const now = new Date();
        const seq = await req.db.nextSeq(seqKey('lot', now));
        const lotRef = makeRef('lot', seq, { date: now });

        const lot = await req.db.insert('material_lots', {
          ref: lotRef,
          item: req.body.item,
          lot_number: req.body.lot_number,
          supplier: po.vendor_name,
          received_at: now,
          expiry: req.body.expiry ?? null,
          quantity: req.body.quantity,
          quantity_left: req.body.quantity,
          unit: req.body.unit,
          test_certificate: req.body.test_certificate ?? null,
          location: req.body.location ?? null,
          state: 'received',
          state_changed_at: now,
          state_changed_by: req.user.id,
          created_at: now,
          created_by: req.user.id,
          updated_at: now,
          updated_by: req.user.id,
        });

        await req.db.insert('goods_receipts', {
          at: now,
          purchase_order_ref: po.ref,
          vendor_name: po.vendor_name,
          item: req.body.item,
          lot_ref: lotRef,
          quantity: req.body.quantity,
          unit: req.body.unit,
          condition: req.body.condition,
          test_certificate: req.body.test_certificate ?? null,
          expiry: req.body.expiry ?? null,
          lot_ids: [String(lot._id)],
          actor_id: req.user.id,
          actor_role: req.user.role,
          actor_name: req.user.name,
          created_by: req.user.id,
          release: req.release,
        });

        await req.db.update('purchase_orders', { _id: po._id }, {
          state: 'part_received',
          state_changed_at: now,
          state_changed_by: req.user.id,
          updated_at: now,
          updated_by: req.user.id,
        });

        await req.audit('goods.receipt', 'purchase_order', po.ref, { after: lotRef });

        res.status(201).json({
          ...req.redact(lot),
          note: req.body.test_certificate
            ? 'Received. Release it into use when stores are ready.'
            : 'Received without a test certificate, so it cannot be released into use yet.',
        });
      } catch (e) { next(e); }
    });

  return r;
}
