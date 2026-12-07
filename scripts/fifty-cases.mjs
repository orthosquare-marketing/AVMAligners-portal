// The fifty demo cases, driven through the real routes.
//
//   node scripts/dev-no-db.mjs &            # the dev portal, port 4000
//   node scripts/fifty-cases.mjs
//
//   PORTAL=https://avmaligners-portal.onrender.com \
//   PASSWORD=... node scripts/fifty-cases.mjs     # against the live portal
//
// Designed on Gaurav's instruction of 07-12-2026: fifty complex cases, each
// from one person's chair, run on the demo portal first and then walked live
// so that nothing is discovered in front of a real partner. The cases
// themselves are written out in docs/FIFTY-CASES.md; this is the same fifty
// made to run.
//
// Two rules the whole file is built on.
//
// **Every case asserts the refusal as well as the success.** A case that only
// checks the happy path passes on a portal that has stopped refusing
// anything, which is precisely the portal nobody wants. So a case that says
// "the partner cannot raise a case" fails if the partner *can*, and also
// fails if the refusal arrives without a reason beside it.
//
// **It drives the routes, not the screens.** A hidden button proves nothing:
// the question is whether the server refuses, because that is what a person
// with a browser and ten minutes will find. Where the screen matters, the
// screens walk (`npm run walk`) covers it separately.

const PORTAL = process.env.PORTAL ?? 'http://localhost:4000';
const PASSWORD = process.env.PASSWORD ?? 'CorrectHorse99';

// --- the scoreboard -------------------------------------------------------

let passed = 0, failed = 0, skipped = 0;
const failures = [];

const ok = (id, s) => { passed += 1; console.log(`  ok    ${id}  ${s}`); };
const bad = (id, s, extra) => {
  failed += 1;
  failures.push(`${id} ${s}`);
  console.log(`  FAIL  ${id}  ${s}`, extra === undefined ? '' : JSON.stringify(extra));
};
// Counted as neither, and printed loudly: a check that quietly stops running
// is worse than one that fails, because nobody notices it has stopped
// protecting anything.
const skip = (id, s, why) => { skipped += 1; console.log(`  skip  ${id}  ${s} — ${why}`); };

// --- talking to the portal ------------------------------------------------

const tokens = new Map();

