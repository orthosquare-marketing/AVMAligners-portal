// The one seam between the rules and the database.
//
// Routes never touch mongoose. They take a store with six methods, and there
// are two implementations: mongoStore, which is what runs, and memoryStore,
// which is what the tests run against. That is the whole reason the route
// tests need nothing installed and nothing listening on 27017.
//
// This is not an abstraction for its own sake. It is narrow on purpose — six
// methods, no query builder, no chaining — because a seam wide enough to
// express anything is a second database layer to maintain. Anything a route
// cannot say in these six methods is a sign the route is doing too much.

import mongoose from 'mongoose';
import { isDenied } from '@avm/core';

// A denied scope fragment must never reach a database. It carries a key no
// document has, so it would match nothing anyway, but relying on that is
// relying on a coincidence: we check and return empty.
const blocked = (query) => isDenied(query);

// Fields a schema marks `select: false`. The database leaves them out unless
// they are asked for by name, and the stand-in below does the same, so code
// that forgets to ask fails a test here rather than at a sign-in screen.
// There is exactly one, and it is the password hash.
const WITHHELD = ['password_hash'];

const without = (doc) => {
  if (!doc) return doc;
  const out = { ...doc };
  for (const f of WITHHELD) delete out[f];
  return out;
};

export function mongoStore(models) {
  const of = (collection) => {
    const M = models[collection];
    if (!M) throw new Error(`No model for ${collection}`);
    return M;
  };

  // An id of the wrong shape names nothing, so a lookup by one finds nothing.
  // Mongoose raises a CastError instead, which a route reads as a fault and
  // answers "something went wrong" — when the honest answer is "no such
  // record", which is what the route is already written to handle and what
  // the in-memory store has always said.
  const nothingFound = (e, empty) => {
    if (e?.name === 'CastError') return empty;
    throw e;
  };

  return {
    name: 'mongo',

    async find(collection, query, { sort = { created_at: -1 }, skip = 0, limit = 25 } = {}) {
      if (blocked(query)) return { rows: [], total: 0 };
      const M = of(collection);
      try {
        const [rows, total] = await Promise.all([
          M.find(query).sort(sort).skip(skip).limit(limit).lean(),
          M.countDocuments(query),
        ]);
        return { rows, total };
      } catch (e) { return nothingFound(e, { rows: [], total: 0 }); }
    },

    // `secret: true` is how the sign-in path asks for the password hash,
    // which the schema otherwise withholds. Nothing else passes it, and the
    // hash never leaves auth.js.
    async findOne(collection, query, { secret = false } = {}) {
      if (blocked(query)) return null;
      const q = of(collection).findOne(query);
      if (secret) q.select(`+${WITHHELD.join(' +')}`);
      try {
        return await q.lean();
      } catch (e) { return nothingFound(e, null); }
    },

    async insert(collection, doc) {
      const created = await of(collection).create(doc);
      return created.toObject();
    },

    async update(collection, query, patch) {
      if (blocked(query)) return null;
      try {
        return await of(collection).findOneAndUpdate(query, { $set: patch }, { new: true }).lean();
      } catch (e) { return nothingFound(e, null); }
    },

    // Every row that matches, in one step. Used where a single act has to
    // reach a set — revoking somebody's open sessions when their password is
    // reset, say, where doing it one row at a time would leave a window with
    // some sessions dead and others alive.
    async updateMany(collection, query, patch) {
      if (blocked(query)) return 0;
      try {
        const out = await of(collection).updateMany(query, { $set: patch });
        return out.modifiedCount ?? 0;
      } catch (e) { return nothingFound(e, 0); }
    },

    // The reference counter. One atomic step, so two people creating a case
    // in the same second cannot both be handed AVM-2026-0884.
    async nextSeq(key) {
      const doc = await of('sequences').findOneAndUpdate(
        { key },
        { $inc: { next: 1 }, $setOnInsert: { key } },
        { new: true, upsert: true },
      ).lean();
      return doc.next;
    },

    connected() {
      return mongoose.connection.readyState === 1;
    },
  };
}

// ---------------------------------------------------------------------------
// The in-memory stand-in.
//
// It holds plain objects and understands the small part of the query language
// the routes actually use: equality, $in, $or, $gte and $lte. Nothing more —
// if a route needs more than this, the route is doing work that belongs in a
// rule or an aggregation, and the test failing is the right outcome.
// ---------------------------------------------------------------------------

