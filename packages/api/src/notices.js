// Getting a notice to a person.
//
// Three channels, decided on the call of 03-12-2026 (§13): the bell in the
// portal, email for anything that is somebody's move, and WhatsApp through
// Wati for the few things worth interrupting a person's day over. Which
// notice uses which is `channelsFor` in core; this file is only the getting
// there.
//
// Same shape and the same reason as files.js: four methods, several
// implementations, nothing clever. **The bell always works**, because it is
// a row in the portal's own database and needs no account from anybody. The
// other two are off until there are credentials, and off means a notice
// still lands in the bell and the portal says plainly that it went no
// further — not a crash, and not a silent drop, which is worse.
//
// One rule runs through all of it. **A notice that leaves the portal carries
// no name.** Inside, a dentist may read their patient's name because scope
// says so; an email and a WhatsApp message travel out past every check the
// portal has and nothing follows them. The wording is built from the notice
// allowlist in rules/notices.js — a reference, a patient code, a count, a
// waybill, a sum — and `notices.test.js` refuses a template that asks for
// anything else.

import { NOTICE_VARS } from '@avm/core';

/**
 * The bell: a row per person per thing they were told.
 *
 * No account, no credentials, no network. This is why it is the channel
 * every urgency uses: nothing in the portal should be sendable that is not
 * also there to be read when somebody comes looking.
 */
export function bellNotices(db) {
  return {
    name: 'bell',
    configured: () => true,

    async send(notice) {
      const row = await db.insert('notices', {
        to_user_id: notice.to_user_id,
        say: notice.say,
        vars: notice.vars ?? {},
        urgency: notice.urgency,
        entity: notice.entity,
        entity_id: notice.entity_id ?? null,
        ref: notice.ref ?? null,
        module: notice.module ?? null,
        at: notice.at ?? new Date(),
        read_at: null,
        withheld: notice.withheld ?? null,
        emailed_at: null,
        whatsapped_at: null,
        created_at: new Date(),
        created_by: notice.raised_by ?? 'portal',
      });
      return { ok: true, id: row._id };
    },

    async check() {
      return { ok: true, note: 'the bell is a table in this portal' };
    },
  };
}

/**
 * Email.
 *
 * Deliberately not written against a provider yet. There is no SMTP account
 * and no transactional sender for this portal — it is on the list of things
 * only Gaurav can produce — and writing an integration against a guess at
 * which one would mean rewriting it when the real one arrives.
 *
 * So: the interface is here, it reports itself unconfigured, and every
 * notice says so rather than appearing to have been sent. The day there is
 * an account this becomes a third implementation of the same four methods.
 */
export function emailNotices({ from, send } = {}) {
  const configured = Boolean(from && typeof send === 'function');

  return {
    name: 'email',
    configured: () => configured,

    async send(notice) {
      if (!configured) {
        return { ok: false, code: 'NO_EMAIL_ACCOUNT', note: 'no sender is configured' };
      }
      if (!notice.to_email) {
        return { ok: false, code: 'NO_ADDRESS', note: 'this person has no email on file' };
      }
      await send({
        from,
        to: notice.to_email,
        subject: notice.subject,
        text: notice.body,
      });
      return { ok: true };
    },

    async check() {
      return configured
        ? { ok: true, note: `sending as ${from}` }
        : { ok: false, note: 'no email sender configured; notices stay in the bell' };
    },
  };
}

/**
 * WhatsApp, through Wati.
 *
 * Three things about WhatsApp Business decide this, and two of them are
 * waiting on Gaurav.
 *
 * **A template has to be approved before it can be sent.** Outside a
 * twenty-four-hour window from the person's own last message, only a
 * registered template goes out, with its variables in fixed positions. So a
 * notice does not send its sentence — it names a template and hands over the
 * variables in order. `WATI_TEMPLATES` maps a notice key to the template
 * name once they exist; a notice with no template mapped is not sent, and
 * says so, rather than being dropped.
 *
 * **Consent is per person.** A lead's consent is captured with its date,
 * time and method because the DPDP Act asks for it. A dentist has no such
 * field yet and a dentist is who most of these are for, so until it exists
 * nobody is messaged on the strength of an assumption: no consent, no
 * WhatsApp, bell and email instead.
 *
 * **White label.** A dentist of a white-label partner receiving a message
 * from an AVMSmiles sender has just been told the thing the white label
 * exists to hide. Until Gaurav decides otherwise (§5 of the scope), a
 * white-label partner's people are not messaged at all.
 */
export const WATI_TEMPLATES = {
  // Filled in as Wati approves them. Deliberately empty: a guessed template
  // name is a send that fails at the provider with nothing to show for it.
};

