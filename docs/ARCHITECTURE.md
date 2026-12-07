# Architecture

This describes the portal as it is. If something here disagrees with the
code, the code is right and this file is the bug.

## What it is

One Express app and one React app, in an npm workspace. There is no gateway,
there are no per-module services, and there is one database.

```
packages/core     the spine: who may do what, on which records, and what
                  state a record may move to. No Express, no Mongoose.
packages/schema   the Mongoose models, one file.
packages/api      the HTTP app: middleware, handlers, and one route file
                  per area.
packages/common   small shared helpers.
apps/web          the React app, served by the same Express process.
scripts           dev-no-db.mjs (the portal with an in-memory store),
                  demo-data.mjs (sample rows), e2e.mjs (the end-to-end
                  checks against a running portal).
```

An earlier plan had a service per module, each with its own database, and
`docs/` described that for a while after it stopped being true. It was
dropped because the records are one web — a batch names a print order which
names a plan which names a case — and splitting them across databases meant
every real question became a fan-out of API calls with no transaction behind
it.

## The spine

Everything the portal refuses, it refuses from `packages/core`, which knows
nothing about HTTP. Four things live there:

**Areas** (13) — the books of the business: access, partners, leads, sales,
cases, approval, production, quality, stock, dispatch, money, support,
masters. `masters` was appended thirteenth on 07-12-2026 so that Admin and
Super Admin could hold every master list Full without also holding Full on
cases and approval, where the seal on a treatment plan is the treating
dentist's in law. A new area is appended, never inserted: the position of an
area in this list is the position of its letter in every row.

**Logins** (23) over 17 roles, each with one row in `ACCESS_GRID`: thirteen
characters, one per area, in the order above. `F` full, `W` write, `R` read,
`-` none. A new role is a new row and no code changes.

**Modules** (31) — what appears in the menu. Each belongs to one area and
takes its access from that area's letter, so a module cannot be more open
than its book.

**Lifecycles** (28) — the states a record may be in, the moves between them,
the roles that may make each move, and the guards each move must pass.

Two further pieces sit beside them: `scope.js`, which says which records a
person sees, and `redaction.js`, which says which fields are masked for whom.

## The four steps

Every route does the same four things in the same order, and the middleware
is arranged so a route cannot skip one:

1. **May they** — `authorize(area, verb)` against the grid. `read` needs R,
   `create` and `update` need W, `approve` needs F.
2. **Which records** — `withScope(collection)` attaches `req.scoped(filter)`,
   which is the only way a route builds a query. Scope goes on last, so a
   filter arriving in the query string cannot widen it. A record outside
   scope returns 404, never 403, so its existence is not revealed.
3. **The change** — `move(entity, record, to, user, context)` for a state
   change, which checks the lifecycle and runs the guards.
4. **What goes back** — `req.redact(record)`, which masks the fields this
   reader may not see.

### The one exception, for a state move

A record walks through the business and the people who move it along rarely
own its book: the treating dentist approves a case, dispatch dispatches it, and
neither holds write in cases. So `POST /:ref/state` uses `authorizeMove(area)`,
which asks for **read** on the record's own area and lets the lifecycle's own
`by` list decide who may make the move. Editing a record's fields is still a
write in that record's book. Scope is unchanged.

The test `every lifecycle move can be made by the roles it names` holds the
two halves together: it walks every lifecycle move against every role named
in it and fails when one of them cannot reach the records.

## The two desks

A lead reaches the business down one of two roads. Marketing runs campaigns at
channel partners and the answers land with Business Development, who call
them. Sales go out and find distributors themselves. Both roads end at the
same door — an empanelment the Sales Program Head approves — so both are one
record with a `desk` on it, rather than two pipelines that have to be
reconciled afterwards.

Three rules hold it together, all stated on 02-12-2026:

- **The desk is taken, not chosen.** A lead starts on the desk of whoever
  entered it. A desk picked from a list is a desk picked wrong on a busy
  afternoon.
- **One desk works a lead at a time.** The person who sourced a lead keeps
  seeing it after it moves — they are credited for it, and a lead that
  disappears when somebody else picks it up is a lead nobody reports honestly
  again — but they cannot work it there. Two desks on one lead is how a lead
  gets rung twice in an afternoon.
- **Credit is shared and does not move.** Whoever sourced a lead is credited
  for it whatever happens next; every desk that nurtured it shares that
  credit. Both are copied onto the partner account at empanelment and never
  recalculated, because a credit that changes when somebody moves desks is not
  a credit anybody can be paid on.

