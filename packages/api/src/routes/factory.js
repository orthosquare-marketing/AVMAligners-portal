// M30 · The factory floor.
//
// Manthan runs six departments and had six screens: print orders, batches,
// quality, stock, boxes, consignments. Each one answers for its own
// department and none of them answers the question he actually asks, which is
// where every case in the factory stands this morning and which ones are
// late. He was reading six lists and holding the join in his head.
//
// So: one row per case in the factory, one column per department, and the
// clock. Nothing here is stored. The departments' stages are counted from the
// rows that exist — the print orders, batches, quality results, boxes and
// consignments that hang off the case — because a second copy of a stage is a
// stage that can drift from the record it describes. The seven-day clock is
// read from when the case entered `released`, which is the audit trail's to
// say and not a field anybody can edit.
//
// It is a reading screen. Every department still moves its own records on its
// own screen, where the guards are.

import { Router } from 'express';

import { SETTINGS, workingDaysBetween } from '@avm/core';

import { authorize, withScope, needsModule } from '../middleware.js';

// The factory owns a case from the moment the partner releases it until the
// courier has it. `delivered` and after are somebody else's board.
const IN_THE_FACTORY = ['released', 'in_production', 'dispatched'];

// Seven days, as the factory promises — one number, in the settings, read by
// this board and by anybody quoting a date.
const FACTORY_DAYS = SETTINGS.factory_days;

const DAY = 24 * 60 * 60 * 1000;
// Working days, not calendar days. Until 07-12-2026 this was calendar days,
// so a case released on the Friday before a long weekend showed as late
// before the floor had had three working days on it — and a board that cries
// late is a board the floor stops reading.
const daysBetween = (from, to, holidays = []) => workingDaysBetween(from, to, holidays);

/**
 * When the factory took this case on.
 *
 * The audit trail is the only honest answer: a case that has moved on from
 * `released` no longer carries the date it was released, and `updated_at`
 * moves every time anybody touches anything. A case still sitting in
 * `released` is the one exception, and there `state_changed_at` says it
 * exactly, so no audit read is needed for it.
 */
async function releasedAt(req, c) {
  // The trail first, whatever state the case is in. Reading
  // `state_changed_at` for a case still in `released` looks like a free
  // shortcut and is not: a case seeded, imported, or moved before that field
  // existed carries none, and the board then treats it as ageless — which is
  // how the first version of this screen reported nothing late while the turn
  // list beside it said one case was twenty days old.
  const { rows } = await req.db.find('audit_events', {
    entity: 'case', entity_ref: String(c.ref), after: 'released',
  }, { limit: 5, sort: { at: 1 } });
  return rows[0]?.at ?? c.state_changed_at ?? c.updated_at ?? c.created_at ?? null;
}

/** What one department has to say about one case, counted from its rows. */
const stage = (rows) => {
  if (!rows.length) return { state: null, count: 0 };
  // The furthest a department has got is what the floor wants to know, and
  // "furthest" for a set of sibling rows is simply the last state reached.
  const latest = rows.reduce((a, b) => (
    new Date(b.state_changed_at ?? b.created_at ?? 0) > new Date(a.state_changed_at ?? a.created_at ?? 0) ? b : a
  ));
  return { state: latest.state ?? null, count: rows.length, at: latest.state_changed_at ?? latest.created_at ?? null };
};

export function factoryFloorRoutes() {
  const r = Router();
  r.use(needsModule('M30'), withScope('cases'));

  r.get('/', authorize('production', 'read'), async (req, res, next) => {
    try {
      const { rows: cases } = await req.db.find(
        'cases', req.scoped({ state: { $in: IN_THE_FACTORY } }), { limit: 300, sort: { needed_by: 1 } });

      const now = new Date().toISOString();
      const out = [];

      for (const c of cases) {
        const id = String(c._id);
        const [printing, batches, quality, boxes, consignments] = await Promise.all([
          req.db.find('print_orders', { case_id: id }, { limit: 50 }),
          req.db.find('batches', { case_id: id }, { limit: 50 }),
          req.db.find('quality_results', { case_id: id }, { limit: 50 }),
          req.db.find('boxes', { case_id: id }, { limit: 50 }),
          req.db.find('consignments', { case_id: id }, { limit: 50 }),
        ]);

        const took = await releasedAt(req, c);
        const days = took ? daysBetween(took, now) : null;
        // A case out of the door is not late however long it took: the clock
        // is there to find work that is still sitting somewhere.
        const late = c.state !== 'dispatched' && days !== null && days > FACTORY_DAYS;

        // Who is holding it now. The state says it for the two ends; in
        // between, the furthest department with rows is the holder.
        const departments = {
          printing: stage(printing.rows),
          production: stage(batches.rows),
          quality: stage(quality.rows),
          packing: stage(boxes.rows),
          dispatch: stage(consignments.rows),
        };
        const order = ['dispatch', 'packing', 'quality', 'production', 'printing'];
        const holder = order.find((k) => departments[k].state) ?? null;

        out.push(req.redact({
          ...c,
          // Never a database id in front of anybody: the case is its
          // reference and the departments are their stages.
          _id: undefined,
          ref: c.ref,
          state: c.state,
          needed_by: c.needed_by ?? null,
          released_at: took,
          days_in_factory: days,
          days_left: days === null ? null : FACTORY_DAYS - days,
          late,
          holder,
          departments,
        }));
      }

      res.json({
        rows: out,
        total: out.length,
        late: out.filter((x) => x.late).length,
        factory_days: FACTORY_DAYS,
      });
    } catch (e) { next(e); }
  });

  return r;
}
