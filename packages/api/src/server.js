// The one process.
//
// It connects to MongoDB, mounts every route, serves the built front end from
// the same origin, and records the release in R12 so that every register row
// written afterwards points at something real.

import mongoose from 'mongoose';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ALL_RECORDS, registersOn, REGISTER_DB, REGISTER_COLLECTIONS } from '@avm/schema';
import { createApi } from './app.js';
import { mongoStore } from './store.js';
import { verifyAccess } from './auth.js';
import { bootstrapFirstUser } from './bootstrap.js';

/**
 * The name of the index Mongo is complaining about.
 *
 * Codes 85 and 86 are IndexOptionsConflict and IndexKeySpecsConflict, and
 * neither carries the name as a field — it is in the sentence, quoted. So
 * the sentence is read, and if it cannot be read the caller falls back to
 * warning and leaving the index alone, which is what it always did.
 *
 * Pulled out of the boot path so it can be tested without a mongod, since
 * none can run in the build environment.
 */
export function conflictingIndexName(e) {
  const said = typeof e?.message === 'string' ? e.message : '';
  // Both messages quote the name, in one of two shapes depending on the
  // server version: `name: "x"` in the echoed index spec, or the older
  // "An existing index 'x' has ...".
  const quoted = said.match(/name:\s*"([^"]+)"/) ?? said.match(/index '([^']+)'/);
  return quoted ? quoted[1] : null;
}
import { filesFromEnv } from './files.js';
import { gatewayFromEnv } from './razorpay.js';
import { leegalityFromEnv } from './leegality.js';
import { mountRoutes } from './routes/index.js';

const here = path.dirname(fileURLToPath(import.meta.url));

// The collection name a route asks for, mapped to the model.
const MODELS = {
  users: ALL_RECORDS.User,
  partners: ALL_RECORDS.Partner,
  dentists: ALL_RECORDS.Dentist,
  patients: ALL_RECORDS.Patient,
  leads: ALL_RECORDS.Lead,
  lead_sources: ALL_RECORDS.LeadSource,
  discount_requests: ALL_RECORDS.DiscountRequest,
  cases: ALL_RECORDS.Case,
  plans: ALL_RECORDS.Plan,
  record_requests: ALL_RECORDS.RecordRequest,
  clinical_queries: ALL_RECORDS.ClinicalQuery,
  set_generations: ALL_RECORDS.SetGeneration,
  files: ALL_RECORDS.FileRecord,
  print_orders: ALL_RECORDS.PrintOrder,
  batches: ALL_RECORDS.Batch,
  machines: ALL_RECORDS.Machine,
  material_lots: ALL_RECORDS.MaterialLot,
  stock_items: ALL_RECORDS.StockItem,
  purchase_orders: ALL_RECORDS.PurchaseOrder,
  boxes: ALL_RECORDS.Box,
  consignments: ALL_RECORDS.Consignment,
  invoices: ALL_RECORDS.Invoice,
  payments: ALL_RECORDS.Payment,
  price_lists: ALL_RECORDS.PriceList,
  offers: ALL_RECORDS.Offer,
  territories: ALL_RECORDS.Territory,
  tickets: ALL_RECORDS.Ticket,
  notices: ALL_RECORDS.Notice,
  outbox: ALL_RECORDS.Outbox,
  // The white-label brand kit. Read by three routes — the partner's own
  // brand screen, the box the factory prints, the label dispatch puts on it
  // — and absent from this map since it was written, so every one of them
  // threw `No model for brand_kits` on the real server while passing every
  // test, because the in-memory store creates a collection on demand.
  // Surfaced 06-12-2026 when the home screen started reading it.
  brand_kits: ALL_RECORDS.BrandKit,
  // The aligner set — one tray. Written when a batch prints, read when
  // quality judges one and when dispatch packs it. Missing from this map
  // since the set record was added, with the same consequence as the brand
  // kit above: every one of those routes threw `No model for sets` on the
  // real server and passed every test, because the in-memory store makes a
  // collection the moment anything asks for one.
  sets: ALL_RECORDS.AlignerSet,
  nonconformances: ALL_RECORDS.NonConformance,
  documents: ALL_RECORDS.ControlledDocument,
  sequences: ALL_RECORDS.Sequence,
  // quality_results is a register; it is bound below, after connecting.
  refresh_tokens: ALL_RECORDS.RefreshToken,
};

