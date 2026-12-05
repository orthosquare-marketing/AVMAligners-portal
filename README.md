# AVMAligners Portal

The aligner case, production and dispatch system for AVMSmiles. Built on the
handover pack v2.0 of 24-11-2026.

## Run it without a database

```
npm install
node scripts/dev-no-db.mjs
```

Then open http://localhost:4000. The real app, the real routes and the real
rules, on an in-memory store with sample data and deliberately planted faults.
Password for every sample login is `CorrectHorse99`.

| Sign in as | To see |
|---|---|
| `coastal@example.com` | A channel partner: its own cases only, our cost masked |
| `accounts@avmsmiles.com` | Every case, with the patient names masked instead |
| `planninglead@avmsmiles.com` | Every planner's queue, including a plan marked approved with no sealed approval behind it |
| `admin@avmsmiles.com` | Partner accounts, one of which cannot go live because its NDA is missing |
| `bizdev@avmsmiles.com` | The call centre list, which loses a lead once sales accepts it |
| `production@avmsmiles.com` | The floor: print orders, batches, and a machine past its calibration date |
| `operator@avmsmiles.com` | One station, one batch, one button — and a batch that cannot start because no material has been issued |
| `quality@avmsmiles.com` | Judging a set, and a non-conformance that will not close without evidence |
| `stores@avmsmiles.com` | Lots, including one that cannot be released because its test certificate is missing |
| `programhead@avmsmiles.com` | The whole portal, read-only, with no access to Access |

## Run the checks

```
npm run test:core
```

Nothing installed, nothing listening. They cover the rules, the models and the
routes end to end — request in, status and sentence out — plus the structural
checks that hold two halves of a rule together: every lifecycle move against
the roles it names, every role's promised area against the records its scope
reaches, every string against its ten languages, and the architecture document
against what the spine actually holds.

`npm test` runs those. `scripts/e2e.mjs` runs against a portal that is already
up, real database or the in-memory one:

```
PORTAL=http://localhost:4100 SUPER_EMAIL=... SUPER_PASSWORD=... node scripts/e2e.mjs
```

## Where things are

| | |
|---|---|
| `packages/core` | **The spine and the rules.** One file says what the portal is made of; the rules are pure functions over it. No dependencies. |
| `packages/schema` | The models. Append-only registers, soft state, scope and trace keys. |
| `packages/api` | One Express app: the four steps, the routes, and an in-memory store so routes test with no database. |
| `apps/web` | The front end. Holds no copy of the roles, states or modules — all of it comes from `/api/meta`. |
| `docs/handover` | The handover pack the whole thing is built from. |

## The five rules

1. **No role is tested by name.** The question is always a capability against
   an area. A new role is a new row in the grid in `constants.js`.
2. **No state string is written in the code.** Every lifecycle is data. A move
   that is not in the table does not exist.
3. **Scope fails closed.** It is a query fragment, spread into the database
   query. Out of scope answers 404, never 403.
4. **Registers are append-only.** Enforced at the model and again by a
   restricted Atlas user. A correction is a new row naming the row it corrects.
5. **An undecided setting is `null`.** A guard that needs one refuses and names
   it, rather than using a plausible default nobody comes back to.

## What is built

All twenty-five modules. The rest are visible in the
product as named gaps with their phase, which is the roadmap living inside the
thing rather than in a document.

Sign-in and users, roles, audit trail, dentists and patients, channel partner
accounts, price lists, enquiries and leads, onboarding and approval,
territories and targets, cases and records, treatment plans, medicolegal
approval, print orders, batches and stations, machines and calibration,
quality check, non-conformance, stock and material lots, purchase, boxes and
packing, consignments, invoices and payments, statements, tickets, controlled
documents.

Every one has a screen. Several are plain tables — a screen somebody uses
every day earns more design than one they open twice a month, and nobody has
used any of them yet.

Two things the portal will not invent, because the decisions behind them have
not been taken: an e-invoice number (no provider chosen, decision D02) and a
courier claim window (D03). Both say so on screen rather than guessing.

## The traceability query

The question the whole chain exists to answer, and the one asked on the day
something has gone wrong:

```
GET /api/trace/lot/LOT-2611-B     which cases used this lot
GET /api/trace/case/AVM-2026-0869 what went into this case
```

Both are answered from the registers rather than the operational records,
because a trace built from records somebody could have edited proves nothing.
A case trace returns the approval with the approver's dental council number,
the lots, the machines and their software versions, the work instruction and
version that was on the floor, the software release that wrote each row, and
the quality results. ISO 13485 7.5.9.

## Going live

```
cp .env.example .env            # put the avmaligners_app password in MONGO_URL
npm run verify                  # prove the cluster is set up, both locks included
npm run seed you@avmsmiles.com "Your Name"
npm start
PORTAL=http://localhost:4000 SUPER_EMAIL=you@avmsmiles.com SUPER_PASSWORD=... npm run e2e
```

`npm run seed` creates one Super Admin and prints a temporary password once.
Nothing else is seeded: a live portal starts empty on purpose, because sample
data in a production database is how a sample patient ends up on an invoice.

`npm run e2e` drives a running portal over HTTP — real database, real tokens,
real indexes. The 279 checks in `npm test` run against an in-memory store;
this one proves the deployed thing behaves the same way.

### Hosting

`Dockerfile` builds one image: the API with the front end inside it, one
process, one port, `/api/health` for the health check.

`render.yaml` is a starting point and names Singapore, because Render has no
Indian region. **That is a decision, not a default.** The DPDP position rests
on where the *data* sits, and the data is in Atlas Mumbai either way — but if
you would rather the application sat in India too, Azure App Service in
Central India takes the same image.

Set `MONGO_URL` in the host's own secret store. It is not in `render.yaml`
and it is not in this repository.

### Before real cases go in

- Atlas backups. The free tier has none; upgrading is in place, same
  connection string.
- If any historical data is imported, set every reference counter past the
  highest reference already in it, or the first new record collides. The
  counters live in the `sequences` collection, keyed by `seqKey()`.
- Decision D05: who signs off a release. Certification needs a named person
  and it cannot be whoever wrote the code.

## To run it for real

```
cp .env.example .env     # put the avmaligners_app password in MONGO_URL
npm run verify           # check the cluster is set up correctly
npm start
```

MongoDB Atlas, project **AVMAligners Portal**, cluster `avmaligners`, AWS
Mumbai (ap-south-1). The `avmaligners_app` database user holds two grants:
`readWrite` on `avmaligners`, and the custom role `registerAppendOnly` on
`avmaligners_registers` — insert, find and createIndex, with no update and no
delete.

`npm run verify` writes a row to the audit register and then tries to change it
two ways: through the model, and straight through the driver. Both must refuse.
The first proves the application's lock; only the second proves the database's,
which is the difference between one lock and two. Every other check in this
repository can be run on a laptop; that one can only be run against the real
cluster, which is why it is a script rather than a test.

No secret belongs in this repository, and none is in it.
