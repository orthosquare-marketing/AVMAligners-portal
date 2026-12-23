// A portal with something in it.
//
//   node scripts/demo-data.mjs --yes        put the sample data in
//   node scripts/demo-data.mjs --remove     take it out again
//   node scripts/demo-data.mjs --logins     a demo login per role nobody holds
//   node scripts/demo-data.mjs --attach     hand it to the logins there now
//   node scripts/demo-data.mjs --verify     does it all tally? changes nothing
//   node scripts/demo-data.mjs --check      build every row, write nothing
//
// Everything here is invented. Not one of these patients, dentists, partners
// or lot numbers belongs to anybody — the names are deliberately obvious, the
// cities are real only because a city is not personal, and every record is
// stamped `created_by: 'demo'` so that it can be found and removed in one go.
//
// Two things to know before running it.
//
// The registers are append-only, at the model and at the database user. The
// sample data writes real register rows — approvals, station scans, quality
// results, invoice lines, receipts — because a case with no trail behind it
// would not show you what this portal actually does. Those rows cannot be
// deleted afterwards. --remove takes out the operational records; the
// register entries stay, marked demo, for ever.
//
// So: run this against a demo database, not the one that will hold real
// cases. MONGO_URL decides which, and the database name is in the URL.

import 'dotenv/config';
import mongoose from 'mongoose';

import { ALL_RECORDS, registersOn, REGISTER_DB } from '@avm/schema';
import {
  makeRef, setRef, LOGINS, OUT_OF_PHASE, deliveryAddress, priceBlock,
  PRODUCT_KEYS, UNPRICED_PAISE, ALIGNER, secondSeatIsSound, byKey,
  OEM_PREMIUM, BOX_LEVELS, priceListKeyFor, offerIsSound,
} from '@avm/core';
// The portal's own hashing, not a second copy of it. A demo login that was
// hashed differently from a real one is a demo of something else.
import { hashPassword } from '@avm/api/src/auth.js';

const MARK = 'demo';
const args = process.argv.slice(2);
const removing = args.includes('--remove');
// --attach hands the sample data that is already here to the logins that
// exist now. The seed names owners from the logins it finds at the moment it
// runs, which makes it a snapshot: every login made afterwards owns none of
// it and opens onto an empty portal — which is exactly what happened to the
// dentist and the sales member. Rather than making the seed re-runnable
// (which would double every record), this re-points what is there.
const attaching = args.includes('--attach');
// --logins issues a demo login for every role nobody holds, so that the
// roles whose whole screen is "mine" can be opened and looked at. The
// password is never written here, never printed and never stored in the
// repository: it is read from DEMO_PASSWORD in the environment, the same way
// the first Super Admin's is, and the log says only which emails were made.
const issuing = args.includes('--logins');
// --verify answers "does it tally?" and changes nothing. It is the last step
// of every pass that moves records, and can be run on its own afterwards.
const verifying = args.includes('--verify');
// --check builds every row and validates it against its model without a
// database. It exists because half a run is the worst outcome here: the
// register rows written before the bad row cannot be deleted afterwards.
// One wrong state used to mean exactly that, found only in CI.
const checking = args.includes('--check');
const confirmed = args.includes('--yes') || removing || checking || attaching || issuing || verifying;

if (!confirmed) {
  console.error(`
  This puts sample data into the database that MONGO_URL points at.

  Register rows it writes — approvals, scans, quality results, invoice
  lines, receipts — are append-only and can never be deleted, not even by
  --remove. Point MONGO_URL at a demo database, not a live one.

  Run it again with --yes when you have.
`);
  process.exit(1);
}

mongoose.set('strictQuery', true);

if (!checking) {
  const uri = process.env.MONGO_URL;
  if (!uri || uri.includes('<db_password>')) {
    console.error('MONGO_URL is not set, or still has <db_password> in it.');
    process.exit(1);
  }
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 });
}

// Under --check the models are built on a connection that was never opened,
// which is enough to construct and validate documents.
const REG = registersOn(checking ? mongoose.createConnection() : mongoose.connection);

if (checking) {
  // Every write becomes a validation. A document built from the model carries
  // its defaults and its _id, so the rest of the script runs unchanged.
  const only = (M) => {
    M.insertMany = async (docs) => Promise.all(docs.map(async (d) => {
      const doc = new M(d);
      await doc.validate();
      return doc;
    }));
    M.create = async (d) => {
      const doc = new M(d);
      await doc.validate();
      return doc;
    };
    // Updates are shape-checked by the same models, so under --check they
    // only have to not reach a database.
    M.updateOne = async () => ({ modifiedCount: 1 });
    M.updateMany = async () => ({ modifiedCount: 0 });
    M.findOneAndUpdate = async () => null;
    M.deleteMany = async () => ({ deletedCount: 0 });
    M.countDocuments = async () => 0;
    // Reads, for the passes that re-point records rather than write them.
    // They answer the way an empty database would, with two exceptions:
    // findOne hands back something shaped like a record, and distinct hands
    // back the territories, because otherwise --logins would skip the two
    // documents most worth validating — the dentist's and the partner's,
    // which are the only ones carrying a chair and an account.
    const lean = (v) => ({ lean: async () => v, then: (f) => Promise.resolve(v).then(f) });
    M.find = (...a) => lean([]);
    M.findOne = (...a) => lean({
      _id: '000000000000000000000001', name: `Sample ${M.modelName}`, partner_id: '000000000000000000000002',
    });
    M.distinct = async () => ['West', 'South', 'North'];
  };
  for (const M of Object.values(ALL_RECORDS)) only(M);
  for (const M of Object.values(REG)) only(M);
}

const dbName = checking ? 'nothing (--check)' : mongoose.connection.name;
const doing = removing ? 'Removing from'
  : verifying && !attaching ? 'Checking the tally in'
    : issuing ? 'Issuing demo logins in'
    : attaching ? 'Re-attaching in' : 'Writing to';
console.log(`\n  ${doing} ${dbName}, registers in ${REGISTER_DB}\n`);

// ---------------------------------------------------------------------------

if (removing) {
  let gone = 0;
  for (const M of Object.values(ALL_RECORDS)) {
    // Users used to be skipped outright, because the demo made none and
    // deleting a login over a shared marker would be a nasty surprise.
    // --logins now makes them, so they come out again — but only the ones
    // this script made, which are stamped demo *and* sit on the .test domain
    // that cannot belong to a person. A real login that somebody stamped
    // demo by accident is left alone.
    const out = M.collection.name === 'users'
      ? await M.deleteMany({ created_by: MARK, email: /@avmaligners\.test$/ })
      : await M.deleteMany({ created_by: MARK });
    if (out.deletedCount) console.log(`  ${String(out.deletedCount).padStart(4)}  ${M.collection.name}`);
    gone += out.deletedCount;
  }
  console.log(`\n  ${gone} records removed.`);

  // The register rows stay. They are append-only and always were, and CI
  // holds this script to it: --remove is followed by a check that the
  // approvals register still has its rows.
  //
  // They were swept here for a few hours on 06-12-2026, to stop a defect
  // that looked like it came from keeping them — a channel partner reading
  // INV-2026-9444 on the live portal saw a total of ₹19,700 above six lines
  // adding to ₹1,14,600. That was the wrong cure. The rows were never the
  // fault; reusing their references was. --remove took the invoices and
  // left their lines, and the next run recreated the same references from a
  // fixed block, so each run hung another line on the same invoice.
  //
  // The references now start past whatever the registers already remember,
  // so two runs cannot name the same invoice. See `DEMO_FROM` below.
  console.log('  Register rows stay: they are append-only and always were.\n');
  await mongoose.disconnect();
  process.exit(0);
}

// --- does the sample data add up? --------------------------------------------
//
// Asked for on 05-12-2026: it is demo data, but it still has to tally
// everywhere. Two different things are meant by that and both are checked
// here.
//
// The first is that no record contradicts another. A case names a patient, a
// dentist and a partner; the patient names a partner and the dentist names a
// partner, and all three have to be the same partner or the case belongs to
// two businesses at once. A plan hangs off a case and has to agree with it.
// Nothing in the portal can produce these disagreements — only a script that
// moves records around can, which is exactly why the script that moves them
// is the one that has to check.
//
// The second is that the business looks like a business: the records are
// spread across the partners and the chairs rather than piled on one. That
// is not something to fail on, so it is reported rather than judged.

