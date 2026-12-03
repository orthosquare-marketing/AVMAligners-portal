// Where the bytes go.
//
// The portal had six places that said "file" and stored a string: case
// records, STL scans, plan setups, the pack photograph, controlled documents
// and partner papers. The spine even carries a `scan_file` lifecycle with a
// 180-day retention — written against a model that did not exist. Nothing
// anywhere held a byte.
//
// This is the seam for that, and it is deliberately the same shape as
// store.js: a handful of methods, two implementations, nothing clever. One
// writes into MongoDB's GridFS, which puts the bytes in the same Atlas
// cluster in Mumbai as everything else — no second vendor, no second region
// to argue about under the DPDP Act, and no account for anybody to create.
// The other keeps them in memory for the tests.
//
// It is narrow on purpose so that the day the files outgrow a database —
// which for videos and STL is soon — swapping in object storage is a third
// implementation of four methods, and not a rewrite of every route that
// touches a file.
//
// Everything is a stream. A 100 MB STL read into a Buffer is 100 MB of a
// 512 MB instance, and two people uploading at once is the instance gone. So
// nothing here ever holds a whole file.

import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createHash } from 'node:crypto';

import mongoose from 'mongoose';

/**
 * GridFS, in the database the portal already uses.
 *
 * GridFS splits a file into chunks in two ordinary collections, which means
 * the bytes inherit everything the cluster already has: the region, the
 * backups, the access rules, and the same connection string. For a portal
 * whose whole DPDP position rests on where the data sits, that is worth more
 * than the efficiency of a dedicated object store.
 */
export function gridFiles() {
  const bucketFor = () => new mongoose.mongo.GridFSBucket(
    mongoose.connection.db,
    { bucketName: 'files', chunkSizeBytes: 1024 * 255 },
  );

  return {
    kind: 'gridfs',

    /**
     * Write a stream in, return what was written.
     *
     * The hash is computed on the way past rather than by reading the file
     * back: it is what lets a later check say whether what is stored is
     * still what was uploaded.
     */
    async put(id, source, { filename, contentType, metadata = {} } = {}) {
      const bucket = bucketFor();
      const hash = createHash('sha256');
      let size = 0;

      const counted = new Readable({ read() {} });
      source.on('data', (c) => { hash.update(c); size += c.length; counted.push(c); });
      source.on('end', () => counted.push(null));
      source.on('error', (e) => counted.destroy(e));

      const upload = bucket.openUploadStreamWithId(id, filename, {
        contentType,
        metadata,
      });
      await pipeline(counted, upload);

      return { id, size, sha256: hash.digest('hex') };
    },

    /** Read a stream out. The caller pipes it at the response. */
    async get(id) {
      const bucket = bucketFor();
      const found = await bucket.find({ _id: id }).limit(1).toArray();
      if (!found.length) return null;
      return {
        stream: bucket.openDownloadStream(id),
        length: found[0].length,
        contentType: found[0].contentType ?? 'application/octet-stream',
        filename: found[0].filename,
      };
    },

    /** Remove the bytes. The record that pointed at them is the caller's. */
    async remove(id) {
      const bucket = bucketFor();
      try {
        await bucket.delete(id);
        return true;
      } catch {
        // Already gone. Deleting a file twice is not an error worth raising:
        // the retention sweep and a person pressing delete can race, and the
        // outcome either way is the one that was wanted.
        return false;
      }
    },

    /**
     * How much room is left.
     *
     * The free Atlas tier is 512 MB for everything, files included, and the
     * decision on 03-12-2026 was to start there knowing it. A portal that
     * fills its database silently stops being able to write anything at all
     * — including the audit trail — so this is read before every upload and
     * shown on the screen.
     */
    async usage() {
      const stats = await mongoose.connection.db.stats();
      return {
        used_bytes: stats.dataSize ?? 0,
        storage_bytes: stats.storageSize ?? 0,
      };
    },
  };
}

/**
 * The same four methods, in memory, for the tests and the dev portal.
 *
 * `slowMs` exists because the fast version hid a real fault: a store that
 * resolves in the same tick made every upload route look correct, while
 * against a real GridFS the parser finished before the write landed and
 * every upload came back "No file was attached". A store that takes a moment
 * is the only way a test can tell those apart.
 */
export function memoryFiles({ slowMs = 0 } = {}) {
  const held = new Map();
  const slowly = async () => {
    if (slowMs) await new Promise((r) => setTimeout(r, slowMs));
  };

  return {
    kind: 'memory',

    async put(id, source, { filename, contentType, metadata = {} } = {}) {
      const chunks = [];
      const hash = createHash('sha256');
      let size = 0;
      for await (const c of source) {
        chunks.push(c);
        hash.update(c);
        size += c.length;
      }
      const bytes = Buffer.concat(chunks);
      await slowly();
      held.set(String(id), { bytes, filename, contentType, metadata });
      return { id, size, sha256: hash.digest('hex') };
    },

    async get(id) {
      const f = held.get(String(id));
      if (!f) return null;
      return {
        stream: Readable.from(f.bytes),
        length: f.bytes.length,
        contentType: f.contentType ?? 'application/octet-stream',
        filename: f.filename,
      };
    },

    async remove(id) {
      return held.delete(String(id));
    },

    async usage() {
      let used = 0;
      for (const f of held.values()) used += f.bytes.length;
      return { used_bytes: used, storage_bytes: used };
    },

    // Tests only.
    _count: () => held.size,
  };
}
