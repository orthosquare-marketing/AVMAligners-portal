# AVMAligners portal — fifty demo cases, seat by seat

Asked for by Gaurav Kudalkar on the call of 07-12-2026: fifty complex cases,
each seen from one person's chair, to be run on the demo portal first and then
walked live, so that nothing is discovered in front of a real partner. He left
the design to me, including whether to add masters or roles, and asked that
international practice be taken where it suits an aligner ERP.

Every case says four things, because a case that only says what should happen
is half a test:

- **The seat** — whose login it is run from.
- **The situation** — what has happened before the person sits down.
- **The move** — what they try to do.
- **What must happen**, and **what must be refused**, with the reason the
  portal must give. A refusal with no reason beside it is a bug in this
  portal, not a pass.

Codes are the portal's own: `OTHER_DESK`, `WITHIN_LIMIT`, `OUT_OF_PHASE`,
`SOLE_AUTHORITY`, `GUARD`. Out-of-scope records answer **404**, never 403 — a
person must not learn a record exists by being told they may not see it.

---

## 0 · Decisions I took, so the cases have something to stand on

Several cases need a master that does not exist yet. Rather than write cases
that cannot run, these are added. Each is small and each is a record rather
than a flag, because a flag cannot be versioned and cannot be audited.

**New masters**

1. **`brand_kits`** — versioned, one per partner, as already scoped for white
   label. Logo, Pantone and CMYK colours, printed brand name, box text lines,
   the partner's own support contact, the artwork on our dieline, and a state
   that ends at `approved`. A box carries the *version* it was printed from.
2. **`remake_reasons`** — a short master with a fault side (`lab`, `dentist`,
   `patient`, `transit`) and whether it draws the partner's credit. Without
   it, every remake is argued over twice: once about the cause and once about
   the money. International labs publish exactly this table.
3. **`cancellation_terms`** in the spine's `SETTINGS` — what is billable once
   a case is released, by stage. The international norm is that produced
   stages are billable and unproduced ones are not; writing it as a setting
   means the answer is the same for every partner and visible on the screen.
4. **`hostname_brands`** — the hostname a request arrives on selects the
   brand, before anyone is logged in. This is what makes a white-label
   sign-in page possible at all, and is needed whichever way the domain
   decision goes.
5. **`countries`** with a currency and a data-residency note, for overseas
   OEM accounts. Patient data stays in an Indian region under the DPDP Act
   whoever the partner is; an overseas partner's *commercial* records can be
   billed in their currency. Money stays in the smallest unit — paise for
   rupees, cents for dollars — never a float.
6. **`consents`** — who consented, for which patient, when, and under what
   capacity (guardian or self). A consent that lives as a tick on the case
   cannot survive a patient turning eighteen.

**Who controls which master.** Gaurav asked this twice, and then settled it:
Admin and Super Admin have **complete control over every master**. That is now
true in the code, and it is held by a test written against the list of masters
rather than a copy of it, so a master added next month is theirs without
anybody remembering.

Giving it to them took a change worth recording. The masters had no book of
their own — the price list lived in money, the packaging in stock, the remake
reasons in quality — so the only way to hand Admin all of them was to give
Admin Full on every area, and that same row would then have been able to write
a patient's clinical record and seal a treatment plan. The seal is the
treating dentist's in law and is not ours to lend to an administrator. So the
masters became a thirteenth area, appended rather than inserted, and Admin
holds that one Full while `cases` and `approval` stay as they were. A test
asserts both halves: Admin reaches every master, and Admin cannot approve.

Beneath that, each list still has the person who answers for it:

