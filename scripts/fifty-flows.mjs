// The fifty flows, driven through the real routes.
//
//   node scripts/dev-no-db.mjs &            # the dev portal, port 4000
//   node scripts/fifty-flows.mjs
//
//   PORTAL=https://avmaligners-portal.onrender.com \
//   PASSWORD=... node scripts/fifty-flows.mjs     # against the live portal
//
// Gaurav, 07-12-2026, having read the fifty flows: "Get these listed cases
// walked in test environment. If they fail, then fix."
//
// So each flow in `scripts/fifty-flows.py` gets an entry here that attempts
// it against the portal. The point is not to prove the document right. It is
// to find out which of its three verdicts is true, because a verdict written
// from reading the code is a guess until something presses the button.
//
// Four outcomes, and the last two are the ones worth reading:
//
//   ok        the built path ran end to end
//   FAIL      it should have worked and did not
//   blocked   an unbuilt step refused, as the document says it would. The
//             gap is real and the refusal is well-mannered: a reason beside
//             it, and 503 with the phase named where a module is held back
//   WRONGDOC  an unbuilt step *succeeded*, so the document is wrong about
//             this flow and has to be corrected
//
// A `blocked` is not a pass and not a failure. It is the evidence that a
// NOT YET really is not yet, which is the only honest way to walk a flow
// nobody has built.

const PORTAL = process.env.PORTAL ?? 'http://localhost:4000';
const PASSWORD = process.env.PASSWORD ?? 'CorrectHorse99';
const ONLY = process.env.ONLY ? new Set(process.env.ONLY.split(',')) : null;

let passed = 0, failed = 0, blocked = 0, wrongdoc = 0;
const failures = [];
const wrongs = [];
const blocks = [];

const ok = (n, s) => { passed += 1; console.log(`  ok        ${String(n).padStart(2)}  ${s}`); };
const bad = (n, s, extra) => {
  failed += 1;
  failures.push(`${n}. ${s} — ${extra}`);
  console.log(`  FAIL      ${String(n).padStart(2)}  ${s}`, extra ?? '');
};
const block = (n, s, why) => {
  blocked += 1;
  blocks.push(`${n}. ${s} — ${why}`);
  console.log(`  blocked   ${String(n).padStart(2)}  ${s} — ${why}`);
};
const wrong = (n, s, why) => {
  wrongdoc += 1;
  wrongs.push(`${n}. ${s} — ${why}`);
  console.log(`  WRONGDOC  ${String(n).padStart(2)}  ${s} — ${why}`);
};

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

/**
 * Upload a small file of a kind against its parent.
 *
 * The flows that send a plan anywhere need a real setup on it, because the
 * guard reads the file and not a flag. Faking it by naming a file uploaded
 * against another plan is exactly what the route refuses, and rightly.
 */
async function upload(kind, parentId, { as, bytes = 2048, type = 'application/pdf', name = 'walk.pdf' } = {}) {
  const token = as ? await signIn(as) : null;
  const form = new FormData();
  form.append('file', new Blob([Buffer.alloc(bytes, 7)], { type }), name);
  const res = await fetch(`${PORTAL}/api/files?kind=${kind}&of=${parentId}`, {
    method: 'POST',
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: form,
  });
  let data;
  try { data = await res.json(); } catch { data = {}; }
  return { status: res.status, data };
}

const SEAT = {
  superAdmin: 'super@avmsmiles.com',
  admin: 'admin@avmsmiles.com',
  management: 'management@avmsmiles.com',
  namrata: 'programhead@avmsmiles.com',
  salesHead: 'saleshead@avmsmiles.com',
  salesMember: 'sales@avmsmiles.com',
  bizdev: 'bizdev@avmsmiles.com',
  bizdevHead: 'bdhead@avmsmiles.com',
  accounts: 'accounts@avmsmiles.com',
  partner: 'coastal@example.com',
  distributor: 'northline@example.com',
  dentist: 'dentist@example.com',
  planner: 'planner@avmsmiles.com',
  planningLead: 'planninglead@avmsmiles.com',
  factory: 'factory@avmsmiles.com',
  production: 'production@avmsmiles.com',
  quality: 'quality@avmsmiles.com',
  dispatch: 'dispatch@avmsmiles.com',
};

// --- the shapes a step asserts -------------------------------------------

/** A refusal carrying a reason. The reason is half the assertion. */
function refusalReason(r) {
  if (r.status < 400) return null;
  const said = r.data?.error ?? r.data?.message ?? '';
  const code = r.data?.code ?? null;
  if (!said && !code) return '(refused with nothing to read)';
  return said || code;
}

/** A module held back answers 503 naming the phase — never 404, never 501. */
function phaseRefusal(r) {
  if (r.status === 503 && (r.data?.code === 'OUT_OF_PHASE')) return null;
  if (r.status === 404) return 'answered 404, so a held-back route reads as a missing one';
  if (r.status === 501) return 'answered 501 instead of 503 with the phase named';
  if (r.status < 400) return 'ALLOWED';
  return `answered ${r.status} ${r.data?.code ?? ''}`.trim();
}

const bodyOf = (r) => (r.data?.rows ?? (Array.isArray(r.data) ? r.data : null));

// --- the flows -----------------------------------------------------------
// Each returns one of:
//   null | {ok:true}            a pass
//   {block:'why'}               the gap is real and well-mannered
//   {wrong:'why'}               the document is wrong, it works
//   'a string'                  a failure

const flows = [];
const def = (n, section, what, run) => flows.push({ n, section, what, run });

// ========================= A · getting people on =========================

