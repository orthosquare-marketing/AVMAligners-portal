# API reference

Everything is on one app: `http://<host>/api/...`. There is no gateway.

Send the access token as `Authorization: Bearer <token>`. Errors come back as
`{ "error": "...", "code": "..." }`, where the message is the rule's own
sentence and is meant to be shown to the person as it is. Lists accept
`limit` and the filters named below, and return `{ rows, total }`.

A module that is built but not part of this phase answers **503
`OUT_OF_PHASE`** with a sentence naming the phase. It is not 404 and not 501:
the module exists and works, and somebody reading the refusal must not go
hunting for a fault that is a decision. `GET /api/meta` carries `phase` and
`out_of_phase` so a caller can tell which modules are live.

Three status codes carry meaning:

- **403** with a reason — you may not do this kind of thing here.
- **404** — either it does not exist or it is outside your scope. The portal
  does not distinguish, so that a record's existence is not revealed.
- **409** with a `code` — the record is not in a state that allows this, or a
  guard refused. `GUARD`, `WRONG_STATE`, `NOT_YOURS_TO_MOVE`, `CONFLICT`.

Money is sent and received in **paise**, except where a field is named
`_rupees`, which is what the screens send. Dates are ISO on the wire and
DD-MM-YYYY on the screen.

## Session — `/api/session`

| Method | Path | Purpose |
|---|---|---|
| POST | `/sign-in` | `{ email, password }` → `{ access_token, ... }` |
| POST | `/refresh` | a new pair; each refresh token works once |
| POST | `/sign-out` | |
| POST | `/password` | change your own |

Five wrong attempts lock the account. A user on a temporary password can do
nothing else until it is changed. Temporary passwords are returned once, in
the response that creates them, and never stored or logged.

A new login is created `invited`, and signing in with the temporary password
is what accepts the invitation: the account becomes `active` on the first
successful sign-in, written to the trail as `user.invited`. A wrong password
does not accept it, and a `disabled` login is refused whatever it is given.

A forgotten password is replaced, not recovered — nothing keeps the plain
text. `POST /api/users/:id/password-reset` issues a new temporary one, says
it once, forces a change at next sign-in, clears the lock-out, and revokes
every session that person had open. It is bounded by the level rule, since
resetting somebody's password is taking their account, so nobody resets their
own this way or anybody at or above their own level. A `disabled` login comes
back 409: turn it back on first, in its own audit event.

## What the signed-in person may see — `/api/meta`

Returns the person, their menu (one entry per module they hold, with the
level 0–3 they hold on it), and the settings. The web app decides what to
offer from this and never from a role name.

## Access — M01, M02, M03

| Method | Path | Needs |
|---|---|---|
| GET | `/api/users` · `/api/users/:id` | access read |
| POST | `/api/users` | access create. Returns a temporary password once |
| POST | `/api/users/:id/role` | access update, and the level rule |
| POST | `/api/users/:id/state` | the user lifecycle |
| POST | `/api/users/:id/password-reset` | a new temporary password, returned once. The level rule applies |
| POST | `/api/dentists/:ref/login-request` | the partner asks for a login for their treating dentist |
| POST | `/api/users/:id/grant` · `/revoke` | a module grant, with a reason |
| GET | `/api/users/:id/access` | what this person holds, and whether their scope reaches it |
| GET | `/api/roles` · `/api/roles/matrix` | the grid, as the screen draws it |
| GET | `/api/audit` · `/api/audit/:entity/:ref` | append-only; there is no route that writes one |

## Files

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/files` | filterable by `kind`, `case_id`, `plan_id`, `box_id`, `state` |
| GET | `/api/files/capacity` | what is left, and what each kind accepts |
| POST | `/api/files?kind=&of=` | one file, multipart, streamed |
| GET | `/api/files/:id/content` | the bytes |
| POST | `/api/files/:id/state` | hold a file, or let it go again |

Kinds: `record`, `scan`, `video` (of a case), `setup` (of a plan),
`pack_photo` (of a box), `document`, `partner_doc`. Each has its own cap and
its own list of content types; `GET /capacity` returns them.

A file inherits the scope of the thing it hangs off and is authorised in that
thing's area — a pack photograph is dispatch's, a patient record is cases'.
Nothing is reachable by knowing an id.

Refusals: **400** unknown kind or no parent named · **403** not your area ·
**404** the parent is not yours · **413** too big, or empty · **415** wrong
content type · **507** no room left. A refused upload stores nothing: a
half-written file in a 512 MB database is worse than no file.

Retention is in the settings and run by `scripts/retention.mjs`. A file past
`scan_retention_days` goes to `expired` — the bytes are removed and the
record of what was uploaded, by whom and when stays, because that is part of
the case history. `GET /:id/content` on one answers **410**. A file on
`held` is never swept.

## Partners — M05, M08

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/partners` · `/:ref` | |
| POST | `/api/partners` | onboard one |
| POST | `/api/partners/:ref` | correct one before it is live |
| POST | `/api/partners/:ref/review` | |
| POST | `/api/partners/:ref/state` | make it live, suspend, close |

A live account is not edited through the onboarding door.

## Cases and plans — M04, M10, M11, M12

