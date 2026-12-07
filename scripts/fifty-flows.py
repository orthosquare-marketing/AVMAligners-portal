#!/usr/bin/env python3
"""
Fifty real-life flows through the AVMAligners portal.

Asked for by Gaurav on 07-12-2026, having written the first four steps of one
flow himself and then said: "As I wrote this flow without any bias can you
write 50 such flows which can happen in real life scenarios... I want you to
go beyond the capabilities of this portal."

So this is deliberately not a description of what the portal does. It is a
description of what happens in the business, written from the business's side,
and each flow carries a verdict on what the portal would do with it today:

  BUILT    the portal carries the whole flow now
  PARTLY   the portal carries some of it; the gap is named
  NOT YET  the portal cannot carry it; the gap is named

The gaps are the point. A flow nobody has written down is a flow the portal
will meet for the first time on a Tuesday afternoon with a patient waiting.

Run:  python3 scripts/fifty-flows.py [out.pdf]
"""

import sys
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import (
    BaseDocTemplate, Frame, PageTemplate, Paragraph, Spacer,
    Table, TableStyle, KeepTogether,
)

# AVMSmiles: indigo, red, white. Red means a refusal and nothing else.
INDIGO = colors.HexColor('#362997')
INDIGO_DARK = colors.HexColor('#2a1f78')
INDIGO_PALE = colors.HexColor('#f2f1fb')
RED = colors.HexColor('#df2028')
INK = colors.HexColor('#1a1a2e')
INK_SOFT = colors.HexColor('#4a4f66')
INK_FAINT = colors.HexColor('#6a6f86')
LINE = colors.HexColor('#ebecf0')
DONE = colors.HexColor('#1a7f52')

BUILT, PARTLY, NOT_YET = 'BUILT', 'PARTLY', 'NOT YET'
BADGE = {BUILT: DONE, PARTLY: INDIGO, NOT_YET: RED}

SECTIONS = [
    ('A', 'Getting people on to the portal'),
    ('B', 'Patients, cases and records'),
    ('C', 'Planning and the medicolegal approval'),
    ('D', 'Set generation and the factory floor'),
    ('E', 'Quality, dispatch and delivery'),
    ('F', 'Money'),
    ('G', 'When it goes wrong'),
    ('H', 'Running the business'),
]