Moving a lead between the desks decides who is paid for it, so it belongs to
one person: it is in `SOLE_AUTHORITY` beside judging a quality result and
sealing an approval, and it is the Sales Program Head's.

Two more rules were added on 03-12-2026, after the first week of use.

- **A lead is given to somebody by name.** A lead used to belong to whoever
  typed it in, and anybody on the desk could work it — so a lead nobody
  picked up was nobody's fault. The head of the desk now hands it over
  (`POST /leads/:ref/assign`, `rules/desk.js: mayAssign`), and the head is
  the only person who can: a desk where work can be pushed sideways is a desk
  where the hard leads end up with whoever is least able to refuse them.
  Today the Sales Program Head covers the Business Development desk as well
  as her own, which the rule allows without naming her.
- **Two roads out of a qualified lead.** The distributor wants a visit, so
  the lead crosses to sales and is worked there — and only the program head
  makes that crossing, which is why accepting a lead no longer pulls it
  across. Or no visit is needed, and Business Development closes the lead and
  raises the account itself. That second road is the reason the desk now has
  `W` on partners in the grid: enough to open an account and fill it in,
  never enough to make it live. Both roads still end at the same door.

## The treating dentist, and who signs

Until 03-12-2026 no dentist had a login: a dentist was a record the partner
kept, and our in-house orthodontist sealed every medicolegal approval. Both
halves of that changed on the same day, and they had to change together — the
approval moved to the treating dentist, and an approval cannot be sealed by
somebody who cannot sign in.

So the treating dentist is the first outside login that is not a channel
partner. Three things bound it:

- **Their scope is their own chair**, not the partner's book: the cases on
  their chair and the plans on those cases. A dentist who could read every
  other dentist's patients because they share a distributor is a patient-data
  problem wearing a convenience's clothes.
- **The partner asks, we issue.** A channel partner holds nothing in the
  access area and that has never bent, so the request and the creation are
  two acts by two people. The dentist record keeps both halves: who asked,
  and which login it became.
- **The planning team produces the plan and does not sign it.** The
  responsibility for the patient sits with the clinician who examined them.
  There was a separate Orthodontist login until 05-12-2026; it is now the
  **planning lead**, because at AVMAligners the planners *are* orthodontists
  and the old role had already lost the one thing that made it distinct.
  The lead's letters are the planner's exactly — what makes it the lead is
  scope: it sees every planner's queue, which is how it can answer for a
  case sitting on somebody else's desk.

The channel partner stays commercial. It raises the case, uploads the
records, follows it and closes it, and it can see where a plan has got to —
but it dropped from Full to Write on cases, and in this grid Full is the verb
that approves.

## Files

Six places in the portal said "file" and stored a string: case records, STL
scans, plan setups, the pack photograph, controlled documents and partner
papers. The spine even carried a `scan_file` lifecycle with a 180-day
retention, written against a model that did not exist. Nothing held a byte
until 03-12-2026.

The bytes now go into **GridFS, in the same Atlas cluster in Mumbai** as
every other record. Not because a database is the best place for a 200 MB
video — it is not — but because the whole DPDP position rests on where the
data sits, and this way there is one region, one set of backups, one access
rule and no second account for anybody to create. `packages/api/src/files.js`
is four methods with two implementations, so moving to object storage later
is a third implementation and not a rewrite of every route.

**Everything streams.** The portal runs on a 512 MB instance and accepts a
200 MB video; reading one into memory to check it is the instance gone. So
nothing ever holds a whole file — which means the real size is only known
once it has arrived, and the check happens three times: the declared length
first, to refuse the obvious cases cheaply; the stream cut off at the cap;
and what actually arrived at the end. **A refused upload stores nothing.**
Half a refused file in a 512 MB database is worse than no file.

**A file inherits the scope of what it hangs off**, and is authorised in that
thing's area — a pack photograph is dispatch's, a patient record is cases'.
Nothing is reachable by knowing an id.

**Counted, not copied.** A case's records are the files that exist; the case
no longer keeps a list of their names, and a box no longer keeps a note
saying a pack photograph was taken. Both of those could say yes while the
drawer was empty.

### The 512 MB

Everything shares one budget — records, registers, the audit trail and the
files. A full cluster cannot write an audit event, and a portal that cannot
write its audit trail has to stop rather than carry on quietly. So uploads
are refused at 90%, the screen says what is left before anybody picks a
file, and each kind has a cap of its own.