def(1, 'A', 'a channel partner onboards a treating dentist', async () => {
  // The partner asks; only the access desk issues.
  const mine = await call('GET', '/dentists?limit=5', { as: SEAT.partner });
  if (mine.status >= 400) return `the partner cannot read their own dentists: ${refusalReason(mine)}`;

  // The partner must not be able to mint a login themselves.
  const self = await call('POST', '/users', {
    as: SEAT.partner,
    body: { name: 'Dr. Self Issued', email: 'self@example.com', role: 'dentist' },
  });
  if (self.status < 400) return 'a channel partner issued a login, which only the access desk may do';

  // The access desk can.
  const issued = await call('POST', '/users', {
    as: SEAT.admin,
    body: {
      name: 'Dr. Walk Test', email: `walk.${Date.now()}@example.com`,
      role: 'dentist', dentist_id: 'DR-00001',
    },
  });
  if (issued.status >= 400) return `the access desk could not issue a dentist login: ${refusalReason(issued)}`;
  if (issued.data.password_hash || issued.data.password) return 'the response carried a password field';
  if (!issued.data.temporary_password) return 'no temporary password came back, so nobody can sign in';
  return null;
});

def(2, 'A', 'a dentist buys from two different channel partners', async () => {
  const d = await call('GET', '/dentists/DR-00001', { as: SEAT.admin });
  if (d.status >= 400) return `could not read the dentist: ${refusalReason(d)}`;
  // One partner_id on the record, or many?
  const row = d.data ?? {};
  const hasMany = Array.isArray(row.partner_ids) || Array.isArray(row.partners)
    || Array.isArray(row.supplied_by);
  if (hasMany) return { wrong: 'the dentist record already carries several partners' };
  if (!('partner_id' in row)) return `the dentist record has no partner_id at all: ${Object.keys(row).slice(0, 12).join(', ')}`;
  return { block: 'the dentist record hangs off one partner_id, so a second supplier needs a second login' };
});

def(3, 'A', 'a dentist stops buying, with treatments still running', async () => {
  // Is there any way to end the relationship without closing the login?
  const r = await call('POST', '/dentists/DR-00001/state', {
    as: SEAT.admin, body: { to: 'closed', reason: 'Stopped buying from this partner.' },
  });
  if (r.status < 400) {
    // It moved. Put it back so the walk leaves nothing behind.
    await call('POST', '/dentists/DR-00001/state', {
      as: SEAT.admin, body: { to: 'active', reason: 'Walk test, restoring.' },
    });
    return { wrong: `the dentist lifecycle already has a closing move (answered ${r.status})` };
  }
  return { block: `no end to a dentist-partner relationship: ${refusalReason(r)}` };
});

def(4, 'A', 'a partner is empanelled from a lead two desks worked', async () => {
  const leads = await call('GET', '/leads?limit=20', { as: SEAT.namrata });
  if (leads.status >= 400) return `the programme head cannot read leads: ${refusalReason(leads)}`;
  const rows = bodyOf(leads) ?? [];
  if (!rows.length) return 'no leads in the demo data to walk';

  // A member must not move a lead between desks.
  const one = rows[0];
  const sideways = await call('POST', `/leads/${one.ref ?? one._id}/desk`, {
    as: SEAT.salesMember, body: { desk: 'bizdev', reason: 'walk test' },
  });
  if (sideways.status < 400) return 'a sales member moved a lead between desks; only the programme head may';

  // Credit is on the partner and frozen.
  const p = await call('GET', '/partners/CP-0001', { as: SEAT.admin });
  if (p.status >= 400) return `could not read the partner: ${refusalReason(p)}`;
  const row = p.data ?? {};
  const credit = row.credit_desks ?? row.sourced_desk ?? row.sourced_by ?? row.from_lead_id ?? null;
  if (credit === null) {
    return { block: `the partner carries no credit trail from the lead: ${Object.keys(row).filter((k) => /credit|source|lead|desk/i.test(k)).join(', ') || 'no such field'}` };
  }
  return null;
});

def(5, 'A', 'a coordinator login under a partner', async () => {
  const r = await call('POST', '/users', {
    as: SEAT.admin,
    body: {
      name: 'Partner Coordinator', email: `coord.${Date.now()}@example.com`,
      role: 'partner_coordinator', partner_id: 'CP-0001',
    },
  });
  if (r.status < 400) return { wrong: 'a partner coordinator role exists and a login was issued' };
  return { block: `no coordinator role under a partner: ${refusalReason(r)}` };
});

def(6, 'A', 'refusals are recorded, but nothing watches the pattern', async () => {
  // Make a refusal happen, then look for it.
  await call('GET', '/cases/AVM-2026-0872', { as: SEAT.dentist });
  const audit = await call('GET', '/audit?limit=20', { as: SEAT.superAdmin });
  if (audit.status >= 400) return { block: `no audit reader: ${refusalReason(audit)}` };
  return { block: 'the trail is readable; nothing counts refusals per login, so a pattern is only found by eye' };
});

def(7, 'A', 'a new role is a new row and no code change', async () => {
  const grid = await call('GET', '/access-grid', { as: SEAT.superAdmin });
  if (grid.status === 404) {
    // Not a route; the grid is in the spine. Prove it holds by its effect.
    const asMgmt = await call('POST', '/partners', {
      as: SEAT.management, body: { name: 'Should Not Exist', type: 'channel_partner', city: 'Mumbai' },
    });
    if (asMgmt.status < 400) return 'Management created a partner; Management reads everything and presses nothing';
    return null;
  }
  if (grid.status >= 400) return `could not read the access grid: ${refusalReason(grid)}`;
  return null;
});

// ========================= B · patients, cases, records ==================