# Each flow: (section, title, who, [steps], status, gap or None)
FLOWS = [
    # ---------------------------------------------------------------- A -----
    ('A', 'A channel partner onboards a treating dentist',
     'Channel partner · Access desk · Treating dentist',
     [
         'The dentist owns their own practice. The partner is their supplier, not their employer, and is sponsoring them on to the portal so they can send cases.',
         'The partner asks the access desk for a login, giving the name, the dental council registration number and the practice.',
         'The request lands on the access desk. Nobody else in the portal can issue a login, at any level.',
         'The access desk checks the registration number against the council register and issues the login, scoped to that dentist and nobody else.',
         'A temporary password is shown on screen once and never written down anywhere again.',
         'The dentist signs in, sets their own password, and sees an empty case list of their own and nothing else in the business \u2014 not the partner\u2019s book, and not another dentist\u2019s patients.',
         'The register row is written: who asked, who issued, when, for whom.',
     ], BUILT, None),

    ('A', 'A dentist buys from two different channel partners',
     'Treating dentist (practice owner) · two channel partners · Access desk',
     [
         'Dr. A owns one practice and buys aligners from Partner One, and \u2014 on price, or because one stocks something the other does not \u2014 starts buying from Partner Two as well.',
         'Partner One sponsored the original login. Partner Two, weeks later, asks for a login for the same registration number.',
         'The access desk sees that the number already has a login and attaches the second commercial relationship to the existing person rather than creating a second account.',
         'The dentist signs in once and sees all their own cases. On raising a case they choose which partner is supplying it.',
         'Neither partner can see the cases supplied by the other, even though the same dentist raised both. The dentist sees all of them, because they are their own patients.',
     ], PARTLY,
     'One dentist, two suppliers, is not modelled: the dentist record hangs off one partner. A second partner means a second login, so the same clinician appears twice in the register, '
     'their own patient list is split in half, and nobody can answer "how many cases has Dr. A sent us". This is a commercial relationship, not an employment one, and a dentist is free to buy from whoever they like.'),

    ('A', 'A dentist stops buying from the partner with forty treatments running',
     'Channel partner · Access desk · Treating dentist',
     [
         'Dr. A falls out with the partner over price and stops ordering. Forty of their patients are mid-treatment.',
         'Those forty patients are Dr. A\u2019s, not the partner\u2019s. The treatment has to finish, and the dentist stays the clinician answerable for every one of them.',
         'The commercial relationship is closed on a stated date. The login is not closed with it, because the dentist still has live cases to see through.',
         'New cases can no longer be raised against that partner. The forty already running finish, are invoiced and are delivered as agreed.',
         'If Dr. A takes up another partner, the new partner supplies the next cases. The forty in flight stay with the partner that made them.',
         'Nothing the dentist approved is touched: the seals stand in the register under their name for ever.',
     ], NOT_YET,
     'There is no end date on a dentist\u2013partner relationship, and no way to stop new cases while letting the running ones finish \u2014 the only tool is closing the login, '
     'which would strand forty mid-treatment patients and their clinician. A commercial break-up between two independent businesses is ordinary, and the portal has no shape for it.'),

    ('A', 'A channel partner is empanelled from a lead two desks worked',
     'Business Development · Sales Programme Head · Sales · Admin',
     [
         'A distributor enquiry is entered by Business Development, so the lead sits on the bizdev desk.',
         'The desk qualifies it. The distributor wants a visit, so the programme head — and nobody else — moves the lead across to sales.',
         'Sales visits, accepts the lead on their desk, and takes it to won.',
         'Credit names both desks, because both worked it, and is copied on to the partner at empanelment so it can never be recalculated afterwards.',
         'The partner account is raised. Business Development can open an account but cannot make one live; Admin does that.',
         'The partner\'s territory, credit terms and the clinics under it are recorded.',
     ], BUILT, None),

    ('A', 'A partner asks for a login for their own front desk',
     'Channel partner · Access desk',
     [
         'The partner\u2019s own coordinator chases cases across the practices he supplies, and the partner wants her to have her own login rather than using his.',
         'The partner asks the access desk for a front-desk login under his own account.',
         'The access desk issues it, scoped to that partner and no further: she sees every case under the partner and no money.',
         'She can chase, read and upload. She cannot raise a case, because raising one is the treating dentist\'s and nobody else\'s.',
     ], NOT_YET,
     'There is no front-desk role under a partner. Today the partner shares his own login, which means the register records the partner for work the receptionist did '
     'and the audit trail quietly stops being true.'),

    ('A', 'A login is issued, used wrongly, and taken back',
     'Access desk · Admin · the person',
     [
         'A dentist login is used to open cases belonging to another dentist \u2014 which the portal refuses, and each refusal is recorded.',
         'The pattern shows up on review: eleven refusals in a week from one login.',
         'Admin suspends the login and the access desk records why.',
         'The person is asked for an explanation. Nothing they did is deleted; the record of the attempts is the evidence.',
         'The login is either restored with a note or closed for good.',
     ], PARTLY,
     'Refusals are recorded. Nothing watches them: no screen shows "this login was refused eleven times this week", so the pattern is only found by somebody reading the log for another reason.'),

    ('A', 'A new role and a new area are added to the portal',
     'Admin · Super Admin',
     [
         'The business adds a Clinical Audit desk that reads cases and plans and presses nothing.',
         'A new row is added to the access grid — one letter per area — and no code changes anywhere.',
         'The desk is given read on cases, approval and quality, and nothing in access. The access area is never granted to another role, at any level, by anybody.',
         'The new role appears in the menu, with its own screens, from the row alone.',
         'If a whole new area of the business were added, it is appended to the end of the list and never inserted, because a letter\'s position is its meaning.',
     ], BUILT, None),

    # ---------------------------------------------------------------- B -----
    ('B', 'A dentist onboards a patient and raises a case',
     'Treating dentist',
     [
         'The dentist opens their own screen and enters a new patient: the name, and whatever else their practice happens to keep.',
         'The portal generates the patient\'s own code. The clinic\'s own code is optional, because no two clinics keep records the same way.',
         'Only the name is compulsory. Date of birth, phone, the clinic\'s code and the rest are not, because a dentist stopped at every field stops using the portal.',
         'The dentist raises a case against the patient. Raising a case is theirs alone: the partner keeps the account, the roster and the money.',
         'The case takes its reference, AVM-YYYY-NNNN, and that reference is what everybody says down a telephone for the next nine months.',
     ], BUILT, None),

    ('B', 'Records are incomplete and the planner asks for what is missing',
     'Treating dentist · Planner',
     [
         'The dentist uploads intraoral photographs, extraoral photographs and an OPG, and marks the records complete.',
         'The case goes to planning. The planner opens it and finds no cephalogram and no occlusal view of the lower arch.',
         'The planner raises a record request naming exactly what is wanted, and it takes its own reference, RR-YYYY-NNNN.',
         'The request appears on the dentist\'s screen as something waiting on them, with the two items listed.',
         'The dentist uploads the cephalogram the same evening and the occlusal view two days later, and closes the request.',
         'The case goes back to planning. The record count is counted from the files that exist, so nothing has to be kept in step by hand.',
         'The cephalogram turns out to be cut off at the chin, so the planner raises a second request, naming the fault rather than the file: the mandibular plane has to be visible.',
         'Each request stays on the record separately, so the case history reads as two asks and not as one ask that took a week.',
     ], PARTLY,
     'Requesting records, however many times, is built. Nothing adds the waiting up: no screen says "this case has spent nineteen days waiting on the clinic and four on us", which is the number the partner will argue about at renewal.'),

    ('B', 'The patient is already in the portal under a different spelling',
     'Treating dentist · Admin',
     [
         'A patient returns after two years. The dentist types the name slightly differently and a second patient record is created.',
         'Six weeks later somebody notices two patients with the same phone number and nearly the same name.',
         'Admin merges them: one patient, both cases under it, and a record of the merge.',
         'Neither case reference changes, because a reference that changes is a reference nobody can trust.',
     ], NOT_YET,
     'There is no duplicate warning when a patient is entered and no merge. With the name as the only compulsory field this will happen often, and it is cheap to catch at the moment of typing and expensive to catch later.'),

    ('B', 'An upload is refused, and the dentist is told why before they choose a file',
     'Treating dentist',
     [
         'The dentist tries to upload a 180 MB video as a photograph. The kind has a cap and a list of types, and the refusal names both.',
         'Nothing is left behind: a refused upload leaves no half-written file and no row claiming a file that is not there.',
         'The shared database is at 86% full. The screen says how much room is left before the dentist picks a file, not after.',
         'At 90% uploads are refused outright, and the message says so plainly rather than failing in a way that looks like a bad connection.',
     ], BUILT, None),

    ('B', 'Records reach 180 days while the case is still being treated',
     'Retention run · Treating dentist · Planner',
     [
         'A case has been live for seven months: records uploaded in April, treatment running into November.',
         'The retention run, which runs on a schedule and never on a timer inside the web process, finds the April files past 180 days.',
         'It would expire them: the bytes go, and the record of what was uploaded and by whom stays.',
         'But the case is live, so they are held, and a file on hold is never swept.',
         'When the case closes, the hold comes off and the next run takes the bytes.',
     ], PARTLY,
     'Holds exist and are honoured. Nothing puts a hold on automatically because a case is live, so a treating case\'s records are one scheduled run away from going.'),

    ('B', 'A case is raised against the wrong patient',
     'Treating dentist · Admin',
     [
         'The dentist raises a case against the brother of the patient who is actually in the chair, and uploads the right person\'s photographs to it.',
         'They notice at the end of the day.',
         'The case is withdrawn with a reason, and the record of it stands: it is not deleted, because a reference that was quoted to a partner cannot vanish.',
         'A fresh case is raised against the right patient, and the records are uploaded again.',
         'The withdrawn case shows what happened, so a year later nobody is hunting a case reference that leads nowhere.',
     ], PARTLY,
     'A case can be withdrawn. Records cannot be moved from one case to another, so the dentist uploads everything twice — which, with an OPG on a clinic connection, is what makes them stop bothering.'),

    ('B', 'The patient moves house and goes to a different dentist',
     'Treating dentist A · Treating dentist B · the patient · Admin',
     [
         'A patient starts at Dr. A\u2019s practice in Andheri and, having moved house, wants to continue with Dr. B in Thane. The two are independent practices and may buy from different partners.',
         'Dr. B needs the case: the prescription, the plan that was approved and the trays already worn.',
         'This is not an administrative move. It is a transfer of a patient\u2019s clinical record between two separate businesses, so it starts with the patient asking for it, in writing, under the DPDP Act.',
         'Dr. A releases the case. Dr. B accepts it. Both acts are recorded, with the patient\u2019s request behind them.',
         'The approval stays in Dr. A\u2019s name, because that is who signed it. Anything from here needing an approval needs Dr. B\u2019s, on a plan they have read.',
         'If the supplying partner changes too, the remaining trays come from the new one and the commercial trail shows the hand-over.',
     ], NOT_YET,
     'A case cannot be transferred between dentists at all. Note what changes once the dentist is an owner and not an employee: this needs the patient\u2019s consent and a release by one clinician and an acceptance by another, '
     'not an administrator pressing a button. Harder than it first looked \u2014 and still unavoidable, because patients move.'),

    ('B', 'The patient withdraws before anything has been made',
     'Treating dentist · Channel partner · Planner',
     [
         'The patient decides against treatment after seeing the plan video.',
         'The dentist closes the case with the reason, and the plan is set aside rather than rejected: nothing was wrong with the planning.',
         'The planner\'s queue loses it. Nothing is waiting on anybody.',
         'If the partner had already paid an advance against the case, it sits as a credit on the partner and is not silently absorbed.',
         'The records stay for the retention period and then go.',
     ], PARTLY,
     'The case and the plan close cleanly. The advance does not: money is out of phase, so a paid case that dies leaves a figure in a spreadsheet and not in the portal.'),

    # ---------------------------------------------------------------- C -----
    ('C', 'The planner builds a plan and sends it straight to the dentist',
     'Planner · Treating dentist',
     [
         'The planner works the case up: the 3D setup, the IPR chart, the upper and lower tray counts, and the staging.',
         'They upload the plan video against the plan. The video and the chart can each be taken off again while it is a draft, because the common fault is the wrong render and not a change of mind.',
         'They send it for approval. The portal refuses to send a plan without a setup and without counts, and says which is missing before the button is pressed.',
         'The treating dentist watches the video, reads the chart, re-enters their password and seals it.',
         'The register row is written first and the plan moves second. If the register write fails there is no approved plan, rather than an approved plan with no evidence behind it.',
         'The planner is told which plan and which version was approved.',
     ], BUILT, None),

    ('C', 'The planner wants the planning lead to look first, and the lead sends it back',
     'Planner · Planning Lead · Treating dentist',
     [
         'The planner is unsure about the lower arch and hands the plan to the planning lead instead of straight to the dentist.',
         'The lead reads it and sends it back, naming what to change. A reason is compulsory: a plan that comes back saying nothing is the fault the guard exists for.',
         'The planner revises and hands it to the lead again.',
         'The lead passes it on to the treating dentist, and the planner is told that the lead passed it — not that the plan moved, which they already know, but that it has left the lead\'s desk.',
         'A planner who wants no second opinion sends it to the dentist directly. The review is optional on the business\'s instruction.',
     ], BUILT, None),

    ('C', 'Four plans go to the dentist as options and the dentist picks one',
     'Planner · Treating dentist',
     [
         'The planner builds four plans on the same case: different extraction patterns, different tray counts, different treatment times.',
         'All four go to the dentist, who sees that there is more than one waiting on this case and that approving one answers all of them.',
         'The dentist watches all four videos, discusses two of them with the patient, and seals the third.',
         'The other three are set aside, not rejected: the reason says which one was chosen, so a planner reading it in a year sees a choice and not a fault.',
         'The dentist\'s queue clears. It does not go on saying three plans are waiting on them.',
     ], BUILT, None),

    ('C', 'The dentist sends the plan back twice and approves the third',
     'Treating dentist · Planner',
     [
         'The first plan comes back: the lower midline is not where the dentist asked.',
         'The reason is on the plan itself, so the planner reads it in their own seat without a telephone call.',
         'The second comes back: the IPR between the lower canines is more than the dentist will do.',
         'The third is approved and sealed. The case history reads as three attempts, because it was three.',
         'The two superseded versions stay, with their videos, so an auditor can see what was considered and rejected.',
     ], BUILT, None),

    ('C', 'The dentist approves, and then wants a change',
     'Treating dentist · Planner',
     [
         'A plan is approved and sealed. The next morning the patient asks for a shorter treatment.',
         'An approved plan is never edited. The dentist supersedes it, with a reason.',
         'The planner builds a new version, which goes through approval on its own merits and gets its own seal.',
         'The first seal stays in the register for ever: it is the medicolegal record of what was approved on that date, and it is not destroyed because a later decision replaced it.',
         'If the set had already gone to printing, the floor is told before it goes further.',
     ], PARTLY,
     'Superseding works and the seals both stand. Nothing tells the factory: a superseded plan whose set is already printing has no route to stop the run, so the first a planner hears of it is twenty trays of the wrong plan.'),

    ('C', 'The approving dentist is gone and a refinement needs sealing',
     'Treating dentist A · Treating dentist B · Planner · the patient',
     [
         'A case was approved by Dr. A. Dr. A has since retired, sold the practice or died. A refinement now needs an approval.',
         'Nobody signs in Dr. A\u2019s place. The approval is the treating dentist\u2019s and the portal has never allowed a substitute, at any level.',
         'The patient has to be taken on by a second clinician, Dr. B, who reads the original plan, the trays already worn and the deviation before signing anything.',
         'Dr. B seals the refinement under their own name and registration number.',
         'The register then shows two approvals on one case under two names, each with its own date and fingerprint, which is what a medicolegal file should look like.',
     ], NOT_YET,
     'Rests on the case transfer in flow 14, which does not exist. Until it does, a patient whose dentist has retired cannot have a refinement approved by anybody \u2014 '
     'and when the practice belongs to the dentist, retirement and sale are the ordinary way a dentist goes, not the rare one.'),

    ('C', 'The treating dentist refuses the case',
     'Treating dentist · Planner · Channel partner',
     [
         'The dentist reads the plan and judges the case unsuitable for aligners: the skeletal discrepancy needs surgery.',
         'They decline, with the clinical reason, and nobody overrules them. The approval is the treating dentist\'s and our own orthodontist cannot sign in their place.',
         'The case closes with that reason on it.',
         'The partner is told the case is closed and why, in terms they can repeat to the patient.',
         'The planner\'s work is not wasted: it is the evidence for the refusal.',
     ], PARTLY,
     'The plan can be set aside and the case closed. There is no clinical-refusal reason list, so the reason is free text and the business cannot count how often, or why, cases are refused.'),

    ('C', 'The plan video will not open on the dentist\'s phone',
     'Treating dentist · Planner · Support',
     [
         'The dentist opens the plan on a phone in the clinic between patients. The video is a 400 MB render that will not play.',
         'They cannot approve what they cannot watch, and they say so.',
         'The planner re-renders it smaller and replaces it on the draft.',
         'The approval fingerprint covers the file that was sealed, so a video replaced after an approval would make the plan stop matching its seal, and the screen says so.',
     ], PARTLY,
     'The film can be replaced while the plan is a draft and the fingerprint catches a change after sealing. Nothing caps or transcodes a render on the way in, so the first a dentist knows of an unplayable file is in the chair.'),

    # ---------------------------------------------------------------- D -----
    ('D', 'Approved plan to printed set to the floor',
     'Planner · Production Head · Factory Head',
     [
         'The plan is approved. It goes for set generation, which takes its own reference, SG-YYYY-NNNN.',
         'The set is prepared to the plan: the number of upper arches and the number of lower arches the treatment needs.',
         'The stage files are uploaded as a folder or a zip against the set generation.',
         'It is sent for printing, and production is told that this case has gone for printing.',
         'Production confirms they have the files. "Sent for printing" and "the floor has the files" are different facts, and the gap between them is where a case used to go quiet.',
     ], BUILT, None),

    ('D', 'A printed stage fails on the floor and is reprinted',
     'Factory Head · Production Head · Planner',
     [
         'Stage 11 of the upper arch comes off the printer warped.',
         'The floor records the failure against the stage, with the reason, and reprints that stage alone.',
         'The set is not restarted and the plan is not touched: nothing clinical has changed.',
         'The reprint is recorded, so the cost of reprints is countable by machine, by material batch and by month.',
         'The set goes to quality complete.',
     ], PARTLY,
     'The floor can record a failure. There is no per-stage reprint, so a warped stage 11 is recorded against the whole set and the reprint rate by machine — the number that tells you which printer to service — cannot be counted.'),

    ('D', 'A machine breaks down in the middle of a run',
     'Factory Head · Production Head · Planner',
     [
         'The printer stops at stage 14 of 22 with a head fault.',
         'The run is marked held against the machine, by its name and never by a database id.',
         'The remaining stages are moved to a second machine, and the set records that it was made on two.',
         'The case\'s promised date moves, and the planner and the partner are told rather than finding out when it does not arrive.',
         'The machine goes on a maintenance list with the fault and the date.',
     ], PARTLY,
     'Machines are named and a run can be held. Moving the remaining stages to another machine, and the promised date moving as a consequence, are not modelled — so the delay is real and invisible.'),

    ('D', 'The material runs out mid-run',
     'Factory Head · Purchase · Production Head',
     [
         'The floor has eleven sheets left and a run that needs nineteen.',
         'The shortage is raised before the run starts, not after it stops.',
         'Purchase sees it against the material and its batch, and raises an order.',
         'Runs waiting on that material are visible as a queue, so the floor is not guessing what it can start.',
     ], NOT_YET,
     'Stock and purchase are out of phase 1 by design. The routes answer with the phase named rather than pretending not to exist, and nothing is deleted — but until the phase lands, material shortages live on a wall and in WhatsApp.'),

    ('D', 'A refinement set after six months of wear',
     'Treating dentist · Planner · Planning Lead · Factory',
     [
         'The patient has worn 22 trays. The result is close but the upper left canine has not come round.',
         'The dentist uploads fresh records and asks for a refinement.',
         'The planner builds a refinement plan against the same case, referencing the approved plan it follows.',
         'The treating dentist approves the refinement under their own seal.',
         'A shorter set is generated, printed and dispatched, and it is attributable to the refinement and not to the original plan.',
         'The business can count what proportion of cases need a refinement, which is the number that tells you whether the planning is good.',
     ], PARTLY,
     'Every step exists as a second plan on the same case. Nothing marks a plan as a refinement of another, so refinement rate — the single best measure of planning quality — cannot be counted.'),

    ('D', 'The zip uploaded for set generation is the wrong case',
     'Planner · Factory Head',
     [
         'The planner uploads stage files from the case they had open five minutes ago.',
         'The floor opens the zip and the stage count does not match the plan\'s tray count.',
         'The mismatch is caught before anything is printed, because the plan says 22 upper and the folder holds 18.',
         'The floor rejects the files with the reason, and the planner uploads the right ones.',
     ], BUILT,
     None),

    # ---------------------------------------------------------------- E -----
    ('E', 'Quality passes the set and dispatch sends it',
     'Quality · Dispatch · Treating dentist',
     [
         'The finished set reaches quality. Each tray is checked against the plan.',
         'Quality passes it and records who checked it and when.',
         'Dispatch packs it into a box and books the courier. The consignment carries the waybill.',
         'A case carries no waybill of its own — it lives on the consignment the box went out on — so the dentist is told the tracking number from there.',
         'The dentist is told it has been dispatched, with the tracking number, which is what they book a chair around.',
         'Delivery is recorded against the consignment, and the case shows delivered.',
     ], BUILT, None),

    ('E', 'Quality rejects one tray out of twenty',
     'Quality · Factory Head · Dispatch',
     [
         'Tray 7 of the lower arch has a torn margin.',
         'Quality rejects that tray, with the reason, and the set does not go out.',
         'The floor remakes tray 7 and sends it back to quality.',
         'Quality passes the set and it goes to dispatch, and the rejection stays on the record.',
         'The business can count rejections by fault, by machine and by month.',
     ], PARTLY,
     'A set can be rejected. A single tray within a set cannot, so a torn margin on tray 7 reads as a failed set of twenty — which is both wrong and expensive to argue about.'),

    ('E', 'The courier loses the box',
     'Dispatch · Channel partner · Treating dentist · Support',
     [
         'The waybill stops updating four days after dispatch. The courier\'s last scan is a hub 600 km away.',
         'Dispatch records the consignment as lost, with the date and the waybill.',
         'The set is remade from the same approved plan — no new approval is needed, because nothing clinical changed.',
         'The remake is attributable to the loss and not to the factory, so the factory\'s own failure rate is not polluted by the courier\'s.',
         'The claim against the courier is recorded with the consignment.',
     ], NOT_YET,
     'Consignments and waybills exist. A lost consignment, a remake attributable to it and a courier claim do not — so the cost of courier losses cannot be put in front of the courier at renewal.'),

    ('E', 'The box goes to the wrong practice',
     'Dispatch · Channel partner · two treating dentists',
     [
         'The partner supplies eleven independent practices. The box for Dr. B in Thane is signed for at Dr. A\u2019s in Andheri.',
         'Dr. A opens it and finds a case reference that is not theirs, and a patient name belonging to another practice \u2014 which is itself a disclosure.',
         'Dr. A cannot read that case, and should not: the scope is per dentist and not per partner. So they tell the partner, who can see both.',
         'The partner has the box sent on to Thane and records that it was received at the wrong practice.',
         'Dispatch\u2019s address for Dr. B is corrected so it does not happen on the next twelve cases.',
     ], PARTLY,
     'The scope holds \u2014 Dr. A genuinely cannot open Dr. B\u2019s case. But there is no "received at the wrong practice" fact and no correction back to the dispatch address, '
     'so the same wrong address keeps shipping, and every wrong delivery puts one practice\u2019s patient name into another practice\u2019s hands.'),

    ('E', 'A partner wants their own branding on the box',
     'Channel partner · Admin · Dispatch',
     [
         'A large distributor wants the aligners to arrive in their own box, with their own name, and no mention of ours.',
         'The arrangement is recorded on the partner: white label, their artwork, their insert.',
         'Dispatch sees, on every consignment for that partner, which box to use.',
         'Cases for partners without the arrangement go out in ours.',
         'The artwork is held as a file against the partner, with a version, so the right one is used after they rebrand.',
     ], PARTLY,
     'White label is scoped and recorded on the partner. Dispatch does not see it at the moment of packing, which is the only moment it matters.'),

    ('E', 'The dentist receives the box and a tray does not fit',
     'Treating dentist · Support · Planner · Quality',
     [
         'The patient is in the chair. Tray 1 of the upper arch does not seat.',
         'The dentist raises it against the case with photographs of the tray on the model and on the patient.',
         'It reaches the planner and quality together, because either the plan is wrong or the tray is.',
         'Quality pulls their own check record for that tray and the floor pulls the machine and the batch.',
         'Either a tray is remade or the plan is revisited — and which of the two it was is recorded, because the two have different costs and different owners.',
     ], NOT_YET,
     'Support is out of phase 1. Today this arrives as a telephone call to whoever the dentist has the number of, which is the one place in the whole journey where the portal currently loses the thread entirely.'),

    # ---------------------------------------------------------------- F -----
    ('F', 'A partner pays an advance and it is applied to cases',
     'Channel partner · Accounts · Management',
     [
         'The partner transfers an advance against the twenty cases they expect to raise this quarter.',
         'Accounts record the receipt with the reference and the date.',
         'As each case is raised, the price comes off the advance, and the partner sees what is left.',
         'Money is held in paise and shown as whole rupees, grouped the Indian way, so nothing rounds differently on two screens.',
         'When the advance is exhausted, the partner is told before the next case is raised, not after.',
     ], BUILT,
     None),

    ('F', 'A case is priced off the price list and a discount is approved',
     'Channel partner · Sales · Management · Accounts',
     [
         'The case is priced from the partner\'s own price list, which depends on their slab.',
         'The partner asks for a discount on a large family booking.',
         'Where a master decides money, the say is Management\'s as an approval and never as a write letter: Management reads everything and presses nothing.',
         'The discount is approved against the case, with who approved it and when.',
         'The invoice carries the list price, the discount and the approval reference, so the discount is explicable a year later.',
     ], BUILT,
     None),

    ('F', 'The partner disputes a line on the invoice',
     'Channel partner · Accounts · Management',
     [
         'The partner says they were charged for 22 trays and received 20.',
         'They raise the dispute against the invoice line, not against the invoice.',
         'Accounts pull the plan\'s tray counts, the set generation and the consignment contents.',
         'Either a credit note is raised with a reason, or the partner is shown the three records that agree with each other.',
         'The dispute and its outcome stay on the invoice for ever.',
     ], PARTLY,
     'Invoices carry their lines, and the tray counts on the plan, the stages on the set generation and the contents on the consignment can be set against each other \u2014 so the argument is winnable. There is no dispute to raise against a line and no credit note, so today it is settled by email and the outcome never reaches the invoice.'),

    ('F', 'A refund after the patient withdraws mid-treatment',
     'Channel partner · Accounts · Management · Treating dentist',
     [
         'The patient stops after 9 of 22 trays and asks for their money back through the clinic.',
         'The partner raises the refund request against the case, with the dentist\'s note on what was delivered.',
         'The portion already made and delivered is not refundable and the portion not yet made is. The split is calculated from the records, not negotiated.',
         'Management approves the refund amount.',
         'Accounts pay it and the case closes with the refund on it.',
     ], NOT_YET,
     'Receipts and reversals are built, but a refund is not a reversal and has no route. The split being calculated from the records rather than negotiated also needs the trays delivered to be a fact in the portal, which is flow 42\u2019s gap.'),

    ('F', 'Month end: statements, reconciliation and what is overdue',
     'Accounts · Management · Channel partners',
     [
         'On the first of the month every partner gets a statement: opening balance, cases raised, payments received, closing balance.',
         'Each figure is countable from rows that exist. Nothing keeps a second copy that can drift.',
         'Receipts in the bank are matched against receipts in the portal, and what does not match is a short list and not a hunt.',
         'Overdue balances are visible by partner and by age, and the credit limit bites before the next case is raised.',
         'Management reads it all and presses nothing.',
     ], BUILT,
     None),

    ('F', 'GST and the e-invoice',
     'Accounts · Channel partner',
     [
         'The invoice carries the partner\'s GSTIN, the place of supply and the correct rate, and the rate depends on where the partner is.',
         'The e-invoice is raised with the government portal and the IRN comes back on to the invoice.',
         'A credit note against it carries the original IRN.',
         'The month\'s returns are a report off the invoices and not a re-entry of them.',
     ], PARTLY,
     'The invoice already carries `einvoice_number`, so the IRN has somewhere to come back to \u2014 the part that would have been expensive to retrofit. What is missing is the call out to the government portal and the returns report off the invoices.'),

    # ---------------------------------------------------------------- G -----
    ('G', 'The dentist reports a mid-treatment deviation',
     'Treating dentist · Planner · Planning Lead',
     [
         'At tray 9 the tracking has gone. The teeth are not where the plan says they should be.',
         'The dentist uploads records at that stage and says which tray they are on.',
         'The planner compares the actual position with the planned position at stage 9.',
         'Either the patient is not wearing them, or the plan is wrong, and the two have different answers.',
         'If the plan is wrong, a refinement is planned from where the patient actually is and approved afresh.',
     ], PARTLY,
     'Fresh records and a second plan both exist. Nothing records which tray the patient is on, so "the actual position at stage 9" has no stage 9 to be at — and wear tracking is the thing that separates a patient problem from a planning problem.'),

    ('G', 'A medicolegal complaint arrives eighteen months later',
     'Admin · Super Admin · Treating dentist · lawyers',
     [
         'A notice arrives naming a patient, a clinic and a date.',
         'The case is pulled by its reference. The approval register gives who approved which version, on what date, with their registration number and the fingerprint of what they approved.',
         'The plan that was sealed is still there, and the portal can say whether it still matches its seal.',
         'The record requests, the rejections, the quality checks and the consignment are all on the same case.',
         'One call pulls the whole case file: the audit trail, the files, the plans, the sealed approvals and the consignments, as a dated timeline.',
         'Nothing in that file was ever editable: the register refuses every update and every delete.',
         'A role that cannot see the case is refused it exactly as it is refused a case that does not exist, so the file cannot be fished for.',
     ], BUILT,
     None),

    ('G', 'The partner\'s front desk raises a ticket and nobody answers it',
     'Channel partner · Support · Admin',
     [
         'The front desk raises a ticket: the case has said "in planning" for eleven days.',
         'The ticket is attributable to the case and visible to the people who could answer it.',
         'If nobody answers in two days it escalates, by itself, to the desk above.',
         'The partner can see that it escalated, which is what stops the second telephone call.',
         'The ticket closes with what was actually done, not with "resolved".',
     ], NOT_YET,
     'Support is out of phase 1. The escalation is the part worth building first: a ticket that escalates on its own is the only kind that does not depend on somebody remembering.'),

    ('G', 'Somebody sees a record they should not',
     'any role · Admin',
     [
         'A sales user opens a case reference they were given over the telephone.',
         'It is not in their scope, so it returns a 404 and never a 403: a 403 would confirm that the record exists, which is itself a leak.',
         'Every query in the portal is built through the scope, so this holds without anybody remembering to check.',
         'The attempt is recorded.',
         'For every new kind of record, a test asks "can another user see this", so the next record type cannot be the one that forgets.',
     ], BUILT, None),

    ('G', 'Two desks claim the same lead',
     'Business Development · Sales · Sales Programme Head',
     [
         'A distributor enquiry comes in twice: once through a form and once through a sales visit.',
         'A lead sits on one desk, taken from whoever entered it, and one desk works it at a time.',
         'The second desk is refused with the reason, naming the other desk.',
         'Only the programme head can move the lead between desks.',
         'Whoever sourced it keeps seeing it wherever it goes, and credit names every desk that worked it.',
     ], BUILT, None),

    ('G', 'The database fills up on a Friday afternoon',
     'Admin · everybody',
     [
         'The shared database passes 90%. Uploads are refused across the whole portal, and the screen says what is left before anybody picks a file.',
         'Nothing else stops: cases move, plans are approved, sets are printed.',
         'The retention run is brought forward and expires what is past 180 days and not on hold.',
         'What was uploaded and by whom stays, so the record of the case does not thin out even though the bytes have gone.',
         'If that is not enough, the cap is raised — a configuration change, not a rewrite, because the file layer has two implementations behind four methods.',
     ], BUILT, None),

    # ---------------------------------------------------------------- H -----
    ('H', 'The morning digest and what sits on whose desk',
     'everybody',
     [
         'Every morning, each person gets what is waiting on them and nothing else: a planner sees cases needing plans, a dentist sees plans needing approval, dispatch sees boxes to send.',
         'The wording is read before it goes out to twenty-two people, by printing the whole digest without sending it.',
         'Whose turn it is comes from one table, so a state that belongs to nobody is a bug a test catches and not a case that goes quiet.',
         'A record whose holder is off the portal — a courier, a patient — is exempt by name rather than by accident.',
         'Nothing that cannot be acted on appears, because a digest people stop reading is worse than no digest.',
     ], BUILT, None),

    ('H', 'A new partner territory, and credit that cannot be recalculated',
     'Sales Programme Head · Admin · Management',
     [
         'A new distributor is empanelled in a territory that overlaps an existing one.',
         'The overlap is a decision somebody makes and records, with a date, and not something the portal silently allows.',
         'Credit on the lead is copied on to the partner at empanelment and never recalculated, so a reorganisation two years later cannot rewrite who brought in whom.',
         'Territory progress is countable per partner and per desk.',
         'Management reads it. Management presses nothing.',
     ], PARTLY,
     'Credit is copied at empanelment and frozen, which is the part that cannot be retrofitted. Overlapping territories are not modelled, so the overlap is a conversation and not a record.'),

    ('H', 'Year end: pull everything about one case, and everything about one year',
     'Admin · Management · auditors',
     [
         'An auditor picks a case reference at random and asks for everything.',
         'Every create, update, approval and access change on it was written to the audit trail at the time, keyed on the reference a person can read aloud.',
         'The approval register is append-only and refuses every update and delete, so the evidence stands whatever failed around it.',
         'No database id appears anywhere a person reads: a case is its reference, a machine is its name.',
         'The same questions are then asked of the whole year: how many cases, how many refused, how many refinements, how many reprints, how many courier losses.',
         'Each of those is counted from rows that exist.',
     ], PARTLY,
     'The per-case trail is complete and immutable. The year\'s questions are not all answerable, and the reason is specific and fixable: refinements are not marked as refinements, reprints are not per stage, '
     'tray rejections are not per tray, and courier losses are not recorded at all. Four small facts, and the business cannot measure itself without them.'),
]


