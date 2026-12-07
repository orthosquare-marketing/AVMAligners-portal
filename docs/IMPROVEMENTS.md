# AVMAligners portal — what I would improve, 07-12-2026

Gaurav asked me to scan the portal myself and say what else should change,
after the products toggle: "just see the system, scan yourself, and what other
improvements you can suggest."

Ordered by what I would do first, and each one says what it costs. Three of
them are faults rather than improvements — things that are wrong now, quietly.

---

## Faults, in the order they would bite

### 1. Three records have states that nothing governs

`Machine`, `PurchaseOrder` and `ControlledDocument` each carry a state field
with the states written out by hand, and **no lifecycle in the spine at all**.
So for those three there is no table saying who may move what to where: the
move is whatever a route happens to allow, and nothing holds the screen and
the server to the same answer.

This is the same fault that bit the price list today, where the model listed
its own states and then refused a move the spine allowed. There it produced a
500. Here it produces something quieter: a purchase order that can be approved
by whoever can reach the route.

*Cost: half a day. Three lifecycles in the spine, three models switched to
`softState`, and the existing routes read against them.*

### 2. A batch keeps a count of its own rejections

`batches.reject_count` is incremented each time quality rejects a set. The
sets themselves exist, each with its own `rejected` state, so the number can
be counted — and the rule in CLAUDE.md is explicit: where a figure can be
counted from rows that exist, count it, and do not keep a second copy that can
drift. Two rejections recorded while one increment fails, or a set un-rejected
and remade, and the stored number and the real one part company with nothing
to say which is right.

*Cost: an hour. Count it in the one place that reads it, and delete the field.*

### 3. The seven-day factory clock counts Sundays and holidays

`SETTINGS.factory_days` is seven, and the clock is seven calendar days. A case
released on a Friday before a long weekend is late by the portal's reckoning
before the factory has had three working days on it — and the floor will learn
to ignore a board that cries late, which is worse than no board.

The `holidays` master is named in `MASTERS` and does not exist yet. This is the
one improvement on the list that Manthan would notice immediately.

*Cost: a day. A holidays master, a working-day function in the spine, and the
two places that measure the clock reading it.*

---

## The toggle, applied where it is equally needed

### 4. Active and inactive on the other masters

The products toggle Gaurav asked for is the right pattern, and the same
question comes up for several other records, where today the only choices are
to leave something cluttering a list or to delete history:

- **Dentists** who have left a clinic. Their cases must stay; their name must
  stop appearing in the partner's roster and on the planner's queue.
- **Partners** who have stopped trading. The account cannot be deleted and
  should not be offered on a form.
- **Lead sources** that are retired. The leads they brought stay attributed.
- **Couriers**, machines, box types, packaging — anything that goes out of use.

One shape for all of them: `active`, with a reason and a date, and a rule that
an inactive record is never *offered* but is always *shown* where it is
already referenced. The thing to get right is that turning something off never
rewrites what it was part of.

*Cost: a day and a half, and worth doing as one piece rather than six.*

---

## Gaps that will show on the first live week

### 5. Nothing leaves the portal

There is an in-portal bell and nothing else. No email, no WhatsApp. So a
treating dentist waiting on a plan learns about it when they next log in, and a
partner whose credit has run out learns at the till. Every one of the turns the
portal already tracks — whose turn it is, how many days it has been waiting —
is computed and then shown only to somebody who is already looking.

This is the single biggest difference between a portal that is used and a
portal that is logged into.

*Cost: two to three days for email, and WhatsApp on top via WATI, which is
already in use elsewhere in the group.*

### 6. Courier tracking is not connected

A consignment carries a tracking number nobody fetches. The partner asks where
their box is, and somebody opens the courier's website.

*Cost: a day for Shiprocket's tracking, once the keys exist.*

### 7. No front door for a distributor's own system

Asked about this directly: a distributor with its own ERP cannot talk to us.
Every screen already runs on an API, so the portal is well placed for it, but
there is no partner key, no public surface and no documentation. Worth building
when a distributor actually asks, and worth *not* building before then.

*Cost: three to four days, and it should wait for a real request.*

---

## Decisions that are holding things up

Not work — answers. Each of these leaves something half-built:

8. **Payment terms** (`payment_terms_days`). Until it has a number, nothing
   can be overdue, so there is no overdue list and no statement that means
   anything.
9. **Records retention**. Files are swept at 180 days. For dental records that
   is almost certainly far too short — most jurisdictions expect years, and
   India's expectation for medical records is longer than six months. This one
   is worth asking the group's legal advisers rather than deciding by feel; it
   is on the open list for that reason.
10. **The white-label web address**. A neutral address for every OEM dentist,
    or each partner's own domain. The brand kit covers everything except the
    address bar, and the address bar is what gives it away.
11. **Credit limit default** (`credit_limit_default`). Every new partner
    currently starts with nothing decided.
12. **The aligner GST rate**. Raised separately today: my reading is that 9021
    is concessional and the portal's 18% is some thirteen points too high on
    nearly all of the revenue. Written in as a proposal, billing unchanged,
    for the CA to confirm.

---

## Smaller things worth an hour each

13. **An admin login has no second factor.** A treating dentist re-enters
    their password to seal a plan, which is right. The Admin login, which can
    now reach every master and every login, has one password and nothing else.
14. **Export partners have no currency on screen.** The `countries` master
    went in today; the screens still write ₹ everywhere.
15. **`made_count` on a set is written as zero and never updated.** Either it
    should be counted like everything else, or it should go.
16. **No test walks a white-label dentist's artefacts.** The rule that our
    name appears nowhere they can see is written down and asserted in one
    place; it wants the walk described in the white-label scope doc, because
    that rule will be broken by a screen somebody adds in March.

---

## What I would not change

Worth saying, because a scan that finds only faults is not a scan.

The spine is the right shape: one table of roles, one of lifecycles, one of
modules, and every screen and route reading from them rather than restating
them. Three times today a change to the spine immediately broke something that
had restated it, and each time the test suite said so in the same minute. That
is the architecture working.

The refusals are the strongest part. Nearly every rule refuses with a sentence
that names the fix, and the controls that would be refused are disabled with
the reason beside them. That is rarer than it sounds and it is why the portal
can be handed to twenty-two people rather than six.

And the "count it, do not store it" rule has kept the figures honest nearly
everywhere — the two counters above are the exceptions, which is why they
stand out enough to be found by a scan.
