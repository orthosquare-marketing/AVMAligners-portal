# AVMAligners portal — scope: whose turn it is, and who gets told

Scoped 06-12-2026, on Gaurav's instruction to sit in every user's seat,
understand what each of them is waiting for, and get the messages and
notifications — in the portal, by email, and on WhatsApp through Wati —
right.

What follows is what the portal does today, measured rather than assumed;
the one idea that fixes it; and what it needs from Gaurav before the
WhatsApp half can run.

---

## 1. What the portal tells anybody today

**Nothing.** There is no notification of any kind: no bell, no email, no
WhatsApp. A portal that holds nineteen lifecycles and **209 state moves**,
every one of them recorded with who made it and when, and not one of those
moves reaches the person waiting on the other side of it.

Today a treating dentist learns their patient's plan is ready to approve by
signing in and looking. If they do not sign in, the case stops. Nobody is
told it stopped.

### The dashboard's "waiting on you" is built from the wrong thing

Each role's screen carries a "waiting on you" list. It is derived from
**which areas the role may read**, not from what the role actually owes.
Signed in as all twenty-two logins against the sample data, this is what
each is told is waiting on them:

| Told to approve 5 dentists | May actually approve a dentist |
|---|---|
| Admin · Planning Lead · Management · Sales Program Head · Super Admin | **Admin alone** |

| Told to make 1 partner live | May actually make a partner live |
|---|---|
| Admin · Accounts · Support · Sales Head · Management · Sales Program Head · Super Admin | **Admin alone** |

And the four people whose whole job is a queue are told they have nothing
to do:

| Role | Shown as waiting | What is actually waiting |
|---|---|---|
| **Treating dentist** | nothing | plans to approve, records to complete, the declaration on a new case |
| **Planner** | nothing | the planning queue, and plans the dentist sent back |
| **Channel partner** | nothing | plans approved and not yet ordered, dentists to invite, papers to renew |
| **Production Head** | nothing | orders released and not scheduled, a batch held, calibration overdue |

So the list tells six people to do a seventh person's job, and tells the
people with a job that they have none. It is not a small bug in a list: the
list is derived from permissions, and an obligation is not a permission.

### And the two outside users are shown our language, not theirs

Signed in as **Dr. A. Rao** (`dentist`), the menu reads: Home · Dentists ·
Patients · Cases and records · Treatment plans · **Medicolegal approval**.

- A dentist does not need a list of dentists. That is themselves.
- The one thing only they can do — seal a treatment plan — is sixth.
- The home screen counts "Active dentists: 1" and "Cases raised: 5". A
  dentist thinks about the person in the chair, not about cases raised.
- "Released for production" is a factory word on a clinician's screen.

Signed in as **Coastal Dental Supplies** (`partner`), the menu runs to
fourteen items, including **Channel partner accounts** (a directory of one —
themselves), **Onboarding and approval**, and **Medicolegal approval**,
which is the clinical seal the partner has no say in. Read access is
correct; offering them the screen invites them to try. The home screen
counts "Live channel partners: 1", which is again themselves.

---

## 2. The one idea: whose turn it is

Every one of those faults is the same missing concept. The portal knows
every record's state, and the lifecycle knows which roles may move it from
there, but nothing in the portal says **whose move it is now**.