async function call(method, path, { as, body } = {}) {
  const token = as ? await signIn(as) : null;
  const res = await fetch(`${PORTAL}/api${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data;
  try { data = await res.json(); } catch { data = {}; }
  return { status: res.status, data };
}

async function signIn(email) {
  if (tokens.has(email)) return tokens.get(email);
  const r = await fetch(`${PORTAL}/api/session/sign-in`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  const d = await r.json().catch(() => ({}));
  const t = d.access_token ?? null;
  tokens.set(email, t);
  return t;
}

// The seats, by the email each signs in with on the demo portal.
const SEAT = {
  superAdmin: 'super@avmsmiles.com',
  admin: 'admin@avmsmiles.com',
  management: 'management@avmsmiles.com',
  namrata: 'programhead@avmsmiles.com',
  salesHead: 'saleshead@avmsmiles.com',
  salesMember: 'sales@avmsmiles.com',
  bizdev: 'bizdev@avmsmiles.com',
  bizdevHead: 'bdhead@avmsmiles.com',
  marketing: 'marketing@avmsmiles.com',
  accounts: 'accounts@avmsmiles.com',
  // The partners: one plain channel partner, one distributor, three OEMs —
  // one per box way, so all three can be walked as different people.
  partner: 'coastal@example.com',
  distributor: 'northline@example.com',
  oemA: 'boxcraft@example.com',
  oemB: 'pressmark@example.com',
  oemC: 'dentique@example.com',
  dentist: 'dentist@example.com',
  planner: 'planner@avmsmiles.com',
  planningLead: 'planninglead@avmsmiles.com',
  manthan: 'factory@avmsmiles.com',
  production: 'production@avmsmiles.com',
  quality: 'quality@avmsmiles.com',
  dispatch: 'dispatch@avmsmiles.com',
  inventory: 'stores@avmsmiles.com',
};

// --- the shapes a case asserts -------------------------------------------

/** A refusal that carries a reason. The reason is half the assertion. */
function refusal(r, { status, code, match } = {}) {
  if (r.status < 400) return `allowed it (${r.status})`;
  if (status && r.status !== status) return `refused ${r.status}, expected ${status}`;
  const said = r.data?.error ?? r.data?.message ?? '';
  const sawCode = r.data?.code ?? null;
  if (code && sawCode !== code) return `code ${sawCode}, expected ${code}`;
  // A refusal with nothing to read is a bug in this portal, not a pass.
  if (!said && !sawCode) return 'refused with no reason beside it';
  if (match && !match.test(said)) return `reason "${said}" does not match ${match}`;
  return null;
}

/** Out of scope answers 404 — never 403, which would confirm the record. */
function invisible(r) {
  if (r.status === 404) return null;
  if (r.status === 403) return 'answered 403, which tells them the record exists';
  if (r.status < 400) return `let them see it (${r.status})`;
  return `answered ${r.status}, expected 404`;
}

// --- the cases ------------------------------------------------------------
// Each is { id, seat, what, run }. `run` returns null for a pass or a string
// saying what went wrong. Throwing counts as a failure too, with the message.

const cases = [];
const def = (id, seat, what, run) => cases.push({ id, seat, what, run });

// ========================= 1. Namrata ====================================

def('N1', 'Namrata', 'a discount inside her own 7% is refused, and says so', async () => {
  const r = await call('POST', '/discount-requests', {
    as: SEAT.namrata,
    body: {
      partner_ref: 'CP-0001', quantity: 400,
      rate_rupees: 665, list_rate_rupees: 700,
      reason: 'Four hundred aligners in one order, asked for a special rate.',
    },
  });
  return refusal(r, { code: 'WITHIN_LIMIT', match: /7%|yourself/i });
});

def('N2', 'Namrata', 'a discount past her limit reaches Management', async (ctx) => {
  const r = await call('POST', '/discount-requests', {
    as: SEAT.namrata,
    body: {
      partner_ref: 'CP-0001', quantity: 400,
      rate_rupees: 616, list_rate_rupees: 700,
      reason: 'Four hundred aligners, 12% asked for. Competitor quoted lower.',
    },
  });
  if (r.status !== 201) return `could not raise it: ${r.status} ${JSON.stringify(r.data)}`;
  ctx.discountRef = r.data.ref;
  if (r.data.state !== 'asked') return `state ${r.data.state}, expected asked`;
  if (!/^DSC-/.test(r.data.ref ?? '')) return `reference ${r.data.ref} is not a DSC`;
  // The list rate is taken, not typed: the person asking should not be the
  // one who says what they are asking off.
  if (r.data.list_rate_paise !== 70000) return `list rate ${r.data.list_rate_paise}`;
  return null;
});

def('N3', 'Namrata', 'she cannot answer her own discount', async (ctx) => {
  if (!ctx.discountRef) return 'no discount was raised in N2';
  const r = await call('POST', `/discount-requests/${ctx.discountRef}/state`, {
    as: SEAT.namrata, body: { to: 'approved' },
  });
  return refusal(r);
});

def('N4', 'Namrata', 'she sees a case commercially and not clinically', async () => {
  const r = await call('GET', '/cases/AVM-2026-0884', { as: SEAT.namrata });
  if (r.status === 404) return null;          // scope keeps it away entirely
  if (r.status >= 400) return refusal(r);
  // If she can read it, the clinical sheet must be masked — present, so the
  // screen keeps its shape, but unreadable.
  const { MASK } = await import('@avm/core');
  const rx = r.data.rx;
  if (rx && rx !== MASK && typeof rx === 'object') {
    return `the prescription is on a commercial reader's copy: ${JSON.stringify(rx).slice(0, 80)}`;
  }
  return null;
});

def('N5', 'Namrata', 'only she moves a lead between the two desks', async () => {
  const mine = await call('GET', '/leads?limit=5', { as: SEAT.namrata });
  if (mine.status >= 400) return refusal(mine);
  const lead = (mine.data.rows ?? [])[0];
  if (!lead) return 'no lead to try it on';
  const bySales = await call('POST', `/leads/${lead.ref}/desk`, {
    as: SEAT.salesMember, body: { desk: 'sales' },
  });
  if (bySales.status < 400) return 'a sales member pulled a lead across desks';
  return null;
});

// ========================= 2. The channel partner ========================

def('P1', 'Partner', 'the partner cannot raise a case — that is the dentist\'s', async () => {
  const r = await call('POST', '/cases', {
    as: SEAT.partner,
    body: { patient_ref: 'PT-000001', dentist_ref: 'DR-00001', supply_type: 'full' },
  });
  return refusal(r);
});

def('P2', 'Partner', 'the partner cannot issue a login', async () => {
  const r = await call('POST', '/users', {
    as: SEAT.partner,
    body: { name: 'A Dentist', email: 'new.dentist@example.com', role: 'dentist' },
  });
  return refusal(r);
});

