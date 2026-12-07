// The two partner screens.
//
// Accounts (M05): every account, and what may be done to a live one.
// Onboarding and approval (M08): adding one, correcting it while it is still
// an onboarding, the sales head's review, the program head's proposal, and
// Admin making it live.
//
// Four steps and three desks, on purpose. A sales member builds the
// onboarding, a sales head says it is complete, the program head proposes it,
// and only Admin makes it live — and only when GSTIN, agreement and NDA are
// actually on the record. The screen does not enforce any of that; the spine
// does. What the screen does is show each person the step that is theirs and
// say, in the rule's own words, why a step is not available yet. Those two
// are different jobs, and keeping them apart is why this file never decides
// anything.

import React, { useEffect, useState } from 'react';

import { get, post, uploadFile } from '../api.js';
import {
  isWhiteLabel, engagementsOf, engagementOf, boxLevelOf, chargesFor, nextStates,
} from '@avm/core';
import { formatDate, formatMoney } from '../i18n/index.js';
import { t, moduleName, words } from '../i18n/active.js';
import {
  AskLine, Done, Field, FilterChip, MASK, Opened, Pager, Refusal, Search, Table,
  state, useBrowse, useRows,
} from '../common.jsx';

const TYPE_KEY = {
  distributor: 'ui.distributor',
  oem: 'ui.oemPartner',
};

const typeName = (v) => t(TYPE_KEY[v] ?? '', v ?? '—');

/**
 * How this account trades with us, in words.
 *
 * A list, not a value: one firm can be our distributor and an OEM at the
 * same time (06-12-2026). Both are named rather than reduced to one label,
 * because "distributor" alone on an account that also sells under its own
 * brand is exactly the half-truth the old single `type` field told.
 */
const waysName = (partner) => {
  const held = engagementsOf(partner);
  return held.length ? held.map((e) => typeName(e.kind)).join(' + ') : '—';
};

const rupees = (paise) => (paise === MASK ? MASK : formatMoney(paise));

/**
 * The ways an account trades with us, asked once and used by both forms.
 *
 * Two ticks rather than one list, because the account may hold both: a firm
 * that distributes under our brand and also sells the same aligners under
 * its own. The box way is asked only of an OEM, and only one of the three —
 * "one option per partner, not more than one" — so it is a select and not a
 * second set of ticks. A distributor takes our box with our brand on it and
 * has no box way at all.
 */
function WaysFields({ form, set, idPrefix }) {
  return (
    <>
      <Field label={t('col.type')} hint={t('ui.waysAreBoth')}>
        <label className="check">
          <input
            type="checkbox"
            checked={form.distributor}
            onChange={set('distributor')}
          />
          {t('ui.distributor')}
        </label>
        <label className="check">
          <input type="checkbox" checked={form.oem} onChange={set('oem')} />
          {t('ui.oemPartner')}
        </label>
      </Field>

      {form.oem && (
        <Field
          label={t('col.boxLevel')}
          htmlFor={`${idPrefix}-box`}
          hint={t('ui.boxLevelExplained')}
        >
          <select
            id={`${idPrefix}-box`}
            required
            value={form.box_level}
            onChange={set('box_level')}
          >
            <option value="">{t('ui.chooseOne')}</option>
            <option value="plain">{t('ui.boxPlain')}</option>
            <option value="printed">{t('ui.boxPrinted')}</option>
            <option value="custom">{t('ui.boxCustom')}</option>
          </select>
        </Field>
      )}
    </>
  );
}

/**
 * Those ticks as the list the route takes.
 *
 * Built here rather than held in the form state, so the form never carries a
 * half-made engagement: an OEM tick with no box way chosen yet is a `plain`
 * nobody asked for, and the select is `required`, so the form cannot be sent
 * in that state at all.
 */
const waysFrom = (form) => [
  ...(form.distributor ? [{ kind: 'distributor' }] : []),
  ...(form.oem ? [{ kind: 'oem', box_level: form.box_level || null }] : []),
];


/**
 * What an account still needs before it can go live, counted the same way
 * the server counts it: a GSTIN, and a signed agreement and NDA with the
 * signed PDF behind each. Two text fields used to stand in for the papers
 * here and in the guard, so a screen could show an account ready to go live
 * on the strength of a word somebody typed.
 */
const signedPaper = (p, paper) => (p?.esigns ?? []).some(
  (e) => e.paper === paper && e.state === 'signed' && (e.file_id || e.signed_outside),
);
const paperOut = (p, paper) => (p?.esigns ?? []).some(
  (e) => e.paper === paper && e.state === 'sent',
);
const papersMissing = (p) => [
  ...(p?.gstin ? [] : ['gstin']),
  ...['agreement', 'nda'].filter((paper) => !signedPaper(p, paper)),
];


// ---------------------------------------------------------------------------
// The brand a white-label partner is known by
// ---------------------------------------------------------------------------
//
// The box is ours and it is white. What goes on it is theirs: the logo, the
// name as it should be printed, the lines of detail, and the artwork placed
// on the template we issue. This screen is how that is collected, which is
// the whole reason it exists — the information has to come from somewhere,
// and asking for it over email is how a logo arrives as a screenshot.
//
// Every refusal here is the server's own sentence. The screen never decides
// whether something is good enough to print.

const GATES = ['draft', 'prepress', 'proof', 'sample', 'approved'];

/** What is still needed, in the words the guard would use. */
function stillNeeded(kit) {
  if (!kit) return [];
  const left = [];
  if (!kit.brand_name?.trim()) left.push(t('ui.needBrandName'));
  if (!kit.logo_file_id) left.push(t('ui.needLogo'));
  if (!kit.artwork_file_id) left.push(t('ui.needArtwork'));
  if (!kit.colours?.length) left.push(t('ui.needColour'));
  if (!kit.support_contact?.trim()) left.push(t('ui.needSupport'));
  if (!kit.logo_reversed_file_id) left.push(t('ui.needReversedLogo'));
  if (!kit.rights_declared_at) left.push(t('ui.needRights'));
  if (!kit.approver_name?.trim()) left.push(t('ui.needApprover'));
  return left;
}

