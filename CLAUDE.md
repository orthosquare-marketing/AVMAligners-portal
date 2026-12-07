# AVM Aligners Portal — working notes for Claude Code

Read `docs/ARCHITECTURE.md` first. It describes the portal as it is.

## Stack
MERN: MongoDB (Mongoose), Express, React (Vite), Node 20+. Plain JavaScript, ES modules. npm workspaces.

## Rules
- One app, one database. The old service-per-module plan is gone; `packages/core` holds the rules, `packages/api` the routes, `apps/web` the screens.
- Every route: `authenticate` → `authorize(area, verb)` → `withScope(collection)`, and build every query through `req.scoped(...)`. Out-of-scope records return 404, never 403.
- One exception, for a state move only (`POST /:ref/state`): use `authorizeMove(area)`, which asks for **read** on the record's own area, and let the lifecycle's `by` list decide who may make the move. A record walks through the business and the people who move it along rarely own its book — the treating dentist approves a case, dispatch dispatches it, and neither holds write in cases. Editing a record's fields is still a write in that record's book. Scope is unchanged. The test `every lifecycle move can be made by the roles it names` holds the two halves together.
- Access is one row per role in `ACCESS_GRID` (`packages/core/src/constants.js`), one letter per area in the order of `AREAS` — 13 letters since the `masters` area was appended on 07-12-2026. A new role is a new row and no code changes. A new area is **appended**, never inserted: its position is its letter's position in every row. The access area is never granted to another role, at any level, by anybody.
- Every master list is in `MASTERS`. Admin and Super Admin hold them all (the `masters` area, Full); the owner named on each row keeps write on its own. Where a master decides money the say is Management's as an `approved_by`, never a write letter — Management reads everything and presses nothing, and a test holds that row to R.
- A lead sits on one desk — `bizdev` or `sales` — taken from whoever entered it. One desk works it at a time (`mayWork`, 409 `OTHER_DESK`), whoever sourced it keeps seeing it wherever it goes, and only the Sales Program Head moves it between desks. Credit names every desk that worked it and is copied onto the partner at empanelment, never recalculated.
- The head of a desk hands a lead to one of its members by name (`mayAssign`); a member may not pass their own lead sideways. Out of `qualified` there are two roads: the distributor wants a visit, so the program head sends it to sales, who accept it there — or no visit is needed and Business Development takes it to `won` and raises the account itself. Hence `W`, not `-`, on partners for the Business Development rows: open an account, never make it live.
- The medicolegal approval is the **treating dentist's** (`SOLE_AUTHORITY`), not our orthodontist's. A dentist has a login, scoped to their own chair; the partner asks for it and the access area issues it. A channel partner is commercial: it raises and follows cases, it does not approve.
- Phase 1 leaves out price lists, stock, purchase, invoices, statements and tickets, and does not issue the Accounts, Inventory, Purchase, Operator or Support logins. `OUT_OF_PHASE` in the spine is the list; nothing is deleted. A held-back route answers 503 `OUT_OF_PHASE` naming the phase — never 404, never 501. Their tests still run, with `portal({ outOfPhase: [] })`.
- Files are real: the bytes go to GridFS in the same Atlas cluster (`packages/api/src/files.js`, four methods, two implementations, so object storage later is config and not a rewrite). Everything streams — nothing ever holds a whole file. A kind, a cap and a type list per kind in `FILE_KINDS`; the refusals are in `rules/uploads.js`. A refused upload leaves nothing behind. A file inherits the scope of whatever it hangs off and is authorised in that thing's area, not in one area of its own.
- The whole portal shares a 512 MB database, so uploads are refused at 90% full and the screen says what is left before anybody picks a file. Retention is `scripts/retention.mjs`, run on a schedule, never a timer inside the web process. A file past 180 days goes to `expired`: the bytes go, the record of what was uploaded and by whom stays, and a file on hold is never swept.
- Raising a case is the **treating dentist's** (`SOLE_AUTHORITY`): they open it, upload the records and say when the records are complete. The partner keeps the account, the roster and the money. A case's records are counted from the files that exist — the case does not keep a list of their names, and nor does a box keep a note saying a pack photograph was taken.
- Validate every request body with zod via `validate(schema)`.
- Write an audit event for every create, update, approval and access change (`audit(req, action, entity, id)`).
- No MongoDB transactions. Where one act writes several records, undo the earlier ones on failure (see lead approval) — except a register row, which stands whatever fails after it, because it is the evidence.
- Never log or store passwords, tokens or temporary passwords. Temporary passwords are returned once in the response.
- Sample data only. No real patient data in tests, seeds or fixtures.
- Dates shown to users are DD-MM-YYYY. Money is held in paise and shown as whole rupees, grouped the Indian way. Write the brand as "AVMSmiles".
- Never show a database id to a person: a case is its reference, a machine is its name. Where the role may not read those records, leave the line out.
- A control the server would refuse is disabled with the reason beside it, not left to be pressed.
- Where a figure can be counted from rows that exist, count it; do not keep a second copy that can drift.
- Every user-facing string is a key with ten languages in `apps/web/src/i18n/`.

## Verify before committing
Start the portal and run `npm test` (the end-to-end checks in `scripts/e2e.mjs`). Add checks for anything new, including a "another user cannot see this" check for each new record type.

Also run `node scripts/demo-data.mjs --check` after any change to a model. It is the only thing that builds every record type against real mongoose validation, so it catches what the unit tests cannot: a new enum the sample data violates, a required field nothing fills. It has now caught two changes after they were pushed and before they were merged; running it first is cheaper.

`npm run lint` is one rule — `no-undef` — and is not a style guide. A name used and never declared is a screen that crashes on open, and `npm run build` cannot see it: a bundler resolves imports, not identifiers. It has caught seven.

`npm run digest --check` prints the morning digest for everybody without sending it, which is how a wording change is read before it goes out to twenty-two people.

**What none of these can see.** Every local check runs on the in-memory
store — `npm test`, the dev portal, `npm run walk` — so a mongoose model
added to `packages/schema/src/records.js` and not to `ALL_RECORDS` passes all
of them and then stops the real server dead with `Cannot read properties of
undefined (reading 'createIndexes')`. That happened on 06-12-2026 and CI
caught it, which is the right place but the expensive one.
`packages/schema/test/registered.test.js` now holds the two lists against the
file, so add a model and the suite tells you. No mongod can run in the build
environment — the binary download is not on the egress allowlist — so CI
booting the real server stays the only true boot check.

`npm run walk` (and `WALK=phone npm run walk`) opens every screen in every role's own menu against the running dev portal and fails on anything thrown. It is the screens check, done by a browser rather than by eye. A run that opens fewer than five screens per login fails: a check that cannot fire is worse than no check, because it reports success.