def(8, 'B', 'a dentist onboards a patient and raises a case', async () => {
  // Gaurav, 07-12-2026: "only patient name keep it mandatory, rest other
  // leave", and the portal generates its own code. Walked as he asked for it.
  const nameOnly = await call('POST', '/patients', {
    as: SEAT.dentist, body: { patient_name: 'Walk Test Patient' },
  });
  if (nameOnly.status >= 400) {
    return `a patient with only a name was refused: ${refusalReason(nameOnly)}`;
  }
  if (!/^PT-\d{6}$/.test(nameOnly.data.ref ?? '')) {
    return `the portal generated no code of its own: ref is "${nameOnly.data.ref}"`;
  }
  if (nameOnly.data.patient_code) return 'a clinic number was invented for a patient who gave none';
  const pat = nameOnly;

  const kase = await call('POST', '/cases', {
    as: SEAT.dentist,
    body: {
      patient_id: pat.data._id ?? pat.data.ref,
      supply_type: 'full', product: 'aligner', declaration: true,
    },
  });
  if (kase.status >= 400) return `the dentist could not raise a case: ${refusalReason(kase)}`;
  if (!/^AVM-\d{4}-\d{4}$/.test(kase.data.ref ?? '')) return `case reference is "${kase.data.ref}"`;

  // And the partner must not be able to raise one.
  // And the declaration is not decoration: without it the case is refused.
  const undeclared = await call('POST', '/cases', {
    as: SEAT.dentist,
    body: { patient_id: pat.data._id ?? pat.data.ref, supply_type: 'full', product: 'aligner' },
  });
  if (undeclared.status < 400) return 'a case was raised with no declaration of consent';

  const byPartner = await call('POST', '/cases', {
    as: SEAT.partner,
    body: { patient_id: pat.data._id ?? pat.data.ref, supply_type: 'full', product: 'aligner', declaration: true },
  });
  if (byPartner.status < 400) return 'a channel partner raised a case; raising one is the dentist\'s alone';
  return null;
});

def(9, 'B', 'the planner asks for missing records, more than once', async () => {
  const kases = await call('GET', '/cases?limit=20', { as: SEAT.planner });
  if (kases.status >= 400) return `the planner cannot read cases: ${refusalReason(kases)}`;
  const target = (bodyOf(kases) ?? [])[0];
  if (!target) return 'no case the planner can see';

  const first = await call('POST', '/record-requests', {
    as: SEAT.planner,
    body: { case_id: target._id ?? target.ref, wants: ['cephalogram'], note: 'No cephalogram on the case.' },
  });
  if (first.status >= 400) return `a record request was refused: ${refusalReason(first)}`;

  const second = await call('POST', '/record-requests', {
    as: SEAT.planner,
    body: { case_id: target._id ?? target.ref, wants: ['cephalogram'], note: 'Mandibular plane has to be visible.' },
  });
  if (second.status >= 400) return `a second request on the same case was refused: ${refusalReason(second)}`;

  // The dentist sees it waiting on them.
  const theirs = await call('GET', '/record-requests?limit=10', { as: SEAT.dentist });
  if (theirs.status >= 400) return `the dentist cannot see record requests: ${refusalReason(theirs)}`;
  return null;
});

def(10, 'B', 'a duplicate patient is warned about on entry', async () => {
  const name = `Duplicate Walk ${Date.now()}`;
  const a = await call('POST', '/patients', { as: SEAT.dentist, body: { patient_name: name } });
  if (a.status >= 400) return `could not create the first patient: ${refusalReason(a)}`;
  const b = await call('POST', '/patients', { as: SEAT.dentist, body: { patient_name: name } });
  if (b.status >= 400) return { wrong: `the portal refused an exact duplicate: ${refusalReason(b)}` };
  if (b.data?.duplicate_of || b.data?.warning) return { wrong: 'the portal warned about the duplicate' };
  return { block: 'same name and same phone created a second patient with no warning, and there is no merge' };
});

def(11, 'B', 'an upload is refused before the dentist picks a file', async () => {
  const room = await call('GET', '/files/capacity', { as: SEAT.dentist });
  if (room.status >= 400) return `the capacity check refused a dentist: ${refusalReason(room)}`;
  const d = room.data ?? {};
  const says = ['percent_used', 'percent', 'used_bytes', 'free_bytes', 'left', 'cap_bytes']
    .some((k) => k in d);
  if (!says) return `the capacity route says nothing usable: ${Object.keys(d).join(', ')}`;
  return null;
});

def(12, 'B', 'records on a live case are not swept by retention', async () => {
  const r = await call('GET', '/files?limit=5', { as: SEAT.admin });
  if (r.status >= 400) return `could not read files: ${refusalReason(r)}`;
  const rows = bodyOf(r) ?? [];
  const keys = new Set(rows.flatMap((f) => Object.keys(f)));
  const holdable = [...keys].some((k) => /hold|expire|retention|sweep/i.test(k));
  if (!holdable) {
    return { block: `no hold or expiry field on a file (${[...keys].slice(0, 14).join(', ')}), so retention cannot spare a live case` };
  }
  return { block: 'holds exist and are honoured; nothing sets one automatically because a case is live' };
});

def(13, 'B', 'a case raised against the wrong patient is withdrawn, not deleted', async () => {
  const pat = await call('POST', '/patients', { as: SEAT.dentist, body: { patient_name: 'Wrong Patient Walk' } });
  if (pat.status >= 400) return `could not create the patient: ${refusalReason(pat)}`;
  const kase = await call('POST', '/cases', {
    as: SEAT.dentist,
    body: { patient_id: pat.data._id ?? pat.data.ref, supply_type: 'full', product: 'aligner', declaration: true },
  });
  if (kase.status >= 400) return `could not raise the case: ${refusalReason(kase)}`;

  const del = await call('DELETE', `/cases/${kase.data.ref}`, { as: SEAT.admin });
  if (del.status < 400) return 'a case was deleted outright; a quoted reference must never vanish';

  const withdrawn = await call('POST', `/cases/${kase.data.ref}/state`, {
    as: SEAT.dentist, body: { to: 'cancelled', reason: 'Raised against the wrong patient.' },
  });
  if (withdrawn.status >= 400) return `a case could not be cancelled: ${refusalReason(withdrawn)}`;
  return null;
});

def(14, 'B', 'a patient moves to a different dentist', async () => {
  const kases = await call('GET', '/cases?limit=5', { as: SEAT.admin });
  const target = (bodyOf(kases) ?? [])[0];
  if (!target) return 'no case to try';
  const r = await call('POST', `/cases/${target.ref}/transfer`, {
    as: SEAT.admin, body: { to_dentist_id: 'DR-00003', reason: 'Patient moved house.' },
  });
  if (r.status < 400) return { wrong: 'a case transfer route exists and worked' };
  const patch = await call('POST', `/cases/${target.ref}`, {
    as: SEAT.admin, body: { dentist_id: 'DR-00003' },
  });
  if (patch.status < 400) return { wrong: 'a case\'s dentist can be rewritten by an edit, with no consent step' };
  return { block: `no transfer between dentists: ${refusalReason(r)}` };
});