function BrandKit({ partner, mayBuild, me, onChanged }) {
  const [kit, setKit] = useState(null);
  const [history, setHistory] = useState([]);
  const [refusal, setRefusal] = useState(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState(null);

  async function load() {
    try {
      const out = await get(`/partners/${partner.ref}/brand`);
      setKit(out.current);
      setHistory(out.history ?? []);
      setForm(out.current ? {
        brand_name: out.current.brand_name ?? '',
        support_contact: out.current.support_contact ?? '',
        approver_name: out.current.approver_name ?? '',
        colour: '',
        pantone: '',
        line: '',
      } : null);
    } catch (e) { setRefusal(e.message); }
  }

  useEffect(() => { load(); /* eslint-disable-next-line */ }, [partner.ref]);

  const act = async (fn) => {
    setBusy(true); setRefusal(null);
    try { await fn(); await load(); onChanged?.(); }
    catch (e) { setRefusal(e.message); }
    finally { setBusy(false); }
  };

  const save = (patch) => act(() => post(`/partners/${partner.ref}/brand/${kit.version}`, patch));
  const moveTo = (to, reason) => act(
    () => post(`/partners/${partner.ref}/brand/${kit.version}/state`, { to, reason }),
  );

  const send = (kind, field) => async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await act(async () => {
      const up = await uploadFile(
        `/files?kind=${kind}&of=${encodeURIComponent(partner._id ?? partner.id ?? '')}`,
        file,
      );
      await post(`/partners/${partner.ref}/brand/${kit.version}`, { [field]: up._id });
    });
    e.target.value = '';
  };

  if (!isWhiteLabel(partner)) return null;

  const needed = stillNeeded(kit);
  // Which moves this person may make, and which are blocked and why.
  //
  // 07-12-2026: these controls named their own states — draft, proof,
  // sample — and were drawn for whoever had the screen. The lifecycle says
  // proof → sample and sample → approved are the **partner's** or Admin's,
  // so the programme head was given an "Approve the proof" button that
  // answered 403 every time she pressed it. Asked of `nextStates` instead,
  // which reads the same `by` list and the same guards the server does.
  const may = (to) => (kit
    ? nextStates('brand_kit', kit, me?.me ?? {}).find((x) => x.to === to)
    : null);
  const editable = kit && !['approved', 'superseded'].includes(kit.state);

  return (
    <section className="step mt">
      <h3>{t('ui.theirBrand')}</h3>
      <p className="hint">{t('ui.theirBrandExplained')}</p>

      {!kit && mayBuild && (
        <button
          type="button"
          disabled={busy}
          onClick={() => act(() => post(`/partners/${partner.ref}/brand`, {
            brand_name: partner.name, support_contact: null,
          }))}
        >
          {t('ui.startBrandKit')}
        </button>
      )}

      {kit && (
        <>
          <p>
            {/* `t` takes a fallback, not a substitution — composed here
                rather than inventing a placeholder the helper cannot fill. */}
            <strong>{t('col.version')} {kit.version}</strong>
            {' · '}{state(kit.state)}
          </p>

          {/* Where it has got to, and what is holding it. A control the
              server would refuse is disabled with the reason beside it. */}
          <ol className="gates">
            {GATES.map((g) => (
              <li key={g} className={GATES.indexOf(kit.state) >= GATES.indexOf(g) ? 'done' : ''}>
                {state(g)}
              </li>
            ))}
          </ol>

          {needed.length > 0 && (
            <p className="hint">{t('ui.stillNeeded')} {needed.join(' · ')}</p>
          )}

          {editable && mayBuild && form && (
            <>
              <Field label={t('ui.brandNameAsPrinted')} htmlFor="bk-name">
                <input
                  id="bk-name"
                  value={form.brand_name}
                  onChange={(e) => setForm({ ...form, brand_name: e.target.value })}
                  onBlur={() => form.brand_name.trim() && form.brand_name !== kit.brand_name
                    && save({ brand_name: form.brand_name.trim() })}
                />
              </Field>

              <Field label={t('ui.supportTheDentistSees')} htmlFor="bk-support" hint={t('ui.supportHint')}>
                <input
                  id="bk-support"
                  value={form.support_contact}
                  onChange={(e) => setForm({ ...form, support_contact: e.target.value })}
                  onBlur={() => form.support_contact.trim() !== (kit.support_contact ?? '')
                    && save({ support_contact: form.support_contact.trim() || null })}
                />
              </Field>

              <Field label={t('ui.logoVectorOnly')} htmlFor="bk-logo" hint={t('ui.logoHint')}>
                <input id="bk-logo" type="file" onChange={send('brand_logo', 'logo_file_id')} />
              </Field>

              <Field label={t('ui.logoReversed')} htmlFor="bk-logo-rev" hint={t('ui.logoReversedHint')}>
                <input id="bk-logo-rev" type="file" onChange={send('brand_logo', 'logo_reversed_file_id')} />
              </Field>

              <Field label={t('ui.artworkOnTemplate')} htmlFor="bk-art" hint={t('ui.artworkHint')}>
                <input id="bk-art" type="file" onChange={send('brand_artwork', 'artwork_file_id')} />
              </Field>

              <Field label={t('ui.brandColour')} htmlFor="bk-colour" hint={t('ui.pantoneHint')}>
                <div className="row">
                  <input
                    id="bk-colour"
                    placeholder={t('ui.colourName')}
                    value={form.colour}
                    onChange={(e) => setForm({ ...form, colour: e.target.value })}
                  />
                  <input
                    placeholder={t('ui.pantoneCode')}
                    value={form.pantone}
                    onChange={(e) => setForm({ ...form, pantone: e.target.value })}
                  />
                  <button
                    type="button"
                    disabled={busy || !form.colour.trim()}
                    onClick={() => save({
                      colours: [...(kit.colours ?? []),
                        { name: form.colour.trim(), pantone: form.pantone.trim() || null }],
                    }).then(() => setForm({ ...form, colour: '', pantone: '' }))}
                  >
                    {t('ui.add')}
                  </button>
                </div>
              </Field>

              {kit.colours?.length > 0 && (
                <p className="hint">
                  {kit.colours.map((c) => `${c.name}${c.pantone ? ` · ${c.pantone}` : ''}`).join(' · ')}
                </p>
              )}

              <Field label={t('ui.linesOnTheBox')} htmlFor="bk-line" hint={t('ui.linesHint')}>
                <div className="row">
                  <input
                    id="bk-line"
                    value={form.line}
                    onChange={(e) => setForm({ ...form, line: e.target.value })}
                  />
                  <button
                    type="button"
                    disabled={busy || !form.line.trim()}
                    onClick={() => save({
                      text_lines: [...(kit.text_lines ?? []), form.line.trim()],
                    }).then(() => setForm({ ...form, line: '' }))}
                  >
                    {t('ui.add')}
                  </button>
                </div>
              </Field>

              {kit.text_lines?.length > 0 && (
                <ul className="hint">
                  {kit.text_lines.map((l) => <li key={l}>{l}</li>)}
                </ul>
              )}

              <Field label={t('ui.whoSignsOff')} htmlFor="bk-approver" hint={t('ui.whoSignsOffHint')}>
                <input
                  id="bk-approver"
                  value={form.approver_name ?? ''}
                  onChange={(e) => setForm({ ...form, approver_name: e.target.value })}
                  onBlur={() => (form.approver_name ?? '').trim() !== (kit.approver_name ?? '')
                    && save({ approver_name: (form.approver_name ?? '').trim() || null })}
                />
              </Field>

              {/* We print this. Somebody has to say it is theirs to print. */}
              <div className="field check">
                <label htmlFor="bk-rights">
                  <input
                    id="bk-rights"
                    type="checkbox"
                    checked={Boolean(kit.rights_declared_at)}
                    disabled={busy || Boolean(kit.rights_declared_at)}
                    onChange={() => save({ rights_declared: true })}
                  />
                  {' '}{t('ui.rightsDeclared')}
                </label>
              </div>
            </>
          )}

          {/* The back half of the kit, 07-12-2026.
            *
            * Walking a custom-box OEM from the sign-in screen, the kit
            * reached "Prepress check" and stopped there for ever: there was
            * no control for the prepress → proof move at all, nothing to
            * write the prepress report the guard asks for, and no upload
            * for either the digital proof or the photograph of the printed
            * sample — both of which their own guards demand before the next
            * move. The two buttons that did exist were drawn enabled and
            * would have been refused.
            *
            * Nothing can be made for a white-label partner until the kit is
            * approved, so a custom-box OEM could be created, taken live and
            * sold aligners, and then wait for ever for a box. The ₹5,000
            * template fee, which is raised on approval, was never raised
            * either.
            */}
          {kit.state === 'prepress' && mayBuild && (
            <div className="step mt">
              <h4>{t('ui.prepressCheck')}</h4>
              <p className="hint">{t('ui.prepressExplained')}</p>
              <Field label={t('ui.prepressReport')} htmlFor="bk-prepress">
                <textarea
                  id="bk-prepress"
                  rows={3}
                  defaultValue={kit.prepress_note ?? ''}
                  onBlur={(e) => e.target.value.trim() !== (kit.prepress_note ?? '')
                    && save({ prepress_note: e.target.value.trim() })}
                />
              </Field>
              {may('proof')
                ? (
                  <>
                    <div className="row">
                      <button
                        type="button"
                        disabled={busy || !may('proof').ok}
                        onClick={() => moveTo('proof')}
                      >
                        {t('ui.prepressPassed')}
                      </button>
                    </div>
                    {!may('proof').ok && <p className="hint">{may('proof').reason}</p>}
                  </>
                )
                : <p className="hint">{t('ui.notYoursToMove')}</p>}
            </div>
          )}

          {kit.state === 'proof' && (
            <div className="step mt">
              <h4>{t('ui.theProof')}</h4>
              <p className="hint">{t('ui.proofExplained')}</p>
              {kit.proof_file_id
                ? <p className="hint">{t('ui.proofUploaded')}</p>
                : (
                  <Field label={t('ui.uploadTheProof')} htmlFor="bk-proof">
                    <input id="bk-proof" type="file" onChange={send('brand_proof', 'proof_file_id')} />
                  </Field>
                )}
              {may('sample')
                ? (
                  <>
                    <div className="row">
                      <button
                        type="button"
                        disabled={busy || !may('sample').ok}
                        onClick={() => moveTo('sample')}
                      >
                        {t('ui.approveProof')}
                      </button>
                    </div>
                    {!may('sample').ok && <p className="hint">{may('sample').reason}</p>}
                  </>
                )
                : <p className="hint">{t('ui.partnerApprovesTheProof')}</p>}
            </div>
          )}

          {kit.state === 'sample' && (
            <div className="step mt">
              <h4>{t('ui.thePrintedSample')}</h4>
              <p className="hint">{t('ui.sampleExplained')}</p>
              {kit.sample_photo_file_id
                ? <p className="hint">{t('ui.sampleUploaded')}</p>
                : (
                  <Field label={t('ui.uploadTheSample')} htmlFor="bk-sample">
                    <input id="bk-sample" type="file" onChange={send('brand_proof', 'sample_photo_file_id')} />
                  </Field>
                )}
              {may('approved')
                ? (
                  <>
                    <div className="row">
                      <button
                        type="button"
                        disabled={busy || !may('approved').ok}
                        onClick={() => moveTo('approved')}
                      >
                        {t('ui.approveSample')}
                      </button>
                    </div>
                    {!may('approved').ok && <p className="hint">{may('approved').reason}</p>}
                  </>
                )
                : <p className="hint">{t('ui.partnerApprovesTheSample')}</p>}
            </div>
          )}

          <div className="row mt">
            {kit.state === 'draft' && may('prepress') && (
              <button
                type="button"
                disabled={busy || needed.length > 0 || !may('prepress').ok}
                title={needed.length ? needed.join(' · ') : undefined}
                onClick={() => moveTo('prepress')}
              >
                {t('ui.sendForPrepress')}
              </button>
            )}
          </div>

          {kit.prepress_note && <p className="hint">{kit.prepress_note}</p>}
          {kit.rejected_reason && <p className="hint">{kit.rejected_reason}</p>}

          {history.length > 1 && (
            <p className="hint">
              {t('ui.earlierVersions')} {history.filter((h) => h.version !== kit.version)
                .map((h) => `v${h.version}`).join(', ')}
            </p>
          )}
        </>
      )}

      <Refusal>{refusal}</Refusal>
    </section>
  );
}

