// The portal, running, with no MongoDB.
//
// The same app, routes and rules as production, on the in-memory store, with
// sample data and planted faults. For looking at the interface and for
// showing somebody the refusals without setting up a database first.
//
//   node scripts/dev-no-db.mjs    then open http://localhost:4000
//
// Sign in as  admin@avmsmiles.com  or  coastal@example.com
// Password    CorrectHorse99

import path from 'node:path';
import { createApi } from '../packages/api/src/app.js';
import { memoryStore } from '../packages/api/src/store.js';
import { verifyAccess, hashPassword } from '../packages/api/src/auth.js';
import { sessionRoutes } from '../packages/api/src/routes/session.js';
import { userRoutes, roleRoutes } from '../packages/api/src/routes/users.js';
import { caseRoutes } from '../packages/api/src/routes/cases.js';

process.env.JWT_SECRET ??= 'development-only-secret-not-for-anything-real';
process.env.BCRYPT_COST ??= '8';

const hash = await hashPassword('CorrectHorse99');
const person = (id, name, email, role, extra = {}) => ({
  _id: id, name, email, role, password_hash: hash, state: 'active',
  failed_sign_ins: 0, locked_until: null, must_change_password: false,
  created_at: new Date(), created_by: 'u-01', ...extra,
});

const store = memoryStore({
  users: [
    person('u-01', 'Super Admin', 'super@avmsmiles.com', 'super_admin'),
    person('u-02', 'Admin', 'admin@avmsmiles.com', 'admin'),
    person('u-03', 'Management', 'management@avmsmiles.com', 'management'),
    person('u-07', 'Coastal Dental Supplies', 'coastal@example.com', 'partner', { partner_id: 'p-coastal' }),
    person('u-08', 'Northline Dental', 'northline@example.com', 'partner', { partner_id: 'p-northline' }),
    person('u-18', 'Accounts', 'accounts@avmsmiles.com', 'accounts'),
  ],
  cases: [
    { _id: 'c-884', ref: 'AVM-2026-0884', partner_id: 'p-coastal', state: 'created',
      patient_id: 'pt-1', dentist_id: 'd-1', supply_type: 'full', product: 'aligner',
      prescription: 'rx-884', records: ['scan-u', 'scan-l'], patient_name: 'Sample Patient A',
      cost_paise: 1850000, machine_id: 'm-t1', created_at: new Date('2026-11-20'), created_by: 'u-07' },
    // Planted: no prescription, so it cannot be marked records complete.
    { _id: 'c-901', ref: 'AVM-2026-0901', partner_id: 'p-coastal', state: 'created',
      patient_id: 'pt-2', dentist_id: 'd-1', supply_type: 'full', product: 'aligner',
      prescription: null, records: ['scan-u', 'scan-l'], patient_name: 'Sample Patient B',
      cost_paise: 1850000, created_at: new Date('2026-11-21'), created_by: 'u-07' },
    { _id: 'c-869', ref: 'AVM-2026-0869', partner_id: 'p-coastal', state: 'approved',
      patient_id: 'pt-4', dentist_id: 'd-1', supply_type: 'phased', product: 'aligner',
      prescription: 'rx-869', records: ['scan-u', 'scan-l'], plan_id: 'pl-3',
      patient_name: 'Sample Patient D', cost_paise: 2240000,
      created_at: new Date('2026-11-18'), created_by: 'u-07' },
    { _id: 'c-877', ref: 'AVM-2026-0877', partner_id: 'p-northline', state: 'in_planning',
      patient_id: 'pt-3', dentist_id: 'd-9', supply_type: 'phased', product: 'aligner',
      prescription: 'rx-877', records: ['scan-u'], plan_id: 'pl-9',
      patient_name: 'Sample Patient C', cost_paise: 1980000,
      created_at: new Date('2026-11-19'), created_by: 'u-08' },
  ],
  plans: [
    { _id: 'pl-3', case_id: 'c-869', state: 'approved', approval_id: 'ap-1', approved_by: 'u-09' },
    // Planted: approved with no sealed approval behind it.
    { _id: 'pl-9', case_id: 'c-877', state: 'approved', approval_id: null, approved_by: 'u-09' },
  ],
  quality_results: [], refresh_tokens: [], sequences: [],
});

store.events = [];
store.audit = async (e) => { store.events.push(e); };

const app = createApi({
  store,
  release: '0.1.0-dev',
  verifyToken: verifyAccess,
  webRoot: path.resolve('apps/web/dist'),
});

app.use('/api/session', sessionRoutes({ rateLimited: false }));
app.use('/api/users', userRoutes());
app.use('/api/roles', roleRoutes());
app.use('/api/cases', caseRoutes());
app.finish();

const port = parseInt(process.env.PORT ?? '4000', 10);
app.listen(port, () => console.log(`AVMAligners dev on http://localhost:${port} (no database)`));