async function tallies(built = null) {
  const mine = { created_by: MARK };
  const by = (rows) => new Map(rows.map((r) => [String(r._id), r]));

  // Either the records in the database, or the ones just built in memory.
  // The second is what --check uses: it proves the seed itself tallies
  // before a single row reaches a database, which is the cheapest place to
  // find out that it does not.
  const [partners, dentists, patients, cases, plans] = built
    ? [built.partners, built.dentists, built.patients, built.cases, built.plans]
    : await Promise.all([
      ALL_RECORDS.Partner.find(mine, { _id: 1, name: 1 }).lean(),
      ALL_RECORDS.Dentist.find(mine, { _id: 1, name: 1, partner_id: 1 }).lean(),
      ALL_RECORDS.Patient.find(mine, { _id: 1, ref: 1, partner_id: 1, dentist_id: 1 }).lean(),
      ALL_RECORDS.Case.find(mine, { _id: 1, ref: 1, partner_id: 1, patient_id: 1, dentist_id: 1, plan_id: 1, state: 1 }).lean(),
      ALL_RECORDS.Plan.find(mine, { _id: 1, case_id: 1, case_ref: 1, state: 1, partner_id: 1, dentist_id: 1 }).lean(),
    ]);

  const P = by(partners); const D = by(dentists); const PT = by(patients); const C = by(cases);
  const wrong = [];
  const name = (c) => c.ref ?? String(c._id);

  for (const c of cases) {
    const pt = PT.get(String(c.patient_id));
    const d = D.get(String(c.dentist_id));
    if (!P.has(String(c.partner_id))) wrong.push(`${name(c)}: its partner does not exist`);
    if (!pt) wrong.push(`${name(c)}: its patient does not exist`);
    else if (String(pt.partner_id) !== String(c.partner_id)) {
      wrong.push(`${name(c)}: the case and its patient are on different partners`);
    }
    if (!d) wrong.push(`${name(c)}: its dentist does not exist`);
    else if (String(d.partner_id) !== String(c.partner_id)) {
      wrong.push(`${name(c)}: the case and its dentist are on different partners`);
    }
    // The link the old check never made. A case and its patient could name
    // two different clinicians and nothing here would say so, because this
    // loop only ever compared partners.
    if (pt && String(pt.dentist_id) !== String(c.dentist_id)) {
      wrong.push(`${name(c)}: the case and its patient are on different chairs`);
    }
  }
  for (const pl of plans) {
    const c = C.get(String(pl.case_id));
    // Its case is checked, by name, in the plan block further down.
    if (!c) continue;
    if (String(pl.partner_id) !== String(c.partner_id)) {
      wrong.push(`${name(c)}: a plan on it names a different partner`);
    }
    // No `pl.dentist_id &&` guard any more: an empty one is the fault, not
    // an exemption from the check.
    if (String(pl.dentist_id) !== String(c.dentist_id)) {
      wrong.push(`${name(c)}: a plan on it names a different dentist`);
    }
  }
  for (const d of dentists) {
    if (!P.has(String(d.partner_id))) wrong.push(`dentist ${d.name}: its partner does not exist`);
  }
  // A scan or a quality result names a tray that exists. These two register
  // rows take a `set_id`, and until 05-12-2026 there was nothing for it to
  // point at: the sample data invented `BT-0129-S1` from the batch's own
  // reference, and the register — which is evidence — kept it forever.
  //
  // "Forever" is the operative word, and it is why this only judges rows
  // that carry `set_ref`. The registers are append-only at the database
  // user, so every scan written by every earlier seed is still there and
  // cannot be removed. On the first deploy after the set record existed,
  // this check reported 120 of them and will report them on every rebuild
  // from now until the database is thrown away.
  //
  // A check that cries wolf on every run is a check people learn to scroll
  // past, which is worse than not having it. `set_ref` is written only by
  // code that had a real set to name, so a row without one predates the
  // record and cannot be judged — it is counted and said once, not listed.
  if (!built) {
    const [trays, scans, judged] = await Promise.all([
      ALL_RECORDS.AlignerSet.find({}, { _id: 1, ref: 1, print_order_id: 1 }).lean(),
      REG.R03.find({}, { set_id: 1, set_ref: 1, batch_id: 1 }).lean(),
      REG.R04.find({}, { set_id: 1, set_ref: 1, batch_id: 1 }).lean(),
    ]);
    const S = by(trays);
    let older = 0;
    for (const [what, rows] of [['a station scan', scans], ['a quality result', judged]]) {
      for (const row of rows) {
        if (!row.set_ref) { older += 1; continue; }
        if (!S.has(String(row.set_id))) {
          wrong.push(`${what} names a set that does not exist: ${row.set_ref}`);
        }
      }
    }
    if (older) {
      console.log(`
  ${older} register row(s) predate the set record and name a set by a
  made-up string. They cannot be removed — the registers are append-only —
  and they are not judged here.
`);
    }
  }

  // An invoice says what it is for, and its lines say the same thing in
  // detail. The two have to agree.
  //
  // Found on the live portal on 06-12-2026, as a channel partner: INV-2026-
  // 9444 showed a total of ₹19,700 above six lines adding to ₹1,14,600. The
  // cause was this script — --clean removed the invoices and left their R09
  // lines, and the re-seed recreated the same references and appended
  // another line to each. The clean now sweeps its own register rows, and
  // this is the check that would have caught it: a demo invoice whose lines
  // do not add up to its total fails the tally, so the next compounding bug
  // is found here rather than by somebody who has been asked to pay it.
  //
  // Skipped under --check, which runs on records built in memory and has no
  // register rows to compare.
  if (!built) {
    const [bills, billLines] = await Promise.all([
      ALL_RECORDS.Invoice.find(mine, { ref: 1, total_paise: 1 }).lean(),
      REG.R09.find(mine, { invoice_ref: 1, amount_paise: 1 }).lean(),
    ]);
    const summed = new Map();
    for (const l of billLines) {
      const key = String(l.invoice_ref);
      summed.set(key, (summed.get(key) ?? 0) + (l.amount_paise ?? 0));
    }
    for (const b of bills) {
      const lines = summed.get(String(b.ref));
      if (lines === undefined) {
        wrong.push(`${b.ref}: an invoice with no lines`);
      } else if (lines !== (b.total_paise ?? 0)) {
        wrong.push(`${b.ref}: its lines add up to ${lines} paise, the invoice says ${b.total_paise}`);
      }
    }
  }

  // A plan that is waiting for approval, or has been approved, names the
  // film the dentist watched — and that film has to exist, on that plan.
  //
  // Added 06-12-2026, immediately after writing exactly this fault: the
  // sample plans were pointed at `f-plan-<ref>` before anything wrote those
  // rows, and nothing complained. A dentist opening that plan would have
  // got a player with nothing in it and no way to tell why.
  {
    // Runs in both modes. The first version of this was guarded by
    // `if (!built)` like the register checks above, which meant it never ran
    // under --check — and --check is CI, the one place it would have caught
    // the dangling pointer that prompted it. Deliberately proved by breaking
    // the film ids and watching nothing complain.
    const [films, planned] = built
      ? [
        (built.files ?? []).filter((f) => f.kind === 'setup'),
        built.plans.filter((pl) => ['waiting_approval', 'approved', 'superseded'].includes(pl.state)),
      ]
      : await Promise.all([
        ALL_RECORDS.FileRecord.find({ ...mine, kind: 'setup' }, { _id: 1, case_id: 1 }).lean(),
        ALL_RECORDS.Plan.find(
          { ...mine, state: { $in: ['waiting_approval', 'approved', 'superseded'] } },
          { _id: 1, case_ref: 1, plan_file_id: 1, case_id: 1 },
        ).lean(),
      ]);
    const F = by(films);
    for (const pl of planned) {
      const who = pl.case_ref ?? String(pl._id);
      if (!pl.plan_file_id) {
        wrong.push(`a plan on ${who} went for approval with no 3D plan`);
        continue;
      }
      const film = F.get(String(pl.plan_file_id));
      if (!film) {
        wrong.push(`a plan on ${who} names a 3D plan that does not exist`);
      } else if (String(film.case_id) !== String(pl.case_id)) {
        wrong.push(`a plan on ${who} names another case's 3D plan`);
      }
    }
  }

  // Nobody is born alone. A patient belongs to a chair, and that chair
  // belongs to the same partner the patient does.
  for (const pt of patients) {
    const d = D.get(String(pt.dentist_id));
    const who = pt.ref ?? String(pt._id);
    if (!pt.dentist_id) { wrong.push(`patient ${who}: no dentist`); continue; }
    if (!d) { wrong.push(`patient ${who}: its dentist does not exist`); continue; }
    if (String(d.partner_id) !== String(pt.partner_id)) {
      wrong.push(`patient ${who}: the patient and its dentist are on different partners`);
    }
  }

  // The second gate, checked against the sample data itself. A case the
  // factory worked on with nothing released against it could not have
  // happened in the running portal, and sample data that could not have
  // happened teaches people a portal that does not exist.
  //
  // Only when there is a database to read: --check builds the operational
  // records in memory and never touches the registers.
  if (!built) {
    const credit = await REG.R13.find({ created_by: MARK }).lean();
    const spent = new Map();
    const releasedCases = new Set();
    for (const row of credit) {
      const id = String(row.partner_id);
      const sign = row.kind === 'purchased' || row.kind === 'credited' ? 1 : -1;
      spent.set(id, (spent.get(id) ?? 0) + sign * (row.aligners ?? 0));
      if (row.kind === 'consumed' && row.case_ref) releasedCases.add(row.case_ref);
    }
    for (const c of cases) {
      const madeHere = ['released', 'in_production', 'dispatched', 'delivered', 'in_treatment', 'closed'];
      if (madeHere.includes(c.state) && !releasedCases.has(c.ref)) {
        wrong.push(`${name(c)}: it reached ${c.state} with no sets released against it`);
      }
    }
    for (const [id, balance] of spent) {
      if (balance < 0) {
        wrong.push(`${P.get(id)?.name ?? id}: its aligner block is overdrawn by ${-balance}`);
      }
    }
  }
  for (const pt of patients) {
    if (!P.has(String(pt.partner_id))) wrong.push(`a patient's partner does not exist`);
  }

  // An active dentist can be sent a parcel.
  //
  // Added 06-12-2026, with Gaurav's decision that the treating dentist
  // receives the aligners. The address is no longer a record of where
  // somebody practises — it is where a box goes — and a clinic with no
  // state or a four-digit pin code is a parcel that cannot be booked. The
  // dispatch bench is the worst place to find that out, so it is found
  // here instead.
  for (const d of dentists.filter((x) => x.state === 'active')) {
    const where = deliveryAddress(d);
    if (!where.ok) {
      wrong.push(`${d.ref ?? d.name}: a parcel cannot be addressed to this clinic (no ${where.missing.join(', no ')})`);
    }
  }

  // A plan belongs to exactly one case, and a case that has been planned
  // has a plan of its own.
  //
  // Added 06-12-2026, after finding three sample cases all pointing at one
  // plan — and that plan belonged to a fourth case, which was itself still
  // waiting for its records. The copy of the plan id on the case is gone
  // now (the Case model never declared it, so against a real database it
  // was dropped on save and the release guard read nothing at all); the
  // plan's own `case_id` is the only link, and this checks it both ways.
  {
    const planned = ['approved', 'released', 'in_production', 'dispatched',
      'delivered', 'in_treatment', 'closed'];
    const byCase = new Map();
    for (const pl of plans) {
      if (!pl.case_id) { wrong.push(`plan ${pl.case_ref ?? pl._id}: it names no case`); continue; }
      if (!C.has(String(pl.case_id))) {
        wrong.push(`plan ${pl.case_ref ?? pl._id}: its case does not exist`);
        continue;
      }
      const list = byCase.get(String(pl.case_id)) ?? [];
      list.push(pl);
      byCase.set(String(pl.case_id), list);
    }
    for (const c of cases) {
      const mineHere = byCase.get(String(c._id)) ?? [];
      if (planned.includes(c.state) && !mineHere.some((pl) => pl.state === 'approved')) {
        wrong.push(`${name(c)}: it reached ${c.state} with no approved plan of its own`);
      }
    }
  }

  // How the work sits across the business.
  console.log('\n  How the sample data sits:\n');
  console.log(`  ${'Partner'.padEnd(32)}${'Dentists'.padStart(10)}${'Patients'.padStart(10)}${'Cases'.padStart(8)}`);
  for (const p of partners) {
    const id = String(p._id);
    console.log(
      `  ${String(p.name).padEnd(32)}`
      + `${String(dentists.filter((d) => String(d.partner_id) === id).length).padStart(10)}`
      + `${String(patients.filter((x) => String(x.partner_id) === id).length).padStart(10)}`
      + `${String(cases.filter((c) => String(c.partner_id) === id).length).padStart(8)}`,
    );
  }
  const empty = partners.filter((p) => !cases.some((c) => String(c.partner_id) === String(p._id)));
  if (empty.length) {
    console.log(`\n  ${empty.length} partner(s) hold no cases at all. Not wrong, but a demo`);
    console.log('  where the work sits on one account does not look like the business.');
  }

  if (wrong.length) {
    console.log(`\n  ${wrong.length} thing(s) do not tally:\n`);
    for (const w of wrong.slice(0, 20)) console.log(`    ${w}`);
    if (wrong.length > 20) console.log(`    ... and ${wrong.length - 20} more`);
  } else {
    console.log('\n  Every case agrees with its patient, its dentist and its partner.');
  }
  console.log('');
  return wrong.length;
}

if (verifying && !checking) {
  const bad = await tallies();
  await mongoose.disconnect();
  process.exit(bad ? 1 : 0);
}

// --- a login for every role nobody holds -------------------------------------
//
// Why this exists. A role with no login cannot be looked at: not by signing
// in as it, and — correctly — not through a role view either, because a view
// of a role scoped to one person stands in a holder's shoes and there is
// nobody to stand in for. The portal was reported as showing the dentist and
// the sales member nothing, and under both of those sat the same fact: those
// two roles had never been issued a login at all.
//
// The password is read from DEMO_PASSWORD and never written down. It is not
// in this file, not in the repository, not in the log and not in the
// response — the host's environment holds it and nothing else does. That is
// the same rule the portal keeps for a real temporary password, and a demo
// is not a reason to keep it less carefully.
//
// Roles phase 1 does not issue are skipped. The access area would refuse to
// create them, and a script that quietly made what the portal refuses would
// be demonstrating a portal that does not exist.