// ---------------------------------------------------------------------------
// M05 · Channel partner accounts
// ---------------------------------------------------------------------------

/**
 * A partner's own account, as one page.
 *
 * Gaurav, looking at his own portal on 06-12-2026: *"Why is the channel
 * partner seeing this? It is redundant."* He was right. M05 drew a
 * directory — a search box, sortable column heads, a pager — over a table
 * that held exactly one row, his own, and always would: scope hands a
 * partner its own account and nothing else. The screen was written for us
 * looking at many accounts and he was reading it as a directory of himself.
 *
 * The module stays in the menu. Taking it out was tried on 06-12-2026 and
 * reverted, because `needsModule` then answers 404 on the route as well and
 * a partner loses their own account rather than the screen that lists it.
 * What changes is what the screen draws.
 *
 * So: no search over one row, no sort on a column of one, no pager. The
 * facts of the account, the way down to their chairs, and for an OEM the
 * box they ship in — which is the one thing on here they are likely to have
 * a question about.
 */
function MyAccount({ account, canSeeDentists, me, drill, onChanged }) {
  if (!account) return <div className="empty">{t('ui.nothingHereYet')}</div>;
  // Their brand, on their own screen.
  //
  // 07-12-2026, walking the three OEM box ways: the lifecycle says the
  // **partner** approves the digital proof and the printed sample, and
  // declares that the marks are theirs to give — and this screen, the only
  // one they have for their account, had no brand kit on it at all. The
  // person the rules name as the approver had nowhere to approve.

  const white = isWhiteLabel(account);

  return (
    <>
      <h1>{t('ui.yourAccountTitle')}</h1>
      <p className="sub">{t('ui.threeNamesOneAccount')}</p>

      <dl className="facts">
        <div><dt>{t('col.code')}</dt><dd className="ref">{account.ref}</dd></div>
        <div><dt>{t('col.name')}</dt><dd><b>{account.name}</b></dd></div>
        <div><dt>{t('col.type')}</dt><dd>{waysName(account)}</dd></div>
        <div><dt>{t('col.state')}</dt><dd>{state(account.state)}</dd></div>
        <div><dt>{t('col.territory')}</dt><dd>{words(account.territory) || '—'}</dd></div>
        <div><dt>{t('col.city')}</dt><dd>{account.city ?? '—'}</dd></div>
        <div><dt>{t('col.gstin')}</dt><dd>{account.gstin ?? '—'}</dd></div>
        <div>
          <dt>{t('col.supply')}</dt>
          <dd>{account.supply_type_default ? t(`ui.${account.supply_type_default}Supply`, account.supply_type_default) : '—'}</dd>
        </div>
        {/* Nil for everybody, by a decision of 05-12-2026 — see
            rules/credit.js. Said as the arrangement rather than as a bare
            ₹0, because a partner reading a zero against "credit limit"
            will wonder whether theirs was refused. */}
        <div>
          <dt>{t('col.credit_limit')}</dt>
          <dd>
            {account.credit_limit_paise
              ? rupees(account.credit_limit_paise)
              : <span className="hint">{t('ui.paidBeforeShipping')}</span>}
          </dd>
        </div>
        <div>
          <dt>{t('ui.paymentTerms')}</dt>
          <dd>
            {account.payment_terms_days
              ? t('ui.nDays').replace('{n}', account.payment_terms_days)
              : t('ui.noTermsAgreed')}
          </dd>
        </div>
      </dl>

      {/* Only for an OEM, because a distributor ships in our box and the
          line would be noise on their screen. */}
      {white && (
        <div className="step mt">
          <h3>{t('ui.yourBox')}</h3>
          <p className="hint">
            {boxLevelOf(account)
              ? t(`ui.box${boxLevelOf(account)[0].toUpperCase()}${boxLevelOf(account).slice(1)}Explained`,
                t(`ui.box${boxLevelOf(account)[0].toUpperCase()}${boxLevelOf(account).slice(1)}`))
              : t('ui.whiteLabel')}
          </p>

          {/* And what it costs them. A partner billed ₹100 a box who has
              never been told so on any screen telephones to ask, and is
              right to. Shown only where there is a charge, because a line
              saying "nothing" is noise on a plain box. */}
          {chargesFor(account).per_box_paise > 0 && (
            <dl className="facts">
              <div>
                <dt>{t('ui.brandSetupFee')}</dt>
                <dd>{rupees(chargesFor(account).setup_paise)} {t('ui.oneTime')}</dd>
              </div>
              <div>
                <dt>{t('ui.brandPerBox')}</dt>
                <dd>{rupees(chargesFor(account).per_box_paise)} {t('ui.perBox')}</dd>
              </div>
            </dl>
          )}
        </div>
      )}

      {canSeeDentists && (
        <div className="row mt">
          <button
            type="button"
            onClick={() => drill?.('M04', { partner: { ref: account.ref, name: account.name } })}
          >
            {t('ui.seeDentists')}
          </button>
        </div>
      )}

      {/* Their brand. `BrandKit` draws nothing for a distributor, and for a
        * white-label account it draws the stage this account has reached —
        * including the two approvals that are the partner's own. */}
      <BrandKit
        partner={account}
        mayBuild={false}
        me={me}
        onChanged={() => onChanged?.()}
      />
    </>
  );
}