def build(path):
    doc = BaseDocTemplate(
        path, pagesize=A4,
        leftMargin=18 * mm, rightMargin=18 * mm,
        topMargin=20 * mm, bottomMargin=18 * mm,
        title='Fifty flows through the AVMAligners portal',
        author='AVMSmiles',
    )
    frame = Frame(doc.leftMargin, doc.bottomMargin, doc.width, doc.height, id='body')

    def furniture(canvas, _doc):
        canvas.saveState()
        canvas.setFont('Helvetica', 7.5)
        canvas.setFillColor(INK_FAINT)
        canvas.drawString(doc.leftMargin, 11 * mm,
                          'AVMSmiles · AVMAligners portal · fifty flows · 07-12-2026')
        canvas.drawRightString(A4[0] - doc.rightMargin, 11 * mm, str(canvas.getPageNumber()))
        canvas.setStrokeColor(LINE)
        canvas.setLineWidth(0.5)
        canvas.line(doc.leftMargin, 14 * mm, A4[0] - doc.rightMargin, 14 * mm)
        canvas.restoreState()

    doc.addPageTemplates([PageTemplate(id='all', frames=[frame], onPage=furniture)])

    h1 = ParagraphStyle('h1', fontName='Helvetica-Bold', fontSize=21, leading=25,
                        textColor=INDIGO, spaceAfter=4)
    sub = ParagraphStyle('sub', fontName='Helvetica', fontSize=10, leading=15,
                         textColor=INK_SOFT, spaceAfter=10)
    sec = ParagraphStyle('sec', fontName='Helvetica-Bold', fontSize=13, leading=16,
                         textColor=INDIGO_DARK, spaceBefore=14, spaceAfter=6)
    ttl = ParagraphStyle('ttl', fontName='Helvetica-Bold', fontSize=10.5, leading=13.5,
                         textColor=INK, spaceAfter=1)
    who = ParagraphStyle('who', fontName='Helvetica-Oblique', fontSize=8, leading=11,
                         textColor=INK_FAINT, spaceAfter=4)
    stp = ParagraphStyle('stp', fontName='Helvetica', fontSize=8.8, leading=12.2,
                         textColor=INK, leftIndent=14, firstLineIndent=-10,
                         spaceAfter=1.5)
    gap = ParagraphStyle('gap', fontName='Helvetica', fontSize=8.3, leading=11.4,
                         textColor=INK_SOFT, leftIndent=4, spaceBefore=3, spaceAfter=2)
    body = ParagraphStyle('body', fontName='Helvetica', fontSize=9.2, leading=13.4,
                          textColor=INK, spaceAfter=7)

    story = []
    story.append(Paragraph('Fifty flows through the portal', h1))
    story.append(Paragraph(
        'Real-life journeys through the AVMAligners business, written from the business’s side '
        'rather than from the portal’s. Asked for by Gaurav Kudalkar on 07-12-2026, having written '
        'the first four steps of one flow himself.', sub))

    story.append(Paragraph(
        'Each flow carries a verdict. <b>BUILT</b> means the portal carries the whole flow today. '
        '<b>PARTLY</b> means it carries some of it, and the gap is named. <b>NOT YET</b> means it '
        'cannot carry it, and the gap is named. The gaps are the point of the document: a flow nobody '
        'has written down is a flow the portal meets for the first time on a Tuesday afternoon with a '
        'patient in the chair.', body))

    counts = {BUILT: 0, PARTLY: 0, NOT_YET: 0}
    for f in FLOWS:
        counts[f[4]] += 1
    tally = Table(
        [['BUILT', 'PARTLY', 'NOT YET', 'Total'],
         [str(counts[BUILT]), str(counts[PARTLY]), str(counts[NOT_YET]), str(len(FLOWS))]],
        colWidths=[doc.width / 4.0] * 4)
    tally.setStyle(TableStyle([
        ('FONT', (0, 0), (-1, 0), 'Helvetica-Bold', 8),
        ('FONT', (0, 1), (-1, 1), 'Helvetica-Bold', 15),
        ('TEXTCOLOR', (0, 0), (0, -1), DONE),
        ('TEXTCOLOR', (1, 0), (1, -1), INDIGO),
        ('TEXTCOLOR', (2, 0), (2, -1), RED),
        ('TEXTCOLOR', (3, 0), (3, -1), INK_SOFT),
        ('ALIGN', (0, 0), (-1, -1), 'CENTER'),
        ('BACKGROUND', (0, 0), (-1, -1), INDIGO_PALE),
        ('TOPPADDING', (0, 0), (-1, -1), 5),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 6),
        ('LINEAFTER', (0, 0), (-2, -1), 0.5, colors.white),
    ]))
    story.append(tally)
    story.append(Spacer(1, 4))
    story.append(Paragraph(
        'One thing shapes the whole document and is worth stating first. <b>The treating dentist is a '
        'practice owner, not an employee.</b> The channel partner is their supplier. Nobody employs the '
        'dentist, nobody can reassign their patients, and a dentist is free to buy from a second partner '
        'or to stop buying altogether. The portal\u2019s own scoping already assumes this \u2014 a dentist '
        'cannot read another dentist\u2019s patients merely because they share a distributor \u2014 and '
        'several flows below only make sense read that way.', body))
    story.append(Paragraph(
        'Every flow here was walked against the portal on 07-12-2026, through the real routes rather '
        'than by reading the code \u2014 which is how five of these verdicts got corrected. Money is not '
        'phase\u00a02: it came in on 05-12-2026, and receipts, discounts, invoices and statements all '
        'ran. The one-press case file exists. The invoice already carries the e-invoice number. The '
        'walker is scripts/fifty-flows.mjs, so the document can be re-checked rather than re-argued.', body))
    story.append(Paragraph(
        'Of the ten NOT YET flows, three turn on relationships between independent businesses the portal '
        'does not model: a dentist buying from two partners, a dentist ending a relationship with forty '
        'treatments still running, and a patient moving to another practice. Three are phase\u00a02 by '
        'design \u2014 stock and support \u2014 and each refuses with 503 and the phase named, as it '
        'should. The last four are a coordinator login under a partner, a duplicate-patient warning, a '
        'lost consignment, and a refund.', body))
    story.append(Paragraph(
        'The twenty PARTLY flows matter as much. Most of them are not missing screens but missing '
        'facts: which tray the patient is on, that a plan is a refinement of another, that a tray '
        'rather than a set was rejected, that a stage rather than a run was reprinted. Each is small. '
        'Together they are the difference between a portal that records the work and a portal the '
        'business can be measured from.', body))

    n = 0
    for code, heading in SECTIONS:
        story.append(Paragraph(f'{code} · {heading}', sec))
        for f in FLOWS:
            if f[0] != code:
                continue
            n += 1
            sct, title, actors, steps, status, gapnote = f

            badge = Table([[status]], colWidths=[20 * mm])
            badge.setStyle(TableStyle([
                ('FONT', (0, 0), (-1, -1), 'Helvetica-Bold', 6.6),
                ('TEXTCOLOR', (0, 0), (-1, -1), colors.white),
                ('BACKGROUND', (0, 0), (-1, -1), BADGE[status]),
                ('ALIGN', (0, 0), (-1, -1), 'CENTER'),
                ('TOPPADDING', (0, 0), (-1, -1), 2.5),
                ('BOTTOMPADDING', (0, 0), (-1, -1), 3),
            ]))

            head = Table(
                [[Paragraph(f'{n}. {title}', ttl), badge]],
                colWidths=[doc.width - 22 * mm, 22 * mm])
            head.setStyle(TableStyle([
                ('VALIGN', (0, 0), (-1, -1), 'TOP'),
                ('LEFTPADDING', (0, 0), (-1, -1), 0),
                ('RIGHTPADDING', (0, 0), (-1, -1), 0),
                ('TOPPADDING', (0, 0), (-1, -1), 0),
                ('BOTTOMPADDING', (0, 0), (-1, -1), 0),
            ]))

            block = [head, Paragraph(actors, who)]
            for i, s in enumerate(steps, 1):
                block.append(Paragraph(f'{i}.&nbsp;&nbsp;{s}', stp))
            if gapnote:
                label = 'Gap' if status == PARTLY else 'Not in the portal'
                g = Table([[Paragraph(f'<b>{label}.</b> {gapnote}', gap)]],
                          colWidths=[doc.width])
                g.setStyle(TableStyle([
                    ('BACKGROUND', (0, 0), (-1, -1), INDIGO_PALE),
                    ('LINEBEFORE', (0, 0), (0, -1), 2, BADGE[status]),
                    ('LEFTPADDING', (0, 0), (-1, -1), 6),
                    ('RIGHTPADDING', (0, 0), (-1, -1), 6),
                    ('TOPPADDING', (0, 0), (-1, -1), 4),
                    ('BOTTOMPADDING', (0, 0), (-1, -1), 4),
                ]))
                block.append(g)
            block.append(Spacer(1, 9))
            story.append(KeepTogether(block))

    story.append(Paragraph('What to do about it', sec))
    story.append(Paragraph(
        '<b>Build first: a dentist\u2013partner relationship that can start and end.</b> Today the dentist '
        'record hangs off one partner for ever. It needs a start date, an end date, and a rule that ending it '
        'stops new cases without touching the ones already running. That one change carries three flows: a '
        'dentist buying from a second partner, a dentist walking away with forty treatments in flight, and the '
        'commercial trail when a case changes supplier mid-treatment. The only tool today is closing the login, '
        'which strands mid-treatment patients and the clinician answerable for them.', body))
    story.append(Paragraph(
        '<b>Then the case transfer, and treat it as clinical and not administrative.</b> A patient moving to '
        'another practice needs their own written request, a release by one clinician and an acceptance by '
        'another, all three on the record. It is the only route by which a patient whose dentist has retired '
        'can ever have a refinement approved. Because the dentist owns the practice, this is a transfer between '
        'two businesses under the DPDP Act, not a button an administrator presses.', body))
    story.append(Paragraph(
        '<b>Four facts, each half a day.</b> Which tray the patient is on. That a plan is a refinement '
        'of another. That a tray, not a set, was rejected. That a consignment was lost. None is '
        'difficult; together they are the difference between a portal that records work and a portal '
        'the business can be run from.', body))
    story.append(Paragraph(
        '<b>Catch two things at the moment of typing.</b> A duplicate patient, warned about when the '
        'name is entered rather than merged six weeks later. And the set-generation folder counted '
        'against the plan’s own tray counts — the counts are already on the plan, so the portal '
        'can do what the floor is currently doing by hand.', body))
    story.append(Paragraph(
        '<b>Then support, which is the last real hole.</b> A tray that does not fit is the one point in '
        'the journey where the portal loses the thread entirely \u2014 today it is a telephone call to '
        'whoever the dentist has the number of. Money no longer belongs on this list: it came in on '
        '05-12-2026 and walked clean. What it still wants is a dispute against an invoice line, a credit '
        'note, and a refund that is not a reversal.', body))

    doc.build(story)
    return path, len(FLOWS)


if __name__ == '__main__':
    out = sys.argv[1] if len(sys.argv) > 1 else 'fifty-flows.pdf'
    p, c = build(out)
    print(f'{c} flows written to {p}')