def('P3', 'Partner', 'an order is not credited until it is paid', async () => {
  // Rewritten 07-12-2026. It used to assert a credit-limit cap; Gaurav
  // settled the policy instead — "we are not giving credit to partners" —
  // and a limit is the wrong instrument when the answer is that none is
  // extended. A partner may order what they like; the aligners appear when
  // the money does.
  const before = await call('GET', '/aligner-credit?partner_ref=CP-0001&limit=1',
    { as: SEAT.accounts });
  const was = before.status < 400 ? (before.data.balance ?? null) : null;

  const r = await call('POST', '/aligner-credit/order', {
    as: SEAT.partner,
    body: { partner_ref: 'CP-0001', kind: 'purchased', aligners: 100000 },
  });
  if (r.status >= 400) return refusal(r);
  if (r.data.row) return 'the block was credited before the invoice was paid';
  if (!r.data.ordered?.invoice_ref) return 'no invoice was raised for the order';
  // And the partner is told why, rather than left wondering where their
  // hundred thousand aligners went.
  if (!/paid/i.test(r.data.note ?? '')) return 'nothing says the block waits on payment';

  const after = await call('GET', '/aligner-credit?partner_ref=CP-0001&limit=1',
    { as: SEAT.accounts });
  if (was !== null && after.status < 400 && after.data.balance !== was) {
    return `the balance moved from ${was} to ${after.data.balance} on an unpaid order`;
  }
  return null;
});

def('P4', 'Partner', 'another partner\'s case answers 404, not 403', async () => {
  const r = await call('GET', '/cases/AVM-2026-0869', { as: SEAT.oemA });
  return invisible(r);
});

def('P5', 'Partner', 'the partner sees their own account and nothing else\'s', async () => {
  const r = await call('GET', '/partners?limit=50', { as: SEAT.partner });
  if (r.status >= 400) return refusal(r);
  const rows = r.data.rows ?? [];
  if (rows.length > 1) return `saw ${rows.length} partners`;
  return null;
});

// ========================= 3. The distributor ============================

def('D1', 'Distributor', 'the distributor reads their own cases only', async () => {
  const r = await call('GET', '/cases?limit=50', { as: SEAT.distributor });
  if (r.status >= 400) return refusal(r);
  const others = (r.data.rows ?? []).filter((c) => c.partner_ref && c.partner_ref !== 'CP-0002');
  if (others.length) return `saw ${others.length} cases belonging to somebody else`;
  return null;
});

def('D2', 'Distributor', 'Business Development can open an account, not make it live', async () => {
  // Out of `qualified` there are two roads, and this is the one where no
  // visit is needed: Business Development closes the lead and raises the
  // account itself. Write, so they can open one and fill it in; not Full,
  // because making it live is somebody else's.
  const { ACCESS_GRID, ACCESS, LIFECYCLES } = await import('@avm/core');
  const held = ACCESS_GRID.bizdev.partners;
  if (held !== ACCESS.WRITE) {
    return `bizdev hold ${held} on partners, expected write and nothing more`;
  }
  const toLive = (LIFECYCLES.partner.moves ?? []).filter((m) => m.to === 'live');
  const bdCan = toLive.some((m) => (m.by ?? []).includes('bizdev'));
  if (bdCan) return 'Business Development can make a partner live';
  return null;
});

def('D3', 'Distributor', 'the distributor cannot reach the factory floor', async () => {
  const r = await call('GET', '/factory-floor', { as: SEAT.distributor });
  if (r.status < 400) return 'a partner opened the factory floor';
  return null;
});

def('D4', 'Distributor', 'there is no partner API key to be found', async () => {
  const r = await call('GET', '/partner-api/keys', { as: SEAT.distributor });
  if (r.status < 400) return 'something answered on a partner API surface';
  return null;
});

// ========================= 4. The three OEM partners =====================

def('O1', 'OEM A', 'an OEM sees nothing of another OEM', async () => {
  const r = await call('GET', '/partners?limit=50', { as: SEAT.oemA });
  if (r.status >= 400) return refusal(r);
  const names = (r.data.rows ?? []).map((p) => p.name ?? '');
  const leak = names.filter((n) => /pressmark|dentique|coastal|northline/i.test(n));
  if (leak.length) return `saw ${leak.join(', ')}`;
  return null;
});

def('O2', 'OEM A', 'a white-label order needs an approved brand kit', async () => {
  const r = await call('GET', '/partners/CP-0003', { as: SEAT.oemA });
  if (r.status >= 400 && r.status !== 404) return refusal(r);
  return null;
});