As of 03-12-2026 that budget is the free Atlas tier. Videos and STL will not
live inside it for long: one case with photographs, a scan and a video is a
substantial share of it. Raising the tier is a number in `STORAGE` and a
change on the Atlas side; nothing in the code moves.

### Retention

`scripts/retention.mjs`, run on a schedule — not a timer inside the web
process, which on a free instance that spins down would run when somebody
happened to be using the portal and not otherwise. It reads the settings the
spine has carried since it was written: archived after 30 days, flagged at
166, and at 180 the bytes are removed.

The state is `expired`, not `deleted`. The record stays — what was uploaded,
by whom and when is part of the case history — and only the file goes.
Nothing in this portal is ever deleted, and a state called deleted on a row
that survives is a lie. A file on `held` is never swept: that is a decision
somebody made, and no arithmetic overrules it.

## Who raises a case

The treating dentist, from 03-12-2026. They open it, add the patient, upload
the records and say when the records are complete; they approve the plan and
close the case at the end. It is one act rather than a whole area, so it sits
in `SOLE_AUTHORITY` beside the seal rather than being expressed by moving
letters around the grid.

The channel partner keeps the account, the roster of dentists and their
patients, the money and the delivery, and reads every case it is billed for.
It does not start treatment.

## What phase 1 leaves out

Decided 03-12-2026. Six modules are built, tested and switched off: price
lists, stock, purchase, invoices, statements and tickets. Five logins are not
issued: Accounts, Inventory, Purchase, Production Operator and Support.

Nothing is deleted. `OUT_OF_PHASE` in the spine is a list, and phase 2 is
that list getting shorter — a module deleted in December is a module rebuilt
in March. Their tests still run: a suite for a held-back module opens the
switch (`portal({ outOfPhase: [] })`) so the code stays exercised rather than
rotting quietly behind a flag.

Three things follow from it:

- A held-back route answers **503 `OUT_OF_PHASE`** with a sentence naming the
  phase. Not 404 and not 501, because a decision must never read as a fault.
- The Production Head covers the Production Operator's moves, so the floor
  still runs.
- `material_available` has nothing to look at without stock, so it **stands
  down** in `runGuards` rather than inside the guard — the guard stays a pure
  function its own tests still exercise in full, and the permission carries a
  note saying which checks stood down, so a check switched off on purpose can
  never be mistaken for a check that ran and found nothing.

## Two rules that keep Admin below Super Admin

1. **Reserved areas.** The access area is never granted to another role, at
   any level, by anybody.
2. **The level rule.** A user may create or change only users whose role
   level is below their own.

Beyond those, three authorities belong to one role each and are not carried
by full access: judging a quality result is the Quality Check's, sealing an
approval is the treating dentist's, and moving a lead between the sales and
Business Development desks is the Sales Program Head's. Super Admin holds
full access to all of those areas and may do none of them.

## Grants

A grant gives one person one module at `view` or `edit`, with a reason, a
granter and a time, written on their user record. Grants are read from the
record on every request and never from the token, so taking one back takes
effect immediately. Five rules in `rules/grants.js` bound them: never the
access area, never above what the granter holds, never above `edit`, never
onto a module whose records the person's scope cannot reach, and always with
a reason.

## The registers

13 append-only registers. Nothing edits or deletes a register row, and
there is no route that could.

| | |
|---|---|
| R01 | Audit events |
| R02 | Approvals |
| R03 | Station scans |
| R04 | Quality results |
| R05 | Material issues |
| R06 | Goods receipts |
| R07 | Hand-overs |
| R08 | Tracking events |
| R09 | Invoice lines |
| R10 | Receipts |
| R11 | Document issues |
| R12 | Release log |
| R13 | Aligner credit |

They are what the portal answers hard questions from. "Which cases used this
lot" and "what went into this case" are both answered from the registers
rather than from the operational records, because a trace built from records
somebody could have edited proves nothing.

## Figures are counted, not kept

Where a number can be worked out from rows that already exist, it is worked
out every time rather than stored:

- **On hand** is the sum of what the lots on the shelf hold. The stock item
  carries no running total, so there is nothing to drift.
- **A statement** is built from R09 and R10 on request and stored nowhere, so
  no closing balance can disagree with the rows behind it.
- **What an invoice owes** is its total less what has been paid.
- **Leads against a territory** are counted from the leads.

