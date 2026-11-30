// The four things every record carries, written once here.
//
// The data model doc says these cannot be added later without lying about the
// records already written, which is exactly right: a created_by column added
// in March is empty for everything made in February, and no auditor will
// accept "we started recording it later" for a device record. So they go in
// from the first line, in shared code, with no exceptions.
//
//   1. stamp       who made it, who last touched it, when
//   2. soft state  there is no delete; an ending is a state, with a reason
//   3. scope       who it belongs to, so the query can be narrowed
//   4. trace keys  carried forward at each step, so the whole chain is one query
//
// Nothing in here writes anything by itself. The models compose these
// fragments; the services call stamp() and appendOnly() and nothing else.

import mongoose from 'mongoose';
import { LIFECYCLES } from '@avm/core';

const { Schema } = mongoose;

// --- 1. stamp --------------------------------------------------------------

export const STAMP = {
  created_at: { type: Date, default: Date.now, required: true, immutable: true },
  created_by: { type: String, required: true, immutable: true },
  updated_at: { type: Date, default: Date.now },
  updated_by: { type: String },
};

// --- 2. soft state ---------------------------------------------------------
// The allowed states come from the spine, so a state string cannot be
// introduced by a typo in a model: mongoose refuses anything not in the
// lifecycle table.

export function softState(entity) {
  const spec = LIFECYCLES[entity];
  if (!spec) throw new Error(`No lifecycle for ${entity}. Add it to the spine first.`);
  return {
    state: { type: String, enum: spec.states, default: spec.start, required: true, index: true },
    state_changed_at: { type: Date, default: Date.now },
    state_changed_by: { type: String },
    state_reason: { type: String, default: null },
  };
}

// --- 3. scope --------------------------------------------------------------
// A record belongs to a partner, or a territory, or a station. Whichever it
// is, it is indexed, because every single query this system runs is narrowed
// by it and an unindexed scope is a slow portal that gets slower as it grows.

export const PARTNER_SCOPE = {
  partner_id: { type: String, required: true, index: true },
};

export const TERRITORY_SCOPE = {
  territory: { type: String, index: true },
  owner_id: { type: String, index: true },
};

export const STATION_SCOPE = {
  station: { type: String, index: true },
};

// --- 4. trace keys ---------------------------------------------------------
// What makes the whole-chain query one query instead of a reconciliation
// exercise. A box knows its case. A batch knows its lots. A consignment knows
// its box. Asked "which cases used LOT-2611-B", the answer is a find, not an
// afternoon.

export const TRACE = {
  case_id: { type: String, index: true },
  plan_id: { type: String, index: true },
  // No `index: true` here: the index on lot_ids is declared once, with the
  // rest of the trace indexes. Declaring it in both places asks MongoDB to
  // build the same index twice and the second request is an error.
  lot_ids: { type: [String], default: undefined },
  set_ids: { type: [String], default: undefined },
  batch_id: { type: String, index: true },
  box_id: { type: String, index: true },
  consignment_id: { type: String, index: true },
};

// ---------------------------------------------------------------------------
// Append-only
// ---------------------------------------------------------------------------
// A register is evidence. Once written it is never changed and never removed.
//
// The old model said so in a comment. A comment is not a guarantee: anybody
// adding a route next year has no way of knowing, and a stray updateOne in a
// migration script leaves no trace of what it overwrote. These hooks refuse
// at the model, so there is no path through the application that can do it —
// and the Atlas database user for these collections holds no update or delete
// rights either, so there is no path around the application.
//
// A correction is a new row that names the row it corrects (`corrects`). The
// wrong row stays. That is what an auditor reads, and it is also what makes a
// mistake visible rather than quietly tidied away.

const WRITE_OPS = [
  'updateOne', 'updateMany', 'replaceOne',
  'findOneAndUpdate', 'findOneAndReplace',
  'deleteOne', 'deleteMany', 'findOneAndDelete', 'findOneAndRemove',
];

export class AppendOnlyError extends Error {
  constructor(collection, op) {
    super(
      `${collection} is a register: it is written once and never changed. ` +
      `${op} is refused. To correct a row, write a new one naming the row it corrects.`,
    );
    this.name = 'AppendOnlyError';
    this.code = 'APPEND_ONLY';
    this.collection = collection;
    this.op = op;
  }
}

export function appendOnly(schema, collection) {
  // Every query that would change or remove a row.
  for (const op of WRITE_OPS) {
    schema.pre(op, function () {
      throw new AppendOnlyError(collection, op);
    });
  }

  // And the document path: save() on something already saved is an update.
  schema.pre('save', function () {
    if (!this.isNew) throw new AppendOnlyError(collection, 'save');
  });

  // Bulk writes go round query middleware, so they are closed off too.
  schema.pre('bulkWrite', function (next, ops = []) {
    const bad = ops.find((o) => !o.insertOne);
    if (bad) throw new AppendOnlyError(collection, Object.keys(bad)[0]);
    next();
  });

  schema.set('strict', 'throw');
  schema._avm_append_only = true;
  return schema;
}

/** True for a schema that has had appendOnly() applied. Used by the test that
 *  checks nobody added a register without protecting it. */
export function isAppendOnly(schema) {
  return schema._avm_append_only === true;
}

// ---------------------------------------------------------------------------
// Helpers the services use
// ---------------------------------------------------------------------------

/** Fields to set when creating. */
export function stampNew(user, now = new Date()) {
  return { created_at: now, created_by: user.id ?? user.role, updated_at: now, updated_by: user.id ?? user.role };
}

/** Fields to set when changing. created_by and created_at are immutable, so
 *  mongoose drops any attempt to include them. */
export function stampTouch(user, now = new Date()) {
  return { updated_at: now, updated_by: user.id ?? user.role };
}

/** Money is an integer number of paise, everywhere, with no exceptions.
 *  A float rupee amount is how a statement ends up eight paise out and
 *  nobody can say which invoice did it. */
export const paise = (opts = {}) => ({
  type: Number,
  default: 0,
  validate: {
    validator: Number.isInteger,
    message: 'Money is held as a whole number of paise.',
  },
  ...opts,
});