export function Partners({ me, opened, drill }) {
  // Opened from a dentist's row, the chip names the one account and the
  // search still works inside it.
  const only = opened?.partner ?? null;
  const browse = useBrowse('/partners', { filters: { q: undefined }, sort: 'name', dir: 'asc' });
  const { rows, total, refusal, reload } = browse;
  const [managing, setManaging] = useState(null);
  // The account whose brand kit is open, if any.
  const [branding, setBranding] = useState(null);
  const [editing, setEditing] = useState(null);
  const [note, setNote] = useState(null);
  const [denied, setDenied] = useState(null);
  const [busy, setBusy] = useState(false);

  const mine = me?.me?.partner_id;
  // Putting an account on hold or closing it is Admin's move. Everybody else
  // gets the list, which is what they came for anyway.
  const mayMove = (me?.me?.role === 'admin' || me?.me?.role === 'super_admin') && !mine;

  /**
   * Correcting a **live** account, added 06-12-2026.
   *
   * The rule has always said these fields are the program head's —
   * PROGRAM_HEAD_FIELDS is engagements, territory, brand_profile and the
   * default supply type — and the route has always allowed it whatever state
   * the account is in. No screen offered it. The one form that edits an
   * account lives on the onboarding screen, and that screen lists only
   * accounts still in onboarding, so the moment an account went live the
   * person who owns those fields had no way to reach them.
   *
   * It is not a small gap: a live account that moves territory cannot be
   * moved, and the engagements model settled the same day says a second way
   * of trading is added by "the program head on the screen, with a reason".
   * That was true of the rule and not of the portal.
   */
  const mayCorrect = ['sales_program_head', 'admin', 'super_admin'].includes(me?.me?.role) && !mine;
  // Whoever may change a partner account may build its brand kit — the same
  // test the onboarding panel uses, so the kit does not become reachable to
  // a wider set of people once the account goes live.
  const mayBrand = (me?.menu?.find((m) => m.key === 'M05')?.level ?? 0) >= 2 && !mine;
  const mayChangeWays = mayCorrect;

  // An account the program head has proposed has not been empanelled yet, so
  // it counts towards the line pointing at the onboarding screen.
  const notLiveYet = ['in_onboarding', 'proposed'];
  const onboarding = rows?.filter((p) => notLiveYet.includes(p.state)).length ?? 0;
  const canSeeDentists = Boolean(me?.menu?.find((m) => m.key === 'M04'));
  // Arrived from a dentist's row: one account, named in the chip above.
  const shown = only ? (rows ?? []).filter((p) => p.ref === only.ref) : rows;

  // A partner is looking at its own account and there is only ever one of
  // them. Everything a directory needs — search, sort, a pager — is noise
  // over a single row, so the page is drawn rather than the table.
  if (mine) {
    return (
      <>
        <Refusal>{refusal}</Refusal>
        <MyAccount
          account={(rows ?? [])[0]}
          canSeeDentists={canSeeDentists}
          me={me}
          drill={drill}
          onChanged={() => reload()}
        />
      </>
    );
  }

  return (
    <>
      <h1>{t('module.M05')}</h1>
      <p className="sub">
        {/* The words already end in a full stop, in all ten languages; a
            second one here read as "7 accounts.." on the screen. */}
        {mine ? t('ui.yourAccount') : `${total} ${total === 1 ? t('ui.account') : t('ui.accounts')}`}
        {' '}{t('ui.threeNamesOneAccount')}
      </p>

      <Refusal>{refusal}</Refusal>
      <Done>{note}</Done>

      <FilterChip
        label={t('col.channel_partner')}
        value={only?.name}
        onClear={() => drill?.('M05', null)}
      />

      <Search
        value={browse.q}
        onChange={browse.setQ}
        onClear={browse.clear}
        forgave={browse.forgave}
        hint={t('ui.searchPartnersOn')}
      />

      {!mine && onboarding > 0 && (
        <p className="hint">
          {onboarding} {onboarding === 1 ? t('ui.stillOnboarding') : t('ui.stillOnboardingMany')}
          {' '}{t('ui.seeOnboardingScreen')} {moduleName({ key: 'M08' })}.
        </p>
      )}

      <div className="mt">
        <Table
          browse={browse}
          empty={rows && shown.length === 0
            ? (browse.q ? t('ui.nothingFound') : t('ui.nothingHereYet'))
            : null}
          head={[
            { label: 'Code', key: 'ref' },
            { label: 'Name', key: 'name' },
            { label: 'Type', key: 'type' },
            { label: 'Territory' },
            { label: 'Dentists' },
            { label: 'State', key: 'state' },
            { label: 'Credit limit', num: true },
            { label: 'Action' },
          ]}
        >
          {shown?.map((p) => (
            <tr key={p.ref}>
              <td className="ref">{p.ref}</td>
              <td>
                {p.name}
                {isWhiteLabel(p) && (
                  <span className="phase" style={{ marginLeft: 8 }}>
                    {boxLevelOf(p)
                      ? t(`ui.box${boxLevelOf(p)[0].toUpperCase()}${boxLevelOf(p).slice(1)}`)
                      : t('ui.whiteLabel')}
                  </span>
                )}
              </td>
              <td>{waysName(p)}</td>
              <td>{words(p.territory)}</td>
              {/* The way down the chain. The dentists screen opens filtered
                  to this account, with its name in a chip and one click to
                  take the filter off. */}
              <td>
                {canSeeDentists ? (
                  <button
                    type="button" className="link"
                    onClick={() => drill?.('M04', { partner: { ref: p.ref, name: p.name } })}
                  >
                    {t('ui.seeDentists')}
                  </button>
                ) : <span className="muted">—</span>}
              </td>
              <td>{state(p.state)}</td>
              <td className="num">{rupees(p.credit_limit_paise)}</td>
              <td>
                {mayCorrect && !notLiveYet.includes(p.state) && (
                  <button
                    type="button"
                    className="plain small"
                    onClick={() => {
                      setEditing(editing === p.ref ? null : p.ref);
                      setManaging(null);
                      setDenied(null);
                    }}
                  >
                    {editing === p.ref ? t('ui.close') : t('ui.correctIt')}
                  </button>
                )}
                {mayMove && !notLiveYet.includes(p.state) && (
                  <button
                    type="button"
                    className="plain small"
                    onClick={() => { setManaging(managing === p.ref ? null : p.ref); setEditing(null); }}
                  >
                    {managing === p.ref ? t('ui.close') : t('ui.manage')}
                  </button>
                )}
                {/* Their brand, on a white-label account.
                  *
                  * 07-12-2026, walking the three OEM box ways. The brand kit
                  * lived only inside the onboarding panel, and the
                  * onboarding screen lists `in_onboarding` and `proposed`
                  * accounts only — so the moment a white-label account went
                  * live, its kit became unreachable by everybody. Nobody
                  * could start it, upload artwork, send it for checking or
                  * approve it. That means the ₹5,000 template fee was never
                  * raised, and because production is held until the kit is
                  * approved, nothing could ever be made for a custom-box
                  * OEM that had gone live: they could be sold aligners and
                  * then wait for ever.
                  *
                  * Its own control rather than hiding inside Manage, which
                  * is Admin's state moves and nothing a brand kit needs. */}
                {mayBrand && isWhiteLabel(p) && !notLiveYet.includes(p.state) && (
                  <button
                    type="button"
                    className="plain small"
                    onClick={() => {
                      setBranding(branding === p.ref ? null : p.ref);
                      setEditing(null);
                      setManaging(null);
                    }}
                  >
                    {branding === p.ref ? t('ui.close') : t('ui.theirBrand')}
                  </button>
                )}
              </td>
            </tr>
          ))}
        </Table>
      </div>

      <Pager browse={browse} />

      {editing && (
        <div className="panel mt">
          <div className="panelhead">
            <div>
              <h2>{rows.find((p) => p.ref === editing)?.name}</h2>
              <p className="sub">{t('ui.correctingALiveAccount')}</p>
            </div>
            <button type="button" className="plain small" onClick={() => setEditing(null)}>
              {t('ui.close')}
            </button>
          </div>

          <Refusal>{denied}</Refusal>

          <EditOnboarding
            partner={rows.find((p) => p.ref === editing)}
            busy={busy}
            mayChangeWays={mayChangeWays}
            onSave={async (body) => {
              setBusy(true);
              setDenied(null);
              try {
                await post(`/partners/${editing}`, body);
                setNote(t('ui.changesSaved'));
                setEditing(null);
                reload();
              } catch (err) {
                // The route's own sentence — "a change to a live account
                // needs a reason", "only the Sales Program Head changes
                // engagements" — rather than a second wording invented here.
                setDenied(err.message);
              } finally {
                setBusy(false);
              }
            }}
            onCancel={() => setEditing(null)}
          />
        </div>
      )}

      {managing && (
        <ManageAccount
          partner={rows.find((p) => p.ref === managing)}
          me={me}
          onChanged={(message) => { setNote(message); reload(); }}
          onClose={() => setManaging(null)}
        />
      )}

      {branding && (
        <div className="panel mt">
          <div className="panelhead">
            <div>
              <h2>{rows.find((p) => p.ref === branding)?.name}</h2>
              <p className="sub">{branding} · {t('ui.theirBrand')}</p>
            </div>
            <button type="button" className="plain small" onClick={() => setBranding(null)}>
              {t('ui.close')}
            </button>
          </div>
          <BrandKit
            partner={rows.find((p) => p.ref === branding)}
            mayBuild={mayBrand}
            me={me}
            onChanged={() => { reload(); }}
          />
        </div>
      )}
    </>
  );
}