The one deliberate copy is a price: the rate on an invoice line is copied
from the price list that was live that day and never looked up again, because
a price change next month must not alter what an invoice already says.

## The modules

| | | Area |
|---|---|---|
| M01 | Sign-in and users | access |
| M02 | Roles and permissions | access |
| M03 | Audit trail | access |
| M04 | Dentists | cases |
| M27 | Patients | cases |
| M05 | Channel partner accounts | partners |
| M06 | Price lists | money |
| M07 | Enquiries and leads | leads |
| M08 | Onboarding and approval | partners |
| M09 | Territories and targets | sales |
| M10 | Cases and records | cases |
| M11 | Treatment plans | cases |
| M12 | Medicolegal approval | approval |
| M13 | Print orders | production |
| M14 | Batches and stations | production |
| M15 | Machines and calibration | production |
| M16 | Quality check | quality |
| M17 | Non-conformance | quality |
| M18 | Stock and material lots | stock |
| M19 | Purchase | stock |
| M20 | Boxes and packing | dispatch |
| M21 | Consignments | dispatch |
| M22 | Invoices and payments | money |
| M23 | Statements | money |
| M24 | Tickets | support |
| M25 | Controlled documents | quality |
| M26 | Aligner credit | money |
| M28 | Offers | sales |
| M29 | Lead sources | sales |
| M30 | Factory floor | production |
| M31 | Discount approvals | sales |

All of them are built. M03 is a list with nothing to press, because the
audit trail is append-only and that is the point of it.

## The rule the factory exists to protect

Nothing is made for a case whose plan has no sealed medicolegal approval. It
is checked at the plan, at the print order and at the batch, because a single
check is a single thing to forget. The approval itself is a register row with
the approver's name, their registration number, and a fingerprint of exactly
what they approved.

## One tray is a record

A case links to a print order and a print order to a batch. Below the batch,
until 05-12-2026, the trail stopped. The aligner itself — the thing the
factory makes, scans at every station, passes or rejects and packs into a box
— existed only as a number range on its parents (`set_from`/`set_to`) and a
free-text `set_id` string on two register rows. Those rows *require* a
`set_id`, and there was nothing to check it against: the sample data invented
`BT-0129-S1` from the batch's own reference, and the register, which is
evidence, kept it.

So `sets`. One row per tray, named the way the floor says it:
`AVM-2026-0884-U07` is upper seven of case AVM-2026-0884. Not a sequence of
its own — the name is derived from the case, the arch and the stage, so it
cannot be handed out twice, it can be read aloud like every other reference
here, and it is what gets marked on the tray, which means the thing in a
technician's hand and the thing on the screen carry the same name.

The rows appear when the print order is raised: the order says "upper 4 to
18" and the fifteen trays come into existence, planned and unmade. From that
moment "how many sets does this order cover" is counted rather than kept, so
`sets_made` — a stored count of rows that did not exist — is gone.

A set's life is `planned → printed → checked → packed`, with `rejected` from
either of the middle two, and a rejected set going back to `printed` when it
is remade. A remake is the same tray number for the same patient, so it is
the same record coming round again rather than a new one, and a second print
order for trays that already exist picks them up instead of duplicating
them. That is what makes "how often do we remake upper seven" a question with
an answer.

A station scan and a quality result now name a set that exists and belongs to
the order the batch is working; a tray from another order is refused. Both
registers also keep `set_ref`, because a register row is read years later by
somebody holding only the paper, and the readable name means something where
a database id does not.

The two smaller faults from the same audit went with it. A print order could
name case A and case B's plan — the plan is now checked against the case. A
batch accepted a `case_id` in the request that overrode the one its order
carried, so it could claim work on a case no order named — the case comes
from the order and from nowhere else.

A set carries no partner and no dentist, deliberately, for the same reason a
print order carries neither: the floor is told which case it is making, not
whose money is behind it.

## The prescription

A sheet, not a sentence. It was one free-text box until 05-12-2026, and a
planner read that box and built a treatment from it. The ways that goes
wrong are quiet: "correct the midline" without saying which way, a crowding
case where nobody wrote down which teeth must not be touched, an implant the
planner learns about when the dentist rejects the plan.

The clinical vocabulary lives in the spine — `OCCLUSAL_CLASSES`,
`IPR_INTENTS` and the rest — so the dentist's form, the planner's queue and
any later report read one list.

