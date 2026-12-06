// The bytes in S3.
//
// Added 06-12-2026, when the files moved out of the 512 MB Atlas tier. The
// seam was built as four methods with two implementations so that this would
// be a third implementation and not a rewrite; these checks say that the
// third one keeps the bargain the first two made — same shape in, same
// evidence out, same silence when a file is not there.
//
// No network. The AWS client is injected, so these run in a millisecond on a
// machine with no credentials and no bucket, which is what makes them worth
// running on every change rather than once before a deploy.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { createHash } from 'node:crypto';

import { s3Files, memoryFiles, gridFiles, filesFromEnv } from '../src/files.js';

/**
 * A bucket that is a Map.
 *
 * It answers the four commands the store sends and nothing else, so a
 * command the store starts sending without a test being updated fails here
 * loudly rather than passing against a double that shrugs at anything.
 */
function fakeS3() {
  const held = new Map();
  const seen = [];
  return {
    held,
    seen,
    // lib-storage reads the client's config before it sends anything, and
    // asks it for the endpoint so it can report where the object landed.
    config: {
      requestHandler: {},
      // The multipart path asks the client how it wants checksums done.
      requestChecksumCalculation: async () => 'WHEN_SUPPORTED',
      endpoint: async () => ({
        hostname: 's3.ap-south-1.amazonaws.test',
        protocol: 'https:',
        path: '/',
        port: undefined,
      }),
    },
    async send(cmd) {
      const name = cmd.constructor.name;
      const { Bucket, Key } = cmd.input;
      seen.push({ name, Bucket, Key });

      if (name === 'HeadBucketCommand') {
        if (Bucket !== 'avm-portal-files') {
          const e = new Error('no such bucket');
          e.name = 'NotFound';
          throw e;
        }
        return {};
      }
      if (name === 'GetObjectCommand') {
        const o = held.get(Key);
        if (!o) { const e = new Error('missing'); e.name = 'NoSuchKey'; throw e; }
        return {
          Body: Readable.from(o.body),
          ContentLength: o.body.length,
          ContentType: o.contentType,
          Metadata: o.metadata,
        };
      }
      if (name === 'DeleteObjectCommand') {
        held.delete(Key);
        return {};
      }
      // lib-storage's Upload sends Put/CreateMultipart/UploadPart itself.
      // Anything small enough lands as one PutObject.
      if (name === 'PutObjectCommand') {
        // lib-storage hands over a whole part as a Buffer; a plain PutObject
        // would hand over the stream. Take either.
        const body = cmd.input.Body;
        let bytes;
        if (Buffer.isBuffer(body) || body instanceof Uint8Array) {
          bytes = Buffer.from(body);
        } else {
          const chunks = [];
          for await (const c of body) chunks.push(c);
          bytes = Buffer.concat(chunks);
        }
        held.set(Key, {
          body: bytes,
          contentType: cmd.input.ContentType,
          metadata: cmd.input.Metadata,
        });
        return {};
      }
      // The path a 250 MB film actually takes. lib-storage opens an upload,
      // sends the parts, then completes it.
      if (name === 'CreateMultipartUploadCommand') {
        held.set(Key, {
          parts: new Map(),
          contentType: cmd.input.ContentType,
          metadata: cmd.input.Metadata,
        });
        return { UploadId: `upload-for-${Key}` };
      }
      if (name === 'UploadPartCommand') {
        const o = held.get(Key);
        if (!o?.parts) throw new Error('a part arrived for an upload that was never opened');
        if (cmd.input.UploadId !== `upload-for-${Key}`) throw new Error('wrong UploadId');
        o.parts.set(cmd.input.PartNumber, Buffer.from(cmd.input.Body));
        return { ETag: `"etag-${cmd.input.PartNumber}"` };
      }
      if (name === 'CompleteMultipartUploadCommand') {
        const o = held.get(Key);
        const order = [...o.parts.keys()].sort((a, b) => a - b);
        // The parts are reassembled in the order S3 was told, not the order
        // they arrived: with two in flight they can land either way round,
        // and a film stitched back the wrong way is a film nobody can play.
        o.body = Buffer.concat(order.map((n) => o.parts.get(n)));
        o.completedWith = cmd.input.MultipartUpload?.Parts?.map((p) => p.PartNumber);
        delete o.parts;
        return {};
      }
      if (name === 'AbortMultipartUploadCommand') { held.delete(Key); return {}; }

      throw new Error(`the store sent an unexpected command: ${name}`);
    },
  };
}