export async function start() {
  const uri = process.env.MONGO_URL;
  if (!uri) throw new Error('MONGO_URL is not set.');

  const release = process.env.RELEASE ?? 'dev';
  const port = parseInt(process.env.PORT ?? '4000', 10);

  mongoose.set('strictQuery', true);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });

  // The registers are a database of their own, so the restricted database
  // user can be given insert-and-find there while keeping readWrite on the
  // operational collections. See REGISTER_DB in @avm/schema.
  const REGISTERS = registersOn(mongoose.connection);
  console.log(`registers in ${REGISTER_DB}`);

  // Build the indexes before taking traffic. A portal that is fast on the
  // first day and slow in March is usually a portal whose indexes were never
  // built, because nothing fails without them.
  // An index that already exists under different options is a thing to tell
  // somebody about and then drop by hand; it is not a reason to refuse to
  // start, because the portal works without that one index and a portal that
  // will not start is a portal nobody can use.
  // An index already there under different options used to be warned about
  // and left alone, to be "dropped by hand". It never was, and on 07-12-2026
  // that cost a live feature: `patient_code` became optional, the model
  // dropped `unique` from the index over it, and Atlas kept the old unique
  // one because the name matched. Nothing failed at boot and nothing failed
  // in any test — the in-memory store has no indexes at all — so the first
  // sign would have been a dentist being refused their second patient with
  // no clinic number, with a duplicate-key error about a field they left
  // blank on purpose.
  //
  // So the model file is the truth and the database is made to agree with
  // it: the conflicting index is dropped and built again as declared, with
  // both shapes written to the log so the change is on the record. A drop
  // that is immediately followed by the declared build is the smallest way
  // to say "this is what the index is meant to be".
  //
  // Still never a reason to refuse to start. If the drop or the rebuild
  // fails, it goes back to warning and carrying on, because a portal that
  // will not start is a portal nobody can use.
  const buildIndexes = async (M) => {
    try {
      await M.createIndexes();
    } catch (e) {
      if (e?.code !== 85 && e?.code !== 86) throw e;

      const name = conflictingIndexName(e);
      if (!name) {
        console.warn(`index on ${M.collection.name} left as it is: ${e.message}`);
        return;
      }
      try {
        const [existing] = (await M.collection.indexes())
          .filter((ix) => ix.name === name);
        console.warn(
          `index ${name} on ${M.collection.name} disagrees with the model; `
          + `rebuilding it. Was: ${JSON.stringify(existing ?? null)}`,
        );
        await M.collection.dropIndex(name);
        await M.createIndexes();
        console.log(`index ${name} on ${M.collection.name} rebuilt as declared`);
      } catch (again) {
        console.warn(`index on ${M.collection.name} left as it is: ${again.message}`);
      }
    }
  };
  for (const M of Object.values(MODELS)) await buildIndexes(M);
  for (const M of Object.values(REGISTERS)) await buildIndexes(M);

  const store = mongoStore({
    ...MODELS,
    // The registers, by the collection name a route asks for. The mapping
    // itself lives in @avm/schema so that the test harness checks exactly the
    // rows this process writes.
    ...Object.fromEntries(
      Object.entries(REGISTER_COLLECTIONS).map(([name, key]) => [name, REGISTERS[key]]),
    ),
  });

  // Every register row carries the release that wrote it. This is the row
  // those point at, written once per version. IEC 62304 5.8.
  const existing = await REGISTERS.R12.findOne({ version: release });
  if (!existing) {
    await REGISTERS.R12.create({
      version: release,
      // RENDER_GIT_COMMIT is set by the host on every deploy, which is how
      // the exact code behind a release is recorded without anybody having
      // to remember to pass it in.
      commit: process.env.COMMIT ?? process.env.RENDER_GIT_COMMIT ?? 'unknown',
      released_at: new Date(),
      released_by: process.env.RELEASED_BY ?? 'deploy',
      actor_id: 'deploy',
      actor_role: 'super_admin',
      created_by: 'deploy',
    });
  }

  store.audit = async (event) => { await REGISTERS.R01.create(event); };

  // The first account, on a host with no shell to run the seed in.
  await bootstrapFirstUser({
    User: ALL_RECORDS.User,
    audit: store.audit,
    release,
  });

  // Sample data, on a host with no shell.
  //
  // DEMO_DATA=yes loads it once; DEMO_DATA=remove takes the operational
  // records out again. The register rows it wrote stay, because they are
  // append-only — the script says so before it writes anything.
  //
  // Run as the script, not as a copy of it: one generator, so what the
  // checks prove is what the host runs.
  if (process.env.DEMO_DATA === 'yes' || process.env.DEMO_DATA === 'remove') {
    const removing = process.env.DEMO_DATA === 'remove';
    const already = await ALL_RECORDS.Case.countDocuments({ created_by: 'demo' });

    if (!removing && already > 0) {
      console.log(`Sample data is already here (${already} cases). Nothing to do.`);
    } else {
      const { spawn } = await import('node:child_process');
      const run = spawn(
        process.execPath,
        ['scripts/demo-data.mjs', removing ? '--remove' : '--yes'],
        { env: process.env, stdio: 'inherit' },
      );
      await new Promise((done) => {
        run.on('close', (code) => {
          console.log(`Sample data ${removing ? 'removal' : 'load'} finished with code ${code}.`);
          done();
        });
        run.on('error', (e) => { console.error('Sample data could not run:', e.message); done(); });
      });
    }
  }

  // Where the bytes go. S3 in Mumbai when the host sets a bucket, and
  // GridFS in the same Atlas cluster when it does not. Either way the data
  // stays in India, which is what the DPDP position rests on.
  const files = filesFromEnv();
  if (files.kind === 's3') {
    if (files.region !== 'ap-south-1') {
      // Loud, and not fatal: a bucket in the wrong region is a compliance
      // problem for somebody to decide about, not a reason to take the
      // portal down at three in the morning.
      console.warn(
        `WARNING: S3 region is ${files.region}, not ap-south-1. `
        + 'Personal data is meant to stay in India under the DPDP Act.',
      );
    }
    try {
      const where = await files.check();
      console.log(`Files: S3 ${where.bucket} in ${where.region}, under ${where.prefix}`);
    } catch (e) {
      // Started anyway. Every screen that does not touch a file still
      // works, and the ones that do refuse with a sentence — which beats a
      // portal that will not boot.
      console.error(`WARNING: the S3 bucket could not be reached (${e.name}). Uploads will fail.`);
    }
  } else {
    console.log('Files: GridFS, in the portal\'s own database.');
  }

  const app = createApi({
    store,
    files,
    release,
    verifyToken: verifyAccess,
    // Only where the keys are set. No keys, no gateway, and the two
    // routes that take money say so plainly instead of half working.
    razorpay: gatewayFromEnv(),
    leegality: leegalityFromEnv(),
    webRoot: process.env.WEB_ROOT ?? path.join(here, '../../../apps/web/dist'),
  });



  mountRoutes(app);

  app.finish();

  return new Promise((resolve) => {
    const server = app.listen(port, () => {
      console.log(`AVMAligners ${release} listening on ${port}`);
      resolve(server);
    });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  start().catch((e) => { console.error(e.message); process.exit(1); });
}