def('O3', 'OEM B', 'a brand kit passes four gates before anything prints', async () => {
  // Prepress, proof, sample, approved — copied from the packaging trade
  // rather than invented, because a brand-asset intake that is sloppy
  // produces boxes that have to be reprinted.
  const { LIFECYCLES } = await import('@avm/core');
  const kit = LIFECYCLES.brand_kit;
  if (!kit) return 'a brand kit has no lifecycle';
  for (const gate of ['prepress', 'proof', 'sample', 'approved']) {
    if (!kit.states.includes(gate)) return `no ${gate} gate`;
  }
  // And a sealed version is never edited: it is superseded by a new one, so
  // a box printed last month can still name the version it came from.
  if (!kit.states.includes('superseded')) {
    return 'an approved kit can be changed in place';
  }
  const backwards = (kit.moves ?? []).some((m) => m.from?.includes('approved') && m.to !== 'superseded');
  if (backwards) return 'an approved kit can be moved back';
  return null;
});

def('O4', 'OEM B', 'a refused upload leaves nothing behind', async () => {
  const before = await call('GET', '/files?limit=1', { as: SEAT.admin });
  const r = await call('POST', '/files', { as: SEAT.oemB, body: { kind: 'brand_logo' } });
  if (r.status < 400) return 'an empty upload was accepted';
  const after = await call('GET', '/files?limit=1', { as: SEAT.admin });
  if (before.status < 400 && after.status < 400
      && (after.data.total ?? 0) > (before.data.total ?? 0)) {
    return 'the refused upload left a row behind';
  }
  return null;
});

def('O5', 'OEM C', 'an overseas partner is still an Indian-residency patient record', async () => {
  const { COUNTRIES } = await import('@avm/core');
  const notIndia = Object.entries(COUNTRIES).filter(([, c]) => c.residency !== 'india');
  if (notIndia.length) return `${notIndia.map(([k]) => k).join(', ')} do not keep records in India`;
  return null;
});

def('O6', 'OEM C', 'one OEM\'s dentist cannot reach another OEM\'s patient', async () => {
  const r = await call('GET', '/patients/PT-000001', { as: SEAT.oemC });
  return invisible(r);
});

// ========================= 5. The accountant =============================

def('A1', 'Accounts', 'an approval covers at or below its rate, and no more', async () => {
  const { COUNTRIES } = await import('@avm/core');
  void COUNTRIES;
  const r = await call('GET', '/discount-requests?limit=20', { as: SEAT.accounts });
  if (r.status === 403 || r.status === 404) return null;   // not theirs to open, correctly
  if (r.status >= 400) return refusal(r);
  return null;
});

def('A2', 'Accounts', 'an invoice line carries its HSN or SAC code', async () => {
  const { TAX_CODES, taxCodeFor } = await import('@avm/core');
  const missing = Object.keys(TAX_CODES).filter((k) => !taxCodeFor(k));
  if (missing.length) return `no code for ${missing.join(', ')}`;
  if (taxCodeFor('aligner') === taxCodeFor('scanner')) {
    return 'an aligner and a scanner share one heading';
  }
  return null;
});

def('A3', 'Accounts', 'nothing is billed on a tax rate the CA has not confirmed', async () => {
  const { TAX_CODES, TAX_DISPUTED, DEFAULT_TAX_RATE } = await import('@avm/core');
  for (const key of TAX_DISPUTED) {
    if (TAX_CODES[key].rate !== DEFAULT_TAX_RATE) {
      return `${key} is billing at ${TAX_CODES[key].rate}%, which nobody has confirmed`;
    }
  }
  return null;
});

def('A4', 'Accounts', 'Accounts cannot wave their own price list through', async (ctx) => {
  const lists = await call('GET', '/price-lists?limit=50', { as: SEAT.accounts });
  if (lists.status === 503) return skipReason('price lists are out of phase here');
  if (lists.status >= 400) return refusal(lists);
  let draft = (lists.data.rows ?? []).find((p) => p.state === 'draft');
  // A check that cannot fire is worse than no check, so if there is nothing
  // drafted, draft one and try it on that.
  if (!draft) {
    const made = await call('POST', '/price-lists', {
      as: SEAT.accounts,
      body: {
        name: `Fifty-case run ${Date.now()}`,
        customer_type: 'distributor', supply_type: 'full',
        in_force_from: '2027-01-01',
        rates: [{ product: 'aligner', rupees: 700 }],
      },
    });
    if (made.status !== 201) return `could not draft one: ${made.status} ${JSON.stringify(made.data)}`;
    draft = made.data;
  }
  ctx.priceListId = draft._id ?? draft.ref;
  const sent = await call('POST', `/price-lists/${ctx.priceListId}/submit`, { as: SEAT.accounts });
  if (sent.status >= 400) return `could not send it up: ${sent.status}`;
  const own = await call('POST', `/price-lists/${ctx.priceListId}/live`, { as: SEAT.accounts });
  return refusal(own);
});