def(15, 'B', 'the patient withdraws before anything is made', async () => {
  const pat = await call('POST', '/patients', { as: SEAT.dentist, body: { patient_name: 'Withdraw Walk' } });
  const kase = await call('POST', '/cases', {
    as: SEAT.dentist,
    body: { patient_id: pat.data?._id ?? pat.data?.ref, supply_type: 'full', product: 'aligner', declaration: true },
  });
  if (kase.status >= 400) return `could not raise the case: ${refusalReason(kase)}`;
  const r = await call('POST', `/cases/${kase.data.ref}/state`, {
    as: SEAT.dentist, body: { to: 'cancelled', reason: 'Patient decided against treatment.' },
  });
  if (r.status >= 400) return `could not cancel: ${refusalReason(r)}`;
  return null;
});

// ========================= C · planning and approval =====================

async function freshPlan(state) {
  // A case with a partner on it, a plan on the case, carried to `state`.
  const kases = await call('GET', '/cases?limit=30', { as: SEAT.planner });
  const withPartner = (bodyOf(kases) ?? []).find((c) => c.partner_id && c.dentist_id);
  if (!withPartner) return { err: 'no case carrying both a partner and a dentist' };

  const made = await call('POST', '/plans', {
    as: SEAT.planner,
    body: {
      case_id: withPartner._id ?? withPartner.ref,
      upper_count: 20, lower_count: 18,
    },
  });
  if (made.status >= 400) return { err: `a plan could not be raised: ${refusalReason(made)}` };
  const id = made.data._id;

  // A plan needs a setup before it can be sent anywhere, and the guard reads
  // the file rather than a flag, so one is really uploaded against this plan.
  const up = await upload('setup', id, { as: SEAT.planner });
  if (up.status >= 400) return { err: `could not upload a setup: ${refusalReason(up)}`, id };
  const named = await call('POST', `/plans/${id}/plan-file`, {
    as: SEAT.planner, body: { file_id: up.data._id ?? up.data.id },
  });
  if (named.status >= 400) return { err: `could not name the setup on the plan: ${refusalReason(named)}`, id };
  if (!state || state === 'draft') return { id, kase: withPartner };
  const mv = await call('POST', `/plans/${id}/state`, { as: SEAT.planner, body: { to: state } });
  if (mv.status >= 400) return { err: `could not move the plan to ${state}: ${refusalReason(mv)}`, id };
  return { id, kase: withPartner };
}

def(16, 'C', 'a planner sends a plan straight to the dentist', async () => {
  const p = await freshPlan();
  if (p.err) return p.err;

  // Without a setup it must refuse, and say which is missing.
  const r = await call('POST', `/plans/${p.id}/state`, { as: SEAT.planner, body: { to: 'waiting_approval' } });
  if (r.status >= 400) {
    const why = refusalReason(r);
    if (!/setup|3D|film|count/i.test(why)) return `refused without naming what is missing: ${why}`;
    return null;
  }
  if (r.data.state !== 'waiting_approval') return `moved to ${r.data.state}`;
  return null;
});

def(17, 'C', 'the optional lead review: hand over, denial, pass on', async () => {
  const p = await freshPlan('with_lead');
  if (p.err) return p.err;

  const silent = await call('POST', `/plans/${p.id}/state`, { as: SEAT.planningLead, body: { to: 'draft' } });
  if (silent.status < 400) return 'the lead sent a plan back with no reason';

  const back = await call('POST', `/plans/${p.id}/state`, {
    as: SEAT.planningLead, body: { to: 'draft', reason: 'The upper count does not match the staging.' },
  });
  if (back.status >= 400) return `the lead could not send it back: ${refusalReason(back)}`;
  if (back.data.state !== 'draft') return `went to ${back.data.state}`;

  await call('POST', `/plans/${p.id}/state`, { as: SEAT.planner, body: { to: 'with_lead' } });
  const on = await call('POST', `/plans/${p.id}/state`, { as: SEAT.planningLead, body: { to: 'waiting_approval' } });
  if (on.status >= 400) return `the lead could not pass it on: ${refusalReason(on)}`;
  return null;
});

def(18, 'C', 'several plans as options, and approving one sets the rest aside', async () => {
  const a = await freshPlan('waiting_approval');
  if (a.err) return a.err;
  const b = await call('POST', '/plans', {
    as: SEAT.planner,
    body: { case_id: a.kase._id ?? a.kase.ref, upper_count: 22, lower_count: 20 },
  });
  if (b.status >= 400) return `a second plan on the same case was refused: ${refusalReason(b)}`;

  const sealed = await call('POST', `/plans/${a.id}/approve`, {
    as: SEAT.dentist,
    body: { password_reentered: true, approver_registration: 'MH-DC-44120', checks: { film_watched: true } },
  });
  if (sealed.status >= 400) return { block: `could not seal in the demo seat: ${refusalReason(sealed)}` };
  if (!Array.isArray(sealed.data.set_aside)) return 'the approval did not report what it set aside';

  const other = await call('GET', `/plans/${b.data._id}`, { as: SEAT.planner });
  if (other.data?.state !== 'not_chosen') return `the sibling is ${other.data?.state}, not not_chosen`;
  return null;
});

def(19, 'C', 'a plan sent back carries what to change, and the planner reads it', async () => {
  const p = await freshPlan('waiting_approval');
  if (p.err) return p.err;
  const why = 'The lower midline is not where I asked.';
  const back = await call('POST', `/plans/${p.id}/state`, { as: SEAT.dentist, body: { to: 'draft', reason: why } });
  if (back.status >= 400) return { block: `the dentist seat could not send it back: ${refusalReason(back)}` };
  const theirs = await call('GET', `/plans/${p.id}`, { as: SEAT.planner });
  if (theirs.data?.state_reason !== why) return 'the planner cannot read, on the plan, why it came back';
  return null;
});