So: one rule, `turnOf(entity, row)`, which answers that from what already
exists — the record's state, the lifecycle's `by` list, and the
relationships on the record (the case's dentist, the case's partner, the
plan's planner). It returns who is holding the record, what they are
expected to do, since when, and how late that is.

It is used three times and is not copied anywhere:

1. **The dashboard's "waiting on you"** becomes the turns held by *you* —
   obligations, not permissions. Six people stop being told to approve
   dentists. The dentist, the planner, the partner and the production head
   start seeing their queue.
2. **A notification is raised at the moment a turn passes to somebody.** Not
   on every state move — on the ones that hand work over. The person who
   made the move does not need telling; they pressed the button.
3. **A reminder is raised when a turn has been held too long**, which is the
   only thing that catches a case nobody has abandoned on purpose.

One rule, three uses, nothing kept in a second place that can drift.

---

## 3. What each user is waiting for, in their own words

Written from the seat, not from the schema. "Told" is the moment a turn
passes to them.

### Treating dentist — the only user with a patient in front of them
They are in a clinic, not in the portal. Everything that matters to them is
something they can act on between patients.

| Told when | Urgency | What it has to say |
|---|---|---|
| A plan is ready to approve | **action** | the case reference, the patient code, and that it is waiting on them |
| A planner has a query on the records | **action** | what is missing |
| Their aligners have been dispatched | **news** | the waybill, so the patient can be booked in |
| The parcel has arrived at their clinic | **news** | it is here — this is the one they book a chair around |
| Delivery failed or came back | **urgent** | so the appointment is moved rather than missed |
| A case has sat in draft with records incomplete for 7 days | **action** | nothing is happening and only they can move it |

### Channel partner — owns the account, the roster and the money
No clinical say. Everything they are told is commercial or logistical.

| Told when | Urgency | What it has to say |
|---|---|---|
| A dentist of theirs has had a plan approved | **action** | it can be ordered now; nothing is made until they do |
| Their dentist request was approved, or declined | **action** | with the reason if declined |
| A consignment is in transit, delivered, or failed | **news** / **urgent** | with the waybill |
| An invoice is raised, or has gone overdue | **action** | amount and due date |
| A dentist of theirs has not signed in since being invited | **news** | the invitation is sitting unused |
| Their papers or agreement are near expiry | **action** | which paper, and by when |

### Planner and Planning Lead
| Told when | Urgency | What it has to say |
|---|---|---|
| A case's records are complete | **action** | it has entered the queue |
| A dentist sent a plan back | **action** | the reason, which is the whole point |
| A plan has waited with them beyond the turnaround | **urgent** | how long |
| For the lead only: a planner's queue is beyond their share | **news** | who, and how many |

### Sales Program Head (Namrata — three roles on one person today)
| Told when | Urgency |
|---|---|
| A lead arrives unassigned | **action** |
| A partner she proposed is made live, or put on hold with a reason | **action** |
| A dentist she escalated is still not approved | **urgent** |
| A case from one of her partners has gone late | **urgent** |
| A partner has raised nothing in thirty days | **news** |

### Business Development member / Sales member
A follow-up due today; a follow-up overdue; a lead handed to them by name
and not yet accepted; their own lead made live as a partner. The first two
are a morning digest, not an interruption.

### Admin
Partners to make live; dentists to approve; escalations, with how long they
have waited; logins invited and never used; locked accounts and reset
requests; **the database or file store past 90% full**, which is urgent
because uploads start being refused and an audit event that cannot be
written stops the portal; integration health.

### Production Head / Factory Head
An order released and not yet scheduled; a batch held by quality; a set
rejected, because a remake moves a promised date; **a machine's calibration
overdue**, which is regulatory and not a convenience; a non-conformance past
its due date.

### Quality
A batch through its stations and waiting to be judged; a non-conformance
assigned to them; a controlled document due for review.

### Dispatch / Logistics
A box ready to pack; a consignment with no waybill; a courier exception.

### Accounts (phase 1, per the 05-12 decision)
An invoice to raise against a delivered case; a payment arrived and
unmatched; an invoice gone overdue.

### Management
Revenue against target; whether the Program Head is on track, one line
each; escalations stuck with Admin; late deliveries; open complaints. All
digest, never an interruption — Management is told weekly, not hourly.

### Marketing
Each integration's health and when it last brought a lead; a WhatsApp
re-engagement campaign's result. Nothing about an individual lead.

---

## 4. The three channels, and which message uses which

Settled on the call of 03-12-2026 (§13) and held to here:

| Urgency | Bell | Email | WhatsApp |
|---|---|---|---|
| **urgent** — somebody is stuck, or something is breaking | ✓ | ✓ | ✓ |
| **action** — it is your move | ✓ | ✓ | — |
| **news** — worth knowing, needs nothing | ✓ | — | — |

Plus **one digest each morning** by email, carrying every turn still held
and every notice from the day before. The digest is what makes it safe for
`news` to be bell-only: nothing is lost, it just does not interrupt.

A person's own action never notifies them. The mover knows.

---

## 5. WhatsApp, through Wati — what it needs and what it must not do

Wati is the group's WhatsApp provider and already carries the daily WATI
performance report, so the account exists. Three things about WhatsApp
Business decide the design, and two of them need Gaurav.

**A template must be approved before it can be sent.** Outside a 24-hour
window from the recipient's last message, only an approved template goes
out, with variables in fixed positions. So every urgent notice is one
registered template, and the portal fills the variables. This is the item
on the 03-12 list that is still outstanding: **Wati approved templates**.

**Consent is per person and is not recorded for dentists or staff today.** A
lead's consent is captured with its date, time and method, as the DPDP Act
asks. A *dentist* has no WhatsApp consent field at all, and a dentist is the
person most of these messages are for. That field has to exist, and a
dentist with no consent gets the bell and the email and no WhatsApp. "Stop"
opts them out permanently.

**No patient name ever leaves the portal.** A message says
`AVM-2026-0884` and the patient code, never "Mrs Sharma". Inside the portal
the dentist may read the name; a WhatsApp message is outside it and no scope
check follows it there. The rule is enforced where the sentence is built,
and tested, because this is the one mistake that cannot be withdrawn.

**White label is the hard one, and it is a commercial decision, not a
technical one.** A WhatsApp template is registered against a sender, and the
sender has a verified display name. A dentist of a white-label partner who
receives a message from "AVMSmiles" saying "AVMAligners" has just been told
exactly what the white label exists to hide. Three ways out:

1. The white-label partner's dentists get **no WhatsApp from us** — bell and
   email only, from a neutral address. Costs nothing, loses the channel for
   those dentists.
2. **Neutral wording** from our sender: no brand in the message at all —
   "A treatment plan is ready for your approval. Case AVM-2026-0884." The
   sender's display name still shows, which may be enough to give it away.
3. The partner brings **their own WABA sender**, and we send through it.
   Correct, and the most work: one Wati channel per white-label partner.

**Option 1 until a white-label partner asks for more** is the honest default
and is what will be built. Gaurav's call.

---

## 6. What has been built, and what is left

Built on 06-12-2026, each merging on its own:

1. **`turnOf`** — `packages/core/src/rules/turns.js`, with its table of
   turns per lifecycle state, who holds them, and how long is too long. A
   structural guard refuses a turn whose holder cannot make any move out of
   that state; turns discharged outside the portal, such as paying an
   invoice, are marked `offPortal` and say why.
2. **The dashboard's "waiting on you", rebuilt on turns.** Six roles stopped
   being told to do Admin's job; the dentist, the planner, the partner and
   the production head started seeing their queues, with how long each has
   waited and how many are late.
3. **The bell** — `routes/notices.js` and `apps/web/src/bell.jsx`. Scope
   answers `notices` above the role switch, so full access to the portal is
   not access to an inbox.
4. **The notice spine** — thirty handovers in `rules/notices.js`, hooked on
   `req.audit` so all 209 moves are covered at once. `NOTICE_VARS` is the
   allowlist and no patient's name can reach a notice.
5. **The morning digest** — `scripts/digest.mjs`, built from
   `packages/api/src/digest.js` so it is tested rather than only runnable
   against Atlas.
6. **The chase** — at twice a turn's allowance it is said again to the
   holder, at three times to the role above. Once per record per day.

Left:

7. **Email**, behind the same four-method seam as the file store. The
   interface is written and reports itself unconfigured; it needs a sender.
8. **WhatsApp through Wati** — needs the approved templates and the
   white-label decision in §5.
9. **The dentist's and partner's own screens** — the patient list as the
   dentist's home, the clinical note, status as a sentence. The case
   timeline with its per-line actions is already built, which covers most of
   what §4 of the treating-dentist scope asked for.

### Two changes tried and taken back out

`NOT_IN_MENU` does not mean "leave it off the menu": `needsModule` reads it
and answers **404 on the route as well**, deliberately, so a screen that is
not yours cannot be confirmed to exist. So it is the wrong tool for a screen
somebody should not be *offered* but whose records they may still read.

Taking M12 off the channel partner's menu turned an honest 403 on the seal
into a 404 on a plan they had just read at 200 — and the screen already
tells them only the treating dentist approves. Taking M04 off the dentist's
broke a dentist admitting a patient, because the route reads their own
record to attribute the patient to the right chair.

---

## 8. What the local checks could not see

Worth recording, because four defects on the day this was built passed every
check and three of them would have reached production.

**Every local check runs on the in-memory store.** `npm test`, the dev
portal and `npm run walk` all use `memoryStore`, which creates a collection
the moment anything asks for one. `mongoStore` throws `No model for X`. So:

- a mongoose model added to `records.js` and not to `ALL_RECORDS` stops the
  real server dead on `createIndexes()`
- a route reading a collection absent from the server's `MODELS` map throws
  a 500 on every request, for as long as it exists — which is how
  `brand_kits` and `sets` were found, both broken since the day they were
  written

**A bundler resolves imports, not identifiers.** `npm run build` passes a
component using a name it never declared. `npm run lint` — one rule,
`no-undef` — now catches it, and caught seven.

**Nothing resolved a named import.** `node --check` and lint both pass
`import { LANGUAGES } from '@avm/core'` where it does not live, and a script
is the dangerous case because nothing imports it: it fails once, on a
schedule, at six in the morning.

Each of these now has a test, and each test was proved to fire on the real
defect before being trusted. The pattern is the same every time: **a check
that cannot fail is worse than no check**, because it reports success.

---

## 7. What needs Gaurav

| What | Why it cannot be done from here |
|---|---|
| **Wati approved templates** | WhatsApp refuses an unapproved template; the wording has to be registered and passed |
| **Which Wati channel the portal sends from** | and whether white-label dentists are on it at all (§5) |
| **An SMTP sender, or a transactional email account** | the portal has no way to send an email today |
| **The white-label decision in §5** | it decides whether a per-partner WABA channel is ever needed |
| **Dentist WhatsApp consent wording** | it goes in the dentist terms, which is with the lawyer already |
