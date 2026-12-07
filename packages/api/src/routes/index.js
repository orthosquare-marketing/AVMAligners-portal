// Every route the portal has, in one list.
//
// This list used to be written out three times — in the server, in the
// no-database dev portal and in the test harness — and the three drifted the
// first time anybody added a route. A new screen worked against the real
// server and answered "No such endpoint." in development, which reads as a
// broken portal rather than a missing line in a file nobody thought to open.
//
// Worse than the half hour it costs: the test harness is one of the three.
// A route left out of that list has no tests and nothing says so, because a
// test that was never written does not fail.
//
// So: one list, three callers, and `mountRoutes` is the only place a route
// is named. The three used to agree by everyone remembering; now they agree
// because there is only one of them.

import { sessionRoutes } from './session.js';
import { userRoutes, roleRoutes, auditRoutes } from './users.js';
import { homeRoutes } from './home.js';
import { noticeRoutes } from './notices.js';
import { partnerRoutes } from './partners.js';
import { dentistRoutes, patientRoutes } from './people.js';
import { caseRoutes } from './cases.js';
import { fileRoutes } from './files.js';
import { planRoutes } from './plans.js';
import { recordRequestRoutes } from './record-requests.js';
import { clinicalQueryRoutes } from './clinical-queries.js';
import { setGenerationRoutes } from './set-generation.js';
import { priceListRoutes, offerRoutes, leadRoutes, territoryRoutes } from './commercial.js';
import { leadSourceRoutes, intakeRoutes } from './intake.js';
import { factoryFloorRoutes } from './factory.js';
import { discountRoutes } from './discounts.js';
import { printOrderRoutes, batchRoutes, machineRoutes } from './production.js';
import { qualityRoutes, nonConformanceRoutes, traceRoutes } from './quality.js';
import { lotRoutes, stockItemRoutes, purchaseRoutes } from './stock.js';
import { boxRoutes, consignmentRoutes } from './dispatch.js';
import { invoiceRoutes, paymentRoutes, statementRoutes } from './money.js';
import { creditRoutes } from './credit.js';
import { ticketRoutes, documentRoutes } from './support.js';

/**
 * Mounts every API route on `app`, in the order the spine names them.
 *
 * The server, the dev portal and the test harness all call this, so a route
 * added here is live, walkable and testable in the same commit.
 *
 * `session` is the one thing the three callers differ on, and deliberately:
 * the rate limit on signing in is real in production and in the way of the
 * dev portal and of a test suite that signs in hundreds of times. It is a
 * parameter rather than three copies of the list for the sake of it.
 */
export function mountRoutes(app, { session = {} } = {}) {
  app.use('/api/session', sessionRoutes(session));
  app.use('/api/users', userRoutes());
  app.use('/api/home', homeRoutes());
  // The bell. Every login has one, including those with no module at all.
  app.use('/api/notices', noticeRoutes());
  app.use('/api/roles', roleRoutes());
  app.use('/api/audit', auditRoutes());
  app.use('/api/partners', partnerRoutes());
  app.use('/api/dentists', dentistRoutes());
  app.use('/api/patients', patientRoutes());
  app.use('/api/cases', caseRoutes());
  app.use('/api/files', fileRoutes());
  app.use('/api/plans', planRoutes());
  app.use('/api/record-requests', recordRequestRoutes());
  app.use('/api/clinical-queries', clinicalQueryRoutes());
  app.use('/api/set-generations', setGenerationRoutes());
  app.use('/api/price-lists', priceListRoutes());
  app.use('/api/offers', offerRoutes());
  app.use('/api/leads', leadRoutes());
  app.use('/api/lead-sources', leadSourceRoutes());
  app.use('/api/factory-floor', factoryFloorRoutes());
  app.use('/api/discount-requests', discountRoutes());
  // The one address an outsider calls. Mounted beside the rest rather than
  // inside them: it carries no session, no menu and no scope, and the less
  // it shares with the authenticated routes the less there is to get wrong.
  app.use('/api/intake', intakeRoutes());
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
  app.use('/api/aligner-credit', creditRoutes());
  app.use('/api/tickets', ticketRoutes());
  app.use('/api/documents', documentRoutes());
  return app;
}

/** Every path mounted above, for the test that holds the three callers together. */
export const MOUNTED = [
  '/api/record-requests',
  '/api/clinical-queries',
  '/api/set-generations',
  '/api/session', '/api/users', '/api/home', '/api/notices', '/api/roles', '/api/audit',
  '/api/partners', '/api/dentists', '/api/patients', '/api/cases', '/api/files',
  '/api/plans', '/api/price-lists', '/api/offers', '/api/leads', '/api/lead-sources',
  '/api/intake', '/api/territories',
  '/api/factory-floor', '/api/discount-requests',
  '/api/print-orders', '/api/batches', '/api/machines', '/api/quality',
  '/api/nonconformances', '/api/trace', '/api/lots', '/api/stock',
  '/api/purchase-orders', '/api/boxes', '/api/consignments', '/api/invoices',
  '/api/payments', '/api/statements', '/api/aligner-credit',
  '/api/tickets', '/api/documents',
];
