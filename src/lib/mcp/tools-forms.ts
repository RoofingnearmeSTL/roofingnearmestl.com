import {
  FORM_HASH, FORM_MARKER, LIMITS, SERVICE_QUESTION, SWITCH_HASH, SWITCH_MARKER,
  createForm, formGaps, formPreview, formProblems, formsMissing, hashOf, isServiceQuestion, listAdForms, listForms, packItem, readAd, readForm, switchAdForm, switchMissing, unpackItem, withHint,
  type Choice, type FormDraft, type FormSwitch,
} from '../ads-launch/form'
import { AdPlatformError, ID_RE } from '../ads-launch/meta'
import { PHONES } from '../business'
import { getQueueItem, QUEUE_ID_RE, setQueueRuntime } from '../data-store/queue-store'
import { nowIso } from '../data-store/store-util'
import type { QueueRow } from '../data-store/automation-types'
import { QUEUE_TOOLS } from './tools-queue'
import { ToolInputError, boolArg, enumArg, refuseSecrets, strArg, strListArg, type Args, type ToolCtx, type ToolDef } from './tools-shared'

// Facebook lead forms from the brain (plan: docs/plans/brain-facebook-forms.md):
//   fb_form_list       the Page's forms, what each asks, and which ads use them. Never reads a lead.
//   fb_form_draft      checks a new form (or a changed copy of one) and saves it as a queue decision for Mike.
//   fb_form_create     after Mike's yes: creates exactly that form. No ad changes.
//   fb_ad_form_draft   saves "use this form in that ad" as its own queue decision.
//   fb_ad_form_switch  after Mike's yes: gives the ad a new creative that differs only in the form.
// Writes to Meta need Mike's yes on the queue item and ADS_AUTOMATION=on; both are owner-only in the cockpit.

type Client = Parameters<ToolDef['run']>[0]
const env = (ctx?: ToolCtx): Record<string, string | undefined> => ctx?.env ?? process.env
const fail = (e: unknown): string => withHint(e instanceof AdPlatformError ? e.message : 'the request to Meta failed')
const metaId = (v: unknown, what: string): string => {
  const id = strArg(v, 30)
  if (!ID_RE.test(id)) throw new ToolInputError(`bad_${what}: the numeric id from fb_form_list`)
  return id
}
const notConnected = (missing: string[]) => ({ configured: false, message: `Meta is not connected for this yet. Missing in Vercel: ${missing.join(', ')}.` })

const FORM_DONE = 'FORM_CREATED '
const SWITCH_DONE = 'FORM_SWITCHED '
function doneFrom(note: string | null, marker: string): Record<string, string> | null {
  const at = note?.indexOf(marker) ?? -1
  if (!note || at < 0) return null
  try { return JSON.parse(note.slice(at + marker.length)) as Record<string, string> } catch { return null }
}

async function approved<T extends { v: 1 }>(client: Client, args: Args, marker: string, prefix: string, tool: string): Promise<{ item: QueueRow; payload: T }> {
  const id = strArg(args.id, 20)
  if (!QUEUE_ID_RE.test(id)) throw new ToolInputError(`bad_id: the queue id ${tool} returned, e.g. MCP-12`)
  const item = await getQueueItem(client, id)
  if (!item) throw new ToolInputError(`not_found: no queue item ${id}`)
  const payload = item.area === 'ads' ? unpackItem<T>(item.detail, item.evidence, marker, prefix) : null
  if (!payload) throw new ToolInputError(`wrong_item: ${id} was not saved by ${tool}, or it was changed afterwards. Save a new one with ${tool}.`)
  if (item.decision !== 'yes') throw new ToolInputError(`not_approved: Mike has not said yes to ${id}. Show it to him; record his answer with queue_decide.`)
  return { item, payload }
}