if (issuing) {
  const secret = process.env.DEMO_PASSWORD;
  if (!secret || secret.length < 12) {
    console.error(`
  DEMO_PASSWORD is not set, or is shorter than 12 characters.

  These logins can sign in to the portal, so they get a real password, and
  this script will not invent one or print one. Set DEMO_PASSWORD in the
  environment and run this again.
`);
    await mongoose.disconnect();
    process.exit(1);
  }

  const held = new Set(
    (await ALL_RECORDS.User.find({ state: { $ne: 'disabled' } }, { role: 1 }).lean())
      .map((u) => u.role),
  );

  // Somebody for the two roles that are a person rather than a desk, so the
  // login points at a real record instead of at nothing.
  const aPartner = await ALL_RECORDS.Partner.findOne({ created_by: MARK }).lean();
  const aDentist = await ALL_RECORDS.Dentist.findOne({ created_by: MARK }).lean();
  // The territories the sample leads and accounts actually carry. A head's
  // scope is their territories, so taking the list from the records is what
  // makes the head's screen add up to what their members are holding —
  // rather than a list typed here that drifts from the data the next time
  // the sample changes.
  const areas = await ALL_RECORDS.Lead.distinct('territory', { created_by: MARK });

  const hash = await hashPassword(secret);
  const made = [];
  const skipped = [];

  for (const login of LOGINS) {
    if (login.key === 'super_admin') continue;          // the bootstrap's own
    if (held.has(login.key)) continue;                  // somebody already holds it
    if (OUT_OF_PHASE.logins.includes(login.key)) { skipped.push(login.name); continue; }

    // No demo credential for a role that reads the whole business. Admin,
    // Management and the Sales Program Head are scope 'all', and a password
    // shared around a demo is a master key to every record in the portal.
    // They also gain nothing from this: a role view of them already works
    // without a holder, because a role that reads everything reads the same
    // book whoever is looking. The roles that needed a login are exactly the
    // ones whose records belong to one person.
    if (login.scope === 'all') { skipped.push(`${login.name} — reads everything`); continue; }

    const extra = {};
    let name = `Test ${login.name} (demo)`;
    if (login.scope === 'partner') {
      if (!aPartner) { skipped.push(`${login.name} — no sample partner`); continue; }
      extra.partner_id = String(aPartner._id);
      name = `${aPartner.name} (demo)`;
    }
    if (login.scope === 'own_chair') {
      if (!aDentist) { skipped.push(`${login.name} — no sample dentist`); continue; }
      extra.dentist_id = String(aDentist._id);
      name = `${aDentist.name} (demo)`;
    }
    // A head reads their territories, and those are the territories their
    // members' records carry. Counted from the rows, never a second list.
    if (login.scope === 'territory') extra.territories = areas;

    await ALL_RECORDS.User.create({
      name,
      // .test can never be a real mailbox, so nothing here can ever reach a
      // person by accident.
      email: `demo.${login.key}@avmaligners.test`,
      password_hash: hash,
      role: login.key,
      level: login.level,
      state: 'active',
      // A demo login is handed to whoever is looking at the portal, so it is
      // not asked to change a password it was never told.
      must_change_password: false,
      failed_sign_ins: 0,
      grants: [],
      ...extra,
      // Stamped demo like everything else here, which is what --remove finds.
      created_at: new Date(), created_by: MARK,
      updated_at: new Date(), updated_by: MARK,
    });
    made.push(`demo.${login.key}@avmaligners.test`);
  }

  // And one login holding two seats (06-12-2026): a treating dentist who also
  // buys from us, which Gaurav asked for as one login with a switch rather
  // than two passwords. Issued as a login of its own so the pair is on the
  // demo portal to be looked at — and so this check, which is the only thing
  // that builds every record against real mongoose validation, covers the
  // second_seat field at all.
  if (aPartner && aDentist) {
    const seats = { role: 'partner', second_seat: 'dentist' };
    const sound = secondSeatIsSound({
      ...seats,
      partner_id: String(aPartner._id),
      dentist_id: String(aDentist._id),
    });
    if (!sound.ok) {
      // Refused by the portal's own rule, so it is not written. A demo login
      // the portal would reject is worse than no demo login.
      skipped.push(`two seats — ${sound.reason}`);
    } else {
      await ALL_RECORDS.User.create({
        name: `${aDentist.name}, also ${aPartner.name} (demo)`,
        email: 'demo.two.seats@avmaligners.test',
        password_hash: hash,
        role: seats.role,
        level: byKey[seats.role].level,
        second_seat: seats.second_seat,
        partner_id: String(aPartner._id),
        dentist_id: String(aDentist._id),
        state: 'active',
        must_change_password: false,
        failed_sign_ins: 0,
        grants: [],
        created_at: new Date(), created_by: MARK,
        updated_at: new Date(), updated_by: MARK,
      });
      made.push('demo.two.seats@avmaligners.test');
    }
  }

  if (made.length) {
    console.log(`  ${made.length} demo login(s) issued:\n`);
    for (const e of made) console.log(`    ${e}`);
    console.log('\n  They all use the password in DEMO_PASSWORD, which is not printed here.');
    console.log('  That variable is the only place it is written down, so leave it where');
    console.log('  it is — nothing reads it unless SEED_DEMO is set.\n');
  } else {
    console.log('  No login to issue: every role in this phase already has one.\n');
  }
  if (skipped.length) console.log(`  Not issued: ${skipped.join(', ')}\n`);

  if (!attaching) {
    await mongoose.disconnect();
    process.exit(0);
  }
}

// --- handing the sample data to the logins that exist now --------------------
//
// Why this exists. The seed attributes every sample record to whoever held
// the matching role at the moment it ran. A login made the next day owns
// none of it, and the roles whose whole screen is "mine" — a dentist's own
// chair, a sales member's own leads — open onto nothing. That reads as a
// broken portal, and on 04-12-2026 it was reported as one.
//
// This changes no counts and creates nothing. It re-points what is already
// here, and only records stamped demo: a real case is never moved onto
// somebody else's chair by a script run from an environment variable.

if (attaching) {
  const users = await ALL_RECORDS.User.find(
    { state: { $ne: 'disabled' } },
    { _id: 1, role: 1, name: 1, dentist_id: 1 },
  ).lean();
  const holding = (role) => users.filter((u) => u.role === role);
  const mine = { created_by: MARK };
  let moved = 0;
  // A zero is printed, not swallowed. The first run of this said nothing at
  // all about leads or partner accounts, and silence read as "there were
  // none to move" when it actually meant "there are none here" — which is a
  // different problem with a different fix, and the log is where somebody
  // has to be able to tell the two apart.
  const say = (n, what) => { console.log(`  ${String(n).padStart(4)}  ${what}`); moved += n; };

  // What sample data is actually here, before anything is handed out. A
  // half-written seed looks exactly like a fully written one until you count
  // it: the records are created in order, so a run that died in the middle
  // leaves the early collections full and the late ones empty.
  console.log('  Sample data in this database:\n');
  const census = {};
  for (const [label, M] of [
    ['partners', ALL_RECORDS.Partner], ['dentists', ALL_RECORDS.Dentist],
    ['patients', ALL_RECORDS.Patient], ['cases', ALL_RECORDS.Case],
    ['plans', ALL_RECORDS.Plan], ['leads', ALL_RECORDS.Lead],
    ['territories', ALL_RECORDS.Territory], ['tickets', ALL_RECORDS.Ticket],
  ]) {
    census[label] = await M.countDocuments(mine);
    console.log(`  ${String(census[label]).padStart(4)}  ${label}`);
  }
  const thin = Object.entries(census).filter(([, n]) => n === 0).map(([k]) => k);
  if (thin.length) {
    console.log(`\n  Nothing at all in: ${thin.join(', ')}.`);
    console.log('  The seed writes these in order, so empty late collections mean a run');
    console.log('  that stopped partway. SEED_DEMO=rebuild writes the whole set again.');
  }
  console.log('');

  // A dentist's chair.
  //
  // The first version of this moved a share of every case onto each dentist
  // login. With one login that share was all of them, so twenty cases landed
  // on one chair and one partner, and the other three partners and eight
  // dentists were left holding nothing. Each record was still consistent
  // with itself; the portal as a whole no longer added up. A demo whose
  // numbers do not tally teaches the wrong thing about the business, which
  // is worse than a demo with less in it.
  //
  // So: a chair that already has cases is left exactly as the seed built it.
  // A demo dentist login is issued against a sample dentist, and that
  // dentist already has their own patients and cases — there is nothing to
  // move. Only a login pointing at a chair with nothing on it gets any, and
  // then a few rather than the lot, so the spread across partners survives.
  //
  // When cases do move, the patient and the plans move with them and take
  // the new partner: a case on one partner's book with a dentist from
  // another's is not a thing the portal can produce, and the sample data
  // must not be the one place it exists.
  const chairs = holding('dentist').filter((u) => u.dentist_id);
  for (const who of chairs) {
    const chair = await ALL_RECORDS.Dentist.findOne({ _id: who.dentist_id }).lean();
    if (!chair) { say(0, `${who.name} — no dentist record to sit on`); continue; }

    const sits = String(chair._id);
    const already = await ALL_RECORDS.Case.countDocuments({ ...mine, dentist_id: sits });
    if (already) { say(0, `${who.name}'s chair — ${already} already there, left alone`); continue; }

    // A handful, not a share of everything.
    const total = await ALL_RECORDS.Case.countDocuments(mine);
    const want = Math.max(1, Math.min(4, Math.floor(total / 4)));
    const slice = await ALL_RECORDS.Case.find(
      { ...mine, dentist_id: { $ne: sits } }, { _id: 1, patient_id: 1 },
    ).limit(want).lean();
    if (!slice.length) { say(0, `${who.name}'s chair — no case to move onto it`); continue; }

    const ids = slice.map((c) => c._id);
    const onto = { dentist_id: sits, partner_id: chair.partner_id };
    const c = await ALL_RECORDS.Case.updateMany({ _id: { $in: ids }, ...mine }, { $set: onto });
    await ALL_RECORDS.Patient.updateMany(
      { _id: { $in: slice.map((x) => x.patient_id) }, ...mine },
      { $set: { partner_id: chair.partner_id } },
    );
    await ALL_RECORDS.Plan.updateMany(
      { case_id: { $in: ids.map(String) }, ...mine }, { $set: onto },
    );
    say(c.modifiedCount, `cases onto ${who.name}'s empty chair`);
  }

  // Leads and the accounts that came out of them. A lead sits on one desk,
  // so it goes to somebody on that desk and never across — handing a sales
  // lead to the call centre would break the one rule the desks are for. A
  // new lead keeps its empty owner: an unassigned queue for the head to hand
  // out is part of what the sample data is there to show.
  for (const [desk, role] of [['sales', 'sales_member'], ['bizdev', 'bizdev']]) {
    const people = holding(role);
    if (!people.length) continue;
    const leads = await ALL_RECORDS.Lead.find(
      { ...mine, desk, state: { $ne: 'new' } }, { _id: 1 },
    ).lean();
    for (const [i, lead] of leads.entries()) {
      const who = people[i % people.length];
      await ALL_RECORDS.Lead.updateOne({ _id: lead._id }, { $set: { owner_id: String(who._id) } });
    }
    say(leads.length, `${desk} leads spread across ${people.length} login(s)`);

    const accounts = await ALL_RECORDS.Partner.find(
      { ...mine, sourced_desk: desk }, { _id: 1 },
    ).lean();
    for (const [i, p] of accounts.entries()) {
      const who = people[i % people.length];
      await ALL_RECORDS.Partner.updateOne({ _id: p._id }, { $set: { owner_id: String(who._id) } });
    }
    say(accounts.length, `${desk} accounts spread across ${people.length} login(s)`);
  }

  // A territory belongs to the sales member who works it.
  const field = holding('sales_member');
  if (field.length) {
    const areas = await ALL_RECORDS.Territory.find(mine, { _id: 1 }).lean();
    for (const [i, area] of areas.entries()) {
      await ALL_RECORDS.Territory.updateOne(
        { _id: area._id }, { $set: { owner_id: String(field[i % field.length]._id) } },
      );
    }
    say(areas.length, 'territories');
  }

  // The queues that belong to one person rather than to a desk.
  for (const [role, M, where] of [
    ['planner', ALL_RECORDS.Case, { ...mine, planner_id: { $ne: null } }],
    ['support', ALL_RECORDS.Ticket, { ...mine, owner_id: { $ne: null } }],
  ]) {
    const people = holding(role);
    if (!people.length) continue;
    const field = role === 'planner' ? 'planner_id' : 'owner_id';
    const rows = await M.find(where, { _id: 1 }).lean();
    for (const [i, r] of rows.entries()) {
      await M.updateOne({ _id: r._id }, { $set: { [field]: String(people[i % people.length]._id) } });
    }
    say(rows.length, `${role} queue`);
  }

  if (!moved) {
    console.log('\n  Nothing moved. The census above says which of the two it is:');
    console.log('  no sample data to hand out, or no login holding the role.');
  } else {
    console.log(`\n  ${moved} sample records now belong to a login that exists.`);
  }
  console.log('  Register rows are untouched: they are evidence of what happened.');

  // Always, and last. This pass is the only thing in the whole portal that
  // moves a record from one partner or one chair to another, so it is the
  // only thing that can break the tally — and a pass that reported success
  // without checking is what put twenty cases on one account.
  const bad = await tallies();
  await mongoose.disconnect();
  process.exit(bad ? 1 : 0);
}