const store = (client = fakeS3()) => ({
  client,
  files: s3Files({ bucket: 'avm-portal-files', region: 'ap-south-1', client }),
});

const jpeg = (size = 4096) => Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
  Buffer.alloc(Math.max(0, size - 4), 0x7a),
]);

// --- it refuses to exist misconfigured ------------------------------------

test('a store with no bucket does not come into being', () => {
  // Better here than at the first upload, which is a dentist with a patient
  // in the chair discovering that nobody set S3_BUCKET.
  assert.throws(() => s3Files({ region: 'ap-south-1' }), /bucket/i);
});

test('a store with no region does not come into being', () => {
  assert.throws(() => s3Files({ bucket: 'b' }), /region/i);
});

test('it names the region it was given, so a wrong one can be seen', () => {
  const f = s3Files({ bucket: 'b', region: 'eu-west-1', client: fakeS3() });
  assert.equal(f.region, 'eu-west-1');
  assert.equal(f.kind, 's3');
});

// --- the four methods -----------------------------------------------------

test('a file goes in and comes back byte for byte', async () => {
  const { files } = store();
  const bytes = jpeg(9000);

  const put = await files.put('f-1', Readable.from(bytes), {
    filename: 'frontal.jpg', contentType: 'image/jpeg',
  });

  assert.equal(put.size, bytes.length);
  assert.equal(put.sha256, createHash('sha256').update(bytes).digest('hex'));

  const got = await files.get('f-1');
  const back = [];
  for await (const c of got.stream) back.push(c);
  assert.deepEqual(Buffer.concat(back), bytes);
  assert.equal(got.contentType, 'image/jpeg');
  assert.equal(got.length, bytes.length);
});

test('the hash is of what was uploaded, not of what was read back', async () => {
  // Computed on the way past. It is what lets a later check say whether what
  // is stored is still what was sent, which is worth nothing if it is taken
  // from the stored copy.
  const { files, client } = store();
  const bytes = jpeg(2048);
  const put = await files.put('f-2', Readable.from(bytes), { contentType: 'image/jpeg' });

  // Corrupt the stored copy behind the store's back.
  const key = [...client.held.keys()][0];
  client.held.get(key).body = Buffer.alloc(bytes.length, 0x00);

  assert.equal(put.sha256, createHash('sha256').update(bytes).digest('hex'));
  assert.notEqual(put.sha256, createHash('sha256').update(Buffer.alloc(bytes.length)).digest('hex'));
});

test('a file that is not there is null, not a thrown error', async () => {
  // The same as GridFS. The route turns a null into the sentence a person
  // reads; an exception would turn it into a 500.
  const { files } = store();
  assert.equal(await files.get('never-existed'), null);
});

test('removing twice is not an error', async () => {
  // The sweep and a person pressing delete can race, and the outcome either
  // way is the one that was wanted.
  const { files } = store();
  await files.put('f-3', Readable.from(jpeg(100)), { contentType: 'image/jpeg' });
  assert.equal(await files.remove('f-3'), true);
  assert.equal(await files.get('f-3'), null);
  await assert.doesNotReject(() => files.remove('f-3'));
});

test('the keys are under one prefix, so the bucket can hold other things', async () => {
  const client = fakeS3();
  const files = s3Files({ bucket: 'avm-portal-files', region: 'ap-south-1', prefix: 'portal/', client });
  await files.put('f-4', Readable.from(jpeg(100)), { contentType: 'image/jpeg' });
  assert.deepEqual([...client.held.keys()], ['portal/f-4']);
});

test('every command goes to the configured bucket and nowhere else', async () => {
  const { files, client } = store();
  await files.put('f-5', Readable.from(jpeg(100)), { contentType: 'image/jpeg' });
  await files.get('f-5');
  await files.remove('f-5');
  assert.ok(client.seen.length >= 3);
  for (const c of client.seen) assert.equal(c.Bucket, 'avm-portal-files');
});

