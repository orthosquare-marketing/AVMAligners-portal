// A whole portal, in memory, in forty lines.
//
// No MongoDB, no JWT secret, no environment file, no ports to free up. The
// app is the real app, the routes are the real routes and the rules are the
// real rules; only the store and the token check are stood in for. That is
// what lets a refusal be demonstrated end to end — request in, status and
// sentence out — in a test that runs on a laptop with nothing installed.

import { createApi } from '../src/app.js';
import { memoryStore } from '../src/store.js';
import { caseRoutes } from '../src/routes/cases.js';
import { sessionRoutes } from '../src/routes/session.js';
import { userRoutes, roleRoutes } from '../src/routes/users.js';
import { partnerRoutes } from '../src/routes/partners.js';
import { dentistRoutes, patientRoutes } from '../src/routes/people.js';
import { verifyAccess } from '../src/auth.js';

// A real secret, only ever used by the tests, and bcrypt turned down so the
// suite finishes in seconds rather than minutes.
process.env.JWT_SECRET ??= 'test-secret-that-is-long-enough-to-pass-the-check';
process.env.BCRYPT_COST ??= '4';

export const USERS = {
  partnerA:     { sub: 'u-07', name: 'Coastal Dental Supplies', role: 'partner', level: 20, partner_id: 'p-coastal' },
  partnerB:     { sub: 'u-08', name: 'Northline Dental', role: 'partner', level: 20, partner_id: 'p-northline' },
  planner:      { sub: 'u-10', name: 'Planner', role: 'planner', level: 45 },
  orthodontist: { sub: 'u-09', name: 'Dr. A', role: 'orthodontist', level: 60 },
  accounts:     { sub: 'u-18', name: 'Accounts', role: 'accounts', level: 55 },
  dispatch:     { sub: 'u-16', name: 'Dispatch', role: 'dispatch', level: 45 },
  management:   { sub: 'u-03', name: 'Management', role: 'management', level: 85 },
  salesHead:    { sub: 'u-05', name: 'Namrata D.', role: 'sales_head', level: 60, territories: ['west', 'south', 'north'] },
  salesMember:  { sub: 'u-06', name: 'Sales Member', role: 'sales_member', level: 40 },
  logistics:    { sub: 'u-17', name: 'Logistics', role: 'logistics', level: 45 },
  admin:        { sub: 'u-02', name: 'Admin', role: 'admin', level: 90 },
};

export const SEED = {
  cases: [
    {
      _id: 'c-884', ref: 'AVM-2026-0884', partner_id: 'p-coastal', state: 'created',
      patient_id: 'pt-1', dentist_id: 'd-1', supply_type: 'full', product: 'aligner',
      prescription: 'rx-884', records: ['scan-u', 'scan-l'],
      patient_name: 'Sample Patient A', cost_paise: 1850000, machine_id: 'm-t1',
      created_at: new Date('2026-11-20'), created_by: 'u-07',
    },
    // The planted fault: no prescription, so it cannot be marked complete.
    {
      _id: 'c-901', ref: 'AVM-2026-0901', partner_id: 'p-coastal', state: 'created',
      patient_id: 'pt-2', dentist_id: 'd-1', supply_type: 'full', product: 'aligner',
      prescription: null, records: ['scan-u', 'scan-l'],
      created_at: new Date('2026-11-21'), created_by: 'u-07',
    },
    // Another partner's case. Nothing Coastal does may ever reach it.
    {
      _id: 'c-877', ref: 'AVM-2026-0877', partner_id: 'p-northline', state: 'in_planning',
      patient_id: 'pt-3', dentist_id: 'd-9', supply_type: 'phased', product: 'aligner',
      prescription: 'rx-877', records: ['scan-u'], plan_id: 'pl-9',
      created_at: new Date('2026-11-19'), created_by: 'u-08',
    },
    {
      _id: 'c-869', ref: 'AVM-2026-0869', partner_id: 'p-coastal', state: 'approved',
      patient_id: 'pt-4', dentist_id: 'd-1', supply_type: 'full', product: 'aligner',
      prescription: 'rx-869', records: ['scan-u', 'scan-l'], plan_id: 'pl-3',
      created_at: new Date('2026-11-18'), created_by: 'u-07',
    },
  ],
  plans: [
    { _id: 'pl-3', case_id: 'c-869', state: 'approved', approval_id: 'ap-1', approved_by: 'u-09' },
    // Marked approved, carrying no sealed approval.
    { _id: 'pl-9', case_id: 'c-877', state: 'approved', approval_id: null, approved_by: 'u-09' },
  ],
  quality_results: [],
  sequences: [],
};

export function portal({ seed = SEED } = {}) {
  const store = memoryStore(seed);

  // Every audit event the requests wrote, so a test can assert the trail
  // exists rather than taking it on trust.
  store.events = [];
  store.audit = async (e) => { store.events.push(e); };

  const app = createApi({
    store,
    release: '0.1.0-test',
    // Stood in for the signature check. The claims themselves are the real
    // shape the real token carries.
    // A name from USERS stands in for a signed token, so the route tests say
    // what they mean. A real JWT is verified properly, which is how the
    // sign-in tests exercise the actual token path.
    verifyToken: (token) => {
      if (USERS[token]) return USERS[token];
      return verifyAccess(token);
    },
  });

  app.use('/api/session', sessionRoutes({ rateLimited: false }));
  app.use('/api/users', userRoutes());
  app.use('/api/roles', roleRoutes());
  app.use('/api/partners', partnerRoutes());
  app.use('/api/dentists', dentistRoutes());
  app.use('/api/patients', patientRoutes());
  app.use('/api/cases', caseRoutes());
  app.finish();

  return { app, store };
}

/** A request against the app with no server and no socket. */
export async function call(app, method, url, { as, body } = {}) {
  const { createServer } = await import('node:http');
  const server = createServer(app);
  await new Promise((r) => server.listen(0, r));
  const { port } = server.address();
  try {
    const res = await fetch(`http://127.0.0.1:${port}${url}`, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(as ? { authorization: `Bearer ${as}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { json = { raw: text }; }
    return { status: res.status, body: json };
  } finally {
    server.close();
  }
}