// --- is this database safe to write sample data into? ------------------------
//
// Two ways this goes wrong, and both are permanent, because the register
// rows this writes can never be deleted.
//
// Somebody sets the switch again months later, when the database holds real
// patients, and invented cases land beside them. Or it is run twice and
// every sample record appears in duplicate.
//
// So it asks first. A real operational record — one not stamped demo — and
// it refuses outright. Sample records already here and it refuses as well,
// naming --remove, which is the thing the person actually wanted.

if (!checking) {
  const realWork = await ALL_RECORDS.Case.countDocuments({ created_by: { $ne: MARK } })
    + await ALL_RECORDS.Patient.countDocuments({ created_by: { $ne: MARK } })
    + await ALL_RECORDS.Partner.countDocuments({ created_by: { $ne: MARK } });

  if (realWork > 0 && !args.includes('--anyway')) {
    console.error(`
  This database already holds ${realWork} record(s) that are not sample data.

  Sample data is not written beside real work: the register rows cannot be
  removed afterwards, so a mistake here is permanent. Use a demo database,
  or pass --anyway if you are certain this is not the one that will hold
  real cases.
`);
    await mongoose.disconnect();
    process.exit(1);
  }

  const already = await ALL_RECORDS.Partner.countDocuments({ created_by: MARK });
  if (already > 0) {
    console.error(`
  The sample data is already in this database (${already} sample partners).

  Running again would write a second copy of all of it. Use --remove first
  if you want it rebuilt.
`);
    await mongoose.disconnect();
    process.exit(1);
  }
}

// --- whose records these are ------------------------------------------------
//
// Every sample record used to belong to an invented person — `demo-planner`,
// `demo-sales-west` — and no such login exists. Scope keys on who you are,
// so a real planner signing in matched none of it and saw an empty portal.
// Four roles saw nothing at all, which looks like a broken portal rather
// than a seed that never named them.
//
// So the cast is cast from the logins that are actually there. Where a role
// has no login yet — and under --check, where there is no database to ask —
// the old invented id is used, because a sample record owned by nobody is
// still better than no sample record.

const peopleByRole = new Map();
if (!checking) {
  const rows = await ALL_RECORDS.User.find(
    { state: { $ne: 'disabled' } },
    { _id: 1, role: 1, name: 1 },
  ).lean();
  for (const row of rows) {
    if (!peopleByRole.has(row.role)) peopleByRole.set(row.role, []);
    peopleByRole.get(row.role).push(String(row._id));
  }
}

/** The id of somebody holding this role, or the named fallback. */
const whoIs = (role, fallback) => {
  const held = peopleByRole.get(role);
  return held?.length ? held[0] : fallback;
};

/** Spread several records across the people holding a role. */
const whoIsNth = (role, i, fallback) => {
  const held = peopleByRole.get(role);
  return held?.length ? held[i % held.length] : fallback;
};

if (!checking) {
  const named = [...peopleByRole.keys()].length;
  console.log(`  Attributing sample records to ${named} roles that have a login.\n`);
}

// --- the cast --------------------------------------------------------------

const day = (back) => new Date(Date.now() - back * 24 * 60 * 60 * 1000);
const stamp = (at = day(30)) => ({
  created_at: at, created_by: MARK, updated_at: at, updated_by: MARK,
});
const lived = (state, at = day(30)) => ({
  state, state_changed_at: at, state_changed_by: MARK,
});
// Sample references sit in a block of their own, high up the series, so
// that they can never collide with a record made through the API — the
// first run of this against a database that had been used died on
// `duplicate key: ref: "CP-0001"`. A nine-thousand reference is also a
// sample record anybody can spot at a glance.
//
// And past whatever an earlier run already named, which took a live defect
// to learn. The block was fixed at 9000, so every run issued the same
// references. --remove takes the invoices and leaves their R09 lines —
// correctly, because a register is append-only — and the next run then
// recreated INV-2026-9441 and hung a second line on it. By 06-12-2026 a
// channel partner was reading an invoice whose total said ₹19,700 above
// six lines adding to ₹1,14,600, with no way to know which to believe.
// The same thing was happening to the aligner blocks, where it would have
// shown as a balance quietly doubling.
//
// The registers are the only thing that remembers an earlier run, which
// makes them the right place to ask. Each run starts a clean thousand past
// the highest reference they hold, so no two runs can name the same
// invoice or the same block.
const demoBlockStart = async () => {
  // --check builds in memory against an unconnected connection, so there is
  // nothing to ask and nothing to collide with.
  if (checking) return 9000;

  const tail = (ref) => {
    const m = /-(\d+)$/.exec(String(ref ?? ''));
    return m ? Number(m[1]) : 0;
  };

  let high = 0;
  for (const [M, field] of [[REG.R09, 'invoice_ref'], [REG.R13, 'credit_ref']]) {
    const rows = await M.find({ created_by: MARK }, { [field]: 1 }).lean();
    for (const row of rows) high = Math.max(high, tail(row[field]));
  }

  return Math.max(9000, Math.ceil((high + 1) / 1000) * 1000);
};

const DEMO_FROM = await demoBlockStart();
const seq = (n) => DEMO_FROM + n;
const pick = (list, i) => list[i % list.length];
const rupees = (n) => n * 100;

const made = {};
const add = async (M, docs) => {
  const out = await M.insertMany(docs);
  made[M.collection.name] = (made[M.collection.name] ?? 0) + out.length;
  return out;
};

// --- sales ----------------------------------------------------------------

const territories = await add(ALL_RECORDS.Territory, [
  { name: 'West', owner_id: whoIsNth('sales_member', 0, 'demo-sales-west'), target_paise: rupees(4000000), period: '2026-Q4', ...stamp() },
  { name: 'South', owner_id: whoIsNth('sales_member', 1, 'demo-sales-south'), target_paise: rupees(3200000), period: '2026-Q4', ...stamp() },
  { name: 'North', owner_id: whoIsNth('sales_member', 2, 'demo-sales-north'), target_paise: rupees(2500000), period: '2026-Q4', ...stamp() },
]);

// Every list at ₹700 flat, and not one rupee invented.
//
// They said ₹18,500 and ₹17,400 for one "aligner" until 06-12-2026 — a whole
// case wearing the name of a unit, which would have billed a partner ordering
// a hundred ₹18.5 lakh instead of ₹70,000. That is the fault these four
// replace, and it is worth being exact about how it happened: somebody put a
// plausible-looking number in the sample data, the sample data was seeded
// onto the live database, and it became the price real partners would have
// been charged. Nobody decided ₹18,500. It was a placeholder that nobody
// came back to.
//
// So the only figure here is Gaurav's own: ₹700 + GST for one aligner, one
// arch, said on 06-12-2026. There are **no quantity slabs and no OEM
// premium**, because he has not set either, and the last set of invented
// numbers is what this comment is about. He said discounts come "depending on
// the offers and quantity" — when he gives the breaks, they go in here, and
// until then the portal charges the list price rather than a guess.
const ALIGNER_RATE = rupees(700);

// Every product the portal knows, so a partner can be invoiced for the plan,
// the refinements, the retainer and the freight rather than only for trays.
// One rupee on each of them, as Gaurav asked on 06-12-2026: a placeholder
// that is absurd on its face, so nobody mistakes it for a decided price the
// way ₹18,500 was mistaken for one.
/**
 * What an aligner costs on a given list.
 *
 * ₹700 for a distributor. An OEM pays Gaurav's premium of 06-12-2026 — 10%
 * on a plain white box, 15% on a printed one, and the printed rate again on
 * a custom one, whose branding is charged separately. Worked out from
 * OEM_PREMIUM rather than typed, so the three figures cannot drift from the
 * base rate or from each other, and so the day he moves ₹700 they all move.
 *
 * Rounded to the rupee. A price list quotes whole rupees; a rate of
 * ₹770.0000001 is a figure nobody can read aloud.
 */
const alignerRate = (customerType, boxLevel) => {
  if (customerType !== 'oem') return ALIGNER_RATE;
  const over = OEM_PREMIUM[boxLevel] ?? 0;
  return Math.round(ALIGNER_RATE * (1 + over) / 100) * 100;
};

const rateFor = (product, customerType, boxLevel) => ({
  product,
  rate_paise: product === ALIGNER ? alignerRate(customerType, boxLevel) : UNPRICED_PAISE,
  slabs: [],
});

const priceList = (name, customerType, supplyType, boxLevel = null) => ({
  name,
  customer_type: customerType,
  supply_type: supplyType,
  box_level: customerType === 'oem' ? boxLevel : null,
  in_force_from: day(120),
  rates: PRODUCT_KEYS.map((product) => rateFor(product, customerType, boxLevel)),
  ...lived('live', day(120)),
  ...stamp(day(120)),
});