| Master | Day-to-day owner | Notes |
|---|---|---|
| Products, price lists, tax rates and HSN | **Accounts** | price lists approved by Management |
| Credit limits | **Accounts** | anything unusual approved by Management |
| Countries and currencies | **Accounts** | the residency column is fixed — patient records stay in India whoever the partner is |
| Cancellation terms, branding charges, the discount limit | **Accounts** keeps them; **Management** approves | money, so Management has the say |
| Offers, lead sources | **Marketing** | |
| Territories, business types, lost-lead reasons | **Namrata** | |
| Treatment packages, prescription vocabulary, plan rejection reasons | **Planning lead** | |
| Packaging and box levels, materials, machines | **Manthan**, with Inventory on materials | what the factory can actually make |
| Remake reasons, quality reject reasons | **Quality** | Management decides which causes draw the partner's credit |
| Couriers and the pin codes they serve | **Dispatch and logistics** | |
| Document types, holidays and working days, file kinds and caps, hostname-to-brand | **Admin alone** | each decides who sees what |
| Roles, the access grid, every login | **Admin alone** | and never granted to another role, at any level |
| Modules, phases, lifecycles, references | **nobody in the portal** | the skeleton: code, reviewed |

Two rules run through the table. A master that decides **money** gives
Management the say even where somebody else keeps the list — and that say is
an approval in the lifecycle, never a write letter, because Management reads
everything in this portal and presses nothing. A master that decides **who can
see what** is Admin's alone, which is why the hostname map is not Marketing's
even though it is about branding.

Writing the test found the first fault immediately: Namrata owned three lists
she could not open, because her row read the masters area and did not write
it. An owner who cannot reach their own screen is a list with nobody keeping
it, and it fails silently — the screen is simply absent from the menu.

**New roles — none.** I looked for one and did not need it. The gap the cases
exposed was remakes and complaints, which in Phase 1 sit with the production
head and quality; Support is out of phase on purpose. Adding a seat now would
mean a twelve-character row nobody signs into, and a login nobody holds is
worse than none. If remakes become somebody's full day, that is the moment.

---

## 1 · Namrata — Sales Program Head (5)

**N1 · The 400-aligner discount, inside her limit.**
A channel partner asks 5% under list on 400 aligners. She opens Discount
approvals and asks for it.
*Refused* with `WITHIN_LIMIT` and the sentence naming her own 7%: take it on
the sale rather than asking for it. No record is created — a record saying
Management approved what she could give alone makes the trail lie.

**N2 · The same discount, past her limit.**
Now 12% off. She raises it with the reason.
*Happens:* created at `asked`; the list rate taken from the price list, not
typed by her; Management's home shows *answer the discount asked for* within
two days. She cannot approve her own.

**N3 · Moving a lead between desks.**
A lead sourced by Business Development sits at `qualified`; the distributor
wants a visit.
*Happens:* only she moves it to sales; whoever sourced it keeps seeing it; the
sales desk must accept it before working it.
*Refused:* a sales member pulling it, or a Business Development head pushing
it — `OTHER_DESK` 409.

**N4 · Handing a lead to a named member.**
*Happens:* that member works it. *Refused:* that member passing it sideways —
only the head of a desk hands out its leads.

**N5 · A case she does not own.**
*Happens:* she sees the commercial side — account, rates, credit.
*Refused:* the clinical records. She holds commercial redaction, not clinical,
and a field she may not read is left out of the line, not shown blank.

---

## 2 · The channel partner — one brand, no white label (5)

**P1 · Raising a case themselves.**
*Refused:* `SOLE_AUTHORITY` — raising a case is the treating dentist's. The
partner keeps the account, the roster and the money. The control is disabled
with that reason beside it, not left to be pressed.

**P2 · Asking for a dentist's login.**
*Happens:* the request reaches the access area, which issues it, scoped to
that dentist's own chair.
*Refused:* the partner granting any access themselves — the access area is
never granted to another role, at any level, by anybody.

**P3 · Ordering with the credit limit crossed.**
*Refused* before the order exists, with the amount still to be refilled on the
screen. Refill, then order. No partial allowance, no queued order.

**P4 · Paying half the invoice.**
*Refused:* full payment only, with the full figure in whole rupees grouped the
Indian way.

**P5 · Another partner's case reference in the address bar.**
*Happens:* **404**, and nothing in the response hints the reference is real.

---

## 3 · The distributor — wants a visit, bigger account (4)

**D1 · The visit road out of `qualified`.**
*Happens:* the programme head sends it to sales, sales accept it, the history
names every desk that worked it, and credit is copied onto the partner at
empanelment and never recalculated.