| Method | Path | Purpose |
|---|---|---|
| GET/POST | `/api/dentists` · `/api/patients` | and `/:ref/state` |
| GET/POST | `/api/cases` · `/:ref` · `/:ref/state` | raising one is the treating dentist's alone |
| GET/POST | `/api/plans` · `/:ref` · `/:ref/state` | |
| POST | `/api/plans/:ref/approve` | the seal |

`approve` is the **treating dentist's** alone — not our orthodontist's, who
reads the queue and advises, and not Super Admin's. It needs
`password_reentered` and the approver's registration number. It writes R02
with a fingerprint of exactly what was approved, naming the case by its
reference, and moves the plan's case to `approved` in the same act. The seal stands whatever fails
after it; if the case cannot follow, the answer says so in `case_held`.

## Production — M13, M14, M15

| Method | Path | Purpose |
|---|---|---|
| GET/POST | `/api/print-orders` · `/:ref/state` | refused unless the plan is approved and sealed |
| GET/POST | `/api/batches` · `/:ref` · `/:ref/state` | opened against a scheduled order |
| POST | `/api/batches/:ref/issue` | a material lot into a batch; writes R05. Stock's, not production's |
| POST | `/api/batches/:ref/scan` | one set through one station; writes R03 |
| GET/POST | `/api/machines` · `/:ref/calibrate` | |

## Quality — M16, M17, M25

| Method | Path | Purpose |
|---|---|---|
| GET/POST | `/api/quality` | a result; writes R04. Quality Check's authority alone |
| GET/POST | `/api/nonconformances` · `/:ref` · `/:ref/state` | closes only with evidence |
| GET | `/api/trace/lot/:ref` · `/api/trace/case/:ref` | answered from the registers |
| GET/POST | `/api/documents` | `/:number/:version/issue`, `/trained`, `/:number/history` |

A reject needs its defect named. Issuing a document writes two R11 rows: the
withdrawal of what was live and the issue of what replaces it.

## Stock — M18, M19

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/lots` · `/:ref` · POST `/:ref/state` | released into use only with a test certificate |
| GET | `/api/stock` · `/api/stock/low` | on hand is counted from the lots |
| POST | `/api/stock` | a stock item has no lifecycle |
| GET/POST | `/api/purchase-orders` · `/:ref/approve` · `/:ref/receive` | |

Nothing is received against an unapproved order. Receiving writes R06 and
makes the lot, in `received` — not in use.

## Dispatch — M20, M21

| Method | Path | Purpose |
|---|---|---|
| GET/POST | `/api/boxes` · `/:ref` · `/:ref/state` | not closed without its pack photograph |
| POST | `/api/boxes/:ref/pack` | the photograph and the weight |
| GET/POST | `/api/consignments` · `/:ref` | the hand-over; writes R07 |
| POST | `/api/consignments/:ref/event` | what the courier reported, with the courier's own time; writes R08 |
| POST | `/api/consignments/:ref/claim` | |

## Money — M06, M22, M23

| Method | Path | Purpose |
|---|---|---|
| GET/POST | `/api/price-lists` · `/:ref` · `/:ref/live` | a live list is never edited |
| GET/POST | `/api/invoices` · `/:ref` · `/:ref/state` | raised from an approved plan, once |
| POST | `/api/invoices/:ref/file` | the e-invoice number |
| GET/POST | `/api/payments` · `/:ref/reverse` | cannot be matched beyond what is owed |
| GET | `/api/statements/:partner_id?from=&to=` | worked out from R09 and R10; nothing stored |

The rate on an invoice line is copied from the price list that was live that
day and never looked up again.

## Leads, territories, support — M07, M09, M24

| Method | Path | Purpose |
|---|---|---|
| GET/POST | `/api/leads` · `/:ref` · `/:ref/state` | not created without contact consent |
| POST | `/api/leads/:ref/call` | an outcome from a fixed list, appended |
| POST | `/api/leads/:ref/accept` | sales takes it by name, and the lead moves to the sales desk |
| POST | `/api/leads/:ref/transfer` | `{ to_desk, reason }` — the Sales Program Head's alone |
| GET/POST | `/api/territories` | |

A lead sits on one of two desks. `bizdev` is what marketing sends in and the
call centre works; `sales` is what the field goes out and finds. The desk is
taken from whoever enters the lead and is changed by nobody but the Sales
Program Head — 403 `SOLE_AUTHORITY` for everyone else, 409 for a lead that is
won or lost. Working a lead on the other desk comes back 409 `OTHER_DESK`:
whoever sourced a lead keeps seeing it wherever it goes, and reading it is not
working it.

Credit follows the lead and is copied onto the partner at empanelment, where
`POST /api/partners` is given `from_lead`. `sourced_by` and `sourced_desk` are
whoever found it; `nurtured_by` and `credit_desks` add everybody who worked
it. It is copied, not looked up again, so it survives people changing desks.
| GET/POST | `/api/tickets` · `/:ref` · `/:ref/own` · `/:ref/state` | not resolved without saying what was done |

## A note on state routes

`POST /:ref/state` takes `{ to, reason? }`. It asks for **read** on the
record's own area and lets the lifecycle decide who may make the move, so a
role named in the lifecycle can make its move without holding write in a book
that is not theirs. A move the lifecycle does not allow for this role comes
back 403 `NOT_YOURS_TO_MOVE`; one the record's state does not allow comes back
409 `WRONG_STATE`; one a guard refuses comes back 409 `GUARD` with the guard's
own sentence.
