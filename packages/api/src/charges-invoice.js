// Billing a partner for a charge that comes off no price list.
//
// Three so far, all Gaurav's, all decided 06-12-2026: ₹5,000 once for the
// branding template, ₹100 on every custom-branded box, and the actual
// courier cost on a consignment under ₹5,000. They are raised from three
// different places — the kit's approval, the box's hand-over and the
// courier's bill — but they are the same kind of bill, so there is one
// function that writes it rather than three that drift.
//
// This was `invoiceForBranding` in branding-invoice.js until the freight
// charge arrived. A name that describes one of its callers is a name that
// stops being true the second time somebody uses it, and a wrong name is how
// a reader ends up looking in the wrong file for the bug.
//
// The shape follows `invoiceForBlock` in routes/credit.js deliberately: an
// invoice, then its R09 line, in that order, with no transaction. If a line
// fails the invoice is **cancelled** rather than deleted, because a register
// row stands whatever fails after it and deleting the invoice a line names
// would leave the line pointing at nothing.
//
// Why a charge gets its own invoice rather than joining the block's: the two
// are bought on different days by different acts. A block is paid for up
// front; a box charge falls due when the box goes, which may be months
// later and may be the hundredth box against the same block. Adding a line
// to an invoice the partner has already paid would change a document they
// hold, and that is not a thing this portal does.

import { SETTINGS, makeRef, seqKey, lineIsSound } from '@avm/core';

const TAX_RATE = 18;

/**
 * Raise one invoice for a set of branding lines.
 *
 * `lines` are the small objects the branding rules hand back — product,
 * description, quantity, rate and amount, all before GST. GST is added here,
 * on the total, at the same rate the aligner carries.
 *
 * Returns the invoice, or null where there was nothing to charge. A caller
 * that gets null raises nothing, which is the point: a zero invoice is a
 * document somebody has to read to discover it says nothing.
 */
export async function invoiceForCharges(req, { partner, lines, now = new Date(), caseRef = null }) {
  const billable = (lines ?? []).filter((l) => l && l.amount_paise > 0);
  if (!billable.length) return null;

  const net = billable.reduce((sum, l) => sum + l.amount_paise, 0);
  const tax = Math.round(net * (TAX_RATE / 100));
  const total = net + tax;

  const seq = await req.db.nextSeq(seqKey('invoice', now));
  const ref = makeRef('invoice', seq, { year: now.getFullYear() });

  // This partner's own terms first, the house default second. Null where
  // neither is set: a due date invented here would start a reminder clock
  // nobody agreed to.
  const days = partner.payment_terms_days ?? SETTINGS.payment_terms_days;

  const invoice = await req.db.insert('invoices', {
    ref,
    partner_id: String(partner._id),
    einvoice_number: null,
    total_paise: total,
    tax_paise: tax,
    paid_paise: 0,
    due_date: days ? new Date(now.getTime() + days * 86400000) : null,
    state: 'raised',
    state_changed_at: now,
    state_changed_by: req.user.id,
    created_at: now,
    created_by: req.user.id,
    updated_at: now,
    updated_by: req.user.id,
  });

  try {
    for (const line of billable) {
      const row = {
        at: now,
        invoice_ref: ref,
        partner_id: String(partner._id),
        // A box charge names the case it went out for, so a partner asking
        // "what is this ₹100 for" is answered by the bill itself. The setup
        // fee names none: it is bought by the account, not by a case.
        case_ref: caseRef,
        product: line.product,
        description: line.description,
        quantity: line.quantity,
        rate_paise: line.rate_paise,
        // No slab and no negotiation on these: one fixed price each, so
        // there is never a concession to record.
        discount_paise: 0,
        tax_rate: TAX_RATE,
        tax_paise: Math.round(line.amount_paise * (TAX_RATE / 100)),
        amount_paise: line.amount_paise,
        // These charges do not come off a price list. They are settings, and
        // naming a list here would be naming a document that does not carry
        // them.
        price_list_id: null,
        price_list_in_force_from: null,
        actor_id: req.user.id,
        actor_role: req.user.role,
        actor_name: req.user.name,
        created_by: req.user.id,
        release: req.release,
      };

      // A register row stands for ever, so it is checked before it is
      // written rather than regretted after. A fixed charge naming a price
      // list is the mistake this catches: it would be a line pointing at a
      // document that does not carry the figure.
      const sound = lineIsSound(row);
      if (!sound.ok) throw new Error(sound.reason);

      await req.db.insert('invoice_lines', row);
    }
  } catch (err) {
    await req.db.update('invoices', { _id: invoice._id }, {
      state: 'cancelled',
      state_changed_at: new Date(),
      state_changed_by: req.user.id,
      cancelled_reason: 'Its lines could not be written.',
      updated_at: new Date(),
      updated_by: req.user.id,
    });
    throw err;
  }

  await req.audit('invoice.raise', 'invoice', ref, {
    after: {
      total_paise: total,
      for: billable.map((l) => l.product).join(', '),
    },
  });

  return invoice;
}
