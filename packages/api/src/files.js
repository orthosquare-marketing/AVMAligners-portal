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
        // The files are in here too, so an incoming one counts against the
        // budget and the upload route subtracts it before saying yes.
        files_share_budget: true,
      };
    },
  };
}

/**
 * Amazon S3, in Mumbai.
 *
 * The third implementation the seam was built for, and the reason it was
 * built narrow: nothing outside this function changes to move the bytes out
 * of the database. Added 06-12-2026 on Gaurav's instruction.
 *
 * Why it had to come: the whole portal shares one 512 MB Atlas tier, and the
 * files are the part that grows without limit — a 250 MB treatment film and
 * two STL scans fill the cluster on their own, and a full cluster cannot
 * write an audit event. S3 takes the unbounded part out of the bounded
 * place.
 *
 * `ap-south-1`, Mumbai, is not an efficiency choice. The portal's DPDP
 * position is that personal data stays in India, and a bucket in another
 * region quietly ends that. The region is read from configuration so it can
 * be set wrong, and checked at startup so it cannot be set wrong silently.
 *
 * The key is never held here, never logged and never written to the
 * repository. It is read from the environment the host provides, the way the
 * database connection string already is.
 */
export function s3Files({
  bucket,
  region,
  prefix = 'files/',
  endpoint,              // only for a test double; real use leaves it unset
  client,                // injectable, so the tests need no network
} = {}) {
  if (!bucket) throw new Error('S3 needs a bucket name. Set S3_BUCKET.');
  if (!region) throw new Error('S3 needs a region. Set S3_REGION, e.g. ap-south-1.');

  // Built lazily so that constructing the store never reaches the network,
  // and so a portal configured for S3 still starts when S3 is unreachable —
  // it refuses uploads, which is the honest failure, rather than refusing to
  // boot and taking every other screen down with it.
  let s3 = client ?? null;
  const connection = async () => {
    if (!s3) {
      const { S3Client } = await import('@aws-sdk/client-s3');
      s3 = new S3Client({
        region,
        ...(endpoint ? { endpoint, forcePathStyle: true } : {}),
      });
    }
    return s3;
  };

  const keyFor = (id) => `${prefix}${id}`;

  return {
    kind: 's3',
    bucket,
    region,

    async put(id, source, { filename, contentType, metadata = {} } = {}) {
      const [{ Upload }, aws] = await Promise.all([
        import('@aws-sdk/lib-storage'),
        connection(),
      ]);

      // Hash and count on the way past, exactly as GridFS does, so a file
      // stored in S3 and a file stored in the database carry the same
      // evidence of what was uploaded.
      const hash = createHash('sha256');
      let size = 0;
      const counted = new Readable({ read() {} });
      source.on('data', (c) => { hash.update(c); size += c.length; counted.push(c); });
      source.on('end', () => counted.push(null));
      source.on('error', (e) => counted.destroy(e));

      // lib-storage, not PutObject: it uploads in parts as the stream
      // arrives, so a 250 MB film never sits in the instance's memory. The
      // whole reason everything here is a stream.
      await new Upload({
        client: aws,
        params: {
          Bucket: bucket,
          Key: keyFor(id),
          Body: counted,
          ContentType: contentType,
          // S3 metadata values must be ASCII, and a filename can be
          // anything. The record in the database is what the portal reads;
          // these are for someone looking in the bucket.
          Metadata: Object.fromEntries(
            Object.entries({ filename, ...metadata })
              .filter(([, v]) => v != null)
              .map(([k, v]) => [k, String(v).replace(/[^\x20-\x7E]/g, '_').slice(0, 200)]),
          ),
        },
        queueSize: 2,          // two parts in flight; the instance is small
        partSize: 8 * 1024 * 1024,
      }).done();

      return { id, size, sha256: hash.digest('hex') };
    },

    async get(id) {
      const [{ GetObjectCommand }, aws] = await Promise.all([
        import('@aws-sdk/client-s3'),
        connection(),
      ]);
      try {
        const out = await aws.send(new GetObjectCommand({ Bucket: bucket, Key: keyFor(id) }));
        return {
          stream: out.Body,
          length: out.ContentLength ?? 0,
          contentType: out.ContentType ?? 'application/octet-stream',
          filename: out.Metadata?.filename,
        };
      } catch (e) {
        // Missing is not an error here, the same as GridFS: the route turns
        // a null into the sentence a person reads.
        if (e?.name === 'NoSuchKey' || e?.$metadata?.httpStatusCode === 404) return null;
        throw e;
      }
    },

    async remove(id) {
      const [{ DeleteObjectCommand }, aws] = await Promise.all([
        import('@aws-sdk/client-s3'),
        connection(),
      ]);
      try {
        await aws.send(new DeleteObjectCommand({ Bucket: bucket, Key: keyFor(id) }));
        return true;
      } catch {
        return false;
      }
    },

    /**
     * How much room is left — in the database, not in the bucket.
     *
     * S3 has no size to run out of, so the question the guard is really
     * asking changes shape. The reason the portal refuses at 90% was never
     * about files: it is that a full cluster cannot write an audit event,
     * and a portal that cannot write its audit trail has to stop. That stays
     * true with the files elsewhere, so this still reads the cluster.
     *
     * What changes is that an incoming file no longer eats that budget, so
     * `files_share_budget` is false and the upload route stops counting it.
     * Without that flag a 200 MB film would be refused for filling a
     * database it never touches.
     */
    async usage() {
      const stats = await mongoose.connection.db.stats();
      return {
        used_bytes: stats.dataSize ?? 0,
        storage_bytes: stats.storageSize ?? 0,
        files_share_budget: false,
      };
    },

    /**
     * Can the portal actually reach the bucket?
     *
     * Called once at startup. A misconfigured key is otherwise found by the
     * first dentist to upload a photograph, which is both the worst moment
     * and the worst person to find it.
     */
    async check() {
      const [{ HeadBucketCommand }, aws] = await Promise.all([
        import('@aws-sdk/client-s3'),
        connection(),
      ]);
      await aws.send(new HeadBucketCommand({ Bucket: bucket }));
      return { bucket, region, prefix };
    },
  };
}

/**
 * Which store the host has configured.
 *
 * The same shape as `gatewayFromEnv`: the environment decides, and an
 * unconfigured portal falls back to what it had rather than failing to
 * start. No key appears here, and none is logged anywhere.
 *
 * Set `S3_BUCKET` and `S3_REGION` and the bytes go to S3; leave them unset
 * and they stay in GridFS exactly as before. That is the whole switch, and
 * it is why this seam was built narrow.
 *
 * The credentials themselves are read by the AWS SDK from the environment
 * (`AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`), which is why they are
 * not named here: this code never sees them, never passes them on and
 * cannot print them.
 */
export function filesFromEnv(env = process.env) {
  if (!env.S3_BUCKET) return gridFiles();
  return s3Files({
    bucket: env.S3_BUCKET,
    region: env.S3_REGION ?? 'ap-south-1',
    prefix: env.S3_PREFIX ?? 'files/',
  });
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
      return { used_bytes: used, storage_bytes: used, files_share_budget: true };
    },

    // Tests only.
    _count: () => held.size,
  };
}