**The guard asks for four things, not for all of it.** Most of the sheet has
a safe default: a midline the dentist did not mention is one they want left
alone. Insisting on every field turns the form into something people click
through, which is worse than a short form answered honestly. What has no
safe default is the chief concern, the canine and molar relationship on both
sides, IPR, and attachments. The last two because assuming them does harm
that cannot be undone — enamel does not go back, and a patient told there
would be no attachments who finds there are is a complaint the record cannot
answer. The refusals say that, rather than "required field".

The notes box is still there, and still answers for the chief concern if the
dentist wrote it in prose. Refusing that would teach people to type a word
into the field to get past it.

## The tooth chart

Added 08-12-2026. A drawing of both arches, teeth numbered the FDI way (ISO
3950) and laid out as a clinician sees the patient: the patient's upper right
on the left of the chart. One component, `ToothChart` in `common.jsx`, doing
four jobs on the planning screens:

| what | tapped on | written to |
|---|---|---|
| the IPR chart | the gaps between teeth | `plans.ipr_chart` |
| the attachment map | the teeth | `plans.attachments` |
| a note when a plan goes back | the teeth | `plans.tooth_notes` |
| the teeth a planner's question is about | the teeth | `clinical_queries.teeth` |

Gaurav asked for it on the IPR point specifically: there has to be an
interface "so that through that interface actually it can show which are the
teeth actually that planner is really speaking about". A tooth number inside
a sentence — "0.3mm between 31 and 32" — is decoded before it can be
disagreed with, and decoded wrong it takes enamel off the wrong tooth.

`FDI_UPPER`, `FDI_LOWER` and `FDI_CONTACTS` are in the spine, written in
drawing order rather than numeric order, and `contactKey` gives each gap the
one name it has. There are 30 contacts — fifteen in each arch, the midline
among them — and nothing between the arches.

Before this, `ipr_chart` was a `Mixed` field filled from a JSON textarea,
rendered by a component that tried three field names in turn and printed raw
JSON when none matched. Every writer invented a shape and every reader
guessed. A plan from that era still renders as its own JSON rather than being
drawn from a shape nobody agreed, because a drawing built on a guess is
confidently wrong on the screen where somebody signs.

The server validates what the chart can draw: the gap has to be a real
contact named the one way, and the reduction is capped at 1mm per contact,
which is the upper end of safe IPR anywhere in the literature. More than that
is an extraction — the dentist's call, and a different field.

## Before the seal goes on

Four ticks, `APPROVAL_CHECKS`, written into the R02 register row rather than
onto the plan: the row is the evidence and a plan can be superseded.

Only the ones that apply to this plan are demanded. `film_watched` always;
`ipr_reviewed` only where the plan takes enamel; `attachments_reviewed` only
where it bonds attachments. `patient_shown` is recorded either way and gates
nothing, because whether the patient has seen the plan is a fact that can be
false, and a gate on it is a gate passed by ticking something untrue.

A checklist long enough to be tedious is one that gets ticked without being
read, which is worse than none: it turns "I did not check that" into a signed
statement that they did.

## Sending a plan back

`tooth_notes` is append-only and every note carries its round. A plan can go
back more than once, and the second send-back is usually about whether the
first was acted on — so overwriting the last round would obscure what was
previously recorded (21 CFR 11.10(e)) and take away the one thing the planner
needs to read. `plans.sent_back` counts the rounds.

Two versions of a case can be put side by side on the planner's panel. The
difference is computed from the two rows, never stored — a second copy of
what changed is a second copy that can drift from the plans themselves.

## The two gates before a tray is made

Decided 05-12-2026. There are two permissions, and they answer different
questions:

| | who | what it says |
|---|---|---|
| the seal | the treating dentist | this treatment is right for this patient |
| the release | the channel partner | these sets are paid for, make them |

Neither stands in for the other. A dentist cannot commit somebody else's
money; a channel partner has no business approving a treatment plan. Before
this, a case went to production on the seal alone, and the factory could make
forty sets nobody had agreed to buy.

`approved → in_production` therefore needs two guards, `plan_approved` and
`partner_released`.

## The case board

```
created → records_complete → in_planning → approved
        → released → in_production → dispatched → delivered
        → in_treatment → closed
```

Two of these arrived on 05-12-2026, from Namrata Dholabhai's walkthrough of
her own menu the day before.