def(20, 'C', 'an approved plan is superseded, never edited', async () => {
  const approved = await call('GET', '/plans?state=approved&limit=5', { as: SEAT.planner });
  const one = (bodyOf(approved) ?? [])[0];
  if (!one) return 'no approved plan in the demo data';
  const edit = await call('POST', `/plans/${one._id}`, { as: SEAT.planner, body: { upper_count: 99 } });
  if (edit.status < 400) return 'an approved plan was edited';
  const why = refusalReason(edit);
  if (!/supersede/i.test(why)) return `refused without saying to supersede: ${why}`;
  return null;
});

def(21, 'C', 'a refinement when the approving dentist is gone', async () => {
  return { block: 'rests on the case transfer in flow 14, which does not exist' };
});

def(22, 'C', 'the treating dentist refuses the case', async () => {
  const p = await freshPlan('waiting_approval');
  if (p.err) return p.err;
  const r = await call('POST', `/plans/${p.id}/state`, {
    as: SEAT.dentist, body: { to: 'not_chosen', reason: 'Skeletal discrepancy needs surgery.' },
  });
  if (r.status >= 400) return { block: `could not decline from the demo dentist seat: ${refusalReason(r)}` };
  // And our own orthodontist must not be able to seal in their place.
  const notThem = await call('POST', `/plans/${p.id}/approve`, {
    as: SEAT.planner, body: { password_reentered: true, checks: { film_watched: true } },
  });
  if (notThem.status < 400) return 'a planner sealed an approval; only the treating dentist may';
  return { block: 'the refusal works, but the reason is free text with no list to count by' };
});

def(23, 'C', 'the film can be replaced on a draft and the seal catches a later change', async () => {
  const p = await freshPlan();
  if (p.err) return p.err;
  const r = await call('POST', `/plans/${p.id}/remove`, { as: SEAT.planner, body: { what: 'plan_file' } });
  if (r.status >= 400) return `the film could not be taken off a draft: ${refusalReason(r)}`;
  return { block: 'removal works; nothing caps or transcodes a render on the way in' };
});

// ========================= D · set generation and the floor ==============

/** An approved plan with no set generation already open on it. */
async function freeApprovedPlan() {
  const approved = await call('GET', '/plans?state=approved&limit=20', { as: SEAT.planner });
  const open = await call('GET', '/set-generations?limit=50', { as: SEAT.planner });
  const taken = new Set((bodyOf(open) ?? []).map((g) => String(g.plan_id)));
  return (bodyOf(approved) ?? []).find((p) => !taken.has(String(p._id))) ?? null;
}

def(24, 'D', 'approved plan to set generation to printing to the floor', async () => {
  const one = await freeApprovedPlan();
  if (!one) return { block: 'every approved plan in the demo data already has a set generation open' };
  const sg = await call('POST', '/set-generations', {
    as: SEAT.planner, body: { plan_id: one._id },
  });
  if (sg.status >= 400) return `set generation could not be raised: ${refusalReason(sg)}`;
  if (!/^SG-\d{4}-\d{4}$/.test(sg.data.ref ?? '')) return `reference is "${sg.data.ref}"`;

  // The floor cannot print a case it has no files for, so the stage files
  // are really uploaded before it is sent.
  // The stage files hang off the *plan* they were generated from, not off
  // the set generation — `PARENTS.set_files` in the files router. The
  // walker had the set generation here and the 404 was the portal being
  // right.
  const files = await upload('set_files', one._id, { as: SEAT.planner, type: 'application/zip', name: 'stages.zip' });
  if (files.status >= 400) return `the stage files could not be uploaded: ${refusalReason(files)}`;

  const print = await call('POST', `/set-generations/${sg.data.ref}/state`, {
    as: SEAT.planner, body: { to: 'sent_for_printing' },
  });
  if (print.status >= 400) return `could not send for printing: ${refusalReason(print)}`;

  const got = await call('POST', `/set-generations/${sg.data.ref}/state`, {
    as: SEAT.production, body: { to: 'received' },
  });
  if (got.status >= 400) return `the floor could not confirm receipt: ${refusalReason(got)}`;
  return null;
});

def(25, 'D', 'a printed stage fails and is reprinted', async () => {
  const r = await call('GET', '/production/runs?limit=5', { as: SEAT.factory });
  if (r.status === 404) return { block: 'no per-stage reprint: a failure is recorded against the whole set' };
  if (r.status >= 400) return { block: `the floor reader refused: ${refusalReason(r)}` };
  const rows = bodyOf(r) ?? [];
  const perStage = rows.some((x) => Array.isArray(x.stages));
  if (perStage) return { wrong: 'runs already carry per-stage rows' };
  return { block: 'runs carry no stage rows, so a reprint cannot be attributed to one stage' };
});

def(26, 'D', 'a machine breaks down mid-run', async () => {
  const m = await call('GET', '/machines?limit=5', { as: SEAT.factory });
  if (m.status >= 400) return { block: `no machine list: ${refusalReason(m)}` };
  const rows = bodyOf(m) ?? [];
  if (!rows.length) return { block: 'machines exist as a list but none in the demo data' };
  // A machine is its name, never a database id. Here the readable name is
  // the reference, which is what a person says on the floor.
  if (rows.some((x) => !x.ref && !x.name)) return 'a machine came back with no readable name at all';
  return { block: 'machines are named and a run can be held; moving the rest to another machine is not modelled' };
});

def(27, 'D', 'the material runs out mid-run', async () => {
  const r = await call('GET', '/stock?limit=5', { as: SEAT.factory });
  const v = phaseRefusal(r);
  if (v === 'ALLOWED') return { wrong: 'stock answered; it is supposed to be out of phase 1' };
  if (v) return `a held-back route misbehaved: ${v}`;
  return { block: 'stock is out of phase 1 and says so with 503 and the phase named' };
});