/**
 * A live account: on hold, back on, dormant, closed.
 *
 * Only the moves the account's own state allows are offered, and each one
 * that the spine wants a reason for asks for one — the reason is what the
 * audit trail will have to answer with in six months.
 */
function ManageAccount({ partner, me, onChanged, onClose }) {
  const [refusal, setRefusal] = useState(null);
  const [busy, setBusy] = useState(false);
  // The move that is waiting for its reason, asked on the page rather than
  // in a browser modal.
  const [wants, setWants] = useState(null);

  // From the partner lifecycle, which is where these belong. A state with no
  // moves offers nothing, and closed is the end: there is no delete here.
  const MOVES = {
    live: [
      { to: 'on_hold', word: 'ui.putOnHold', needsReason: true },
      { to: 'dormant', word: 'ui.makeDormant', needsReason: false },
      { to: 'closed', word: 'ui.closeAccount', needsReason: true },
    ],
    on_hold: [
      { to: 'live', word: 'ui.takeOffHold', needsReason: true },
      { to: 'dormant', word: 'ui.makeDormant', needsReason: false },
      { to: 'closed', word: 'ui.closeAccount', needsReason: true },
    ],
    dormant: [
      { to: 'closed', word: 'ui.closeAccount', needsReason: true },
    ],
    closed: [],
  };

  const moves = MOVES[partner?.state] ?? [];

  // A move that needs a reason asks for it on the page: the button sets
  // `wants`, the field appears under the row, and this runs with the text.
  async function move(m, reason = null) {
    if (m.needsReason && (!reason || reason.trim().length < 5)) { setWants(m); return; }
    setBusy(true);
    setRefusal(null);
    try {
      await post(`/partners/${partner.ref}/state`, {
        to: m.to, ...(reason ? { reason: reason.trim() } : {}),
      });
      onChanged(`${partner.name} — ${t(`state.${m.to}`)}`);
      onClose();
    } catch (err) {
      setRefusal(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel mt">
      <div className="panelhead">
        <div>
          <h2>{partner?.name}</h2>
          <p className="sub">
            {partner?.ref} · {waysName(partner)} · {t(`state.${partner?.state}`)}
          </p>
        </div>
        <button type="button" className="plain small" onClick={onClose}>{t('ui.close')}</button>
      </div>

      <Refusal>{refusal}</Refusal>

      {moves.length === 0
        ? <p className="hint">{t('ui.nothingToDoHere')}</p>
        : (
          <div className="row mt">
            {moves.map((m) => (
              <button key={m.to} type="button" className="plain" disabled={busy} onClick={() => move(m)}>
                {t(m.word)}
              </button>
            ))}
          </div>
        )}

      {wants && (
        <AskLine
          label={t('ui.reasonPrompt')}
          hint={t('ui.reasonHint')}
          cta={t(wants.word)}
          busy={busy}
          onCancel={() => setWants(null)}
          onDone={(reason) => { setWants(null); move(wants, reason); }}
        />
      )}

      {/* Their brand, on a white-label account.
        *
        * 07-12-2026, walking the three OEM box ways from the sign-in screen.
        * This section existed only inside the onboarding panel, and the
        * onboarding screen lists `in_onboarding` and `proposed` accounts
        * only — so the moment a white-label account went live its brand kit
        * became unreachable by everybody. Nobody could start it, upload the
        * artwork, send it for checking or approve it, which means the
        * ₹5,000 template fee was never raised and, because production is
        * held until the kit is approved, nothing could ever be made for a
        * custom-box OEM that had gone live. They could be sold aligners
        * and then wait for ever.
        *
        * It belongs on both screens: the kit is usually built while the
        * account is still being onboarded, and it is corrected, re-issued
        * and re-approved long after the account is live.
        */}
      <BrandKit
        partner={partner}
        mayBuild={(me?.menu?.find((m) => m.key === 'M05')?.level ?? 0) >= 2}
        me={me}
        onChanged={() => onChanged(null)}
      />

      <p className="hint">{t('ui.termsThroughAccounts')}</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// M08 · Onboarding and approval
// ---------------------------------------------------------------------------

export function Onboarding({ me }) {
  // Both halves of the empanelment, in one list. An account the program head
  // has proposed is still an onboarding as far as anybody working on it is
  // concerned — it has simply stopped being editable and is waiting on Admin.
  // Dropping it off this screen the moment it was proposed would mean nobody
  // could see what they were waiting for.
  const browse = useBrowse('/partners', {
    filters: { state: 'in_onboarding,proposed' }, sort: 'name', dir: 'asc',
  });
  const { rows, refusal, reload } = browse;
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState(null);
  const [note, setNote] = useState(null);

  const held = me?.menu?.find((m) => m.key === 'M08')?.level ?? 0;
  const mayAdd = held >= 2;

  return (
    <>
      <h1>{t('module.M08')}</h1>
      <p className="sub">{t('ui.onboardingExplained')}</p>

      <Refusal>{refusal}</Refusal>
      <Done>{note}</Done>

      <Search
        value={browse.q}
        onChange={browse.setQ}
        onClear={browse.clear}
        forgave={browse.forgave}
        hint={t('ui.searchPartnersOn')}
      />

      {mayAdd && !adding && (
        <div className="row mt">
          <button type="button" onClick={() => { setAdding(true); setNote(null); }}>
            {t('ui.addPartner')}
          </button>
        </div>
      )}

      {adding && (
        <AddPartner
          onDone={(message) => { setAdding(false); setNote(message); reload(); }}
          onCancel={() => setAdding(false)}
        />
      )}

      <div className="mt">
        <Table
          browse={browse}
          empty={rows && rows.length === 0
            ? (browse.q ? t('ui.nothingFound') : t('ui.nothingHereYet'))
            : null}
          head={[
            { label: 'Code', key: 'ref' },
            { label: 'Name', key: 'name' },
            { label: 'Type', key: 'type' },
            { label: 'Territory' },
            { label: 'State', key: 'state' },
            { label: 'Papers' },
            { label: 'Reviewed' },
            { label: 'Action' },
          ]}
        >
          {/* Proposed first: it is the one waiting on somebody — unless the
              person has asked for an order of their own, in which case that
              is what they get. */}
          {(browse.order?.key
            ? (rows ?? [])
            : (rows ?? []).slice().sort((a, b) => (
              (b.state === 'proposed') - (a.state === 'proposed')
            ))).map((p) => {
            const short = papersMissing(p);
            return (
              <tr key={p.ref}>
                <td className="ref">{p.ref}</td>
                <td>{p.name}</td>
                <td>{waysName(p)}</td>
                <td>{words(p.territory)}</td>
                <td>{state(p.state)}</td>
                <td>
                  {short.length === 0
                    ? <span className="state">{t('ui.papersComplete')}</span>
                    : (
                      <span className="muted">
                        {t('ui.missing')} {short.map((k) => t(`col.${k}`)).join(', ')}
                      </span>
                    )}
                </td>
                <td>
                  {/* Reviewed is reviewed_by, as the guard has it; the date
                      is only how it is shown, and may be absent. */}
                  {p.reviewed_by
                    ? (p.reviewed_at ? formatDate(p.reviewed_at) : t('col.reviewed'))
                    : <span className="muted">{t('ui.notYet')}</span>}
                </td>
                <td>
                  <button
                    type="button"
                    className="plain small"
                    onClick={() => setOpen(open === p.ref ? null : p.ref)}
                  >
                    {open === p.ref ? t('ui.close') : t('ui.manage')}
                  </button>
                </td>
              </tr>
            );
          })}
        </Table>
      </div>

      {rows && rows.length === 0 && !refusal && <div className="empty">{t('ui.noOnboardings')}</div>}

      {open && (
        <Opened what={open}>
          <OneOnboarding
            partner={rows.find((p) => p.ref === open)}
            me={me}
            onChanged={(message) => { setNote(message); reload(); }}
            onClose={() => setOpen(null)}
          />
        </Opened>
      )}
    </>
  );
}

/**
 * Stage one: enough to have an account to talk about.
 *
 * It used to ask for everything at once, including the agreement and the NDA
 * as text boxes. Empanelment does not happen in one sitting — preliminary
 * details, then terms discussed, then the papers drawn up, then signed — and
 * a form that demands all of it on day one is a form people fill with
 * placeholders. The rest is added at its own stage, by whoever owns it.
 */
function AddPartner({ onDone, onCancel }) {
  const [form, setForm] = useState({
    name: '', distributor: true, oem: false, box_level: '',
    territory: '', city: '',
    gstin: '', brand_profile: '', supply_type_default: 'full',
  });
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState(null);

  // The enquiries this person can see that were won and have not become an
  // account yet. Naming the one this account came out of is what carries the
  // credit — both desks, as settled on 02-12-2026 — onto the account. The
  // API has always accepted it; until now no screen ever offered it, so
  // every account raised by hand arrived with its credit blank.
  const [won, setWon] = useState([]);
  const [fromLead, setFromLead] = useState('');

  React.useEffect(() => {
    let live = true;
    get('/leads?limit=200')
      .then((out) => {
        if (!live) return;
        setWon((out.rows ?? []).filter((l) => l.state === 'won'));
      })
      .catch(() => { if (live) setWon([]); });
    return () => { live = false; };
  }, []);

  const set = (k) => (e) => setForm({
    ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value,
  });

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setRefusal(null);
    try {
      const out = await post('/partners', {
        name: form.name.trim(),
        // One or both ways, with the box way on the OEM one. The route
        // refuses a distributor carrying a box way and an OEM carrying none,
        // which is why the two are sent as one list and never as two fields.
        engagements: waysFrom(form),
        territory: form.territory.trim(),
        city: form.city.trim() || undefined,
        gstin: form.gstin.trim() || null,
        brand_profile: form.brand_profile.trim() || null,
        supply_type_default: form.supply_type_default,
        from_lead: fromLead || undefined,
      });
      onDone(`${out.ref} — ${out.name}`);
    } catch (err) {
      setRefusal(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="panel mt" onSubmit={submit}>
      <h2>{t('ui.addPartner')}</h2>
      <p className="sub">{t('ui.startsAsOnboarding')}</p>

      <Field label={t('col.name')} htmlFor="p-name">
        <input id="p-name" required minLength={2} value={form.name} onChange={set('name')} />
      </Field>

      {won.length > 0 && (
        <Field label={t('ui.fromWhichEnquiry')} htmlFor="p-lead" hint={t('ui.fromWhichEnquiryHint')}>
          <select
            id="p-lead"
            value={fromLead}
            onChange={(e) => {
              setFromLead(e.target.value);
              // The enquiry already carries the name, the city and the
              // territory somebody typed once; retyping them here is how two
              // spellings of one distributor get onto two records.
              const l = won.find((x) => x._id === e.target.value);
              if (l) {
                setForm((f) => ({
                  ...f,
                  name: f.name.trim() || l.name || '',
                  city: f.city.trim() || l.city || '',
                  territory: f.territory.trim() || l.territory || '',
                }));
              }
            }}
          >
            <option value="">{t('ui.noEnquiry')}</option>
            {won.map((l) => (
              <option key={l._id} value={l._id}>
                {l.city ? `${l.name} — ${l.city}` : l.name}
              </option>
            ))}
          </select>
        </Field>
      )}

      <WaysFields form={form} set={set} idPrefix="p" />

      <Field label={t('col.territory')} htmlFor="p-territory">
        <input id="p-territory" required value={form.territory} onChange={set('territory')} />
      </Field>

      <Field label={t('col.city')} htmlFor="p-city">
        <input id="p-city" value={form.city} onChange={set('city')} />
      </Field>

      <Field label={t('col.supply')} htmlFor="p-supply" hint={t('ui.supplyDefault')}>
        <select id="p-supply" value={form.supply_type_default} onChange={set('supply_type_default')}>
          <option value="full">{t('ui.fullSupply')}</option>
          <option value="phased">{t('ui.phasedSupply')}</option>
        </select>
      </Field>

      {/* The GSTIN often arrives after the account is opened, so it is
          optional here and correctable for the life of the account. The
          agreement and the NDA are not fields at all: they are PDFs uploaded
          against the account and signed through Leegality, at their own
          stage. */}
      <Field label={t('col.gstin')} htmlFor="p-gstin" hint={t('ui.gstinLater')}>
        <input id="p-gstin" value={form.gstin} onChange={set('gstin')} />
      </Field>

      <p className="hint">{t('ui.papersComeLater')}</p>

      {form.oem && (
        <Field label={t('col.brand_profile')} htmlFor="p-brand">
          <input id="p-brand" value={form.brand_profile} onChange={set('brand_profile')} />
        </Field>
      )}

      <Refusal>{refusal}</Refusal>

      <div className="row mt">
        <button type="submit" disabled={busy}>{busy ? t('ui.saving') : t('ui.addPartner')}</button>
        <button type="button" className="plain" onClick={onCancel}>{t('ui.cancel')}</button>
      </div>
    </form>
  );
}

/**
 * One onboarding: correct it, review it, propose it, make it live.
 *
 * The four steps are shown together and in order, so that anybody looking
 * at the account can see where it has got to — including the person whose
 * step it is not. What they cannot do is still visible; it is simply not
 * theirs to press.
 */
/**
 * The agreement and the NDA: their status, and who said so.
 *
 * Walked through the screens on 07-12-2026 from the sign-in page onwards,
 * `POST /partners/:ref/esign` turned out to have existed since the
 * onboarding was built, with its tests, and **no screen anywhere offered
 * it** — so the panel showed "Agreement: Not yet", disabled "Propose the
 * account to Admin" with the reason, and gave nobody a way to fix either. No
 * channel partner created in the portal could ever go live. The rule allowed
 * it; nothing offered it.
 *
 * Gaurav's answer to how it should be offered: "you just keep status
 * currently, don't use this upload — make it 100% that agreement went
 * through." These papers are signed across a table far more often than
 * through a signing link, so this stage records that act and nothing else.
 * No upload, no signer fields, no gateway: one button per paper, and the
 * trail keeps who pressed it and when.
 *
 * Where a paper did go out through Leegality, this shows that instead, and
 * the signed copy coming back is the better evidence of the two. The screen
 * says which it is holding, because "signed, we have the PDF" and "signed,
 * Namrata says so" are different facts and a reader must be able to tell.
 */
function Papers({ partner, mayEdit, onChanged, onPartner }) {
  const [refusal, setRefusal] = useState(null);
  const [busy, setBusy] = useState(false);

  const act = async (fn) => {
    setBusy(true);
    setRefusal(null);
    try {
      const out = await fn();
      // The panel keys its own copy on the reference, so a fresh object with
      // the same reference would not reach it: hand the new one up directly.
      // Without this, marking a paper signed left the stage looking
      // untouched and the Propose button still disabled.
      if (out?.ref) onPartner?.(out);
      onChanged();
      return true;
    } catch (e) { setRefusal(e.message); return false; }
    finally { setBusy(false); }
  };

  return (
    <section className="step mt">
      <h3>{t('ui.thePapers')}</h3>
      <p className="hint">{t('ui.thePapersExplained')}</p>
      <Refusal>{refusal}</Refusal>

      {['agreement', 'nda'].map((paper) => {
        const row = (partner?.esigns ?? []).find(
          (e) => e.paper === paper && e.state === 'signed',
        );
        const out = (partner?.esigns ?? []).find((e) => e.paper === paper && e.state === 'sent');

        return (
          <div className="step" key={paper}>
            <h4>{t(`col.${paper}`)}</h4>

            {row && (
              <p className="hint">
                {t('ui.paperSigned')}
                {row.signed_at ? ` · ${formatDate(row.signed_at)}` : ''}
                {' · '}
                {row.signed_outside ? t('ui.paperOnPaper') : t('ui.paperCopyHeld')}
              </p>
            )}

            {!row && out && <p className="hint">{t('ui.paperOut')}</p>}

            {!row && !out && (
              mayEdit
                ? (
                  <>
                    <p className="hint">{t('ui.notYet')}</p>
                    <div className="row">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => act(
                          () => post(`/partners/${partner.ref}/paper-received`, { paper }),
                        )}
                      >
                        {t('ui.markPaperSigned')}
                      </button>
                    </div>
                  </>
                )
                : <p className="hint">{t('ui.notYet')}</p>
            )}
          </div>
        );
      })}
    </section>
  );
}

function OneOnboarding({ partner, me, onChanged, onClose }) {
  const [p, setP] = useState(partner);
  const [editing, setEditing] = useState(false);
  const [refusal, setRefusal] = useState(null);
  const [busy, setBusy] = useState(false);
  // Which question this panel is asking, if any. On the page rather than in
  // a browser modal — see AskLine in common.jsx.
  const [asking, setAsking] = useState(null);

  useEffect(() => { setP(partner); }, [partner?.ref]);

  const role = me?.me?.role;
  const held = me?.menu?.find((m) => m.key === 'M08')?.level ?? 0;
  const proposed = p?.state === 'proposed';
  // Editing and reviewing belong to an onboarding, not to a proposal: once
  // it has gone to Admin it is out of the sales side's hands until it comes
  // back. The server says the same thing, in both routes.
  const mayEdit = held >= 2 && !proposed;
  const mayReview = held >= 3 && !proposed;
  // The two signatures of 03-12-2026. Named by role, because the day a real
  // Sales Head exists these come apart on their own.
  const mayPropose = role === 'sales_program_head' || role === 'super_admin';
  const mayGoLive = role === 'admin' || role === 'super_admin';

  const short = papersMissing(p);
  // The guard reads `reviewed_by`, so this must too. It read `reviewed_at`,
  // and a record carrying one without the other — which the review route
  // never writes, but sample and imported data do — showed the step as not
  // done while the server would have allowed the next one. A control the
  // server would accept is not disabled in this portal.
  const reviewed = Boolean(p?.reviewed_by);

  const act = async (fn, message) => {
    setBusy(true);
    setRefusal(null);
    try {
      const out = await fn();
      if (out && out.ref) setP(out);
      onChanged(message);
      return true;
    } catch (err) {
      setRefusal(err.message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="panel mt">
      <div className="panelhead">
        <div>
          <h2>{p?.name}</h2>
          <p className="sub">{p?.ref} · {waysName(p)} · {t(`state.${p?.state}`)}</p>
        </div>
        <button type="button" className="plain small" onClick={onClose}>{t('ui.close')}</button>
      </div>

      <Refusal>{refusal}</Refusal>

      {/* 1 · the record */}
      {editing
        ? (
          <EditOnboarding
            partner={p}
            busy={busy}
            // How an account trades is the program head's to change, which
            // is the same test that lets them propose it. Anybody else sees
            // the ways and why they are not theirs, rather than a control
            // the server would refuse.
            mayChangeWays={mayPropose}
            onSave={(body) => act(
              () => post(`/partners/${p.ref}`, body),
              t('ui.changesSaved'),
            ).then((ok) => { if (ok) setEditing(false); })}
            onCancel={() => setEditing(false)}
          />
        )
        : (
          <>
            <dl className="facts">
              <div><dt>{t('col.territory')}</dt><dd>{words(p?.territory)}</dd></div>
              <div><dt>{t('col.city')}</dt><dd>{p?.city ?? '—'}</dd></div>
              <div><dt>{t('col.supply')}</dt><dd>{p?.supply_type_default === 'phased' ? t('ui.phasedSupply') : t('ui.fullSupply')}</dd></div>
              <div><dt>{t('col.gstin')}</dt><dd>{p?.gstin ?? <span className="muted">{t('ui.notYet')}</span>}</dd></div>
              {['agreement', 'nda'].map((paper) => (
                <div key={paper}>
                  <dt>{t(`col.${paper}`)}</dt>
                  <dd>
                    {signedPaper(p, paper)
                      ? t('ui.paperSigned')
                      : (
                        <span className="muted">
                          {paperOut(p, paper) ? t('ui.paperOut') : t('ui.notYet')}
                        </span>
                      )}
                  </dd>
                </div>
              ))}
            </dl>
            {mayEdit && (
              <div className="row">
                <button type="button" className="plain" onClick={() => setEditing(true)}>
                  {t('ui.editOnboarding')}
                </button>
              </div>
            )}
          </>
        )}

      {/* The brand, on a white-label account. Shown here rather than on its
          own screen because it is part of getting the account ready: an
          account whose boxes cannot be printed is not ready, whatever its
          papers say. */}
      <BrandKit partner={p} mayBuild={mayEdit} me={me} onChanged={() => onChanged(null)} />

      {/* The papers, at their own stage, which is what the Add partner form
          promises when it says they are not fields. */}
      <Papers
        partner={p}
        mayEdit={mayEdit}
        onChanged={() => onChanged(null)}
        onPartner={setP}
      />

      {/* 2 · the review */}
      <div className="step mt">
        <h3>{t('ui.step2Review')}</h3>
        {reviewed
          ? (
            <p className="hint">
              {p.reviewed_at ? `${t('ui.reviewedOn')} ${formatDate(p.reviewed_at)}` : t('col.reviewed')}
              {p.review_note ? ` — ${p.review_note}` : ''}
            </p>
          )
          : <p className="hint">{t('ui.notReviewedYet')}</p>}
        {mayReview && !reviewed && (asking === 'review'
          ? (
            <AskLine
              label={t('ui.reviewNotePrompt')}
              hint={t('ui.reviewNoteHint')}
              cta={t('ui.markReviewed')}
              busy={busy}
              optional
              onCancel={() => setAsking(null)}
              onDone={(note) => act(
                () => post(`/partners/${p.ref}/review`, note ? { note } : {}),
                t('ui.markedReviewed'),
              ).then((ok) => { if (ok) setAsking(null); })}
            />
          )
          : (
            <div className="row">
              <button type="button" disabled={busy} onClick={() => setAsking('review')}>
                {t('ui.markReviewed')}
              </button>
            </div>
          ))}
      </div>

      {/* 3 · the proposal */}
      <div className="step mt">
        <h3>{t('ui.step3Propose')}</h3>
        {proposed
          ? (
            <p className="hint">
              {t('ui.proposedOn')} {formatDate(p.state_changed_at)} — {t('ui.waitingWithAdmin')}
            </p>
          )
          : <p className="hint">{t('ui.notProposedYet')}</p>}
        {!proposed && short.length > 0 && (
          <p className="hint">
            {t('ui.cannotGoLiveWithout')} {short.map((k) => t(`col.${k}`)).join(', ')}.
          </p>
        )}
        {!proposed && short.length === 0 && !reviewed && <p className="hint">{t('ui.reviewFirst')}</p>}
        {!proposed && (mayPropose
          ? (
            <div className="row">
              <button
                type="button"
                disabled={busy || short.length > 0 || !reviewed}
                onClick={() => act(
                  () => post(`/partners/${p.ref}/state`, { to: 'proposed' }),
                  `${p.name} — ${t('state.proposed')}`,
                )}
              >
                {t('ui.proposeAccount')}
              </button>
            </div>
          )
          : <p className="hint">{t('ui.programHeadProposes')}</p>)}
      </div>

      {/* 4 · live */}
      <div className="step mt">
        <h3>{t('ui.step4Live')}</h3>
        {!proposed && <p className="hint">{t('ui.proposeFirst')}</p>}
        {mayGoLive
          ? (
            <div className="row">
              <button
                type="button"
                disabled={busy || !proposed}
                onClick={() => act(
                  () => post(`/partners/${p.ref}/state`, { to: 'live' }),
                  `${p.name} — ${t('state.live')}`,
                ).then((ok) => { if (ok) onClose(); })}
              >
                {t('ui.makeLive')}
              </button>
              {/* Admin's refusal. There is no 'rejected' state: a refused
                  account is one still being onboarded, and the reason is
                  what tells the program head what to fix. */}
              <button
                type="button"
                className="plain"
                disabled={busy || !proposed}
                onClick={() => setAsking('sendBack')}
              >
                {t('ui.sendBackToProgramHead')}
              </button>
            </div>
          )
          : <p className="hint">{t('ui.adminMakesLive')}</p>}

        {mayGoLive && asking === 'sendBack' && (
          <AskLine
            label={t('ui.reasonPrompt')}
            hint={t('ui.sendBackHint')}
            cta={t('ui.sendBackToProgramHead')}
            busy={busy}
            onCancel={() => setAsking(null)}
            onDone={(reason) => {
              if (reason.length < 5) return;
              act(
                () => post(`/partners/${p.ref}/state`, { to: 'in_onboarding', reason }),
                t('ui.onboardingSentBack'),
              ).then((ok) => { if (ok) setAsking(null); });
            }}
          />
        )}
      </div>
    </div>
  );
}

/**
 * Correcting an account, at any point in its life.
 *
 * This used to be refused outright the moment the account left onboarding,
 * which meant a legal name could never be corrected and a GSTIN that arrived
 * after registration could never be recorded. Now each field has an owner:
 * the desk keeps the details right, the program head decides what the
 * account is, and the terms go through Accounts. A change to a live account
 * says why, and the trail names who made it.
 */
function EditOnboarding({ partner, busy, mayChangeWays, onSave, onCancel }) {
  const [form, setForm] = useState({
    name: partner?.name ?? '',
    territory: partner?.territory ?? '',
    city: partner?.city ?? '',
    gstin: partner?.gstin ?? '',
    brand_profile: partner?.brand_profile ?? '',
    supply_type_default: partner?.supply_type_default ?? 'full',
    // The ways this account already trades, as ticks. Read off the list, so
    // the form opens showing what is true rather than a default: this used
    // to read a `type` field the form never carried, which meant the box
    // field never appeared and every save sent `box_level: null` — an edit
    // to an OEM's city quietly wiped the way its boxes are printed.
    distributor: Boolean(engagementOf(partner, 'distributor')),
    oem: Boolean(engagementOf(partner, 'oem')),
    box_level: boxLevelOf(partner) ?? '',
    // Why it is changing. Required once the account is live, because a
    // correction to something other people are already working from has to
    // say what it is for.
    reason: '',
  });
  const live = partner?.state && partner.state !== 'in_onboarding';

  const set = (k) => (e) => setForm({
    ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value,
  });

  return (
    <form
      className="mt"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({
          name: form.name.trim(),
          territory: form.territory.trim(),
          city: form.city.trim() || null,
          gstin: form.gstin.trim() || null,
          brand_profile: form.brand_profile.trim() || null,
          supply_type_default: form.supply_type_default,
          // Sent only by somebody it belongs to. Left out otherwise, which
          // is what the route expects of a partial edit: a desk correcting a
          // city must not restate how the account trades, because restating
          // it is how it gets changed by accident.
          ...(mayChangeWays ? { engagements: waysFrom(form) } : {}),
          reason: form.reason.trim() || undefined,
        });
      }}
    >
      <Field label={t('col.name')} htmlFor="e-name">
        <input id="e-name" required minLength={2} value={form.name} onChange={set('name')} />
      </Field>

      <Field label={t('col.territory')} htmlFor="e-territory">
        <input id="e-territory" required value={form.territory} onChange={set('territory')} />
      </Field>

      <Field label={t('col.city')} htmlFor="e-city">
        <input id="e-city" value={form.city} onChange={set('city')} />
      </Field>

      <Field label={t('col.supply')} htmlFor="e-supply">
        <select id="e-supply" value={form.supply_type_default} onChange={set('supply_type_default')}>
          <option value="full">{t('ui.fullSupply')}</option>
          <option value="phased">{t('ui.phasedSupply')}</option>
        </select>
      </Field>

      {mayChangeWays
        ? <WaysFields form={form} set={set} idPrefix="e" />
        : (
          <Field label={t('col.type')} hint={t('ui.waysAreProgramHeads')}>
            <p className="hint">{waysName(partner)}</p>
          </Field>
        )}

      <Field
        label={t('ui.whyChanging')}
        htmlFor="e-reason"
        hint={live ? t('ui.whyChangingLive') : t('ui.whyChangingDraft')}
      >
        <input
          id="e-reason"
          required={Boolean(live)}
          minLength={live ? 5 : 0}
          value={form.reason}
          onChange={set('reason')}
        />
      </Field>

      <Field label={t('col.gstin')} htmlFor="e-gstin">
        <input id="e-gstin" value={form.gstin} onChange={set('gstin')} />
      </Field>


      {form.oem && (
        <Field label={t('col.brand_profile')} htmlFor="e-brand">
          <input id="e-brand" value={form.brand_profile} onChange={set('brand_profile')} />
        </Field>
      )}

      <div className="row mt">
        <button type="submit" disabled={busy}>{busy ? t('ui.saving') : t('ui.save')}</button>
        <button type="button" className="plain" onClick={onCancel}>{t('ui.cancel')}</button>
      </div>
    </form>
  );
}