**D2 · The no-visit road.**
Business Development takes it to `won` and raises the account itself.
*Happens:* the account opens. *Refused:* Business Development making it live —
`W` on partners, not `-`: open an account, never make it live.

**D3 · Ordering across four of its clinics at once.**
*Happens:* one invoice, credit drawn once, each clinic's roster separate, and
no clinic able to see another's patients.

**D4 · Their ERP asks for our API.**
*Happens:* the portal says plainly that no partner API key exists yet and the
request is recorded rather than half-built. Nothing is exposed by accident.

---

## 4 · The OEM partners — three of them, all white label (6)

**O1 · Partner A, no approved brand kit.**
A white-label order reaches production before the kit is approved.
*Refused* at production with the reason, rather than making plain boxes
somebody unpacks and redoes.

**O2 · Partner A, our name on the dentist's screen.**
Their dentist opens the plan, the approval page, the PDF and the emailed link.
*Happens:* every one carries Partner A's logo, name and support contact.
*Refused by the test:* any appearance of AVMSmiles, AVMAligners, Flexismile or
the planner's name anywhere a white-label dentist can reach — the download's
file name included.

**O3 · Partner B changes its logo mid-order.**
*Happens:* a new kit version; boxes already made still name the version they
were printed from; a reprint six months later cannot silently use the current
kit.

**O4 · Partner B sends a JPEG logo.**
*Refused* on upload with the fix named — send the .ai or .eps. A refusal that
names the fix is the difference between one round trip and five, and nothing
is left behind by the refused upload.

**O5 · Partner C is overseas.**
An OEM account outside India orders.
*Happens:* commercial records in their currency from the `countries` master,
money in the smallest unit; the invoice carries what an export invoice must;
and the patient data stays in an Indian region regardless. Clinical residency
does not follow the partner.

**O6 · Partner C's dentist reaches for Partner A's patient.**
*Happens:* 404, and nothing naming Partner A.

---

## 5 · The accountant (5)

**A1 · Billing an approved discount.**
*Happens:* the sale reads the approval itself — Accounts never opens the
discount screen, because an approval somebody must remember to apply is the
only kind that does not get applied. It is then spent and cannot be reused.

**A2 · The approval does not fit.**
Used for 600 aligners, or at a rate below the one approved.
*Refused:* an approval covers at or below its rate and at least its quantity,
and no more.

**A3 · The automatic invoice.**
A partner orders at list rate with nobody in the loop.
*Happens:* the portal raises the invoice. Accounts raise one by hand only
where a discount or another human decision is involved.

**A4 · Two payments matching no invoice.**
*Happens:* they sit on the accountant's home as unmatched, named and counted
from the rows that exist, with no second copy of the figure anywhere.

**A5 · Reading a case to bill it.**
*Happens:* the commercial side only; the clinical lines are left out.

---

## 6 · Marketing (4)

**M1 · Configuring the Christmas offer.**
300 aligners for ₹1,75,000 with a 3D scanner free. Marketing sets the block
quantity, the block price, the free item and how many are held.
*Happens:* the offer is live, a partner takes it without anybody else
touching it, and the invoice is raised automatically.
*Refused:* a gift with no count, or a count with no gift — both or neither.

**M2 · The last scanner.**
Orders run until one is left, then one more arrives.
*Happens:* it goes through and the offer closes itself. The count is counted
from the invoice lines that exist, not from a stored number that can drift.

**M3 · The offer and a negotiated rate together.**
*Happens:* they stack — the negotiated rate applies against the offer rate and
the invoice names both.
*Refused:* more than 7% under the offer rate without Management's approval.

**M4 · Marketing reaches for a case.**
*Happens:* the module is out of their menu and the route refuses it too. A
hidden menu with a live route behind it is not hidden.

---

## 7 · Manthan — production (5)

**T1 · The seven-day clock.**
*Happens:* it starts from the release in the audit trail, not from a field that
may have been written later, and a case past seven days shows on the factory
floor as past its days.

**T2 · Cancelled after production started.**
*Happens:* `cancellation_terms` decides — produced stages billable, unproduced
not — the figure is shown before the cancellation is confirmed, and nothing is
quietly refunded.