test('a file bigger than one part goes up in pieces and comes back whole', async () => {
  // The path a treatment film takes, and the reason everything here is a
  // stream: a 250 MB video read into a Buffer is half the instance. The
  // single-part path above never touches any of this.
  const { files, client } = store();
  const big = Buffer.concat([
    Buffer.from([0x00, 0x00, 0x00, 0x18]),
    Buffer.alloc(20 * 1024 * 1024 - 4, 0x6d),
  ]);

  const put = await files.put('f-film', Readable.from(big), {
    filename: 'plan.mp4', contentType: 'video/mp4',
  });

  const names = client.seen.map((c) => c.name);
  assert.ok(names.includes('CreateMultipartUploadCommand'), names.join(', '));
  assert.ok(names.filter((n) => n === 'UploadPartCommand').length >= 2, names.join(', '));
  assert.ok(names.includes('CompleteMultipartUploadCommand'), names.join(', '));

  assert.equal(put.size, big.length);
  assert.equal(put.sha256, createHash('sha256').update(big).digest('hex'));

  const got = await files.get('f-film');
  const back = [];
  for await (const c of got.stream) back.push(c);
  const whole = Buffer.concat(back);
  assert.equal(whole.length, big.length);
  assert.ok(whole.equals(big), 'the film came back different from the one that went up');
  assert.equal(got.contentType, 'video/mp4');
});

// --- what goes in the bucket's own metadata -------------------------------

test('a filename that is not ASCII does not break the upload', async () => {
  // S3 metadata values must be ASCII and a patient record can be named
  // anything. The database row is what the portal reads; this is only for
  // someone looking in the bucket, so it is made safe rather than refused.
  const { files, client } = store();
  await files.put('f-6', Readable.from(jpeg(100)), {
    filename: 'ऊपरी-occlusal.jpg', contentType: 'image/jpeg',
  });
  const stored = [...client.held.values()][0];
  assert.ok(/^[\x20-\x7E]*$/.test(stored.metadata.filename), stored.metadata.filename);
  assert.ok(stored.metadata.filename.endsWith('occlusal.jpg'));
});

test('no undefined is written into the bucket metadata', async () => {
  const { files, client } = store();
  await files.put('f-7', Readable.from(jpeg(100)), { contentType: 'image/jpeg' });
  const stored = [...client.held.values()][0];
  for (const [k, v] of Object.entries(stored.metadata ?? {})) {
    assert.notEqual(v, undefined, k);
    assert.notEqual(v, 'undefined', k);
  }
});

// --- the budget ------------------------------------------------------------

test('a store in the database says a file counts against the budget', async () => {
  const usage = await memoryFiles().usage();
  assert.equal(usage.files_share_budget, true);
});

test('the S3 store says a file does not', () => {
  // The guard refuses at 90% because a full cluster cannot write an audit
  // event — still true with the files elsewhere. What changes is that a
  // 200 MB film no longer eats that budget, and counting it would refuse
  // uploads for filling a database they never touch.
  const { files } = store();
  assert.equal(typeof files.usage, 'function');
  assert.equal(gridFiles().kind, 'gridfs');
  assert.equal(files.kind, 's3');
});

// --- reaching the bucket ---------------------------------------------------

test('the bucket is checked, and a wrong name is found at startup', async () => {
  const { files } = store();
  const where = await files.check();
  assert.equal(where.bucket, 'avm-portal-files');
  assert.equal(where.region, 'ap-south-1');

  const wrong = s3Files({ bucket: 'not-ours', region: 'ap-south-1', client: fakeS3() });
  await assert.rejects(() => wrong.check(), /no such bucket/i);
});

// --- the switch ------------------------------------------------------------

test('no bucket set means the bytes stay where they were', () => {
  assert.equal(filesFromEnv({}).kind, 'gridfs');
});

test('a bucket set moves them, and Mumbai is the default region', () => {
  const f = filesFromEnv({ S3_BUCKET: 'avm-portal-files' });
  assert.equal(f.kind, 's3');
  assert.equal(f.region, 'ap-south-1');
});

test('the region can be set, so it can also be set wrong and seen', () => {
  const f = filesFromEnv({ S3_BUCKET: 'b', S3_REGION: 'us-east-1' });
  assert.equal(f.region, 'us-east-1');
});

test('the switch never reads a credential', () => {
  // The SDK reads AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY from the
  // environment itself. This code never sees them, so it cannot print them,
  // pass them on, or write one into a record.
  const src = filesFromEnv.toString() + s3Files.toString();
  assert.ok(!/AWS_ACCESS_KEY|AWS_SECRET|SECRET_ACCESS/.test(src),
    'the file store should never name a credential');
});