// Eight lists: two for the distributor book, and one for each OEM box way on
// each supply type. An OEM box way without a live list cannot be sold to at
// all — the till looks for exactly that list — so a box way missing here is a
// third of the OEM business the sample data never exercises.
const boxWay = { plain: 'plain box', printed: 'printed box', custom: 'custom box' };
const priceLists = await add(ALL_RECORDS.PriceList, [
  priceList('Distributor — full supply 2026', 'distributor', 'full'),
  priceList('Distributor — phased supply 2026', 'distributor', 'phased'),
  ...BOX_LEVELS.flatMap((level) => ['full', 'phased'].map((supply) => priceList(
    `OEM ${boxWay[level]} — ${supply} supply 2026`, 'oem', supply, level,
  ))),
]);

// Offers, 06-12-2026. Gaurav: "if there are clear offers going on, on our
// portal... then that discount can be automatically added."
//
// Two of them, one running and one stopped early, so the sample data
// exercises both — and so this check, which is the only thing that builds
// every record against real mongoose validation, covers the Offer model at
// all. A new model with no row here is a model nothing validates until the
// real server tries to use it.
const offers = await add(ALL_RECORDS.Offer, [
  {
    ref: 'OF-2026-001', name: 'Test December push (demo)',
    kind: 'percent', percent: 10, off_paise: 0,
    runs_from: day(30), runs_to: day(-30),
    min_quantity: 100, partner_ids: [], customer_types: ['distributor'],
    box_levels: [], products: [],
    ...lived('live', day(35)), ...stamp(day(35)),
  },
  {
    ref: 'OF-2026-002', name: 'Test Diwali week (demo)',
    kind: 'per_unit', percent: null, off_paise: 3500,
    runs_from: day(90), runs_to: day(60),
    min_quantity: null, partner_ids: [], customer_types: [],
    box_levels: [], products: [],
    ended_reason: 'the stock it was clearing has gone',
    ...lived('ended', day(60)), ...stamp(day(95)),
  },
]);

// Each one has to satisfy the rule the lifecycle asks before it goes live.
// An unsound offer in the sample data is one the portal would refuse to
// publish, which makes the demo a demo of something we do not have.
for (const o of offers) {
  const sound = offerIsSound(o);
  if (!sound.ok) throw new Error(`${o.name}: ${sound.reason}`);
}

// --- partners, dentists, patients -----------------------------------------

// The ways an account trades with us, and for an OEM way one of the three
// ways its box is branded — so the sample data exercises all three rather
// than only the full-custom road the brand kit was built for.
//
// The fourth account holds **both** ways at once, which is the shape the
// model was corrected for on 06-12-2026: one firm, our brand on some of its
// chairs and its own on the rest. Without one here, nothing in the sample
// data would ever ask a dentist which way its chair is supplied, and the
// screens and guards for that case would go untested.
const partnerSeed = [
  ['Coastal Dental Supplies', 'Mumbai', 'West', [{ kind: 'distributor' }], 'full'],
  ['Northline Dental', 'Delhi', 'North', [{ kind: 'oem', box_level: 'plain' }], 'phased'],
  ['Dentique Clinics', 'Bengaluru', 'South', [{ kind: 'oem', box_level: 'printed' }], 'full'],
  ['SmileNest Dental', 'Chennai', 'South',
    [{ kind: 'distributor' }, { kind: 'oem', box_level: 'custom' }], 'phased'],
];

const partners = await add(ALL_RECORDS.Partner, partnerSeed.map(([name, city, territory, engagements, supply], i) => ({
  ref: makeRef('partner', seq(i + 1)),
  // Every name a person reads says Test (23-12-2026), so a sample account is
  // never taken for a real one.
  name: `Test ${name}`, city, territory,
  engagements: engagements.map((e) => ({ ...e, since: day(110) })),
  supply_type_default: supply,
  // Nil, as decided on 05-12-2026 and recorded in rules/credit.js: no
  // rupee credit is extended to any distributor, however large. The sample
  // data gave every partner ₹5,00,000, which the partner's own account
  // page then stated back to them as a fact about their account.
  //
  // Aligner credit is the opposite arrangement — money in first, goods
  // drawn down after — and the two must not be confused on a screen.
  credit_limit_paise: 0,
  gstin: `27DEMO${1000 + i}A1Z5`,
  reviewed_by: MARK,
  reviewed_at: day(100),
  // Which desk brought this account in, and who gets the credit. Without
  // these, Business Development's partners screen was empty: their scope
  // reaches a partner through the desk that sourced it, and nothing here
  // said any desk had. Alternating is deliberate — one desk owning every
  // sample account would hide exactly the bug it is here to prevent.
  sourced_desk: i % 2 === 0 ? 'bizdev' : 'sales',
  credit_desks: i % 2 === 0 ? ['bizdev'] : ['sales', 'bizdev'],
  owner_id: whoIsNth(i % 2 === 0 ? 'bizdev' : 'sales_member', i, `demo-${i % 2 === 0 ? 'bizdev' : 'sales'}`),
  ...lived('live', day(110)), ...stamp(day(110)),
})));

const dentistNames = [
  'Dr. Meera Iyer', 'Dr. Rohan Desai', 'Dr. Anjali Rao', 'Dr. Kabir Shah',
  'Dr. Sneha Pillai', 'Dr. Arjun Menon', 'Dr. Farah Qureshi', 'Dr. Vikram Joshi',
  'Dr. Leela Nair',
];

const dentists = await add(ALL_RECORDS.Dentist, dentistNames.map((name, i) => {
  const partner = pick(partners, i);
  return {
    ref: makeRef('dentist', seq(i + 1)),
    partner_id: String(partner._id),
    name: `Test ${name}`,
    // Which way this chair is supplied. Only said where the account trades
    // both ways and the question is real; elsewhere the chair inherits the
    // only way its partner trades, so there is no second copy to drift.
    // Alternating on the both-ways account so one of its chairs carries our
    // brand and the other carries theirs.
    engagement: (partner.engagements ?? []).length > 1
      ? (i % 2 === 0 ? 'distributor' : 'oem')
      : null,
    registration_number: `DEMO-DC-${4000 + i}`,
    state_council: ['Maharashtra', 'Karnataka', 'Tamil Nadu', 'Delhi', 'Gujarat'][i % 5],
    // The ninth is a visiting consultant with no clinic of their own, so the
    // sample data has one of each shape rather than nine of the same.
    practice_type: i === 8 ? 'visiting_consultant' : 'own_clinic',
    mobile: `+91 90000 ${String(20000 + i).slice(-5)}`,
    email: `${name.toLowerCase().replace(/[^a-z]+/g, '.')}@example.com`,
    clinic: i === 8
      ? null
      : `${partner.name} — ${['Andheri', 'Bandra', 'Koramangala', 'Adyar', 'Rohini'][i % 5]}`,
    city: partner.city,
    // The clinic is the delivery address now (06-12-2026), so the state and
    // a street line are not optional colour — a courier refuses without
    // them. Paired with the pin code so the two agree.
    clinic_address: `${12 + i} ${['Link Road', 'Hill Road', 'Residency Road', 'Besant Avenue', 'Sector 7'][i % 5]}`,
    clinic_state: ['Maharashtra', 'Maharashtra', 'Karnataka', 'Tamil Nadu', 'Delhi'][i % 5],
    pin_code: ['400053', '400050', '560034', '600020', '110085'][i % 5],
    consent: true,
    consent_at: day(101),
    // Approved, which means somebody checked the council number. The sample
    // data says who and when, because an approval with neither is the thing
    // this portal exists to stop.
    registration_verified_at: day(100),
    registration_verified_by: 'demo',
    ...lived('active', day(100)), ...stamp(day(100)),
  };
}));

const patients = await add(ALL_RECORDS.Patient, Array.from({ length: 20 }, (_, i) => {
  const dentist = pick(dentists, i);
  return {
    ref: makeRef('patient', seq(i + 1)),
    // The chair that admitted them. This used to pick a dentist, copy its
    // partner and then throw the dentist away — which left every sample
    // patient belonging to a partner and to no clinician, and so invisible
    // to the one person who had met them.
    dentist_id: String(dentist._id),
    partner_id: dentist.partner_id,
    patient_code: `P-${String(i + 1).padStart(4, '0')}`,
    patient_name: `Test Patient ${String.fromCharCode(65 + (i % 26))}${Math.floor(i / 26) || ''}`,
    // A birthday, not an age: the age is worked out when it is needed, so a
    // long treatment cannot leave a stale number on the record.
    date_of_birth: day(365 * (18 + ((i * 7) % 30)) + (i * 11)),
    sex: ['female', 'male', 'other'][i % 3],
    consent: true,
    consent_at: day(90 - i),
    ...lived('active', day(90 - i)), ...stamp(day(90 - i)),
  };
}));

// --- cases, through the lifecycle -----------------------------------------

// Spread across the states a case really passes through, weighted the way a
// real board looks: a few new, most in the middle, some finished.
const caseStates = [
  'created', 'created', 'records_complete', 'records_complete',
  'in_planning', 'in_planning', 'in_planning',
  'approved', 'approved',
  // Waiting on nothing but the factory: the partner has paid for these.
  'released', 'released',
  'in_production', 'in_production', 'in_production',
  'dispatched', 'dispatched',
  // The box reached the clinic; the patient is not wearing it yet. Two
  // different facts since 05-12-2026, chased by two different people.
  'delivered',
  'in_treatment', 'in_treatment',
  'closed', 'cancelled',
];

// Which cases have their records, so the file rows below match the states.
const hasRecords = (state) => state !== 'created';

const cases = await add(ALL_RECORDS.Case, patients.map((patient, i) => {
  // The patient's own chair, not whichever of the partner's dentists comes
  // first in the list. Those two were usually the same and occasionally not,
  // which is the worst kind of wrong: right often enough never to be noticed.
  const dentist = dentists.find((d) => String(d._id) === patient.dentist_id);
  const partner = partners.find((p) => String(p._id) === patient.partner_id);
  const state = caseStates[i];
  const at = day(80 - i * 3);
  return {
    ref: makeRef('case', seq(i + 1), { year: 2026 }),
    partner_id: patient.partner_id,
    patient_id: String(patient._id),
    dentist_id: String(dentist._id),
    supply_type: partner?.supply_type_default ?? 'full',
    product: 'aligner',
    prescription: `rx-${i + 1}`,
    rx: {
      chief_concern: pick([
        'Crowding, upper anteriors', 'Spacing, lower arch', 'Deep bite',
        'Protruded upper incisors', 'Midline shift',
      ], i),
      canine_right: pick(['class_1', 'class_2', 'class_1'], i),
      canine_left: pick(['class_1', 'class_1', 'class_3'], i),
      molar_right: pick(['class_1', 'class_2'], i),
      molar_left: pick(['class_1', 'class_1'], i),
      overbite: pick(['maintain', 'decrease'], i),
      overjet: pick(['maintain', 'decrease'], i),
      midline_upper: pick(['maintain', 'move_left'], i),
      midline_lower: 'maintain',
      arch_form_upper: pick(['maintain', 'expand'], i),
      arch_form_lower: 'maintain',
      crossbite: i % 5 === 0 ? ['posterior_left'] : [],
      ipr: pick(['as_needed', 'none', 'anterior_only'], i),
      attachments: pick(['as_needed', 'minimal'], i),
      // Every fourth case has something the planner must not touch — an
      // implant or a bridge abutment. Rare enough to be realistic, common
      // enough that the screen shows it.
      do_not_move: i % 4 === 0 ? ['16'] : [],
      extractions: i % 7 === 0 ? ['14', '24'] : [],
    },
    planner_id: ['created', 'records_complete'].includes(state) ? null : whoIs('planner', 'demo-planner'),
    needed_by: day(-(10 + (i % 20))),
    case_id: null,
    ...lived(state, at), ...stamp(at),
  };
}));