export function watiNotices({ endpoint, token, post, templates = WATI_TEMPLATES } = {}) {
  const configured = Boolean(endpoint && token && typeof post === 'function');

  return {
    name: 'whatsapp',
    configured: () => configured,

    async send(notice) {
      if (!configured) {
        return { ok: false, code: 'NO_WATI_ACCOUNT', note: 'no Wati channel is configured' };
      }
      if (!notice.to_whatsapp) {
        return { ok: false, code: 'NO_NUMBER', note: 'this person has no number on file' };
      }
      // The order of these three is the order they matter in. Consent first:
      // sending without it is the one failure here that is a legal problem as
      // well as a rude one.
      if (!notice.whatsapp_consent) {
        return { ok: false, code: 'NO_CONSENT', note: 'no WhatsApp consent on file' };
      }
      if (notice.white_label) {
        return { ok: false, code: 'WHITE_LABEL', note: 'a white-label partner is not messaged from our sender' };
      }

      const template = templates[notice.say];
      if (!template) {
        return { ok: false, code: 'NO_TEMPLATE', note: `no approved template for ${notice.say}` };
      }

      await post(`${endpoint}/api/v1/sendTemplateMessage`, {
        token,
        whatsappNumber: notice.to_whatsapp,
        template_name: template.name,
        // Fixed positions, as WhatsApp requires, and only from the allowlist.
        parameters: (template.vars ?? []).map((k) => ({
          name: k,
          value: String(notice.vars?.[k] ?? ''),
        })),
      });
      return { ok: true };
    },

    async check() {
      if (!configured) return { ok: false, note: 'no Wati channel configured; urgent notices stay in email and the bell' };
      const mapped = Object.keys(templates).length;
      return mapped
        ? { ok: true, note: `${mapped} approved templates mapped` }
        : { ok: false, note: 'Wati is configured but no templates are approved yet' };
    },
  };
}

/**
 * Every variable a template asks for must be one a notice may carry.
 *
 * Checked when the templates are wired rather than when one is sent, so a
 * template registered with Wati asking for a patient's name is refused here
 * and not discovered by a patient's name arriving on somebody's phone.
 */
export function templatesAreSafe(templates = WATI_TEMPLATES) {
  const wrong = [];
  for (const [say, t] of Object.entries(templates)) {
    for (const v of t.vars ?? []) {
      if (!NOTICE_VARS.includes(v)) wrong.push(`${say} → ${t.name} asks for ${v}`);
    }
  }
  return wrong;
}

/**
 * The three channels together.
 *
 * `send` takes one notice already addressed to one person and puts it down
 * every channel its urgency earns. The bell is awaited, because a notice
 * that is not in the bell did not happen; the other two are attempted and
 * their outcome recorded. A WhatsApp failure never costs somebody their
 * notice.
 */
/**
 * A channel that writes down what it would have sent, and sends nothing.
 *
 * Gaurav, 07-12-2026, asked what to do about email and WhatsApp before the
 * credentials exist: "Emails, WhatsApp you pretend."
 *
 * So they are pretended, and the pretending is visible. Every message that
 * would have gone out becomes a row in `outbox` — to whom, by which channel,
 * the subject, the body, and the moment — so that the wording can be read
 * before anybody receives it, and so a pilot can answer "was the dentist
 * told?" without anything having actually left the building.
 *
 * Two things this deliberately is not. It is not a silent success: the
 * result says `pretended: true` and the bell row is **not** stamped as
 * emailed, because nothing was emailed and a stamp saying otherwise would
 * be a lie told to the next person who looks. And it is not a stub that
 * disappears when the keys arrive — a real sender passed in takes
 * precedence, and this becomes the fallback it already was.
 *
 * The rule about names still holds. A pretended message is built from the
 * same allowlisted wording as a real one, so the outbox cannot become the
 * one place a patient's name leaks out of the portal.
 */
export function pretendNotices(db, channel) {
  return {
    name: channel,
    configured: () => true,
    pretend: true,

    async send(notice) {
      const to = channel === 'email' ? notice.to_email : notice.to_mobile;
      const row = await db.insert('outbox', {
        at: new Date(),
        channel,
        to_user_id: notice.to_user_id ?? null,
        to: to ?? null,
        notice_key: notice.key ?? null,
        subject: notice.subject ?? null,
        body: notice.body ?? null,
        // Why it would not have arrived even if we were really sending.
        blocked: to ? null : `this person has no ${channel === 'email' ? 'email' : 'mobile'} on file`,
      });
      return {
        ok: true,
        pretended: true,
        id: row?._id ?? null,
        note: to
          ? `written to the outbox; nothing was sent to ${to}`
          : 'written to the outbox; this person has no address on file',
      };
    },

    async check() {
      return {
        ok: true,
        pretended: true,
        note: `${channel} is pretended: every message is written to the outbox and none is sent`,
      };
    },
  };
}

export function noticeChannels({ db, email, whatsapp } = {}) {
  const bell = bellNotices(db);
  // A real sender if one was handed in; otherwise the pretend one, which
  // writes the message down instead of dropping it. `emailNotices()` with no
  // credentials refuses every notice with NO_EMAIL_ACCOUNT, which was right
  // while nobody was relying on it and is wrong now that a pilot wants to
  // read what would have gone out.
  const mail = email ?? pretendNotices(db, 'email');
  const wa = whatsapp ?? pretendNotices(db, 'whatsapp');

  return {
    async send(notice) {
      const out = { bell: null, email: null, whatsapp: null };

      out.bell = await bell.send(notice);

      if (notice.channels?.email) {
        out.email = await mail.send(notice).catch((e) => ({ ok: false, code: 'THREW', note: e.message }));
        if (out.email?.ok && !out.email.pretended && out.bell?.id) {
          await db.update('notices', { _id: out.bell.id }, { emailed_at: new Date() });
        }
      }

      if (notice.channels?.whatsapp) {
        out.whatsapp = await wa.send(notice).catch((e) => ({ ok: false, code: 'THREW', note: e.message }));
        if (out.whatsapp?.ok && !out.whatsapp.pretended && out.bell?.id) {
          await db.update('notices', { _id: out.bell.id }, { whatsapped_at: new Date() });
        }
      }

      return out;
    },

    async check() {
      return {
        bell: await bell.check(),
        email: await mail.check(),
        whatsapp: await wa.check(),
      };
    },
  };
}