**T3 · A remake, lab's fault.**
*Happens:* raised against a `remake_reasons` row on the lab side; does not
draw the partner's credit.

**T4 · A remake, dentist's fault.**
*Happens:* draws credit, and the reason is on the case rather than argued over
later.

**T5 · A box with no pack photograph.**
*Happens:* it shows on the dispatch home as missing one, counted from the
files that exist — a box keeps no note saying a photograph was taken.

---

## 8 · The treating dentist (5)

**R1 · Raising a case and saying the records are complete.**
*Happens:* theirs alone (`SOLE_AUTHORITY`). The record count comes from the
files that exist; the case keeps no list of their names.

**R2 · Approving the plan.**
*Happens:* the medicolegal approval is theirs, not our orthodontist's, sealed
by re-entering their own password. Never the partner's, never a distributor's
system acting for them.

**R3 · Sending a plan back.**
*Happens:* the rejection carries a reason, the planner sees who sent it back
and why, and the case returns to planning rather than stalling.

**R4 · Uploading past 90% of the database.**
*Refused*, and the screen says what room is left **before** they pick a file.

**R5 · A patient turning 18 mid-treatment.**
*Happens:* a new `consents` row in the patient's own capacity, the guardian's
row kept as history, and the case never carrying a consent that belongs to
nobody.

---

## 9 · The planner (4)

**L1 · Opening the dentist's records.**
*Happens:* read through the case they hang off, authorised in the case's own
area. A file inherits the scope of whatever it hangs off and has no area of
its own.

**L2 · Sending the plan for approval.**
*Happens:* it reaches the treating dentist — not the partner, not our own
orthodontist. *Refused:* the planner approving it.

**L3 · A file past 180 days.**
*Happens:* retention sweeps the bytes and keeps the record of what was
uploaded and by whom. A file on hold is never swept, and the sweep runs on a
schedule, never on a timer inside the web process.

**L4 · A white-label plan.**
*Happens:* the planner's name appears nowhere the dentist can see it.

---

## 10 · Management (4)

**G1 · Approving a discount.**
*Happens:* the move is made while holding only **read** on sales — the one
exception, with the lifecycle's own `by` list deciding. *Refused:* editing the
record's fields; that is still a write in the record's book.

**G2 · Declining one.**
*Refused* without a reason; a decline with no sentence is not a decline.

**G3 · The escalation.**
Unanswered for two days.
*Happens:* it escalates to the Sales Program Head by the lifecycle's own
escalation list, not by a rule written on a screen.

**G4 · Reading money without owning it.**
*Happens:* collections and credit as figures counted from rows, and no way to
move money.

---

## 11 · Admin — the access area (3)

**X1 · A new role.**
*Happens:* a twelve-character row and no code changes anywhere; the row cannot
carry the access area at any level.

**X2 · Issuing a dentist login a partner asked for.**
*Happens:* scoped to that dentist's own chair, the temporary password returned
once in the response and never logged or stored.

**X3 · A held-back Phase 1 route.**
Price lists, stock, purchase, invoices, statements or tickets.
*Happens:* **503 `OUT_OF_PHASE`** naming the phase — never 404, never 501.
Nothing is deleted; the phase list is in the spine.

---

## Also written, beyond the fifty

Six more that international practice makes ordinary and that cost little once
the masters above exist: a parcel lost in transit (`transit` fault, no credit
drawn, courier claim recorded); a refinement after the first series, billed as
its own block; a retainer stage after treatment ends; a refund on a
cancellation already paid through Razorpay, which must reverse by the same
route it came in; a dentist leaving the partner mid-treatment, where the case
moves chair without the patient's records moving brand; and a partner leaving
mid-treatment, where the cases in flight are finished and no new ones start.

---

## How these are run

First on the demo portal, from each login, by a script that drives the real
routes rather than the screens — so a case cannot pass because a button was
hidden. Then the same fifty walked by hand on the live portal, in the same
order, with the same expected refusals, as the last thing before the first
real partner is let in.

A case that cannot fail is worse than no case, so each asserts the refusal as
well as the success, and the run fails if a refusal does not carry its reason.