// The records themselves. A case's drawer is these rows and nothing else,
// so a sample case that claims to have its records has to have them —
// otherwise the sample set cannot be moved through the states it is in.
//
// The bytes are not written: --check builds rows and writes nothing, and a
// sample set is not the place to put 200 MB of video. The rows carry a size
// and a hash so every screen and count behaves as it will with real files.
//
// Read the sizes, because they are the honest ones: four files is about
// 31 MB per case, so these eighteen sample cases describe roughly 558 MB —
// more than the whole 512 MB budget the portal runs on today. The sample
// set is the clearest statement of why the Atlas tier has to go up before
// real cases with scans and video go in.
await add(ALL_RECORDS.FileRecord, cases
  .filter((c) => hasRecords(c.state))
  .flatMap((c, i) => ([
    ['record', 'intraoral-upper.jpg', 'image/jpeg', 2_400_000],
    ['record', 'intraoral-lower.jpg', 'image/jpeg', 2_310_000],
    ['record', 'opg.jpg', 'image/jpeg', 3_800_000],
    ['scan', 'upper.stl', 'model/stl', 24_000_000],
  ].map(([kind, filename, type, size], n) => ({
    _id: `demo-file-${i + 1}-${n + 1}`,
    kind,
    filename,
    content_type: type,
    size_bytes: size,
    sha256: `${i}${n}`.padStart(64, '0'),
    case_id: String(c._id),
    partner_id: c.partner_id,
    dentist_id: c.dentist_id,
    state: 'uploaded',
    ...lived('uploaded', day(78 - i * 3)), ...stamp(day(78 - i * 3)),
  })))));

// The 3D plan itself, one per case that has reached planning. It is a
// separate pass from the records above because a plan film exists only once
// a planner has made one, and because the plan record points at this row by
// id — a plan naming a film that does not exist is the dangling pointer the
// tally check below now looks for.
const planFilms = await add(ALL_RECORDS.FileRecord, cases
  .filter((c) => !['created', 'records_complete'].includes(c.state))
  .map((c, i) => ({
    _id: `f-plan-${c.ref}`,
    kind: 'setup',
    filename: `treatment-plan-${c.ref}.mp4`,
    content_type: 'video/mp4',
    size_bytes: 48_000_000,
    sha256: `plan${i}`.padStart(64, '0'),
    case_id: String(c._id),
    partner_id: c.partner_id,
    dentist_id: c.dentist_id,
    state: 'uploaded',
    ...lived('uploaded', day(70 - i * 3)), ...stamp(day(70 - i * 3)),
  })));

const past = (state) => !['created', 'records_complete'].includes(state);
const planned = cases.filter((c) => past(c.state));

const plans = await add(ALL_RECORDS.Plan, planned.map((c, i) => {
  const sealed = !['in_planning'].includes(c.state);
  const at = new Date(c.created_at.getTime() + 3 * 86400000);
  return {
    version: 1,
    partner_id: c.partner_id,
    // The chair, carried from the case. Left empty, it made the tally check
    // below skip its own test: the check reads `if (pl.dentist_id && ...)`,
    // so a plan with none passed by never being asked.
    dentist_id: c.dentist_id,
    case_id: String(c._id),
    case_ref: c.ref,
    planner_id: whoIs('planner', 'demo-planner'),
    // The 3D plan, as an uploaded file rather than a typed name. The sample
    // files are written further down; this points at the one for this case.
    plan_file_id: `f-plan-${c.ref}`,
    upper_count: 14 + (i % 10),
    lower_count: 12 + (i % 8),
    /*
     * The IPR chart and the attachment map, in the shape the chart draws.
     *
     * Added 08-12-2026 with the tooth chart. The sample data is the only
     * thing that builds every record type against real mongoose validation,
     * so a new shape that nothing writes here is a new shape nothing checks:
     * the plan would have validated on an empty array for the life of the
     * demo and failed the first time a planner marked a gap.
     *
     * Not every plan: a plan with nothing to cut is the ordinary case, and a
     * demo where every plan takes enamel teaches the wrong thing about what
     * these screens usually look like.
     */
    ipr_chart: i % 3 === 0
      ? [
        { between: '13-12', mm: 0.2, stage: 4 + (i % 3) },
        { between: '31-32', mm: 0.3, stage: 7 + (i % 4) },
      ]
      : [],
    attachments: i % 4 === 0
      ? [{ tooth: '13', stage: 4, note: null }, { tooth: '23', stage: 4, note: null }]
      : [],
    approval_id: null,            // filled below, from the register row
    approved_by: sealed ? whoIs('dentist', 'demo-dentist') : null,
    approved_at: sealed ? at : null,
    ...lived(sealed ? 'approved' : 'waiting_approval', at), ...stamp(at),
  };
}));

// --- the registers --------------------------------------------------------
//
// A sealed approval is written to R02 first and the plan then points at it,
// which is the order the real route uses and the only order that cannot
// leave a plan marked approved with nothing behind it.

const sealedPlans = plans.filter((p) => p.state === 'approved');

for (const plan of sealedPlans) {
  const c = cases.find((x) => String(x._id) === plan.case_id);
  const row = await REG.R02.create({
    at: plan.approved_at,
    case_id: plan.case_id,
    plan_id: String(plan._id),
    case_ref: c?.ref,
    plan_version: 1,
    approver_name: 'Dr. A (demo)',
    approver_registration: 'DEMO-DC-0001',
    payload_fingerprint: `demo-${plan._id}`,
    // The aligner counts the approver actually sealed, and the flag that
    // says the password was re-entered at the moment of sealing. The flag
    // only: the password itself is never written anywhere.
    upper_count: plan.upper_count ?? 14,
    lower_count: plan.lower_count ?? 12,
    password_reentered: true,
    /*
     * What the dentist confirmed before sealing, added 08-12-2026.
     *
     * Written here to match what the real route writes: the two conditional
     * ticks are true only where this plan actually has IPR or attachments on
     * it, and `patient_shown` is recorded either way. A demo row with every
     * box ticked regardless would be the one shape the live route can never
     * produce, and it is the shape an auditor would read first.
     */
    checks: {
      film_watched: true,
      ipr_reviewed: (plan.ipr_chart ?? []).length > 0,
      attachments_reviewed: (plan.attachments ?? []).length > 0,
      patient_shown: true,
    },
    actor_id: MARK,
    actor_role: 'dentist',
    actor_name: 'Dr. A (demo)',
    created_by: MARK,
    release: 'demo',
  });
  await ALL_RECORDS.Plan.updateOne({ _id: plan._id }, { $set: { approval_id: String(row._id) } });
}
made['r02_approvals'] = sealedPlans.length;

// --- aligner credit (R13) -------------------------------------------------
//
// Every live partner buys a block, at its own negotiated rate: the rates in
// the room on 04-12-2026 ran between ₹650 and ₹700 an aligner, so the sample
// data varies rather than pretending there is one price.
//
// Then the releases. A case that reached production must have a release
// behind it, because the `partner_released` guard reads these rows and the
// sample data has to obey the rules it illustrates — demo data that could not
// have happened teaches people a portal that does not exist. The blocks are
// sized from what the releases will actually spend, with headroom, so no
// account ends up overdrawn.

const releasable = cases.filter(
  (c) => ['released', 'in_production', 'dispatched', 'delivered', 'in_treatment', 'closed'].includes(c.state),
);

const trays = (plan) => (plan ? (plan.upper_count ?? 0) + (plan.lower_count ?? 0) : 0);

const spendByPartner = new Map();
for (const c of releasable) {
  const plan = plans.find((p) => p.case_id === String(c._id));
  const id = String(c.partner_id);
  spendByPartner.set(id, (spendByPartner.get(id) ?? 0) + trays(plan));
}

let creditRows = 0;

// Buying a block, and the invoice for it.
//
// Rebuilt 06-12-2026 to follow what is actually sold. This used to write a
// credit row with `invoice_ref: null` and a rate picked from a list of
// plausible-looking numbers, while the invoices further down were raised
// per case at ₹18,500. Two unrelated sets of money for the same business.
//
// Now there is one: the block is priced off the live list for that
// partner's type, the invoice is raised for it, and the credit row names
// that invoice — the same three writes, in the same order, as the route a
// person would use.
const blockInvoices = [];

for (const [i, p] of partners.entries()) {
  const id = String(p._id);
  const spend = spendByPartner.get(id) ?? 0;
  // Headroom, rounded up to a round block — nobody buys 287 aligners.
  const bought = Math.max(200, Math.ceil((spend * 1.6) / 100) * 100);
  const at = day(90);

  // A purchase names one of the account's ways of trading, because that is
  // what the price is read off — not the chair, and not the box. An account
  // that holds both buys its block under the first way it took on.
  const engagement = (p.engagements ?? [])[0]?.kind ?? 'distributor';
  // And, for an OEM, the box way: the three ways are three prices, so the
  // list is picked by the same key the till uses rather than by the first
  // OEM list that happens to come back.
  const key = priceListKeyFor({
    customer_type: engagement,
    supply_type: p.supply_type_default ?? 'full',
    box_level: (p.engagements ?? []).find((e) => e.kind === engagement)?.box_level ?? null,
  });
  const list = priceLists.find((l) => Object.entries(key)
    .every(([k, v]) => String(l[k] ?? null) === String(v ?? null)));
  if (!list) {
    throw new Error(`${p.name}: no price list for ${JSON.stringify(key)}`);
  }
  const priced = priceBlock({ priceList: list, quantity: bought });
  if (!priced.ok) throw new Error(`${p.name}: ${priced.reason}`);

  const invoice = await ALL_RECORDS.Invoice.create({
    ref: makeRef('invoice', seq(441 + i), { year: 2026 }),
    partner_id: id,
    total_paise: priced.total_paise,
    tax_paise: priced.tax_paise,
    // Every third account has not paid, every third has paid half, the rest
    // in full — so the statements and the chase list have something to say.
    paid_paise: i % 3 === 0 ? 0
      : (i % 3 === 1 ? Math.round(priced.total_paise / 2) : priced.total_paise),
    einvoice_number: null,
    due_date: new Date(at.getTime() + 30 * 86400000),
    ...lived(i % 3 === 0 ? 'sent' : (i % 3 === 1 ? 'part_paid' : 'paid'), at),
    ...stamp(at),
  });
  made.invoices = (made.invoices ?? 0) + 1;

  await REG.R09.create({
    at,
    invoice_ref: invoice.ref,
    partner_id: id,
    // A block is bought against the account, not against a case. It is
    // spent across however many cases come later, so the line names none.
    case_ref: null,
    product: 'aligner',
    description: `${bought} aligners`,
    quantity: bought,
    rate_paise: priced.rate_paise,
    discount_paise: 0,
    tax_rate: priced.tax_rate,
    tax_paise: priced.tax_paise,
    amount_paise: priced.total_paise,
    // Which price list the rate came from, and the date it came into force.
    // An invoice line that cannot say where its rate came from is an
    // invoice line nobody can defend in a dispute.
    price_list_id: String(list._id),
    price_list_in_force_from: list.in_force_from,
    actor_id: MARK, actor_role: 'accounts', actor_name: 'Accounts (demo)',
    created_by: MARK, release: 'demo',
  });
  made['r09_invoice_lines'] = (made['r09_invoice_lines'] ?? 0) + 1;

  await REG.R13.create({
    at,
    credit_ref: makeRef('aligner_credit', seq(1 + i), { year: 2026 }),
    partner_id: id,
    kind: 'purchased',
    aligners: bought,
    rate_paise: priced.rate_paise,
    invoice_ref: invoice.ref,
    actor_id: MARK, actor_role: 'accounts', actor_name: 'Accounts (demo)',
    created_by: MARK, release: 'demo',
  });
  creditRows += 1;
  blockInvoices.push(invoice);
}

