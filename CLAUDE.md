# AVM Aligners Portal — working notes for Claude Code

Read `docs/ARCHITECTURE.md` first. It describes the portal as it is.

## Stack
MERN: MongoDB (Mongoose), Express, React (Vite), Node 20+. Plain JavaScript, ES modules. npm workspaces.

## Rules
- One app, one database. The old service-per-module plan is gone; `packages/core` holds the rules, `packages/api` the routes, `apps/web` the screens.
- Every route: `authenticate` → `authorize(area, verb)` → `withScope(collection)`, and build every query through `req.scoped(...)`. Out-of-scope records return 404, never 403.
- One exception, for a state move only (`POST /:ref/state`): use `authorizeMove(area)`, which asks for **read** on the record's own area, and let the lifecycle's `by` list decide who may make the move. A record walks through the business and the people who move it along rarely own its book — an orthodontist approves a case, dispatch dispatches it, and neither holds write in cases. Editing a record's fields is still a write in that record's book. Scope is unchanged. The test `every lifecycle move can be made by the roles it names` holds the two halves together.
- Access is a 12-character row per role in `ACCESS_GRID` (`packages/core/src/constants.js`), one letter per area. A new role is a new row and no code changes. The access area is never granted to another role, at any level, by anybody.
- A lead sits on one desk — `bizdev` or `sales` — taken from whoever entered it. One desk works it at a time (`mayWork`, 409 `OTHER_DESK`), whoever sourced it keeps seeing it wherever it goes, and only the Sales Program Head moves it between desks. Credit names every desk that worked it and is copied onto the partner at empanelment, never recalculated.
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