export function memoryStore(seed = {}) {
  const data = {};
  for (const [k, v] of Object.entries(seed)) data[k] = v.map((d) => ({ ...d }));

  // The reference counters, taken from the seed like everything else.
  //
  // These used to start empty whatever the seed said, because this store
  // kept them in a map of its own while the real one keeps them in a
  // collection. So a seed could hold DR-00001 and the first reference handed
  // out here was DR-00001 as well — two records with one reference, in the
  // store used by every test. The two stores now read the counters from the
  // same place.
  const seqs = Object.fromEntries(
    (seed.sequences ?? []).map((row) => [row.key, row.next ?? 0]),
  );

  const rows = (c) => (data[c] ??= []);

  const matchValue = (value, cond) => {
    if (cond && typeof cond === 'object' && !Array.isArray(cond) && !(cond instanceof Date)) {
      if ('$in' in cond) {
        const want = cond.$in;
        return Array.isArray(value)
          ? value.some((v) => want.includes(v))
          : want.includes(value);
      }
      // The mirror of $in. Its absence is the third time these two stores
      // have disagreed about something the real one does and this one had
      // simply never been asked for — after email case and the reference
      // counters. Each time it surfaced as a screen that worked in
      // production and threw in development, which is the wrong way round.
      if ('$nin' in cond) {
        const no = cond.$nin;
        return Array.isArray(value)
          ? !value.some((v) => no.includes(v))
          : !no.includes(value);
      }
      if ('$ne' in cond) return value !== cond.$ne;
      // Part-word search. The fifth thing the real store did and this one
      // had never been asked for — and the one that would have hurt most,
      // because a search box that works in development and finds nothing in
      // production is a feature that looks finished.
      if ('$regex' in cond) {
        const re = new RegExp(cond.$regex, cond.$options ?? '');
        if (value === null || value === undefined) return false;
        return Array.isArray(value)
          ? value.some((v) => re.test(String(v)))
          : re.test(String(value));
      }
      if ('$exists' in cond) return (value !== undefined) === cond.$exists;
      if ('$gte' in cond && !(new Date(value) >= new Date(cond.$gte))) return false;
      if ('$lte' in cond && !(new Date(value) <= new Date(cond.$lte))) return false;
      if ('$gte' in cond || '$lte' in cond) return true;
      throw new Error(`memoryStore does not understand ${JSON.stringify(cond)}`);
    }
    return Array.isArray(value) ? value.includes(cond) : value === cond;
  };

  /**
   * A field, by name or by dotted path.
   *
   * `esigns.document_id` in MongoDB reaches into every element of the array
   * and matches if any one of them has that value. Without this the fourth
   * divergence between the two stores would have been a webhook that found
   * its partner in production and found nobody in development — the wrong
   * way round again, and the hardest way round to notice.
   */
  const reach = (doc, path) => {
    if (!path.includes('.')) return doc?.[path];
    const [head, ...rest] = path.split('.');
    const next = doc?.[head];
    const tail = rest.join('.');
    if (Array.isArray(next)) {
      const found = next.map((el) => reach(el, tail)).filter((v) => v !== undefined);
      return found.length ? found : undefined;
    }
    return reach(next, tail);
  };

  const matches = (doc, query) =>
    Object.entries(query).every(([key, cond]) => {
      if (key === '$or') return cond.some((q) => matches(doc, q));
      // A search is one $or per word, all of them required. Without $and
      // here the whole clause would be read as an unknown field name and
      // quietly match nothing.
      if (key === '$and') return cond.every((q) => matches(doc, q));
      if (key === '_scope_denied') return false;
      return matchValue(reach(doc, key), cond);
    });

  return {
    name: 'memory',
    _data: data,

    async find(collection, query, { sort, skip = 0, limit = 25 } = {}) {
      if (blocked(query)) return { rows: [], total: 0 };
      let found = rows(collection).filter((d) => matches(d, query));
      if (sort) {
        const [key, dir] = Object.entries(sort)[0];
        found = [...found].sort((a, b) =>
          (a[key] > b[key] ? 1 : a[key] < b[key] ? -1 : 0) * (dir < 0 ? -1 : 1));
      }
      return { rows: found.slice(skip, skip + limit).map(without), total: found.length };
    },

    async findOne(collection, query, { secret = false } = {}) {
      if (blocked(query)) return null;
      const d = rows(collection).find((x) => matches(x, query));
      if (!d) return null;
      return secret ? { ...d } : without(d);
    },

    async insert(collection, doc) {
      const created = { _id: `${collection}-${rows(collection).length + 1}`, ...doc };
      rows(collection).push(created);
      return { ...created };
    },

    async update(collection, query, patch) {
      if (blocked(query)) return null;
      const d = rows(collection).find((x) => matches(x, query));
      if (!d) return null;
      Object.assign(d, patch);
      return { ...d };
    },

    async updateMany(collection, query, patch) {
      if (blocked(query)) return 0;
      let changed = 0;
      for (const d of rows(collection)) {
        if (matches(d, query)) { Object.assign(d, patch); changed += 1; }
      }
      return changed;
    },

    async nextSeq(key) {
      seqs[key] = (seqs[key] ?? 0) + 1;
      return seqs[key];
    },

    connected() {
      return true;
    },
  };
}