for (const [i, c] of releasable.entries()) {
  const plan = plans.find((p) => p.case_id === String(c._id));
  if (!plan) continue;

  // Both arches, the whole plan. A partially released case is a real thing
  // and worth showing, so every fourth one releases the first half and the
  // rest separately — which is also what the overlap rule is there for.
  const upper = plan.upper_count ?? 0;
  const lower = plan.lower_count ?? 0;
  const sets = Math.min(upper, lower);
  if (sets < 1) continue;

  const at = new Date(c.created_at.getTime() + 5 * 86400000);
  const half = Math.floor(sets / 2);
  const ranges = i % 4 === 0 && half >= 1
    ? [[1, half], [half + 1, sets]]
    : [[1, sets]];

  for (const [from, to] of ranges) {
    await REG.R13.create({
      at,
      credit_ref: makeRef('aligner_credit', seq(500 + creditRows), { year: 2026 }),
      partner_id: String(c.partner_id),
      kind: 'consumed',
      aligners: (to - from + 1) * 2,
      case_ref: c.ref,
      arch: 'both',
      set_from: from,
      set_to: to,
      actor_id: MARK, actor_role: 'partner', actor_name: 'Channel partner (demo)',
      created_by: MARK, release: 'demo',
    });
    creditRows += 1;
  }
}
made['r13_aligner_credits'] = creditRows;

// --- production -----------------------------------------------------------

const machines = await add(ALL_RECORDS.Machine, [
  ['PR-01', 'printer', 'print-1'], ['PR-02', 'printer', 'print-2'],
  ['TR-01', 'trimmer', 'trim-1'], ['TH-01', 'former', 'form-1'],
].map(([ref, type, station], i) => ({
  ref, type, station,
  hours_run: 400 + i * 120,
  software_version: `4.${2 + i}.0`,
  calibration_due: day(-(20 + i * 10)),
  last_service: day(60 + i * 10),
  // A machine is idle or running, never "active": it is a thing on the
  // floor, not an account.
  ...lived(i === 0 ? 'running' : 'idle', day(200)), ...stamp(day(200)),
})));

const inProduction = cases.filter((c) => ['in_production', 'dispatched', 'delivered', 'in_treatment', 'closed'].includes(c.state));

const printOrders = await add(ALL_RECORDS.PrintOrder, inProduction.map((c, i) => {
  const plan = plans.find((p) => p.case_id === String(c._id));
  const at = new Date(c.created_at.getTime() + 6 * 86400000);
  return {
    // A print order has no reference of its own; the route creates it with
    // refKind null and it is found by id, under the case it belongs to.
    case_id: String(c._id),
    plan_id: plan ? String(plan._id) : null,
    arch: 'both',
    set_from: 1,
    set_to: 10 + (i % 6),
    type: 'new',
    urgency: i % 5 === 0 ? 'urgent' : 'normal',
    needed_by: day(-(5 + i)),
    // No `sets_made`: the trays are rows now, so the figure is counted.
    ...lived(c.state === 'in_production' ? 'printing' : 'packed', at), ...stamp(at),
  };
}));

// The trays each order covers. One row per arch per stage — the thing the
// factory actually makes, which until 05-12-2026 the portal had no record
// of at all.
const sets = await add(ALL_RECORDS.AlignerSet, printOrders.flatMap((o, i) => {
  const c = inProduction[i];
  const at = new Date(o.created_at.getTime() + 86400000);
  const rows = [];
  for (const arch of ['upper', 'lower']) {
    for (let n = o.set_from; n <= o.set_to; n += 1) {
      const state = o.state === 'packed' ? 'packed' : (n <= 3 ? 'printed' : 'planned');
      rows.push({
        ref: setRef(c.ref, arch, n),
        print_order_id: String(o._id),
        case_id: String(c._id),
        plan_id: o.plan_id,
        arch,
        number: n,
        made_count: state === 'planned' ? 0 : 1,
        ...lived(state, at), ...stamp(at),
      });
    }
  }
  return rows;
}));

const batches = await add(ALL_RECORDS.Batch, printOrders.slice(0, 6).map((o, i) => {
  const at = new Date(o.created_at.getTime() + 86400000);
  return {
    ref: makeRef('batch', seq(123 + i)),
    machine_id: String(pick(machines, i)._id),
    operator_id: whoIs('operator', 'demo-operator'),
    station: pick(['print-1', 'print-2', 'trim-1', 'form-1'], i),
    print_order_id: String(o._id),
    case_id: o.case_id,
    started_at: at,
    closed_at: new Date(at.getTime() + 5 * 3600000),
    models_count: 10 + i,
    ...lived(i < 4 ? 'closed' : 'open', at), ...stamp(at),
  };
}));

// Station scans and quality results: the trail a tray is traced by.
//
// The set named is a tray that exists, on this batch's own order. These used
// to be invented as `BT-0129-S1` — a label built from the batch's reference,
// pointing at nothing, kept forever in a register that is evidence.
for (const [i, b] of batches.entries()) {
  const tray = sets.find((x) => String(x.print_order_id) === String(b.print_order_id));
  if (!tray) continue;
  for (const station of ['print-1', 'trim-1', 'form-1']) {
    await REG.R03.create({
      at: new Date(b.started_at.getTime() + 3600000),
      batch_id: String(b._id),
      case_id: b.case_id,
      set_id: String(tray._id),
      set_ref: tray.ref,
      station,
      machine_id: String(b.machine_id),
      machine_software_version: '4.2.0',
      started_at: b.started_at,
      actor_id: MARK, actor_role: 'operator', actor_name: 'Operator (demo)',
      created_by: MARK, release: 'demo',
    });
  }
  await REG.R04.create({
    at: new Date(b.started_at.getTime() + 7200000),
    batch_id: String(b._id),
    case_id: b.case_id,
    set_id: String(tray._id),
    set_ref: tray.ref,
    result: i % 4 === 0 ? 'reject' : 'pass',
    defect: i % 4 === 0 ? 'edge roughness' : null,
    reason: i % 4 === 0 ? 'Trim edge above tolerance on upper 3' : null,
    actor_id: MARK, actor_role: 'quality', actor_name: 'Quality Check (demo)',
    created_by: MARK, release: 'demo',
  });
}
made['r03_station_scans'] = batches.length * 3;
made['r04_quality_results'] = batches.length;

// --- stock ----------------------------------------------------------------

await add(ALL_RECORDS.StockItem, [
  ['RES-01', 'Clear aligner resin', 'litre', 20, 46],
  ['SHT-01', 'Thermoform sheet 0.75mm', 'sheet', 500, 1800],
  ['BOX-01', 'Retail box', 'piece', 200, 140],
  ['POU-01', 'Aligner pouch', 'piece', 1000, 640],
].map(([code, name, unit, reorder]) => ({
  code, name, unit, reorder_level: reorder, location: 'Stores A',
  ...stamp(day(150)),
})));

const purchaseOrders = await add(ALL_RECORDS.PurchaseOrder, [
  ['Polymer Supplies India', 2],
  ['Sheet Tech', 1],
].map(([vendor, lines], i) => ({
  ref: makeRef('purchase_order', seq(i + 1), { year: 2026 }),
  vendor_name: vendor,
  lines: Array.from({ length: lines }, (_, j) => ({
    item: j === 0 ? 'Clear aligner resin' : 'Thermoform sheet 0.75mm',
    quantity: 20 + j * 100, unit: j === 0 ? 'litre' : 'sheet',
    rate_paise: rupees(j === 0 ? 4200 : 180),
    amount_paise: rupees((j === 0 ? 4200 : 180) * (20 + j * 100)),
  })),
  tax_paise: rupees(9000),
  total_paise: rupees(100000 + i * 20000),
  delivery_date: day(20 - i * 5),
  ...lived(i === 0 ? 'part_received' : 'approved', day(40 - i * 10)), ...stamp(day(40 - i * 10)),
})));

const lots = await add(ALL_RECORDS.MaterialLot, [
  ['Clear aligner resin', 'RSN-2026-114', 'Polymer Supplies India', 20, 'litre', 'in_use'],
  ['Clear aligner resin', 'RSN-2026-121', 'Polymer Supplies India', 20, 'litre', 'received'],
  ['Thermoform sheet 0.75mm', 'SHT-2026-088', 'Sheet Tech', 500, 'sheet', 'in_use'],
  ['Thermoform sheet 0.75mm', 'SHT-2026-090', 'Sheet Tech', 500, 'sheet', 'exhausted'],
].map(([item, lot_number, supplier, quantity, unit, state], i) => ({
  ref: makeRef('lot', seq(i + 1), { date: day(35 - i * 5) }),
  item, lot_number, supplier, quantity, unit,
  quantity_left: state === 'exhausted' ? 0 : Math.round(quantity * 0.6),
  received_at: day(35 - i * 5),
  expiry: day(-(200 + i * 30)),
  test_certificate: i === 1 ? null : `TC-${lot_number}`,
  location: 'Stores A',
  ...lived(state, day(35 - i * 5)), ...stamp(day(35 - i * 5)),
})));

for (const [i, lot] of lots.entries()) {
  await REG.R06.create({
    at: lot.received_at,
    purchase_order_ref: pick(purchaseOrders, i).ref,
    vendor_name: lot.supplier,
    item: lot.item,
    lot_ref: lot.ref,
    lot_ids: [String(lot._id)],
    quantity: lot.quantity,
    unit: lot.unit,
    condition: 'good',
    test_certificate: lot.test_certificate,
    expiry: lot.expiry,
    actor_id: MARK, actor_role: 'inventory', actor_name: 'Inventory (demo)',
    created_by: MARK, release: 'demo',
  });
}
made['r06_goods_receipts'] = lots.length;

// --- dispatch -------------------------------------------------------------

const shipped = cases.filter((c) => ['dispatched', 'delivered', 'in_treatment', 'closed'].includes(c.state));

const boxes = await add(ALL_RECORDS.Box, shipped.map((c, i) => {
  const at = new Date(c.created_at.getTime() + 12 * 86400000);
  return {
    ref: makeRef('box', seq(449 + i)),
    partner_id: c.partner_id,
    case_id: String(c._id),
    set_from: 1,
    set_to: 10,
    packaging_type: 'standard',
    weight_grams: 240 + i * 10,
    ...lived(c.state === 'dispatched' ? 'in_transit' : 'delivered', at), ...stamp(at),
  };
}));