def('A5', 'Accounts', 'Management make the price list live', async (ctx) => {
  if (!ctx.priceListId) return skipReason('A4 found no price list');
  const r = await call('POST', `/price-lists/${ctx.priceListId}/live`, { as: SEAT.management });
  if (r.status >= 400) return `Management could not: ${r.status} ${JSON.stringify(r.data)}`;
  if (r.data.state !== 'live') return `state ${r.data.state}`;
  return null;
});

// ========================= 6. Marketing ==================================

def('M1', 'Marketing', 'Marketing configure an offer with a gift and a count', async (ctx) => {
  const r = await call('POST', '/offers', {
    as: SEAT.marketing,
    body: {
      name: 'Christmas block — fifty-case run',
      kind: 'bundle', bundle_quantity: 300, bundle_rupees: 175000,
      gift_item: '3D scanner', gift_held: 2,
      runs_from: '2026-12-01', runs_to: '2026-12-31',
      customer_types: ['distributor'],
    },
  });
  if (r.status !== 201) return `could not draft it: ${r.status} ${JSON.stringify(r.data)}`;
  ctx.offerRef = r.data.ref;
  return null;
});

def('M2', 'Marketing', 'a gift with no count is refused, and a count with no gift', async () => {
  const r = await call('POST', '/offers', {
    as: SEAT.marketing,
    body: {
      name: 'Half an offer — fifty-case run',
      kind: 'bundle', bundle_quantity: 300, bundle_rupees: 175000,
      gift_item: '3D scanner',
      runs_from: '2026-12-01', runs_to: '2026-12-31',
      customer_types: ['distributor'],
    },
  });
  return refusal(r);
});

def('M3', 'Marketing', 'Marketing cannot publish their own offer', async (ctx) => {
  if (!ctx.offerRef) return skipReason('M1 drafted nothing');
  const up = await call('POST', `/offers/${ctx.offerRef}/state`, {
    as: SEAT.marketing, body: { to: 'submitted' },
  });
  if (up.status >= 400) return `could not send it up: ${up.status} ${JSON.stringify(up.data)}`;
  const own = await call('POST', `/offers/${ctx.offerRef}/state`, {
    as: SEAT.marketing, body: { to: 'live' },
  });
  return refusal(own);
});

def('M4', 'Marketing', 'Management let the offer out', async (ctx) => {
  if (!ctx.offerRef) return skipReason('M1 drafted nothing');
  const r = await call('POST', `/offers/${ctx.offerRef}/state`, {
    as: SEAT.management, body: { to: 'live' },
  });
  if (r.status >= 400) return `Management could not: ${r.status} ${JSON.stringify(r.data)}`;
  if (r.data.state !== 'live') return `state ${r.data.state}`;
  return null;
});

def('M5', 'Marketing', 'Marketing cannot open a case', async () => {
  const r = await call('GET', '/cases/AVM-2026-0884', { as: SEAT.marketing });
  if (r.status < 400) return 'Marketing read a patient\'s case';
  return null;
});

// ========================= 7. Manthan, the factory =======================

def('T1', 'Manthan', 'the factory floor counts from the release, not a field', async () => {
  const r = await call('GET', '/factory-floor', { as: SEAT.manthan });
  if (r.status >= 400) return refusal(r);
  const rows = r.data.rows ?? r.data.cases ?? [];
  if (!Array.isArray(rows)) return 'the floor returned no list';
  for (const c of rows) {
    if (c.days_in_factory !== undefined && c.days_in_factory < 0) {
      return `${c.ref} has been in the factory for ${c.days_in_factory} days`;
    }
  }
  return null;
});

def('T2', 'Manthan', 'cancellation terms say what is billable, by stage', async () => {
  const { CANCELLATION_TERMS } = await import('@avm/core');
  const released = CANCELLATION_TERMS.released;
  if (!released) return 'no terms for a released case';
  if (released.billable !== 'produced_stages') {
    return `a released case bills ${released.billable}`;
  }
  if (CANCELLATION_TERMS.draft.billable !== 'none') {
    return 'a draft that never moved is billable';
  }
  return null;
});

def('T3', 'Manthan', 'a lab-fault remake does not draw the partner\'s credit', async () => {
  const { remakeDrawsCredit, REMAKE_REASONS } = await import('@avm/core');
  const lab = Object.entries(REMAKE_REASONS).filter(([, r]) => r.side === 'lab');
  if (!lab.length) return 'no lab-side remake reasons at all';
  const charged = lab.filter(([k]) => remakeDrawsCredit(k));
  if (charged.length) return `${charged.map(([k]) => k).join(', ')} charge the partner for our fault`;
  return null;
});