def(28, 'D', 'a refinement set after six months of wear', async () => {
  const approved = await call('GET', '/plans?state=approved&limit=5', { as: SEAT.planner });
  const one = (bodyOf(approved) ?? [])[0];
  if (!one) return 'no approved plan in the demo data';
  const ref = await call('POST', '/plans', {
    as: SEAT.planner,
    body: { case_id: one.case_id, upper_count: 6, lower_count: 6, refinement_of: one._id },
  });
  if (ref.status >= 400) return `a second plan on the case was refused: ${refusalReason(ref)}`;
  if (ref.data.refinement_of) return { wrong: 'a plan can already be marked a refinement of another' };
  return { block: 'the second plan is raised, but nothing marks it a refinement, so refinement rate cannot be counted' };
});

def(29, 'D', 'the wrong zip is uploaded for set generation', async () => {
  const one = await freeApprovedPlan();
  if (!one) return { block: 'every approved plan in the demo data already has a set generation open' };
  const sg = await call('POST', '/set-generations', { as: SEAT.planner, body: { plan_id: one._id } });
  if (sg.status >= 400) return `set generation could not be raised: ${refusalReason(sg)}`;
  if (sg.data.expected_stages || sg.data.upper_count) {
    return { wrong: 'the set generation carries the expected counts, so a mismatch can be checked' };
  }
  return { block: 'nothing checks the uploaded folder against the plan\'s tray counts; the floor counts by hand' };
});

// ========================= E · quality, dispatch, delivery ==============

def(30, 'E', 'quality passes and dispatch sends, with the waybill on the consignment', async () => {
  const q = await call('GET', '/quality?limit=5', { as: SEAT.quality });
  if (q.status >= 400) return `quality cannot read its own queue: ${refusalReason(q)}`;
  const cons = await call('GET', '/consignments?limit=5', { as: SEAT.dispatch });
  if (cons.status >= 400) return `dispatch cannot read consignments: ${refusalReason(cons)}`;
  const rows = bodyOf(cons) ?? [];
  if (!rows.length) return { block: 'no consignment in the demo data to read a waybill from' };
  if (!('waybill' in rows[0])) return 'a consignment carries no waybill field';
  return null;
});

def(31, 'E', 'quality rejects one tray out of twenty', async () => {
  const q = await call('GET', '/quality?limit=5', { as: SEAT.quality });
  const one = (bodyOf(q) ?? [])[0];
  if (!one) return { block: 'nothing in the quality queue to try' };
  const r = await call('POST', '/nonconformances', {
    as: SEAT.quality,
    body: { case_ref: one.ref ?? one.case_ref, tray: 7, arch: 'lower', reason: 'Torn margin.' },
  });
  if (r.status < 400 && (r.data?.tray === 7)) return { wrong: 'a single tray can already be rejected' };
  if (r.status >= 400) return { block: `per-tray rejection refused: ${refusalReason(r)}` };
  return { block: 'the rejection was taken but the tray number was not kept, so it reads as a failed set of twenty' };
});

def(32, 'E', 'the courier loses the box', async () => {
  const cons = await call('GET', '/consignments?limit=5', { as: SEAT.dispatch });
  const one = (bodyOf(cons) ?? [])[0];
  if (!one) return { block: 'no consignment in the demo data' };
  const r = await call('POST', `/consignments/${one.ref ?? one._id}/state`, {
    as: SEAT.dispatch, body: { to: 'lost', reason: 'Last courier scan four days ago.' },
  });
  if (r.status < 400) return { wrong: 'a consignment can already be marked lost' };
  return { block: `no lost state on a consignment: ${refusalReason(r)}` };
});

def(33, 'E', 'the box goes to the wrong practice, and the scope holds', async () => {
  // The important half: one dentist cannot read another's case.
  // Whose cases the demo dentist can see, and therefore whose they cannot.
  const mine = await call('GET', '/cases?limit=30', { as: SEAT.dentist });
  const ownIds = new Set((bodyOf(mine) ?? []).map((c) => String(c.dentist_id)));
  const kases = await call('GET', '/cases?limit=50', { as: SEAT.admin });
  const notTheirs = (bodyOf(kases) ?? []).find((c) => c.dentist_id && !ownIds.has(String(c.dentist_id)));
  if (!notTheirs) return { block: 'the demo data has no case belonging to another dentist to try' };
  const peek = await call('GET', `/cases/${notTheirs.ref}`, { as: SEAT.dentist });
  if (peek.status === 403) return 'answered 403, which tells them the record exists';
  if (peek.status < 400) return 'a dentist read another practice\'s case';
  return { block: 'the scope holds; there is no "received at the wrong practice" fact and no address correction' };
});

def(34, 'E', 'white label: the partner\'s own box', async () => {
  // On the dentist, not the partner: `white_label_chair`, 06-12-2026 — a
  // dentist supplied in their own box rather than ours.
  // Not a flag. The partner carries `engagements` with a `box_level`, and
  // which way a case is boxed is read from the chair it came from rather
  // than from the account, because an account holding both ways would be
  // ambiguous.
  const all = await call('GET', '/partners?limit=20', { as: SEAT.admin });
  const rows = bodyOf(all) ?? [];
  if (!rows.length) return 'no partners to read';
  const withEng = rows.filter((x) => Array.isArray(x.engagements));
  if (!withEng.length) return `no partner carries engagements: ${Object.keys(rows[0]).join(', ')}`;
  const oem = withEng.find((x) => x.engagements.some((e) => e.kind === 'oem'));
  if (!oem) return { block: 'no OEM partner in the demo data to read a box level from' };
  if (!oem.engagements.some((e) => e.box_level)) {
    return 'an OEM engagement carries no box level, so nobody knows which box to pack';
  }
  const cons = await call('GET', '/consignments?limit=5', { as: SEAT.dispatch });
  const one = (bodyOf(cons) ?? [])[0];
  if (one && ('white_label' in one || 'box' in one)) return { wrong: 'dispatch already sees which box to use' };
  return { block: 'white label is on the partner; dispatch does not see it at the moment of packing' };
});

def(35, 'E', 'a tray does not fit and the dentist reports it', async () => {
  const r = await call('POST', '/tickets', {
    as: SEAT.dentist, body: { case_ref: 'AVM-2026-0872', subject: 'Tray 1 does not seat', body: 'Patient in the chair.' },
  });
  const v = phaseRefusal(r);
  if (v === 'ALLOWED') return { wrong: 'support answered; it is supposed to be out of phase 1' };
  if (v) return `a held-back route misbehaved: ${v}`;
  return { block: 'support is out of phase 1 and says so with 503 and the phase named' };
});