`released` is the channel partner's go-ahead, made visible. The fact
underneath is still the rows in R13; the state is entered on the first
release and `partner_released` reads the rows on the way in and on the way
to production, so the label catches up to the ledger and can never get ahead
of it. Nobody can put a case into `released` by saying so — there is a test
for that, because it is the whole reason the release stayed a row.

`delivered` and `in_treatment` were one state. That meant a box sitting in a
clinic's reception for a week looked exactly like a patient wearing the
trays, and the two are chased by different people.

The plan lifecycle lost `second_review` the same day: nobody gives one. The
planning team produces the plan and no one else looks
before the treating dentist does. A state nothing ever enters is a state
people learn to click past.

## Modules a role has no use for

`NOT_IN_MENU` in the spine. The grid is one letter per area and a module belongs
to an area, so a role that reads production reads every production module.
Usually right; now and then it offers somebody a screen they will never
open, and a menu with dead entries stops being read.

It only ever subtracts, and it is applied in two places that must agree:
`levelFor` leaves the module out of the menu, and `needsModule` refuses its
routes with a 404. A screen hidden from the menu whose routes still answer
is the same fault as a screen offered that would be refused, wearing the
other coat.

Keep it short, and write why beside each entry. A long list here means the
areas are drawn wrong, and the fix is the grid.

## Aligner credit

A partner does not buy cases, it buys aligners. It pays for a block at a rate
it negotiated — the rate differs per deal and nothing in the code assumes one
— and draws sets against it. When the block is gone, nothing more is made.

One aligner is one tray for one arch. A set is two trays where both arches
are treated and one where only one is, so the arithmetic follows the arch and
not the word "set": a single-arch case billed as if it were two would charge
the partner double, every case, quietly. `rules/credit.js`.

**The balance is never stored.** It is the sum of the rows in R13, counted
when somebody asks. A stored balance is a second copy of a figure that
already exists, and a second copy drifts — a debit written where the balance
update failed, a correction applied twice, a restore from a backup taken
between the two writes. The rows are the evidence; the balance is a reading
of them. Every screen and every refusal shows both.

Rows are never edited and never deleted: R13 is append-only at the model and
the database user holds no update rights on the register database. A mistake
is corrected by another row with a reason.

**Releasing is not a state.** A partner releases twenty sets of a forty-set
plan and the rest two months later, and a state can only be entered once. So
`POST /api/cases/:ref/release` writes one `consumed` row naming the arch and
the sets, and that row *is* both the release and the debit. A flag on the
case plus a debit in the ledger would be two facts, and the day they
disagreed the factory would be making trays nobody had paid for. The
`partner_released` guard reads the rows.

Four things are checked, in the order a person would check them: does the
range make sense, does the plan have those sets, have they gone already, and
is there enough in the block. The first useful answer wins — telling somebody
to buy more aligners for a set that was never planned sends them off to spend
money on nothing.

Not to be confused with `credit_limit_paise`, which is how much unpaid
invoice the business will carry. Decided 05-12-2026: none, for any
distributor, however large. Aligner credit is the opposite arrangement —
money in first, goods drawn down after.

Aligners are sold by Accounts or Admin (`POST /api/aligner-credit`, Full on
money). A partner reads its own block and cannot add to it, which is the
point. A `consumed` row cannot be keyed in by hand at all: a debit with no
case behind it is a figure nobody can explain to the partner who paid for it.

## Empanelment in stages

Onboarding is not one form. `packages/core/src/rules/onboarding.js` holds the
stages — preliminary, terms, papers, signing, review, live — and `stageOf`
works out which one an account has reached by reading the account. There is
no stage field: nothing to set, nothing to drift, and a correction moves the
stage by itself. `outstanding` says what is still missing, in words, so the
screen can show why the next step is not available instead of leaving
somebody to guess.

Editing used to be refused outright the moment an account left
`in_onboarding` — "its terms change through Accounts, not here" — which was
true of the terms and of nothing else. A legal name could not be corrected, a
GSTIN arriving after registration could not be recorded, a redrawn territory
could not be applied, for the life of the account.

Now each field has an owner. The desk that won the account keeps its details
right: name, city, GSTIN. The Sales Program Head decides what the account
*is*: how it trades with us, territory, brand profile, default supply type.