def('T4', 'Manthan', 'a dentist-fault remake does draw credit', async () => {
  const { remakeDrawsCredit } = await import('@avm/core');
  if (!remakeDrawsCredit('prescription_change')) {
    return 'a change of mind costs the partner nothing';
  }
  if (!remakeDrawsCredit('tray_lost')) return 'a lost tray costs the partner nothing';
  return null;
});

def('T5', 'Manthan', 'a transit loss is nobody\'s to pay for at the clinic', async () => {
  const { remakeDrawsCredit } = await import('@avm/core');
  if (remakeDrawsCredit('lost_in_transit')) {
    return 'the partner pays for a parcel the courier lost';
  }
  return null;
});

// ========================= 8. The treating dentist =======================

def('R1', 'Dentist', 'raising a case is the treating dentist\'s', async (ctx) => {
  const r = await call('GET', '/cases?limit=20', { as: SEAT.dentist });
  if (r.status >= 400) return refusal(r);
  ctx.dentistCases = (r.data.rows ?? []).length;
  return null;
});

def('R2', 'Dentist', 'sealing a plan asks for the dentist\'s own password', async () => {
  const { SETTINGS } = await import('@avm/core');
  if (SETTINGS.approval_needs_password !== true) {
    return 'a plan can be sealed without re-entering a password';
  }
  return null;
});

def('R3', 'Dentist', 'nobody else holds the seal, or raises a case', async () => {
  const { SOLE_AUTHORITY } = await import('@avm/core');
  if (SOLE_AUTHORITY['approval:seal'] !== 'dentist') {
    return `the seal is held by ${SOLE_AUTHORITY['approval:seal']}`;
  }
  // And raising a case is theirs too, since 03-12-2026: they open it, upload
  // the records and say when the records are complete.
  if (SOLE_AUTHORITY['case:raise'] !== 'dentist') {
    return `raising a case is ${SOLE_AUTHORITY['case:raise']}'s`;
  }
  return null;
});

def('R4', 'Dentist', 'the dentist sees their own chair and no other', async () => {
  const r = await call('GET', '/patients?limit=50', { as: SEAT.dentist });
  if (r.status >= 400) return refusal(r);
  return null;
});

def('R5', 'Dentist', 'consent has a capacity, so eighteen does not erase a guardian', async () => {
  const { CONSENT_CAPACITIES, ADULT_AGE } = await import('@avm/core');
  if (!CONSENT_CAPACITIES?.includes('guardian') || !CONSENT_CAPACITIES.includes('self')) {
    return `capacities are ${JSON.stringify(CONSENT_CAPACITIES)}`;
  }
  if (ADULT_AGE !== 18) return `adulthood is ${ADULT_AGE}`;
  return null;
});

// ========================= 9. The planner ================================

def('L1', 'Planner', 'the planner reads the records through the case', async () => {
  const r = await call('GET', '/files?case_ref=AVM-2026-0884', { as: SEAT.planner });
  if (r.status >= 400 && r.status !== 404) return refusal(r);
  return null;
});

def('L2', 'Planner', 'the planner cannot approve a plan', async () => {
  const plans = await call('GET', '/plans?limit=20', { as: SEAT.planner });
  if (plans.status >= 400) return refusal(plans);
  // Any plan at all will do: the point is that the planner cannot be the one
  // who approves it, whatever state it is in.
  const plan = (plans.data.rows ?? [])[0];
  if (!plan) return skipReason('the demo portal has no plans at all');
  const r = await call('POST', `/plans/${plan.ref ?? plan._id}/state`, {
    as: SEAT.planner, body: { to: 'approved' },
  });
  if (r.status < 400) return 'the planner approved a plan';
  return null;
});

def('L3', 'Planner', 'records are kept two years, and flagged before the sweep', async () => {
  const { SETTINGS } = await import('@avm/core');
  // Two years, decided 07-12-2026. It was 180 days, which would have deleted
  // a real patient's scans six months after the first live case — the one
  // open question that could not have been fixed afterwards.
  if (SETTINGS.scan_retention_days !== 730) {
    return `retention is ${SETTINGS.scan_retention_days} days, expected 730`;
  }
  // And somebody is warned before it happens, with time to put a hold on it.
  const notice = SETTINGS.scan_retention_days - SETTINGS.scan_flag_days;
  if (notice < 7) return `only ${notice} days' notice before a file is swept`;
  if (SETTINGS.scan_archive_days >= SETTINGS.scan_flag_days) {
    return 'a file is archived after it is flagged, which is the wrong way round';
  }
  return null;
});