const consignments = await add(ALL_RECORDS.Consignment, partners.map((p, i) => {
  const mine = boxes.filter((b) => b.partner_id === String(p._id));
  if (!mine.length) return null;
  const at = new Date(Date.now() - (12 - i) * 86400000);
  return {
    ref: makeRef('consignment', seq(234 + i)),
    partner_id: String(p._id),
    courier: pick(['Bluedart', 'Delhivery', 'DTDC'], i),
    waybill: `DEMO${900000 + i}`,
    picked_up_at: at,
    delivered_at: i < 2 ? new Date(at.getTime() + 2 * 86400000) : null,
    proof_of_delivery: i < 2 ? `pod-${i}.jpg` : null,
    ...stamp(at),
  };
}).filter(Boolean));

for (const con of consignments) {
  for (const [n, status] of [[0, 'picked_up'], [1, 'in_transit'], [2, con.delivered_at ? 'delivered' : 'in_transit']]) {
    await REG.R08.create({
      at: new Date(con.picked_up_at.getTime() + n * 86400000),
      consignment_id: String(con._id),
      waybill: con.waybill,
      courier: con.courier,
      status,
      // When the courier says it happened, which is not when we heard it.
      // Both times are kept because they disagree often enough to matter.
      courier_at: new Date(con.picked_up_at.getTime() + n * 86400000 - 3600000),
      location: pick(['Mumbai hub', 'Delhi hub', 'Bengaluru hub'], n),
      actor_id: MARK, actor_role: 'logistics', actor_name: 'Logistics (demo)',
      created_by: MARK, release: 'demo',
    });
  }
}
made['r08_tracking_events'] = consignments.length * 3;

// --- money ----------------------------------------------------------------

// The invoices are the block purchases, raised above with the credit rows
// they paid for. Nothing is invoiced per case: we sell aligners, and a case
// draws on a block that is already paid for. Invoicing the case as well
// billed twice for the same trays.
const invoices = blockInvoices;

const payments = await add(ALL_RECORDS.Payment, invoices.filter((i) => i.paid_paise > 0).map((inv, i) => {
  const at = new Date(inv.created_at.getTime() + 10 * 86400000);
  return {
    partner_id: inv.partner_id,
    method: pick(['neft', 'upi', 'cheque'], i),
    reference: `DEMO-PAY-${7000 + i}`,
    amount_paise: inv.paid_paise,
    received_at: at,
    matched_to: [inv.ref],
    receipt_ref: makeRef('receipt', seq(i + 1), { year: 2026 }),
    ...lived('matched', at), ...stamp(at),
  };
}));

for (const pay of payments) {
  await REG.R10.create({
    at: pay.received_at,
    receipt_ref: pay.receipt_ref,
    partner_id: pay.partner_id,
    amount_paise: pay.amount_paise,
    method: pay.method,
    // In the register the bank's own reference is named for what it is: the
    // string the bank gave us, which is the only one a bank will recognise
    // when a payment has to be traced.
    bank_reference: pay.reference,
    matched_to: pay.matched_to,
    actor_id: MARK, actor_role: 'accounts', actor_name: 'Accounts (demo)',
    created_by: MARK, release: 'demo',
  });
}
made['r10_receipts'] = payments.length;

// --- leads, tickets, quality, documents -----------------------------------

// Both roads in: the ones marketing sent to the call centre, and the ones the
// field went out and found. The last pair show shared credit — sourced by one
// desk and nurtured by the other.
// The source is one of the spine's list now, not free text, so the sample
// data uses the same seventeen words every report counts.
await add(ALL_RECORDS.Lead, [
  ['Harmony Dental', 'Pune', 'West', 'referral_dentist', 'won', 'sales', 'sales'],
  ['BrightSmile Clinic', 'Nagpur', 'West', 'email_campaign', 'qualified', 'bizdev', 'bizdev'],
  ['CityCare Dental', 'Jaipur', 'North', 'website', 'contacted', 'bizdev', 'bizdev'],
  ['Perfect32', 'Hyderabad', 'South', 'meta_paid', 'new', 'bizdev', 'bizdev'],
  ['OraCare', 'Kochi', 'South', 'sales_own_lead', 'new', 'sales', 'sales'],
  ['DentPro', 'Indore', 'West', 'google_paid', 'lost', 'bizdev', 'bizdev'],
  // Found on the road, handed to the call centre to ring: both are credited.
  ['Deccan Dental Depot', 'Kolhapur', 'West', 'sales_own_lead', 'contacted', 'sales', 'bizdev'],
].map(([name, city, territory, source, state, sourcedDesk, desk], i) => ({
  name: `Test ${name}`, city, territory, source,
  phone: `+91 90000 0${String(1000 + i).slice(-4)}`,
  email: `${name.toLowerCase().replace(/[^a-z]+/g, '.')}@example.com`,
  pin_code: ['411001', '440001', '302001', '500001', '682001', '452001', '416001'][i],
  campaign_tag: 'demo-q4',
  utm: source.endsWith('_paid')
    ? { source: source.split('_')[0], medium: 'paid_social', campaign: 'demo-q4' }
    : { source: null, medium: null, campaign: null, term: null, content: null },
  gclid: source === 'google_paid' ? 'Cj0KCQDemo' : null,
  fbclid: source === 'meta_paid' ? 'IwARDemo' : null,
  score: 40 + i * 8,
  contact_consent: true,
  consent_at: day(26 - i * 2),
  consent_method: source === 'sales_own_lead' ? 'in_person' : 'web_form',
  next_follow_up: day(-(3 + i)),
  lost_reason: state === 'lost' ? 'Went with another supplier' : null,
  desk,
  sourced_desk: sourcedDesk,
  nurtured_desks: state === 'new' ? [] : [...new Set([sourcedDesk, desk])],
  // Whose lead it is. These carried no owner at all, so a sales member or a
  // business development member signing in had an empty board — the two
  // roles whose whole screen is "my leads". A new lead is deliberately left
  // unassigned, because an empty queue for the desk head to hand out is
  // itself part of what the sample data is meant to show.
  owner_id: state === 'new'
    ? null
    : whoIsNth(desk === 'sales' ? 'sales_member' : 'bizdev', i, `demo-${desk}`),
  assigned_at: state === 'new' ? null : day(24 - i * 2),
  assigned_by: state === 'new' ? null : whoIs(desk === 'sales' ? 'sales_head' : 'bizdev_head', MARK),
  ...lived(state, day(25 - i * 2)), ...stamp(day(25 - i * 2)),
})));

await add(ALL_RECORDS.Ticket, [
  ['product', 'Tray 7 upper does not seat fully', 'open'],
  ['billing', 'Invoice shows the old rate', 'with_owner'],
  ['it', 'Cannot upload a scan over 200MB', 'resolved'],
  ['equipment', 'Trimmer TR-01 making noise', 'open'],
  ['product', 'Box arrived with a cracked pouch', 'closed'],
].map(([type, subject, state], i) => ({
  ref: makeRef('ticket', seq(231 + i)),
  partner_id: i % 2 === 0 ? String(pick(partners, i)._id) : null,
  type,
  raised_by: MARK,
  subject: `Test ${subject}`,
  body: 'Raised as part of the sample data, so that the queue is not empty.',
  owner_id: state === 'open' ? null : whoIs('support', 'demo-support'),
  respond_by: day(-(2 + i)),
  resolution: ['resolved', 'closed'].includes(state) ? 'Replaced and re-dispatched.' : null,
  closed_at: state === 'closed' ? day(5) : null,
  ...lived(state, day(15 - i * 2)), ...stamp(day(15 - i * 2)),
})));

await add(ALL_RECORDS.NonConformance, [
  ['Edge roughness on upper trays, batch BT-1123', 'contained'],
  ['Thermoform sheet lot short by 40 pieces', 'cause_found'],
].map(([what, state], i) => ({
  ref: makeRef('nonconformance', seq(7 + i)),
  what_happened: what,
  containment: 'Batch quarantined and re-trimmed.',
  cause: state === 'cause_found' ? 'Supplier packing count not verified at receipt.' : null,
  action: state === 'cause_found' ? 'Count verified against the docket at goods receipt.' : null,
  owner_id: whoIs('quality', 'demo-quality'),
  owner_name: 'Quality Check (sample)',
  due_date: day(-(10 + i * 5)),
  evidence: ['photo-1.jpg'],
  ...lived(state, day(18 - i * 4)), ...stamp(day(18 - i * 4)),
})));

const documents = await add(ALL_RECORDS.ControlledDocument, [
  ['WI-012', 'Printing work instruction', '3', 'print-1', 'live'],
  ['WI-014', 'Trimming work instruction', '2', 'trim-1', 'live'],
  ['WI-014', 'Trimming work instruction', '1', 'trim-1', 'superseded'],
  ['SOP-004', 'Goods receipt and lot release', '2', null, 'live'],
  ['SOP-009', 'Dispatch and hand-over', '1', null, 'draft'],
].map(([number, title, version, station, state], i) => ({
  number, title, version, station,
  approved_by: state === 'draft' ? null : MARK,
  review_date: day(-(120 + i * 30)),
  training_records: state === 'live' ? [{ user_id: whoIs('operator', 'demo-operator'), on: day(60), recorded_by: MARK }] : [],
  ...lived(state, day(70 - i * 5)), ...stamp(day(70 - i * 5)),
})));

for (const doc of documents.filter((d) => d.state === 'live')) {
  await REG.R11.create({
    at: doc.created_at,
    document_number: doc.number,
    title: doc.title,
    version: doc.version,
    action: 'issued',
    issued_to_station: doc.station,
    approved_by: MARK,
    supersedes_version: doc.number === 'WI-014' ? '1' : null,
    actor_id: MARK, actor_role: 'quality', actor_name: 'Quality Check (demo)',
    created_by: MARK, release: 'demo',
  });
}

// --- the trail ------------------------------------------------------------

// One audit row per case, so the audit screen is not empty and every case
// can be traced back to something.
for (const c of cases) {
  await REG.R01.create({
    at: c.created_at,
    action: 'case.create',
    entity: 'case',
    entity_ref: c.ref,
    entity_id: String(c._id),
    case_id: String(c._id),
    after: c.state,
    actor_id: MARK, actor_role: 'partner', actor_name: 'Sample partner',
    created_by: MARK, release: 'demo',
  });
}
made['r01_audit_events'] = cases.length;

// ---------------------------------------------------------------------------

console.log('  Written:\n');
for (const [name, n] of Object.entries(made).sort()) {
  console.log(`  ${String(n).padStart(4)}  ${name}`);
}
console.log(`
  Every record this script writes is stamped created_by: "${MARK}" and comes
  out again with --remove, the register rows included. They are append-only
  to the portal, which is the point of them — but a seed that leaves its own
  register rows behind while its invoices are recreated under the same
  references appends another line to each on every run, and that is how a
  live invoice came to show six lines adding to six times its total.
  Rows written by the portal itself are never touched.
`);

// Does what was just built add up? Under --check nothing was written, so
// this is the seed judging itself on the rows it would have written — which
// is the cheapest moment to find out that a case and its dentist sit on
// different partners, and the reason it runs in CI on every change.
const outOfStep = await tallies({ partners, dentists, patients, cases, plans, files: planFilms });

await mongoose.disconnect();
if (outOfStep) process.exit(1);