async function saveDecision(client: Client, ctx: ToolCtx | undefined, x: { title: string; detail: string; question: string; evidence: string }): Promise<string> {
  const add = QUEUE_TOOLS.find((t) => t.name === 'queue_add')!
  const res = (await add.run(client, { title: x.title.slice(0, 200), detail: x.detail, area: 'ads', lane: 'decision', priority: 2, decision_question: x.question, evidence: x.evidence }, ctx)) as { id: string }
  return res.id
}

const choiceArg = (v: unknown): Choice[] =>
  (Array.isArray(v) ? v : []).slice(0, 12).map((q) => {
    const x = (q && typeof q === 'object' ? q : {}) as Args
    return { label: strArg(x.label, 200), choices: strListArg(x.choices, 20, 120) }
  })

const idSchema = (from: string) => ({ type: 'object', properties: { id: { type: 'string', description: `Queue id from ${from}.` } }, required: ['id'], additionalProperties: false })

export const FORM_TOOLS: ToolDef[] = [
  {
    name: 'fb_form_list',
    description: 'Mike\'s Facebook and Instagram lead forms (instant forms): the questions each one asks, what is missing for RoofLink or the follow-up email (ZIP, phone, email), and which ads use which form. Shows questions and totals only, never a lead.',
    inputSchema: { type: 'object', properties: { include_archived: { type: 'boolean', default: false } }, additionalProperties: false },
    needsDb: false,
    openWorld: true,
    async run(_client, args, ctx) {
      const e = env(ctx)
      const missing = formsMissing(e)
      if (missing.length) return notConnected(missing)
      const opts = { fetchImpl: ctx?.fetchImpl }
      try {
        const { forms, more } = await listForms(e, opts)
        let ads: Awaited<ReturnType<typeof listAdForms>> | null = null
        let adsNote: string | undefined
        const noAds = switchMissing(e)
        if (noAds.length) adsNote = `Which ads use each form is not shown: ${noAds.join(', ')} is missing in Vercel.`
        else {
          try { ads = await listAdForms(e, opts) } catch (err) { adsNote = `Could not read the ads: ${fail(err)}` }
          if (ads?.more) adsNote = 'Only the first 100 ads were checked.'
        }
        const shown = forms.filter((f) => boolArg(args.include_archived, false) || f.status !== 'ARCHIVED')
        return {
          forms: shown.map((f) => ({
            id: f.id, name: f.name, status: f.status, created: f.created || null, leads: f.leads,
            asks: f.questions.map((q) => `${q.label || q.type.toLowerCase().replace(/_/g, ' ')}${q.choices.length ? ` [${q.choices.join(' / ')}]` : ''}`),
            missing: formGaps(f),
            ...(ads ? { used_by_ads: ads.ads.filter((a) => a.form_ids.includes(f.id)).map((a) => ({ ad_id: a.ad_id, name: a.ad_name, status: a.status })) } : {}),
          })),
          ...(more ? { note: 'Only the first 200 forms are shown.' } : {}),
          ...(adsNote ? { ads_note: adsNote } : {}),
          editing: 'Facebook does not allow editing a published form. To change one, use fb_form_draft with copy_from.',
        }
      } catch (err) {
        return { error: fail(err) }
      }
    },
  },
  {
    name: 'fb_form_draft',
    description:
      'Prepare a new Facebook lead form, or a copy of an existing one with changes (copy_from), and save it as a queue decision for Mike. It creates nothing on Facebook. ZIP code, full name, phone and email are always asked. Anything left out comes from the copied form, or from a plain default. Wording must pass the site\'s rules (Illinois is exterior-only, no prices or invented offers, only our phone numbers). Show Mike the whole preview and anything in not_copied. After his yes (queue_decide), call fb_form_create.',
    inputSchema: {
      type: 'object',
      properties: {
        state: { type: 'string', enum: ['MO', 'IL'], description: 'Who the form is for. Illinois: exterior work only.' },
        name: { type: 'string', description: `Form name, only seen by us (max ${LIMITS.name}). Must be new.` },
        copy_from: { type: 'string', description: 'Form id from fb_form_list to start from.' },
        intro_title: { type: 'string', description: `Headline on the first screen (max ${LIMITS.introTitle}).` },
        intro_text: { type: 'string', description: `Text on the first screen (max ${LIMITS.introText}).` },
        questions: {
          type: 'array',
          description: `Our own questions, at most ${LIMITS.questions}. Replaces the copied form's own questions; leave out to keep them. Include one asking what they need. Fewer questions usually means more leads.`,
          items: { type: 'object', properties: { label: { type: 'string' }, choices: { type: 'array', items: { type: 'string' }, description: 'Leave out for a typed answer.' } }, required: ['label'], additionalProperties: false },
        },
        ask_street_address: { type: 'boolean', description: 'Default: as in the copied form, else false.' },
        thank_you_title: { type: 'string', description: `Headline after sending (max ${LIMITS.thanksTitle}).` },
        thank_you_text: { type: 'string', description: `Text after sending (max ${LIMITS.thanksText}).` },
      },
      required: ['state', 'name'],
      additionalProperties: false,
    },
    write: true,
    openWorld: true,
    async run(client, args, ctx) {
      const e = env(ctx)
      const state = enumArg(args.state, ['MO', 'IL'] as const)
      if (!state) throw new ToolInputError('bad_state: MO or IL')
      let from: Awaited<ReturnType<typeof readForm>> | null = null
      if (args.copy_from !== undefined) {
        const id = metaId(args.copy_from, 'copy_from')
        const missing = formsMissing(e)
        if (missing.length) return { saved: false, ...notConnected(missing) }
        try { from = await readForm(id, e, { fetchImpl: ctx?.fetchImpl }) } catch (err) { return { saved: false, error: fail(err) } }
      }
      const text = (given: unknown, copied: string | undefined, fallback: string): string => strArg(given, 600) || copied || fallback
      const copiedQuestions = from?.info.questions.filter((q) => q.type === 'CUSTOM').map((q) => ({ label: q.label, choices: q.choices }))
      const draft: FormDraft = {
        v: 1,
        state,
        name: strArg(args.name, 200),
        intro_title: text(args.intro_title, from?.introTitle, state === 'MO' ? 'Roof inspection with photos' : 'Siding, gutters, soffit and fascia'),
        intro_text: text(args.intro_text, from?.introText, 'Tell us a little about your home and we will call you.'),
        questions: args.questions !== undefined ? choiceArg(args.questions) : copiedQuestions ?? [SERVICE_QUESTION[state]],
        ask_street_address: boolArg(args.ask_street_address, from?.info.questions.some((q) => q.type === 'STREET_ADDRESS') ?? false),
        thank_you_title: text(args.thank_you_title, from?.thanksTitle, 'Request received'),
        thank_you_text: text(args.thank_you_text, from?.thanksText, `We will call you. You can also call us at ${PHONES[state].display}.`),
      }
      // the service question goes first, so it is the one the lead reader finds
      draft.questions = [...draft.questions.filter(isServiceQuestion), ...draft.questions.filter((q) => !isServiceQuestion(q))]
      refuseSecrets(JSON.stringify(draft))
      const problems = formProblems(draft)
      if (problems.length) return { saved: false, problems, preview: formPreview(draft), note: 'Fix these and call again. Wording copied from the old form is checked too: pass new text for it.' }

      const notes = [
        ...(from?.notCopied.length ? [`Not copied from the old form: ${from.notCopied.join('; ')}.`] : []),
        ...(draft.questions.some(isServiceQuestion) ? [] : ['No question asks what they need, so the service is unknown on each lead.']),
      ]
      const preview = formPreview(draft)
      const detail = packItem([...preview, ...notes, 'Creating it changes no ad.'], FORM_MARKER, draft)
      if (detail.length > 4000) return { saved: false, problems: ['too_long: shorten the text or use fewer questions'] }
      const question = `Create the Facebook lead form "${draft.name}"? No ad uses it until you approve that separately. A published form cannot be edited.`
      const id = await saveDecision(client, ctx, { title: `Facebook form: ${draft.name} (${state})`, detail, question, evidence: hashOf(FORM_HASH, draft) })
      return { saved: true, id, preview, ...(notes.length ? { not_copied: notes } : {}), question_for_mike: question, next: `Show Mike the preview and ask. If he says yes, record it with queue_decide (id ${id}, yes), then call fb_form_create.` }
    },
  },
  {
    name: 'fb_form_create',
    description: 'After Mike said yes to an fb_form_draft item (queue_decide), create exactly that form on the Facebook Page. Changes no ad. Never creates the same form twice. Returns the new form id.',
    inputSchema: idSchema('fb_form_draft'),
    write: true,
    openWorld: true,
    async run(client, args, ctx) {
      const e = env(ctx)
      const { item, payload: draft } = await approved<FormDraft>(client, args, FORM_MARKER, FORM_HASH, 'fb_form_draft')
      const done = doneFrom(item.note, FORM_DONE)
      if (done) return { created: false, already: true, form_id: done.form_id }
      const problems = formProblems(draft)
      if (problems.length) return { created: false, problems, note: 'The form no longer passes the rules. Save a new one with fb_form_draft.' }
      if (e.ADS_AUTOMATION !== 'on') return { created: false, configured: false, message: 'Ad changes are switched off (ADS_AUTOMATION is not "on" in Vercel).' }
      const missing = formsMissing(e)
      if (missing.length) return { created: false, ...notConnected(missing) }
      try {
        const r = await createForm(draft, e, { fetchImpl: ctx?.fetchImpl })
        if ('existing' in r) return { created: false, form_id: r.existing, message: 'The Page already has a form with this name. If an earlier try timed out, this is probably it: check it with fb_form_list. Otherwise save a draft with a new name.' }
        await setQueueRuntime(client, item.id, { runtime_status: 'shipped', shipped_at: nowIso(), note: `Form created on Facebook.\n${FORM_DONE}${JSON.stringify({ form_id: r.id })}` })
        return { created: true, form_id: r.id, next: 'No ad uses it yet. To put it in an ad, call fb_ad_form_draft with the ad id and this form id.' }
      } catch (err) {
        return { created: false, error: fail(err), note: 'Calling this again is safe: it first checks whether the form already exists.' }
      }
    },
  },
  {
    name: 'fb_ad_form_draft',
    description: 'Prepare switching an existing lead ad to another of Mike\'s forms, and save it as a queue decision for him. Changes nothing yet. After his yes (queue_decide), call fb_ad_form_switch. Also the way back: draft the switch again with the old form id.',
    inputSchema: {
      type: 'object',
      properties: { ad_id: { type: 'string', description: 'Ad id from fb_form_list (used_by_ads).' }, form_id: { type: 'string', description: 'The form the ad should use.' } },
      required: ['ad_id', 'form_id'],
      additionalProperties: false,
    },
    write: true,
    openWorld: true,
    async run(client, args, ctx) {
      const e = env(ctx)
      const adId = metaId(args.ad_id, 'ad_id')
      const formId = metaId(args.form_id, 'form_id')
      const missing = switchMissing(e)
      if (missing.length) return { saved: false, ...notConnected(missing) }
      try {
        const opts = { fetchImpl: ctx?.fetchImpl }
        const { forms } = await listForms(e, opts)
        const form = forms.find((f) => f.id === formId)
        if (!form) return { saved: false, error: 'That form is not on our Facebook Page.' }
        if (form.status !== 'ACTIVE') return { saved: false, error: `That form is ${form.status.toLowerCase() || 'not active'}, so an ad cannot use it.` }
        const ad = await readAd(adId, e, opts)
        if (ad.blocked) return { saved: false, error: ad.blocked }
        if (ad.formIds[0] === formId) return { saved: false, error: 'The ad already uses that form.' }
        const s: FormSwitch = { v: 1, ad_id: adId, ad_name: ad.name, creative_id: ad.creativeId, old_form_id: ad.formIds[0], form_id: formId, form_name: form.name }
        const old = forms.find((f) => f.id === s.old_form_id)?.name ?? s.old_form_id
        const gaps = formGaps(form)
        const lines = [
          `Switch the ad "${ad.name}" (${ad.status.toLowerCase().replace(/_/g, ' ') || 'status unknown'}) to another lead form.`,
          `Now: ${old}`, `New: ${form.name}`,
          ...(gaps.length ? [`The new form has ${gaps.join('; ')}.`] : []),
          'Text, picture, button, budget and audience stay the same. Meta may review the ad again and restart its learning.',
        ]
        const question = `Switch the ad "${ad.name}" from the form "${old}" to "${form.name}"? Meta may review the ad again.`
        const id = await saveDecision(client, ctx, { title: `Facebook ad: use form "${form.name}"`, detail: packItem(lines, SWITCH_MARKER, s), question, evidence: hashOf(SWITCH_HASH, s) })
        return { saved: true, id, summary: lines, question_for_mike: question, next: `If Mike says yes, record it with queue_decide (id ${id}, yes), then call fb_ad_form_switch.` }
      } catch (err) {
        if (err instanceof AdPlatformError) return { saved: false, error: fail(err) }
        throw err
      }
    },
  },
  {
    name: 'fb_ad_form_switch',
    description: 'After Mike said yes to an fb_ad_form_draft item (queue_decide), switch that ad to the approved form. It changes a real, possibly running ad. Only the form changes. Refuses if the ad was changed since Mike saw it.',
    inputSchema: idSchema('fb_ad_form_draft'),
    write: true,
    openWorld: true,
    async run(client, args, ctx) {
      const e = env(ctx)
      const { item, payload: s } = await approved<FormSwitch>(client, args, SWITCH_MARKER, SWITCH_HASH, 'fb_ad_form_draft')
      if (doneFrom(item.note, SWITCH_DONE)) return { switched: false, already: true, form_id: s.form_id }
      if (e.ADS_AUTOMATION !== 'on') return { switched: false, configured: false, message: 'Ad changes are switched off (ADS_AUTOMATION is not "on" in Vercel).' }
      const missing = switchMissing(e)
      if (missing.length) return { switched: false, ...notConnected(missing) }
      const opts = { fetchImpl: ctx?.fetchImpl }
      let creative_id: string
      try {
        const ad = await readAd(s.ad_id, e, opts)
        if (ad.formIds.length === 1 && ad.formIds[0] === s.form_id) return { switched: false, already: true, form_id: s.form_id }
        if (ad.blocked || ad.creativeId !== s.creative_id) return { switched: false, error: ad.blocked ?? 'The ad was changed after Mike saw this. Save a new one with fb_ad_form_draft.' }
        creative_id = (await switchAdForm(s, ad, e, opts)).creative_id
      } catch (err) {
        const spare = err instanceof AdPlatformError ? err.created.creative_id : undefined
        return { switched: false, error: fail(err), note: spare ? 'Meta did not confirm the change. Check which form the ad uses with fb_form_list before trying again.' : 'The ad was not changed.' }
      }
      await setQueueRuntime(client, item.id, { runtime_status: 'shipped', shipped_at: nowIso(), note: `The ad now uses the new form.\n${SWITCH_DONE}${JSON.stringify({ creative_id, old_form_id: s.old_form_id })}` })
      return { switched: true, ad_id: s.ad_id, form_id: s.form_id, undo: `To go back, use fb_ad_form_draft with form_id ${s.old_form_id}.`, next: 'Check the ad in Ads Manager: Meta may review it again. Send a test lead through the new form.' }
    },
  },
]