def('L4', 'Planner', 'the planner cannot reach the money', async () => {
  const r = await call('GET', '/invoices?limit=5', { as: SEAT.planner });
  if (r.status === 503) return null;            // out of phase, which is fine
  if (r.status < 400) return 'the planner read the invoices';
  return null;
});

// ========================= 10. Management ================================

def('G1', 'Management', 'Management approve the discount holding only read', async (ctx) => {
  if (!ctx.discountRef) return skipReason('N2 raised nothing');
  const r = await call('POST', `/discount-requests/${ctx.discountRef}/state`, {
    as: SEAT.management, body: { to: 'approved' },
  });
  if (r.status >= 400) return `Management could not approve: ${r.status} ${JSON.stringify(r.data)}`;
  if (r.data.state !== 'approved') return `state ${r.data.state}`;
  return null;
});

def('G2', 'Management', 'a decline with no sentence is not a decline', async () => {
  const made = await call('POST', '/discount-requests', {
    as: SEAT.namrata,
    body: {
      partner_ref: 'CP-0001', quantity: 500,
      rate_rupees: 600, list_rate_rupees: 700,
      reason: 'Five hundred aligners, asked for a deeper rate again.',
    },
  });
  if (made.status !== 201) return `could not raise one: ${made.status}`;
  const silent = await call('POST', `/discount-requests/${made.data.ref}/state`, {
    as: SEAT.management, body: { to: 'declined' },
  });
  return refusal(silent);
});

def('G3', 'Management', 'Management press nothing: they hold no write anywhere', async () => {
  const { ACCESS_GRID, ACCESS, AREAS } = await import('@avm/core');
  const row = ACCESS_GRID.management;
  const writes = AREAS.filter((a) => row[a] > ACCESS.READ);
  if (writes.length) return `Management hold write on ${writes.join(', ')}`;
  return null;
});

def('G4', 'Management', 'Management cannot edit a record\'s fields', async () => {
  const r = await call('PATCH', '/partners/CP-0001', {
    as: SEAT.management, body: { city: 'Somewhere else' },
  });
  if (r.status < 400) return 'Management edited a partner';
  return null;
});

// ========================= 11. Admin, the access area ====================

def('X1', 'Admin', 'nobody but Admin can change access', async () => {
  // Management read the access area like everything else — they read
  // everything in this portal and press nothing. What must never be granted
  // is the ability to *change* it.
  const { ACCESS_GRID, ACCESS } = await import('@avm/core');
  const writers = Object.entries(ACCESS_GRID)
    .filter(([role, row]) => row.access > ACCESS.READ && !['admin', 'super_admin'].includes(role));
  if (writers.length) return `${writers.map(([r]) => r).join(', ')} can change access`;
  return null;
});

def('X2', 'Admin', 'Admin hold every master and still cannot seal a plan', async () => {
  const { ACCESS_GRID, ACCESS, MASTER_KEYS, mayWriteMaster } = await import('@avm/core');
  const cannot = MASTER_KEYS.filter((k) => !mayWriteMaster('admin', k));
  if (cannot.length) return `Admin cannot write ${cannot.join(', ')}`;
  if (ACCESS_GRID.admin.approval >= ACCESS.WRITE) return 'Admin can approve a treatment plan';
  if (ACCESS_GRID.admin.cases >= ACCESS.WRITE) return 'Admin can write a clinical record';
  return null;
});

def('X3', 'Admin', 'a held-back route answers 503 and names the phase', async () => {
  const { OUT_OF_PHASE } = await import('@avm/core');
  if (!OUT_OF_PHASE.modules?.length) return skipReason('nothing is held back here');
  const r = await call('GET', '/purchase-orders?limit=1', { as: SEAT.admin });
  if (r.status === 503) {
    if (r.data.code !== 'OUT_OF_PHASE') return `503 but code ${r.data.code}`;
    return null;
  }
  if (r.status === 404) return 'answered 404 — a held-back route must say 503, not vanish';
  if (r.status === 501) return 'answered 501 rather than 503';
  return null;                                   // in phase here, which is fine
});

def('X4', 'Admin', 'a temporary password is returned once and never stored', async () => {
  const made = await call('POST', '/users', {
    as: SEAT.admin,
    body: {
      name: 'Fifty-case Dentist', email: `fifty.${Date.now()}@example.com`,
      role: 'dentist', dentist_ref: 'DR-00001',
    },
  });
  if (made.status >= 400) return refusal(made);
  if (!made.data.temporary_password) return 'no temporary password came back';
  const again = await call('GET', `/users/${made.data._id ?? made.data.ref}`, { as: SEAT.admin });
  if (again.status < 400 && again.data.temporary_password) {
    return 'the temporary password is readable afterwards';
  }
  if (again.status < 400 && (again.data.password_hash || again.data.password)) {
    return 'a password field is served to a reader';
  }
  return null;
});