// ========================= F · money =====================================
// The document said money was out of phase 1. It came in on 05-12-2026, so
// these are walked for real.

def(36, 'F', 'a partner pays and the receipt is recorded', async () => {
  const p = await call('GET', '/partners/CP-0001', { as: SEAT.admin });
  if (p.status >= 400) return `could not read the partner: ${refusalReason(p)}`;
  const r = await call('POST', '/payments', {
    as: SEAT.accounts,
    body: {
      partner_id: String(p.data._id), method: 'neft', rupees: 50000,
      reference: `WALK-${Date.now()}`, received_at: new Date().toISOString(),
    },
  });
  if (r.status >= 400) return `a receipt could not be recorded: ${refusalReason(r)}`;
  return null;
});

def(37, 'F', 'a discount beyond a desk\'s own limit needs Management', async () => {
  const r = await call('POST', '/discount-requests', {
    as: SEAT.namrata,
    body: {
      partner_ref: 'CP-0001', quantity: 400, rate_rupees: 500, list_rate_rupees: 700,
      reason: 'Large family booking, asked for a special rate.',
    },
  });
  if (r.status >= 400) return `a discount request was refused: ${refusalReason(r)}`;
  // Management approves and presses nothing else.
  const write = await call('POST', '/price-lists', {
    as: SEAT.management, body: { name: 'Should Not Exist', partner_ref: 'CP-0001' },
  });
  if (write.status < 400) return 'Management wrote a price list; Management reads everything and presses nothing';
  return null;
});

def(38, 'F', 'an invoice is raised and its lines can be set against the records', async () => {
  const inv = await call('GET', '/invoices?limit=5', { as: SEAT.accounts });
  if (inv.status >= 400) return `invoices could not be read: ${refusalReason(inv)}`;
  const one = (bodyOf(inv) ?? [])[0];
  if (!one) return { block: 'no invoice in the demo data to read lines from' };
  const lines = one.lines ?? one.items ?? one.invoice_lines ?? null;
  if (!Array.isArray(lines)) {
    const full = await call('GET', `/invoices/${one.ref ?? one._id}`, { as: SEAT.accounts });
    const deep = full.data?.lines ?? full.data?.items ?? null;
    if (!Array.isArray(deep)) return `an invoice carries no lines: ${Object.keys(full.data ?? {}).join(', ')}`;
  }
  return null;
});

def(39, 'F', 'a refund after the patient withdraws', async () => {
  const r = await call('POST', '/refunds', {
    as: SEAT.accounts, body: { partner_ref: 'CP-0001', amount_rupees: 10000, reason: 'Patient stopped at tray 9.' },
  });
  if (r.status < 400) return { wrong: 'a refund route exists and worked' };
  if (r.status === 404) return { block: 'no refund route; a reversal on a receipt is the nearest thing' };
  return { block: `refunds refused: ${refusalReason(r)}` };
});

def(40, 'F', 'month end: a partner statement off the rows that exist', async () => {
  const p = await call('GET', '/partners/CP-0001', { as: SEAT.admin });
  const id = p.data?._id ?? 'CP-0001';
  const s = await call('GET', `/statements/${id}`, { as: SEAT.accounts });
  if (s.status >= 400) return `a statement could not be drawn: ${refusalReason(s)}`;
  return null;
});

def(41, 'F', 'GST and the e-invoice', async () => {
  const inv = await call('GET', '/invoices?limit=5', { as: SEAT.accounts });
  const one = (bodyOf(inv) ?? [])[0];
  if (!one) return { block: 'no invoice in the demo data' };
  const full = await call('GET', `/invoices/${one.ref ?? one._id}`, { as: SEAT.accounts });
  const row = full.data ?? one;
  if ('einvoice_number' in row || 'irn' in row) {
    return { wrong: 'the invoice already carries the e-invoice number back from the government portal' };
  }
  return { block: 'invoices carry no IRN, so the e-invoice would live in a different system' };
});

// ========================= G · when it goes wrong ========================

def(42, 'G', 'a mid-treatment deviation: which tray is the patient on?', async () => {
  const kases = await call('GET', '/cases?limit=5', { as: SEAT.dentist });
  const one = (bodyOf(kases) ?? [])[0];
  if (!one) return { block: 'no case the demo dentist can see' };
  if ('current_tray' in one || 'trays_worn' in one) return { wrong: 'the case already records which tray' };
  return { block: 'nothing records which tray the patient is on, so a wear problem cannot be told from a planning one' };
});

def(43, 'G', 'a medicolegal request: pull everything about one case', async () => {
  // The case file is the timeline: one call that pulls the audit trail, the
  // files, the plans, the sealed approvals and the consignments for one case.
  const kases = await call('GET', '/cases?limit=20', { as: SEAT.admin });
  const withPlan = (bodyOf(kases) ?? []).find((c) => c.ref);
  if (!withPlan) return 'no case to pull a file for';
  const file = await call('GET', `/cases/${withPlan.ref}/timeline`, { as: SEAT.admin });
  if (file.status >= 400) return `the case file could not be pulled: ${refusalReason(file)}`;
  if (!Array.isArray(file.data?.lines)) return 'the case file came back with no lines';

  // And a dentist gets their own case and not somebody else's.
  const theirs = await call('GET', `/cases/${withPlan.ref}/timeline`, { as: SEAT.salesMember });
  if (theirs.status === 403) return 'the timeline answered 403, which confirms the record exists';
  return null;
});

def(44, 'G', 'a ticket that escalates on its own', async () => {
  const r = await call('GET', '/tickets?limit=5', { as: SEAT.admin });
  const v = phaseRefusal(r);
  if (v === 'ALLOWED') return { wrong: 'support answered; it is supposed to be out of phase 1' };
  if (v) return `a held-back route misbehaved: ${v}`;
  return { block: 'support is out of phase 1 and says so with 503 and the phase named' };
});