How an account trades is a **list**, not a kind. One firm can be our
distributor, selling AVMSmiles-branded aligners, and at the same time an OEM
selling the same aligners under its own name; at most one of each, and an OEM
engagement carries exactly one box way — plain, printed or custom. Which way a
case is made and boxed is decided by the **chair** it came from, not by
whoever raised it and not by a field on the case, so a chair under an account
that trades both ways says which way it is supplied and a chair under an
account that trades one way inherits it. There is one aligner balance for the
account whichever way the case is: an aligner is an aligner, and what differs
is the name on the box.
Accounts keeps the terms, through `/terms`, which has required a reason and
written before and after since it was built — that route is the pattern the
rest follows. A change to a live account says why, and the trail names who
made it, so a correction by a head is never read later as the work of the
person below them.

Two things only are permanent: the reference, because it is the name people
say aloud, and the credit trail — `sourced_by`, `sourced_desk`,
`credit_desks` — because credit that moves when somebody changes desks is
credit nobody can be paid on. Sending a money field or a credit field through
the onboarding door is refused in words that name the right door, rather than
being dropped by the validator and answered 200.

## Signing a paper (Leegality)

Live in phase 1, because onboarding (M05/M08) is. `packages/api/src/leegality.js`
is the seam, the same four-methods-two-implementations shape as the rest.

It exists for the two papers an account cannot go live without. `agreement`
and `nda` were strings on the partner record, and `documents_complete`
passed the moment somebody typed into them — the word "yes" in each took an
account live with nothing signed. Then those fields held the id of a signed
PDF, which was better but still a copy: one fact in two places, with the
guard reading the copy.

Since 05-12-2026 the fields are gone. A paper is an `esigns` row with
`state: 'signed'` and a `file_id` behind it, and `documents_complete` counts
those rows. Same rule as a case's records and a box's pack photograph: where
a fact can be counted from the rows that exist, count it.

- `POST /api/partners/:ref/esign` — send a draft out. The draft is a
  `partner_doc` PDF already uploaded against that partner, named by file id
  and checked to be theirs. One paper may be out at a time: two live
  documents means two signed copies arriving and nothing to say which the
  account went live on.
- `POST /api/partners/esign/webhook` — no session, because the caller is
  Leegality. Verified by `mac` in the body: a hex HMAC-SHA1 of the document
  id keyed with the account's Private Salt. A field and not a header, which
  is their design.
- `POST /api/partners/:ref/esign/check` — ask rather than wait. A webhook
  that never arrives would otherwise leave an account stuck in onboarding
  with no way forward from inside the portal. Same collection path.

Four things come from Leegality's documentation and are not choices of ours.
Creating a request is `v3.0` and fetching the signed file is `v3.3`, both on
`X-Auth-Token` — the `v4` download endpoint wants a bearer token, which is a
second credential to keep, so this stays on one key. The signed file is
never handed over directly: `fetchDocument` returns a CDN link that expires
in **fifteen seconds**, so it is followed at once, server-side. Their API
takes the document base64 inside a JSON body, which makes this the one place
in the portal a whole file sits in memory — hence a cap well under their
15 MB, since base64 adds a third again. And the Basic plan has **one
workflow**, so `profileId` is shared by both papers.

Keys live in the environment (`LEEGALITY_TOKEN`, `LEEGALITY_SALT`,
`LEEGALITY_PROFILE_ID`, `LEEGALITY_SANDBOX`) — see `.env.example`. Sandbox
until somebody means to sign for real.

## Taking money (Razorpay)

Built, and switched off with the rest of M22. `packages/api/src/razorpay.js`
is the seam — the same shape as `files.js` and `store.js`: four methods, two
implementations, one talking to Razorpay and one answering from memory so
the whole money path is exercised by the test suite without a network, an
account or a key. A second gateway later is a third implementation, not a
rewrite of the routes that take money.

Two routes:

- `POST /api/invoices/:ref/pay-link` — Accounts raises a page the partner
  can pay on. The amount is read off the invoice here, so there is no step
  at which a number the payer controls becomes the number we bill. The
  invoice reference goes with it as Razorpay's `reference_id`, which
  Razorpay requires to be unique, so a second link for the same invoice is
  refused by Razorpay rather than by a check of ours.
- `POST /api/payments/razorpay/webhook` — the only route in the portal with
  no session behind it, because the caller is a machine with no login. What
  stands in for one is an HMAC over the exact bytes received, keyed with a
  secret only Razorpay and this portal hold, compared in constant time. The
  raw body is kept for that one path in `app.js`, because a body that has
  been parsed and re-serialised is a different sequence of bytes.