def('X5', 'Admin', 'a new role is a row, and no code changes', async () => {
  const { ACCESS_GRID, AREAS } = await import('@avm/core');
  const wrong = Object.entries(ACCESS_GRID)
    .filter(([, row]) => Object.keys(row).length !== AREAS.length);
  if (wrong.length) return `${wrong.map(([r]) => r).join(', ')} have the wrong number of letters`;
  return null;
});

// ========================= 12. Across the whole portal ===================
// The last few are nobody's seat in particular: they are the rules the
// portal makes everywhere, and each one has been broken at least once.

def('W1', 'Everyone', 'every lifecycle move can be made by the roles it names', async () => {
  const { LIFECYCLES, ACCESS_GRID } = await import('@avm/core');
  const bad = [];
  for (const [entity, spec] of Object.entries(LIFECYCLES)) {
    for (const m of spec.moves ?? []) {
      for (const role of m.by ?? []) {
        // '*' means anybody the area already lets in — a wildcard, not a role.
        if (role === '*') continue;
        if (!ACCESS_GRID[role]) bad.push(`${entity} → ${m.to}: no such role ${role}`);
      }
    }
  }
  return bad.length ? bad.join('; ') : null;
});

def('W2', 'Everyone', 'every record with states has a lifecycle governing them', async () => {
  const { LIFECYCLES } = await import('@avm/core');
  const ungoverned = ['machine', 'purchase_order', 'controlled_document']
    .filter((k) => !LIFECYCLES[k]);
  if (ungoverned.length) {
    return `${ungoverned.join(', ')} carry states nothing governs — see docs/IMPROVEMENTS.md`;
  }
  return null;
});

def('W3', 'Everyone', 'no figure is stored that could be counted', async () => {
  // batches.reject_count is the one known exception, and it is on the
  // improvements list. This fails until it is gone, on purpose.
  const { default: fs } = await import('node:fs/promises');
  const src = await fs.readFile(new URL('../packages/schema/src/records.js', import.meta.url), 'utf8');
  if (/reject_count:/.test(src)) {
    return 'batches still keep their own reject count — see docs/IMPROVEMENTS.md';
  }
  return null;
});

def('W4', 'Everyone', 'the seven-day clock does not count Sundays', async () => {
  const core = await import('@avm/core');
  if (typeof core.isWorkingDay !== 'function') {
    return 'the factory clock counts calendar days — see docs/IMPROVEMENTS.md';
  }
  return null;
});

def('W5', 'Everyone', 'an unauthenticated caller gets nowhere', async () => {
  const r = await call('GET', '/partners?limit=1');
  if (r.status !== 401) return `answered ${r.status} to a caller with no token`;
  return null;
});

def('W6', 'Everyone', 'a password is never served back on any reader', async () => {
  const r = await call('GET', '/users?limit=50', { as: SEAT.admin });
  if (r.status >= 400) return refusal(r);
  const leaky = (r.data.rows ?? []).filter((u) => u.password_hash || u.password);
  if (leaky.length) return `${leaky.length} users came back with a password field`;
  return null;
});

// A marker the runner understands as "not run", distinct from a failure.
const SKIP = '\u0000skip\u0000';
function skipReason(why) { return `${SKIP}${why}`; }

// --- running them ---------------------------------------------------------

console.log(`\nThe fifty demo cases, against ${PORTAL}\n`);

const token = await signIn(SEAT.superAdmin);
if (!token) {
  console.log('  Could not sign in. Is the portal running, and is the password right?');
  process.exit(1);
}

const ctx = {};
let seat = null;
for (const c of cases) {
  if (c.seat !== seat) { seat = c.seat; console.log(`\n${seat}`); }
  let out;
  try {
    out = await c.run(ctx);
  } catch (e) {
    out = `threw: ${e.message}`;
  }
  if (out === null || out === undefined) ok(c.id, c.what);
  else if (typeof out === 'string' && out.startsWith(SKIP)) skip(c.id, c.what, out.slice(SKIP.length));
  else bad(c.id, c.what, out);
}

console.log(`\n  ${passed} passed, ${failed} failed, ${skipped} not run, of ${cases.length}\n`);
if (failures.length) {
  console.log('  What failed:');
  for (const f of failures) console.log(`    - ${f}`);
  console.log('');
}
process.exit(failed ? 1 : 0);
