# @avm/core — the spine and the rules

No dependencies. No database. No network. `npm run test:core` from the repo
root runs 74 checks with nothing installed and nothing running.

## What is here

| File | What it holds |
|---|---|
| `src/constants.js` | **The spine.** The 18 logins, what each may reach, the 25 modules with their `built` flag, every lifecycle, the 12 evidence registers, the settings, the reference shapes. |
| `src/rules/access.js` | May this user do this kind of thing in this area. The level rule. Reserved permissions. |
| `src/rules/scope.js` | Which records. Returns a Mongo query fragment that fails closed. |
| `src/rules/redaction.js` | Which fields inside a record the user may see. Masks, not drops. |
| `src/rules/guards.js` | The conditions a state change has to meet. |
| `src/rules/lifecycle.js` | One function that moves any record, from the table in the spine. |
| `src/refs.js` | `AVM-2026-0884`, `LOT-2611-B`, `BX-0456`. |

## Five rules this package exists to keep

1. **No role is tested by name.** The question is always a capability against
   an area. A new role is a new row in the grid and no code changes.
2. **No state string is written in the code.** Every lifecycle is data. A move
   that is not in the table does not exist.
3. **Scope fails closed.** An unknown role, a missing partner id, a collection
   nobody thought about: all of them match nothing. A bug is an empty page,
   not a leak.
4. **Nothing here writes anything.** Every rule is a pure function returning
   `{ ok, code, reason }`, and a move returns the patch to write rather than
   writing it. That is why all of this is testable with no database.
5. **An undecided setting is `null`.** A guard that needs one refuses and
   names it. The code never substitutes a plausible default, because a
   plausible default buried in the code is a decision nobody comes back to.

## How a route uses it

```js
import { can, scopedQuery, redact, move } from '@avm/core';

// 1. may they
const allowed = can(req.user, 'cases', 'update');
if (!allowed.ok) return res.status(403).json(allowed);

// 2. which records — scope goes in the query, never in the interface
const found = await Case.findOne(scopedQuery(req.user, 'cases', { ref: req.params.ref }));
if (!found) return res.sendStatus(404);           // out of scope reads as absent

// 3. the move, with its reason
const r = move('case', found, req.body.to, req.user, { reason: req.body.reason });
if (!r.ok) return res.status(409).json(r);
await Case.updateOne({ _id: found._id }, r.patch);
await audit(req, r.audit.action, r.audit.entity, r.audit.id);

// 4. what goes back — fields they may not see come back masked
res.json(redact(req.user, { ...found, ...r.patch }));
```

## Sample data only

`test/fixtures.js` carries invented names, reused across the screen books so
the system reads as one business. Several records are broken on purpose — a
case with no prescription, a plan marked approved with no sealed approval, a
lot on hold, a machine past calibration, an invoice with no e-invoice number.
They are what makes each refusal demonstrable rather than asserted.

No real patient, clinic or partner data belongs in this repository.

## What is not here yet

The models with their append-only hooks, and the Express routes. Both read
this package; neither changes it.