What the webhook believes: the payment id, and nothing else. The amount, the
status and the invoice all come from asking Razorpay about that id. A
payment that is not `captured` is not money. A payment whose amount is not
what the invoice is owed is recorded but not matched, because an invoice
quietly called settled for the wrong amount is a statement nobody can
reconcile later. A payment quoting an invoice that is not ours is not placed
on anybody — a receipt belongs to a partner, and inventing one would put a
stranger's money on somebody's statement; it goes in the audit trail instead.

Arriving twice is normal — Razorpay retries until it gets a 2xx. The receipt
register is append-only, so a second receipt for one payment could never be
taken back, which makes the check for one already written the most important
line in the route.

Both routes and the manual "Accounts keyed in a bank transfer" path go
through one `receiveMoney` function, because two copies of how money is
applied is two sets of arithmetic to disagree.

Nothing about a card is ever ours: the payer types it on Razorpay's page.
There is no field in this portal that could hold a card number.

Keys live in the environment (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`,
`RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_MODE`) and nowhere else — see
`.env.example`. With them unset there is no gateway and both routes answer
503 saying so. `RAZORPAY_MODE` must say `live` out loud before a key
beginning `rzp_live_` is accepted.

## Settings, and what is still undecided

`SETTINGS` in the spine holds what has been decided: money in paise, dates
shown as DD-MM-YYYY, the region is India, scans kept 180 days, a ticket
reopens within 7 days, an approval needs the password re-entered, and —
decided 05-12-2026 — the channel partner bears Leegality's per-document
charge at empanelment. That last one is a setting rather than a line in the
signing flow because who bears a cost is a commercial decision, and the day
it changes should be a settings change and not a rewrite.

`UNDECIDED` names 1 number nobody has set: what Leegality actually charges
per document. Seven left the list on 07-12-2026 — the discount limit at 7%,
the credit limit at 0, and payment terms, the quality sample rate, the
overdue grace period, the courier claim window and the lot expiry warning
from standard practice, on Gaurav's word: "use all standard practice and go
ahead, I will alter them later." A decided number leaving this list is the
point of the list.

The signing fee was deliberately left out of that, and the line is worth
keeping. The five set from practice are our own operating choices — how long
we wait before chasing, how early we warn the floor — and getting one wrong
costs a conversation. The signing fee is a charge passed straight on to the
partner, who bears it; standard practice has nothing to say about a vendor's
price list, and a number invented here is money taken from somebody on a
guess. Where an undecided setting is needed the portal says so rather than
inventing a value — see the courier claim route for the pattern.

## The front end

React, one screen file per area under `apps/web/src/screens/`, routed by the
`BUILT` map in `App.jsx`. The front end never imports `@avm/core`: it reads
`me.menu[].level` (0–3) and decides what to offer from that.

Two habits run through every screen:

- **A control that would be refused is disabled, with the reason beside it**,
  rather than waiting to be pressed. Where the screen cannot know the answer
  — a rule the server assembles from several records — the server's own
  sentence is shown when it refuses.
- **No database id is ever shown to a person.** A case is its reference, a
  machine is its name, a lot is its lot number. Where a role may not read
  those records, the line is left out rather than filled with an id from a
  book they cannot open.

Ten languages, as rows of ten in `src/i18n/`. A test fails on a key missing
from any language, and another fails on a table heading with no key at all.

## Running it

```
npm test                                  # the unit tests
PORT=4100 node scripts/dev-no-db.mjs      # the portal, in-memory, no database
node scripts/demo-data.mjs --check        # validate the sample rows
PORTAL=... SUPER_EMAIL=... SUPER_PASSWORD=... node scripts/e2e.mjs
```

Deployment is Render, from `render.yaml`. Auto-deploy does not fire, so a
release needs Manual Deploy → Deploy latest commit in the dashboard.

## Adding a module

1. Add it to `MODULES` in `packages/core/src/constants.js`, with its area,
   and to `MODULE_COLLECTION` so scope and grants can reach its records.
2. Give it a lifecycle in `LIFECYCLES` if its records have states.
3. Add its model to `packages/schema/src/records.js`.
4. Write its routes in `packages/api/src/routes/`, using `needsModule`,
   `authorize`, `withScope` and `validate` — and `authorizeMove` for a state
   route.
5. Write its screen in `apps/web/src/screens/` and add it to `BUILT`.
6. Add its strings to `apps/web/src/i18n/ui.js`, ten to a row.
7. Add checks to `scripts/e2e.mjs`, including an "another user cannot see
   this" check for each new record type.