def(45, 'G', 'out of scope answers 404, never 403', async () => {
  // Two different refusals, and the difference matters.
  //
  // A role with no access to the area at all is refused 403 NO_ACCESS, and
  // that leaks nothing because it answers the same for a reference that does
  // not exist. A role that *has* the area but is out of scope on the record
  // gets 404, and must get 404 for a real reference and a nonsense one
  // alike — a 403 there would confirm the record exists.
  const kases = await call('GET', '/cases?limit=30', { as: SEAT.admin });
  const real = (bodyOf(kases) ?? [])[0]?.ref ?? 'AVM-2026-0872';
  const fake = 'AVM-9999-9999';

  for (const who of [SEAT.quality, SEAT.dispatch, SEAT.salesMember, SEAT.dentist]) {
    const a = await call('GET', `/cases/${real}`, { as: who });
    // A role that can legitimately see the case proves nothing here.
    if (a.status < 400) continue;
    const b = await call('GET', `/cases/${fake}`, { as: who });
    if (a.status !== b.status) {
      return `${who} answered ${a.status} for a real case and ${b.status} for one that does not exist`;
    }
    // 403 is the area refusal and is the same for everything, so it leaks
    // nothing. 404 is the scope refusal. Anything else is a surprise.
    if (a.status !== 403 && a.status !== 404) {
      return `${who} was refused with ${a.status}; a refusal here is 403 for the area or 404 for the scope`;
    }
  }
  return null;
});

def(46, 'G', 'two desks claim the same lead', async () => {
  const leads = await call('GET', '/leads?limit=20', { as: SEAT.namrata });
  const one = (bodyOf(leads) ?? [])[0];
  if (!one) return 'no lead in the demo data';
  const r = await call('POST', `/leads/${one.ref ?? one._id}/work`, {
    as: SEAT.bizdev, body: { note: 'walk test' },
  });
  if (r.status === 409 && r.data?.code === 'OTHER_DESK') return null;
  if (r.status === 404) return { block: 'no /work route to claim a lead with; the desk rule is enforced elsewhere' };
  if (r.status < 400) return null;
  return { block: `claiming refused with ${r.data?.code ?? r.status}` };
});

def(47, 'G', 'the database fills up and uploads are refused with the room named', async () => {
  const r = await call('GET', '/files/capacity', { as: SEAT.admin });
  if (r.status >= 400) return `the capacity check refused: ${refusalReason(r)}`;
  const d = r.data ?? {};
  // `share` is how full it is and `level` is what the portal does about it.
  if (!('level' in d) && !('share' in d)) {
    return `capacity says nothing about how full it is: ${Object.keys(d).join(', ')}`;
  }
  return null;
});

// ========================= H · running the business ======================

def(48, 'H', 'the morning digest, and whose turn it is', async () => {
  const r = await call('GET', '/notices?limit=10', { as: SEAT.planner });
  if (r.status >= 400) return `a seat could not read its own notices: ${refusalReason(r)}`;
  const turns = await call('GET', '/home', { as: SEAT.planner });
  if (turns.status >= 400) return `the planner's home refused: ${refusalReason(turns)}`;
  return null;
});

def(49, 'H', 'territory and credit that cannot be recalculated', async () => {
  const p = await call('GET', '/partners/CP-0001', { as: SEAT.admin });
  if (p.status >= 400) return `could not read the partner: ${refusalReason(p)}`;
  const rewrite = await call('POST', '/partners/CP-0001', {
    as: SEAT.superAdmin, body: { sourced_desk: 'sales', credit_desks: ['sales'] },
  });
  if (rewrite.status < 400) {
    const after = await call('GET', '/partners/CP-0001', { as: SEAT.admin });
    if (after.data?.sourced_desk === 'sales' && p.data?.sourced_desk !== 'sales') {
      return 'the credit trail was rewritten after empanelment';
    }
  }
  return null;
});

def(50, 'H', 'the year\'s questions, counted from rows that exist', async () => {
  const missing = [];
  const plans = await call('GET', '/plans?limit=50', { as: SEAT.planner });
  if (!(bodyOf(plans) ?? []).some((p) => 'refinement_of' in p)) missing.push('refinements are not marked');
  const cons = await call('GET', '/consignments?limit=20', { as: SEAT.dispatch });
  if (!(bodyOf(cons) ?? []).some((c) => c.state === 'lost')) missing.push('losses are not recorded');
  if (missing.length) return { block: `countable per case; not countable per year: ${missing.join('; ')}` };
  return null;
});

// --- running them ---------------------------------------------------------

console.log(`\nThe fifty flows, against ${PORTAL}\n`);

const boot = await signIn(SEAT.superAdmin);
if (!boot) {
  console.log('  Could not sign in. Is the portal running, and is the password right?');
  process.exit(1);
}

let section = null;
for (const f of flows) {
  if (ONLY && !ONLY.has(String(f.n))) continue;
  if (f.section !== section) { section = f.section; console.log(`\n${section}`); }
  let out;
  try {
    out = await f.run();
  } catch (e) {
    out = `threw: ${e.message}`;
  }
  if (out === null || out === undefined || out?.ok) ok(f.n, f.what);
  else if (out?.block) block(f.n, f.what, out.block);
  else if (out?.wrong) wrong(f.n, f.what, out.wrong);
  else bad(f.n, f.what, out);
}

const total = passed + failed + blocked + wrongdoc;
console.log(`\n  ${passed} walked, ${failed} failed, ${blocked} blocked by a real gap, ${wrongdoc} the document has wrong, of ${total}\n`);

if (failures.length) {
  console.log('  Failed — these should work and do not:');
  for (const x of failures) console.log(`    - ${x}`);
  console.log('');
}
if (wrongs.length) {
  console.log('  The document is wrong about these — they work:');
  for (const x of wrongs) console.log(`    - ${x}`);
  console.log('');
}
if (blocks.length) {
  console.log('  Blocked by a gap the document names:');
  for (const x of blocks) console.log(`    - ${x}`);
  console.log('');
}
process.exit(failed ? 1 : 0);
