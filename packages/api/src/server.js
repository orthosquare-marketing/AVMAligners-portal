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
import { sessionRoutes } from './routes/session.js';
import { userRoutes, roleRoutes, auditRoutes } from './routes/users.js';
import { caseRoutes } from './routes/cases.js';
import { partnerRoutes } from './routes/partners.js';
import { printOrderRoutes, batchRoutes, machineRoutes } from './routes/production.js';
import { qualityRoutes, nonConformanceRoutes, traceRoutes } from './routes/quality.js';
import { lotRoutes, stockItemRoutes, purchaseRoutes } from './routes/stock.js';
import { boxRoutes, consignmentRoutes } from './routes/dispatch.js';
import { invoiceRoutes, paymentRoutes, statementRoutes } from './routes/money.js';
import { ticketRoutes, documentRoutes } from './routes/support.js';
import { planRoutes } from './routes/plans.js';
import { priceListRoutes, leadRoutes, territoryRoutes } from './routes/commercial.js';
import { dentistRoutes, patientRoutes } from './routes/people.js';
import { fileRoutes } from './routes/files.js';
import { gridFiles } from './files.js';

const here = path.dirname(fileURLToPath(import.meta.url));

// The collection name a route asks for, mapped to the model.
const MODELS = {
  users: ALL_RECORDS.User,
  partners: ALL_RECORDS.Partner,
  dentists: ALL_RECORDS.Dentist,
  patients: ALL_RECORDS.Patient,
  leads: ALL_RECORDS.Lead,
  cases: ALL_RECORDS.Case,
  plans: ALL_RECORDS.Plan,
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
  territories: ALL_RECORDS.Territory,
  tickets: ALL_RECORDS.Ticket,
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
  const buildIndexes = async (M) => {
    try {
      await M.createIndexes();
    } catch (e) {
      if (e?.code === 85 || e?.code === 86) {
        console.warn(`index on ${M.collection.name} left as it is: ${e.message}`);
      } else throw e;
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

  const app = createApi({
    store,
    // The bytes live in GridFS, in the same Atlas cluster in Mumbai as
    // every other record — one region to argue about under the DPDP Act,
    // and no second account for anybody to create.
    files: gridFiles(),
    release,
    verifyToken: verifyAccess,
    webRoot: process.env.WEB_ROOT ?? path.join(here, '../../../apps/web/dist'),
  });

  app.use('/api/session', sessionRoutes());
  app.use('/api/users', userRoutes());
  app.use('/api/roles', roleRoutes());
  app.use('/api/audit', auditRoutes());
  app.use('/api/partners', partnerRoutes());
  app.use('/api/dentists', dentistRoutes());
  app.use('/api/patients', patientRoutes());
  app.use('/api/cases', caseRoutes());
  app.use('/api/files', fileRoutes());
  app.use('/api/plans', planRoutes());
  app.use('/api/price-lists', priceListRoutes());
  app.use('/api/leads', leadRoutes());
  app.use('/api/territories', territoryRoutes());
  app.use('/api/print-orders', printOrderRoutes());
  app.use('/api/batches', batchRoutes());
  app.use('/api/machines', machineRoutes());
  app.use('/api/quality', qualityRoutes());
  app.use('/api/nonconformances', nonConformanceRoutes());
  app.use('/api/trace', traceRoutes());
  app.use('/api/lots', lotRoutes());
  app.use('/api/stock', stockItemRoutes());
  app.use('/api/purchase-orders', purchaseRoutes());
  app.use('/api/boxes', boxRoutes());
  app.use('/api/consignments', consignmentRoutes());
  app.use('/api/invoices', invoiceRoutes());
  app.use('/api/payments', paymentRoutes());
  app.use('/api/statements', statementRoutes());
  app.use('/api/tickets', ticketRoutes());
  app.use('/api/documents', documentRoutes());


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
