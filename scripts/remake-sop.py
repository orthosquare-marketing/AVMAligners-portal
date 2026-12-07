#!/usr/bin/env python3
"""
The fit-and-remake SOP, drawn from international practice.

Gaurav, 07-12-2026, asked for the second major gap — a tray that does not
fit — to be settled "with a standard operating procedures followed
internationally" rather than invented here.

So every rule below is traced to what the major aligner systems and dental
labs actually publish, and the sources are printed on the last page. Where
AVMAligners has to choose something those sources leave open, it is marked
as a decision with a recommended default, so it can be settled by saying
yes rather than by drafting.

Run:  python3 scripts/remake-sop.py [out.pdf]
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

INDIGO = colors.HexColor('#362997')
INDIGO_DARK = colors.HexColor('#2a1f78')
INDIGO_PALE = colors.HexColor('#f2f1fb')
RED = colors.HexColor('#df2028')
INK = colors.HexColor('#1a1a2e')
INK_SOFT = colors.HexColor('#4a4f66')
INK_FAINT = colors.HexColor('#6a6f86')
LINE = colors.HexColor('#ebecf0')
DONE = colors.HexColor('#1a7f52')

SOURCES = [
    ('Align Technology — case refinement policy',
     'One refinement included in the original lab fee, orderable up to 180 days past '
     'the expected end of treatment, where the expected end is the aligner count times '
     'the two-week wear period.',
     'investor.aligntech.com'),
    ('Align Technology — refinements increased, and the fit warranty',
     'Up to three case refinements included with every case as part of the original '
     'case fee. Separately, a mid-course correction at no extra charge if a patient’s '
     'aligners stop fitting, "provided there have been no changes in treatment plan, '
     'patient compliance, or dental anatomy."',
     'investor.aligntech.com'),
    ('ClearCorrect — case revisions',
     'Revisions submitted within one year of the original case submission are included '
     'in the package. New scans or impressions are required for ill-fitting aligners, '
     'engagers that do not fit, or a tooth that is not tracking. The patient keeps '
     'wearing the current step until the revision arrives.',
     'support.clearcorrect.com'),
    ('Dental laboratory remake practice',
     'Lab bears the remake for its own design, manufacturing or shade errors and for '
     'transit damage verified with photos. The clinician bears it for inadequate '
     'preparation, incomplete scans, or an unclear or mismatched prescription. Typical '
     'submission window 30 to 60 days. Evidence required: original STL files, photographs '
     'of the issue, and bite or occlusion scans.',
     'raytops.com'),
    ('Eon Aligner — how aligners should fit',
     'Tracking graded perfect, good and bad. Steps when a tray does not seat: 22 hours a '
     'day of wear, chewies, extend the wear cycle, step back one aligner with the '
     'dentist’s approval, and a mid-course adjustment for extremely poor tracking. '
     'Common causes include tight contacts, attachment problems, eating with aligners in, '
     'calculus, and crowns or fillings the plan did not account for.',
     'eonaligner.com'),
    ('Refinement frequency in practice (peer-reviewed)',
     'Of 324 patients, 322 — 99.4% — needed a refinement phase, with a median of 2 '
     'refinement plans. Refinement added almost as many aligners as the initial plan. '
     'One cited study found that going beyond three refinement plans did not necessarily '
     'improve the final occlusal outcome.',
     'PMC10693725'),
]

# (level, when, what the dentist does, who records what)
LADDER = [
    ('1', 'The tray is tight or will not fully seat, and the patient is early in the step',
     'Confirm 22 hours a day of wear. Seat with chewies, a few minutes at a time, several '
     'times a day. This is the commonest cause and the commonest fix.',
     'Nothing yet. This is ordinary chairside work.'),
    ('2', 'Still not seated at the end of the step',
     'Extend the current step rather than advancing. A week becomes two.',
     'The dentist records the extension on the case, with the tray number.'),
    ('3', 'A visible gap at the back teeth, or a tooth clearly not moving with the plan',
     'Step back one aligner, re-seat, and hold. Photograph the gap in the mouth, from the '
     'view where it shows.',
     'A fit report is raised on the case: tray number, arch, which teeth, the photographs.'),
    ('4', 'Off track — the aligner is clearly not seating and the teeth are not where the '
     'plan says they should be at this stage',
     'Stop advancing. Take fresh scans. The patient keeps wearing the current step until '
     'the new aligners arrive, as ClearCorrect requires and as every system assumes.',
     'The fit report moves to the planner with the new scans attached. This is the moment '
     'the case re-enters planning.'),
    ('5', 'The tray itself is wrong — torn, short, warped, the wrong arch, a margin that '
     'cuts, or plainly not made to the plan',
     'Do not try to seat it. Photograph the tray out of the mouth beside its number.',
     'A fault report against that tray and that set generation, which goes to quality and '
     'the floor, not to planning.'),
]

# (name, the test, who bears it, the evidence that decides it)
FAULT = [
    ('Manufacturing or material',
     'The tray does not match the plan it was made from, or is torn, short, warped or '
     'mis-trimmed on arrival.',
     'AVMAligners', DONE,
     'Photographs of the tray beside its number, and the stage file it was printed from. '
     'The portal already holds the plan’s tray counts and the set generation’s stages, '
     'so the comparison is a record and not an argument.'),
    ('Transit',
     'The box or the trays arrived damaged, or the consignment never arrived.',
     'AVMAligners, and claimed from the courier', DONE,
     'Photographs at opening, the waybill, and the courier’s own scan history.'),
    ('Planning',
     'The trays match the plan, but the plan did not account for something in the records '
     'that were supplied — or asked for a movement the system could not deliver.',
     'AVMAligners', DONE,
     'The approved plan, the records it was planned from, and the planner’s own review. '
     'A plan the treating dentist sealed is still ours if the fault is in the planning.'),
    ('Records',
     'The scans or photographs supplied were incomplete, out of date, or did not show a '
     'crown, filling or restoration that was already in the mouth.',
     'The clinic', RED,
     'The records on the case, with their dates. This is the one the record-request trail '
     'already evidences, because every ask and every answer is on the case.'),
    ('Compliance',
     'The trays and the plan are both sound; the patient did not wear them as prescribed, '
     'or lost or skipped steps.',
     'The clinic', RED,
     'Which tray the patient is actually on against which tray the plan says they should '
     'be on by that date. The portal does not record this today — see the last page.'),
    ('Anatomy changed',
     'A tooth was restored, extracted, chipped or crowned after the plan was approved.',
     'The clinic', RED,
     'The dentist’s own note of the new dental work, and the date against the approval date.'),
]

DECISIONS = [
    ('How many refinements are included in the case fee?',
     'Align includes up to three with every case. The literature says 99.4% of patients '
     'need at least one and the median is two, and that beyond three the occlusal outcome '
     'does not necessarily improve.',
     'Two included, a third on the planning lead’s approval, chargeable after that. It '
     'matches what the evidence says cases actually need, and it prices honestly: '
     'refinement is the normal course of treatment, not an exception, so the case fee '
     'should carry it rather than the dentist being surprised twice a year.'),
    ('How long may a fit problem be reported against a set?',
     'Dental labs typically allow 30 to 60 days for a manufacturing fault. ClearCorrect '
     'allows a year from case submission for a revision. Align allows 180 days past the '
     'expected end of treatment for a refinement.',
     'Two windows, because they are two different things. Thirty days from delivery for a '
     'faulty tray — after a month in a drawer nobody can say how it got torn. And the '
     'whole of the treatment plus 180 days for a refinement, matching Align.'),
    ('Does a fit problem need our orthodontist’s opinion before a remake is made?',
     'No published system requires it; the treating dentist decides clinically and the lab '
     'decides commercially.',
     'Only at level 4 and above, and only on the planning side. A torn tray does not need '
     'an orthodontist — it needs quality and the floor. Routing every fit complaint '
     'through planning is how a two-day fix becomes a two-week one.'),
    ('Who carries a disputed case — the grey zone?',
     'Labs commonly grant a goodwill remake where fault is genuinely unclear, and vary it '
     'by relationship.',
     'The planning lead decides, once, with the reason recorded against the case. A grey '
     'zone that nobody owns becomes an argument between a partner and a dentist with us in '
     'the middle, and the deciding is cheaper than the argument.'),
]

NEEDS = [
    ('Which tray the patient is on',
     'Compliance against planning is the single most argued question in a remake, and it '
     'cannot be answered at all without this. Nothing else on this page matters as much.'),
    ('A fit report that lives on the case',
     'Today a tray that does not fit is a phone call to whoever the dentist has the number '
     'of, and the case keeps no memory of it. Tickets are out of phase 1, which is why.'),
    ('A plan marked as a refinement of another',
     'Without it, refinement rate cannot be counted — and refinement rate is the measure '
     'of whether the planning is any good.'),
    ('A single tray rejected, not the whole set',
     'A torn margin on tray 7 currently reads as a failed set of twenty, which is both '
     'wrong and expensive to argue about.'),
    ('A consignment recorded as lost',
     'Transit faults are ours to carry and the courier’s to answer for, and today the '
     'cost of their losses cannot be put in front of them at renewal.'),
]


def build(path):
    doc = BaseDocTemplate(
        path, pagesize=A4,
        leftMargin=18 * mm, rightMargin=18 * mm,
        topMargin=20 * mm, bottomMargin=18 * mm,
        title='Fit and remake SOP',
        author='AVMSmiles',
    )
    frame = Frame(doc.leftMargin, doc.bottomMargin, doc.width, doc.height, id='body')

    def furniture(canvas, _doc):
        canvas.saveState()
        canvas.setFont('Helvetica', 7.5)
        canvas.setFillColor(INK_FAINT)
        canvas.drawString(doc.leftMargin, 11 * mm,
                          'AVMSmiles · AVMAligners · fit and remake SOP · 07-12-2026')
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
                         textColor=INDIGO_DARK, spaceBefore=15, spaceAfter=6)
    body = ParagraphStyle('body', fontName='Helvetica', fontSize=9.2, leading=13.4,
                          textColor=INK, spaceAfter=7)
    cell = ParagraphStyle('cell', fontName='Helvetica', fontSize=8.4, leading=11.6,
                          textColor=INK)
    cellb = ParagraphStyle('cellb', fontName='Helvetica-Bold', fontSize=8.4, leading=11.6,
                           textColor=INK)
    small = ParagraphStyle('small', fontName='Helvetica', fontSize=8, leading=11,
                           textColor=INK_SOFT)

    story = []
    story.append(Paragraph('When a tray does not fit', h1))
    story.append(Paragraph(
        'The fit, remake and refinement SOP for AVMAligners, drawn from what the major '
        'aligner systems and dental laboratories actually publish. Asked for by Gaurav '
        'Kudalkar on 07-12-2026.', sub))
    story.append(Paragraph(
        'Every rule here is traced to a source on the last page. Where those sources leave '
        'a choice open, it is marked as a <b>decision</b> with a recommended default, so it '
        'can be settled by agreeing rather than by drafting. Nothing in this document is '
        'built yet.', body))
    story.append(Paragraph(
        'One finding shapes the whole thing and is worth stating first. <b>Refinement is the '
        'normal course of aligner treatment, not an exception.</b> In a study of 324 patients, '
        '322 — 99.4% — needed a refinement phase, with a median of two refinement plans, '
        'and refinement added almost as many aligners as the original plan. Any policy written '
        'as though refinement were a failure will be wrong about nearly every case, and will '
        'price the product wrongly too.', body))
    story.append(Paragraph(
        'The clinical ladder below is what the published guidance says a dentist does. It is '
        'set out here so the portal can be built around it — it is not a clinical directive, '
        'and the treating dentist’s judgement governs every case. Dr. Kanchan and the '
        'treating dentists should ratify the clinical half before it is issued.', body))

    # --- the ladder --------------------------------------------------------
    story.append(Paragraph('A · What the dentist does, in order', sec))
    story.append(Paragraph(
        'Each level is tried before the next. Most fit complaints are answered at level 1, '
        'and the whole point of the ladder is that the expensive levels are reached only '
        'when the cheap ones have failed and the failure is on the record.', body))

    rows = [[Paragraph('<b>Level</b>', cellb), Paragraph('<b>When</b>', cellb),
             Paragraph('<b>What the dentist does</b>', cellb),
             Paragraph('<b>What the portal keeps</b>', cellb)]]
    for lvl, when, does, keeps in LADDER:
        rows.append([Paragraph(f'<b>{lvl}</b>', cellb), Paragraph(when, cell),
                     Paragraph(does, cell), Paragraph(keeps, cell)])
    t = Table(rows, colWidths=[12 * mm, 44 * mm, 56 * mm, 62 * mm], repeatRows=1)
    t.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, 0), INDIGO_PALE),
        ('VALIGN', (0, 0), (-1, -1), 'TOP'),
        ('GRID', (0, 0), (-1, -1), 0.4, LINE),
        ('TOPPADDING', (0, 0), (-1, -1), 5),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 5),
        ('LEFTPADDING', (0, 0), (-1, -1), 5),
        ('RIGHTPADDING', (0, 0), (-1, -1), 5),
    ]))
    story.append(t)
    story.append(Spacer(1, 4))
    story.append(Paragraph(
        'Level 5 is deliberately not on the same road as levels 1 to 4. A tray that is torn '
        'or mis-made is a manufacturing question for quality and the floor; it does not need '
        'an orthodontist and it should not wait behind planning to be answered.', body))

    # --- fault -------------------------------------------------------------
    story.append(Paragraph('B · Whose fault, and therefore who pays', sec))
    story.append(Paragraph(
        'Align’s published warranty gives the rule every system works to: a mid-course '
        'correction at no extra charge when aligners stop fitting, <i>provided there have been '
        'no changes in treatment plan, patient compliance, or dental anatomy</i>. Dental '
        'laboratories draw the same line for their own work — the lab bears its design, '
        'manufacturing and transit faults; the clinician bears inadequate preparation, '
        'incomplete scans and an unclear prescription.', body))
    story.append(Paragraph(
        'Six causes, with a default owner each. The default is what applies when the evidence '
        'is clear; the grey zone is a decision on the next page.', body))

    rows = [[Paragraph('<b>Cause</b>', cellb), Paragraph('<b>The test</b>', cellb),
             Paragraph('<b>Borne by</b>', cellb), Paragraph('<b>What decides it</b>', cellb)]]
    for name, test, who, tone, ev in FAULT:
        rows.append([
            Paragraph(f'<b>{name}</b>', cellb), Paragraph(test, cell),
            Paragraph(f'<font color="#{tone.hexval()[2:]}"><b>{who}</b></font>', cell),
            Paragraph(ev, cell),
        ])
    t = Table(rows, colWidths=[30 * mm, 50 * mm, 28 * mm, 66 * mm], repeatRows=1)
    t.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, 0), INDIGO_PALE),
        ('VALIGN', (0, 0), (-1, -1), 'TOP'),
        ('GRID', (0, 0), (-1, -1), 0.4, LINE),
        ('TOPPADDING', (0, 0), (-1, -1), 5),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 5),
        ('LEFTPADDING', (0, 0), (-1, -1), 5),
        ('RIGHTPADDING', (0, 0), (-1, -1), 5),
    ]))
    story.append(t)
    story.append(Spacer(1, 4))
    story.append(Paragraph(
        'Note what the first three have in common: <b>a plan the treating dentist sealed is '
        'still ours if the fault is in the planning.</b> The approval is a medicolegal act '
        'about the clinical plan; it is not the dentist accepting our manufacturing or our '
        'planning risk, and a policy that treated it that way would make dentists stop '
        'approving promptly.', body))

    # --- decisions ---------------------------------------------------------
    story.append(Paragraph('C · Four decisions, with a recommended default', sec))
    for q, what, rec in DECISIONS:
        block = [
            Paragraph(f'<b>{q}</b>', body),
            Paragraph(f'<i>What the sources do:</i> {what}', small),
            Spacer(1, 3),
        ]
        g = Table([[Paragraph(f'<b>Recommended.</b> {rec}', cell)]], colWidths=[doc.width])
        g.setStyle(TableStyle([
            ('BACKGROUND', (0, 0), (-1, -1), INDIGO_PALE),
            ('LINEBEFORE', (0, 0), (0, -1), 2, INDIGO),
            ('LEFTPADDING', (0, 0), (-1, -1), 6),
            ('RIGHTPADDING', (0, 0), (-1, -1), 6),
            ('TOPPADDING', (0, 0), (-1, -1), 4),
            ('BOTTOMPADDING', (0, 0), (-1, -1), 4),
        ]))
        block.append(g)
        block.append(Spacer(1, 9))
        story.append(KeepTogether(block))

    # --- what the portal needs --------------------------------------------
    story.append(Paragraph('D · What the portal has to record for any of this to work', sec))
    story.append(Paragraph(
        'The four facts flagged in the fifty-flow walk are not a separate wish list. They are '
        'exactly the evidence this SOP needs in order to be applied at all, which is why they '
        'are worth building before the policy is issued rather than after.', body))
    rows = [[Paragraph('<b>Fact</b>', cellb), Paragraph('<b>Why the SOP needs it</b>', cellb)]]
    for name, why in NEEDS:
        rows.append([Paragraph(f'<b>{name}</b>', cellb), Paragraph(why, cell)])
    t = Table(rows, colWidths=[56 * mm, 118 * mm], repeatRows=1)
    t.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, 0), INDIGO_PALE),
        ('VALIGN', (0, 0), (-1, -1), 'TOP'),
        ('GRID', (0, 0), (-1, -1), 0.4, LINE),
        ('TOPPADDING', (0, 0), (-1, -1), 5),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 5),
        ('LEFTPADDING', (0, 0), (-1, -1), 5),
        ('RIGHTPADDING', (0, 0), (-1, -1), 5),
    ]))
    story.append(t)
    story.append(Spacer(1, 6))
    story.append(Paragraph(
        '<b>The order to build them in.</b> Which tray the patient is on comes first and alone, '
        'because without it the compliance line in part B cannot be drawn and every disputed '
        'remake becomes somebody’s word against somebody else’s. Then the fit report on '
        'the case, which is the home a fit complaint has nowhere to go to today. The other '
        'three are cheap and can follow together.', body))

    # --- sources -----------------------------------------------------------
    story.append(Paragraph('Where each rule comes from', sec))
    rows = [[Paragraph('<b>Source</b>', cellb), Paragraph('<b>What it says</b>', cellb)]]
    for title, says, where in SOURCES:
        rows.append([
            Paragraph(f'<b>{title}</b><br/><font size="7.5" color="#6a6f86">{where}</font>', cell),
            Paragraph(says, cell),
        ])
    t = Table(rows, colWidths=[52 * mm, 122 * mm], repeatRows=1)
    t.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, 0), INDIGO_PALE),
        ('VALIGN', (0, 0), (-1, -1), 'TOP'),
        ('GRID', (0, 0), (-1, -1), 0.4, LINE),
        ('TOPPADDING', (0, 0), (-1, -1), 5),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 5),
        ('LEFTPADDING', (0, 0), (-1, -1), 5),
        ('RIGHTPADDING', (0, 0), (-1, -1), 5),
    ]))
    story.append(t)
    story.append(Spacer(1, 6))
    story.append(Paragraph(
        'Align’s published refinement terms date from 2004 and 2005 and its current '
        'commercial terms are not public, so they are used here as the shape of an industry '
        'norm rather than as today’s figures. The clinical half should be ratified by Dr. '
        'Kanchan and the treating dentists before it is issued to any clinic.', small))

    doc.build(story)
    return path


if __name__ == '__main__':
    out = sys.argv[1] if len(sys.argv) > 1 else 'remake-sop.pdf'
    print(f'written to {build(out)}')
