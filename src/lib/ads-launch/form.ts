import { PHONES, type State } from '../business'
import { lintContent } from '../content-lint'
import { sha256Hex } from './draft'
import { AdPlatformError, graph, ID_RE, type Deadline } from './meta'

// Facebook/Instagram lead forms ("instant forms") for the brain's form tools (src/lib/mcp/tools-forms.ts, plan in
// docs/plans/brain-facebook-forms.md). Form questions and totals only: nothing here ever reads a lead.
// API notes (read Dec 16 2026, https://developers.facebook.com/docs/marketing-api/guides/lead-ads/create): forms are made
// with POST /<page>/leadgen_forms and a Page access token. A published form can't be edited, only archived. An ad's form
// sits in its creative (call_to_action.value.lead_gen_form_id), so switching forms means a new creative on the ad.

type Env = Record<string, string | undefined>
type Rec = Record<string, unknown>
export type NetOpts = { fetchImpl?: typeof fetch }

const rec = (v: unknown): Rec => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Rec) : {})
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '')

export const PRIVACY_URL = 'https://www.roofingnearmestl.com/privacy'
export const FORM_MARKER = 'FORM_DRAFT v1'
export const FORM_HASH = 'form_draft_sha256='
export const SWITCH_MARKER = 'FORM_SWITCH v1'
export const SWITCH_HASH = 'form_switch_sha256='

export type Choice = { label: string; choices: string[] }
export type FormDraft = {
  v: 1
  state: State
  name: string
  intro_title: string
  intro_text: string
  /** Own questions, in order. The service question comes first when there is one. No choices = a short typed answer. */
  questions: Choice[]
  ask_street_address: boolean
  thank_you_title: string
  thank_you_text: string
}
export type FormSwitch = { v: 1; ad_id: string; ad_name: string; creative_id: string; old_form_id: string; form_id: string; form_name: string }

export const LIMITS = { name: 100, introTitle: 60, introText: 300, questions: 5, label: 100, choices: 8, choice: 60, thanksTitle: 60, thanksText: 300 } as const

/** Default service question per state. Illinois is exterior-only, so it never offers roof work. */
export const SERVICE_QUESTION: Record<State, Choice> = {
  MO: { label: 'What do you need?', choices: ['Roof repair', 'Roof replacement', 'Not sure'] },
  IL: { label: 'What do you need?', choices: ['Siding', 'Gutters', 'Soffit and fascia', 'Something else outside'] },
}

const SERVICE_RE = /service|project|\bneed|looking for|help (?:you )?with/i
export const isServiceQuestion = (q: Choice): boolean => q.choices.length > 0 && SERVICE_RE.test(q.label)
// Meta bans asking for these in a lead form, and we never want them.
const SENSITIVE = /social security|\bssn\b|password|credit card|card number|bank account|policy number|date of birth|birthday|income|health|medical|religio|\brace\b|ethnic|politic/i

/** Problems with a form, safe to show. Empty = it may go ahead. Runs when saved and again before creating. */
export function formProblems(d: FormDraft): string[] {
  const p: string[] = []
  if (d.v !== 1) p.push('bad_version')
  if (d.state !== 'MO' && d.state !== 'IL') return [...p, 'state: MO or IL']
  const len = (label: string, value: string, max: number, min = 1) => { if (value.length < min || value.length > max) p.push(`${label}: ${min}-${max} characters`) }
  len('name', d.name, LIMITS.name)
  len('intro_title', d.intro_title, LIMITS.introTitle)
  len('intro_text', d.intro_text, LIMITS.introText)
  len('thank_you_title', d.thank_you_title, LIMITS.thanksTitle)
  len('thank_you_text', d.thank_you_text, LIMITS.thanksText)
  if (d.questions.length > LIMITS.questions) p.push(`questions: at most ${LIMITS.questions}, counting the service question`)
  for (const q of d.questions) {
    len(`question "${q.label.slice(0, 40)}"`, q.label, LIMITS.label)
    if (q.choices.length === 1 || q.choices.length > LIMITS.choices) p.push(`choices for "${q.label.slice(0, 40)}": 2-${LIMITS.choices}, or none for a typed answer`)
    if (q.choices.some((c) => !c || c.length > LIMITS.choice)) p.push(`choices for "${q.label.slice(0, 40)}": each 1-${LIMITS.choice} characters`)
    if (new Set(q.choices.map((c) => c.toLowerCase())).size !== q.choices.length) p.push(`choices for "${q.label.slice(0, 40)}": no repeats`)
    if (SENSITIVE.test(q.label)) p.push(`question "${q.label.slice(0, 40)}": Meta does not allow asking for this`)
  }
  if (new Set(d.questions.map((q) => q.label.toLowerCase())).size !== d.questions.length) p.push('questions: no repeats')
  const own = PHONES[d.state].display.replace(/\D/g, '')
  for (const t of [d.name, d.intro_title, d.intro_text, d.thank_you_title, d.thank_you_text, ...d.questions.flatMap((q) => [q.label, ...q.choices])]) {
    for (const e of lintContent(t, { state: d.state }).errors) p.push(`copy: ${e}`)
    for (const other of Object.values(PHONES)) {
      const digits = other.display.replace(/\D/g, '')
      if (digits !== own && t.replace(/\D/g, '').includes(digits)) p.push(`copy: wrong_phone (a ${d.state} form uses ${PHONES[d.state].display})`)
    }
  }
  return [...new Set(p)]
}

// Question keys come back with each lead and src/lib/meta-leads.ts reads them, so they are fixed here: our own question
// may never look like the state, ZIP or service question to that reader.
const RESERVED = /zip|postal|state|where|service|work|project|help|need|email|phone|name|city|address/
const slug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 50)

/** The questions as Meta wants them. Name, phone, email and ZIP are always asked (RoofLink needs phone and ZIP). */
export function metaQuestions(d: FormDraft): Rec[] {
  const used = new Set<string>()
  let service = false
  const own = d.questions.map((q, i) => {
    let key = slug(q.label)
    if (!service && isServiceQuestion(q)) { key = 'service_needed'; service = true } else if (!key || RESERVED.test(key) || used.has(key)) key = `question_${i + 1}`
    used.add(key)
    const keys = new Set<string>()
    return {
      type: 'CUSTOM', key, label: q.label,
      ...(q.choices.length ? { options: q.choices.map((value, n) => { let k = slug(value) || `choice_${n + 1}`; if (keys.has(k)) k = `${k}_${n + 1}`; keys.add(k); return { value, key: k } }) } : {}),
    }
  })
  return [
    ...own,
    ...(d.ask_street_address ? [{ type: 'STREET_ADDRESS', key: 'street_address' }] : []),
    { type: 'ZIP', key: 'zip_code' },
    { type: 'FULL_NAME', key: 'full_name' },
    { type: 'PHONE', key: 'phone_number' },
    { type: 'EMAIL', key: 'email' },
  ]
}

export function formParams(d: FormDraft): Record<string, string> {
  return {
    name: d.name,
    locale: 'EN_US',
    questions: JSON.stringify(metaQuestions(d)),
    context_card: JSON.stringify({ title: d.intro_title, style: 'PARAGRAPH_STYLE', content: [d.intro_text], button_text: 'Continue' }),
    privacy_policy: JSON.stringify({ url: PRIVACY_URL, link_text: 'Privacy policy' }),
    thank_you_page: JSON.stringify({
      title: d.thank_you_title, body: d.thank_you_text, button_type: 'CALL_BUSINESS', button_text: 'Call us',
      business_phone_number: `+1${PHONES[d.state].display.replace(/\D/g, '')}`, country_code: 'US',
    }),
  }
}

/** The whole form in words, for Mike. */
export function formPreview(d: FormDraft): string[] {
  return [
    `Facebook lead form: ${d.name} (${d.state === 'MO' ? 'Missouri' : 'Illinois'})`,
    `Intro: ${d.intro_title}. ${d.intro_text}`,
    ...d.questions.map((q) => `Question: ${q.label} ${q.choices.length ? `[${q.choices.join(' / ')}]` : '[typed answer]'}`),
    `Contact details: ${d.ask_street_address ? 'street address, ' : ''}ZIP code, full name, phone, email`,
    `After sending: ${d.thank_you_title}. ${d.thank_you_text} Button: call ${PHONES[d.state].display}.`,
    `Privacy policy: ${PRIVACY_URL}`,
  ]
}

// ---- storing a draft in a queue item (same idea as draft.ts: readable text, then exact JSON, hash in evidence) ----

export const packItem = (lines: string[], marker: string, payload: unknown): string => [...lines, '---', marker, JSON.stringify(payload)].join('\n')
export const hashOf = (prefix: string, payload: unknown): string => `${prefix}${sha256Hex(JSON.stringify(payload))}`

export function unpackItem<T extends { v: 1 }>(detail: string | null, evidence: string | null, marker: string, prefix: string): T | null {
  if (!detail || !evidence?.startsWith(prefix)) return null
  const at = detail.lastIndexOf(`\n${marker}\n`)
  if (at < 0) return null
  const json = detail.slice(at + marker.length + 2).trim()
  if (sha256Hex(json) !== evidence.slice(prefix.length).trim()) return null
  try {
    const v = JSON.parse(json) as T
    return v && typeof v === 'object' && v.v === 1 ? v : null
  } catch {
    return null
  }
}

// ---- Meta ----

const missingOf = (env: Env, keys: readonly string[]): string[] => keys.filter((k) => !(env[k] ?? '').trim())
export const formsMissing = (env: Env): string[] => missingOf(env, ['META_SYSTEM_USER_TOKEN', 'META_PAGE_ID'])
export const switchMissing = (env: Env): string[] => missingOf(env, ['META_SYSTEM_USER_TOKEN', 'META_PAGE_ID', 'META_AD_ACCOUNT_ID'])

const systemToken = (env: Env): string => (env.META_SYSTEM_USER_TOKEN ?? '').trim()
function numeric(env: Env, key: string): string {
  const v = (env[key] ?? '').trim().replace(/^act_/, '')
  if (!ID_RE.test(v)) throw new AdPlatformError(`${key} is missing or not numeric`)
  return v
}
const deadlineIn = (ms: number): Deadline => ({ at: Date.now() + ms })

/** Adds what to fix when Meta answers with a permission code. */
export function withHint(message: string): string {
  // Meta's error reference calls 200/5258005 "API access blocked". It does not say why, so don't guess at permissions.
  if (/code 200\/5258005\b/.test(message)) return `${message}. Meta calls this "API access blocked". Open the app in Meta's App Dashboard (developers.facebook.com/apps) and read the alerts there: they should say what Meta wants done.`
  if (/code (?:10|200)\b/.test(message)) return `${message}. The Meta system user may be missing access to the Page or ad account, or the pages_manage_ads / ads_management permission (docs/automation-setup.md section 4).`
  if (/code 190\b/.test(message)) return `${message}. The Meta token is no longer valid: make a new one and update META_SYSTEM_USER_TOKEN in Vercel.`
  return message
}

async function pageToken(env: Env, page: string, deadline: Deadline, f?: typeof fetch): Promise<string> {
  const t = str((await graph('GET', `/${page}`, { fields: 'access_token' }, systemToken(env), deadline, f)).access_token)
  if (!t) throw new AdPlatformError('Meta gave no Page token: the system user has no access to this Page')
  return t
}

export type FormInfo = { id: string; name: string; status: string; created: string; leads: number | null; questions: { type: string; key: string; label: string; choices: string[] }[] }

function formInfo(raw: unknown): FormInfo {
  const r = rec(raw)
  return {
    id: str(r.id), name: str(r.name).slice(0, 200), status: str(r.status), created: str(r.created_time).slice(0, 10),
    leads: typeof r.leads_count === 'number' ? r.leads_count : null,
    questions: arr(r.questions).map((q) => {
      const x = rec(q)
      return { type: str(x.type).toUpperCase(), key: str(x.key), label: str(x.label).slice(0, 200), choices: arr(x.options).map((o) => str(rec(o).value)).filter(Boolean) }
    }),
  }
}

/** What a form lacks for our lead handling. */
export function formGaps(f: Pick<FormInfo, 'questions'>): string[] {
  const has = (...types: string[]) => f.questions.some((q) => types.includes(q.type))
  return [
    ...(has('PHONE') ? [] : ['no phone: nobody can call back, and RoofLink refuses the lead']),
    ...(has('ZIP', 'POST_CODE') ? [] : ['no ZIP code: RoofLink refuses the lead, so it must be added by hand']),
    ...(has('EMAIL') ? [] : ['no email: the homeowner gets no follow-up email']),
  ]
}

/** Our Page's forms, up to 200. Never reads leads, only Meta's own count. */
export async function listForms(env: Env, opts: NetOpts = {}): Promise<{ forms: FormInfo[]; more: boolean }> {
  const page = numeric(env, 'META_PAGE_ID')
  const d = deadlineIn(22_000)
  const token = await pageToken(env, page, d, opts.fetchImpl)
  const forms: FormInfo[] = []
  let after = ''
  let fields = 'id,name,status,questions,created_time,leads_count'
  const read = () => graph('GET', `/${page}/leadgen_forms`, { fields, limit: '50', ...(after ? { after } : {}) }, token, d, opts.fetchImpl)
  for (let i = 0; i < 4; i++) {
    let r: Rec
    try {
      r = await read()
    } catch (e) {
      // the date and count are extras Meta's guide does not list: go without them rather than fail
      if (i > 0 || !(e instanceof AdPlatformError) || !/code 100\b/.test(e.message)) throw e
      fields = 'id,name,status,questions'
      r = await read()
    }
    if (!Array.isArray(r.data)) throw new AdPlatformError('Incomplete Meta form list')
    forms.push(...r.data.map(formInfo))
    const paging = rec(r.paging)
    after = paging.next ? str(rec(paging.cursors).after) : ''
    if (paging.next && !after) throw new AdPlatformError('Incomplete Meta form pagination')
    if (!after) return { forms, more: false }
  }
  return { forms, more: true }
}

export type FormLead = { id: string; at: number; form: string }

/**
 * Meta's own list of the leads our forms received since a moment: lead id, time and form name only. It never asks Meta
 * for the answers (names, phones, addresses). Throws rather than return a short list, so a gap is never hidden.
 */
export async function recentFormLeads(env: Env, since: number, opts: NetOpts = {}): Promise<FormLead[]> {
  const { forms, more } = await listForms(env, opts)
  if (more) throw new AdPlatformError('The Page has too many forms to check them all')
  const d = deadlineIn(30_000)
  const token = await pageToken(env, numeric(env, 'META_PAGE_ID'), d, opts.fetchImpl)
  const expected = env.META_WATCH_FORM_ID?.trim()
  if (!forms.length || (expected && !forms.some(f => f.id === expected))) {
    throw new AdPlatformError('Expected Facebook forms were not visible')
  }
  const seen = new Set<string>()
  const out: FormLead[] = []
  for (const form of forms) {
    if (form.leads === 0 && expected !== form.id) continue
    let after = ''
    for (let i = 0; ; i++) {
      if (i === 10) throw new AdPlatformError('A form has too many leads to check them all')
      const r = await graph('GET', `/${form.id}/leads`, { fields: 'id,created_time', limit: '100', ...(after ? { after } : {}) }, token, d, opts.fetchImpl)
      if (!Array.isArray(r.data)) throw new AdPlatformError('Incomplete Meta lead list')
      for (const raw of r.data) {
        const id = str(rec(raw).id)
        const at = Date.parse(str(rec(raw).created_time).replace(/([+-]\d{2})(\d{2})$/, '$1:$2'))
        if (!ID_RE.test(id) || !Number.isFinite(at)) throw new AdPlatformError('Meta sent a lead without an id or time')
        if (at >= since && !seen.has(id)) {
          seen.add(id)
          out.push({ id, at, form: form.name })
        }
      }
      const paging = rec(r.paging)
      after = paging.next ? str(rec(paging.cursors).after) : ''
      if (paging.next && !after) throw new AdPlatformError('Incomplete Meta lead pagination')
      if (!after) break
    }
  }
  return out.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id))
}

/** One form's own questions and wording, to start a copy from. */
export async function readForm(id: string, env: Env, opts: NetOpts = {}): Promise<{ info: FormInfo; introTitle: string; introText: string; thanksTitle: string; thanksText: string; notCopied: string[] }> {
  if (!(await listForms(env, opts)).forms.some((f) => f.id === id)) throw new AdPlatformError('That form is not on our Facebook Page')
  const d = deadlineIn(15_000)
  const token = await pageToken(env, numeric(env, 'META_PAGE_ID'), d, opts.fetchImpl)
  const r = await graph('GET', `/${id}`, { fields: 'id,name,status,questions,context_card,thank_you_page' }, token, d, opts.fetchImpl)
  const card = rec(r.context_card)
  const thanks = rec(r.thank_you_page)
  const info = formInfo(r)
  const notCopied: string[] = []
  if (card.cover_photo || card.cover_photo_id) notCopied.push('the cover photo')
  if (arr(r.questions).some((q) => arr(rec(q).dependent_conditional_questions).length || str(rec(q).conditional_questions_group_id))) notCopied.push('questions that depend on an earlier answer')
  const contact = ['FULL_NAME', 'FIRST_NAME', 'LAST_NAME', 'EMAIL', 'PHONE', 'ZIP', 'POST_CODE', 'STREET_ADDRESS', 'CUSTOM']
  const others = info.questions.filter((q) => !contact.includes(q.type)).map((q) => q.label || q.type.toLowerCase().replace(/_/g, ' '))
  if (others.length) notCopied.push(`these contact questions: ${others.join(', ')}`)
  return { info, introTitle: str(card.title), introText: arr(card.content).map(str).filter(Boolean).join(' '), thanksTitle: str(thanks.title), thanksText: str(thanks.body), notCopied }
}

/** Create the form. Refuses when the Page already has one by this name, so a retry after a timeout never makes a second. */
export async function createForm(draft: FormDraft, env: Env, opts: NetOpts = {}): Promise<{ id: string } | { existing: string }> {
  const { forms, more } = await listForms(env, opts)
  const same = forms.find((f) => f.name.trim().toLowerCase() === draft.name.toLowerCase())
  if (same) return { existing: same.id }
  if (more) throw new AdPlatformError('The Page has too many forms to check for a duplicate name. Archive old ones first')
  const page = numeric(env, 'META_PAGE_ID')
  const d = deadlineIn(20_000)
  const token = await pageToken(env, page, d, opts.fetchImpl)
  const id = str((await graph('POST', `/${page}/leadgen_forms`, formParams(draft), token, d, opts.fetchImpl)).id)
  if (!ID_RE.test(id)) throw new AdPlatformError('Meta did not return a form id')
  return { id }
}

// ---- which form an ad uses, and switching it ----

type Slot = 'link_data' | 'video_data'
const slotOf = (spec: Rec): Slot | null => (spec.link_data ? 'link_data' : spec.video_data ? 'video_data' : null)
const ctaForm = (v: unknown): string => str(rec(rec(rec(v).call_to_action).value).lead_gen_form_id)

/** The form ids in a creative, or an empty list when the ad uses no lead form we can see. */
export function formsInCreative(creative: Rec): string[] {
  const spec = rec(creative.object_story_spec)
  const ids = [ctaForm(spec.link_data), ctaForm(spec.video_data), ...arr(rec(spec.link_data).child_attachments).map(ctaForm), ...arr(rec(creative.asset_feed_spec).call_to_actions).map((c) => str(rec(rec(c).value).lead_gen_form_id))]
  return [...new Set(ids.filter(Boolean))]
}

export type AdFormUse = { ad_id: string; ad_name: string; status: string; form_ids: string[] }

export async function listAdForms(env: Env, opts: NetOpts = {}): Promise<{ ads: AdFormUse[]; more: boolean }> {
  const acct = numeric(env, 'META_AD_ACCOUNT_ID')
  const r = await graph('GET', `/act_${acct}/ads`, { fields: 'id,name,effective_status,creative{id,object_story_spec,asset_feed_spec}', limit: '100' }, systemToken(env), deadlineIn(20_000), opts.fetchImpl)
  const ads = arr(r.data).map((a) => {
    const x = rec(a)
    return { ad_id: str(x.id), ad_name: str(x.name).slice(0, 200), status: str(x.effective_status), form_ids: formsInCreative(rec(x.creative)) }
  })
  return { ads: ads.filter((a) => a.form_ids.length), more: !!rec(r.paging).next }
}

export type AdState = { name: string; status: string; creativeId: string; formIds: string[]; creative: Rec; blocked: string | null }

const CREATIVE_FIELDS = 'id,object_story_spec,asset_feed_spec,degrees_of_freedom_spec,url_tags'

export async function readAd(adId: string, env: Env, opts: NetOpts = {}): Promise<AdState> {
  const acct = numeric(env, 'META_AD_ACCOUNT_ID')
  const r = await graph('GET', `/${adId}`, { fields: `name,account_id,effective_status,creative{${CREATIVE_FIELDS}}` }, systemToken(env), deadlineIn(20_000), opts.fetchImpl)
  if (str(r.account_id) !== acct) throw new AdPlatformError('That ad is not in our ad account')
  const creative = rec(r.creative)
  const formIds = formsInCreative(creative)
  const blocked = Object.keys(rec(creative.asset_feed_spec)).length
    ? 'This ad mixes several pictures or texts (Advantage+ or dynamic creative), so it can only be changed in Ads Manager.'
    : !slotOf(rec(creative.object_story_spec)) ? 'This ad was made from an existing post, so its form can only be changed in Ads Manager.'
      : formIds.length !== 1 ? 'This ad does not use exactly one lead form, so it is not a lead form ad we can switch.'
        : null
  return { name: str(r.name).slice(0, 200), status: str(r.effective_status), creativeId: str(creative.id), formIds, creative, blocked }
}

/** The ad's creative with only the form changed: same text, picture, button and links. */
export function creativeWithForm(creative: Rec, formId: string): Record<string, string> {
  const spec = structuredClone(rec(creative.object_story_spec))
  const slot = slotOf(spec)
  if (!slot) throw new AdPlatformError('this ad has no text and picture we can copy')
  const data = rec(spec[slot])
  for (const part of [data, ...arr(data.child_attachments).map(rec)]) {
    const cta = rec(part.call_to_action)
    if (ctaForm(part)) part.call_to_action = { ...cta, value: { ...rec(cta.value), lead_gen_form_id: formId } }
  }
  // Meta returns both for a picture but accepts only one.
  if (slot === 'video_data' && data.image_hash && data.image_url) delete data.image_url
  if (slot === 'link_data' && data.image_hash && data.picture) delete data.picture
  const dof = rec(creative.degrees_of_freedom_spec)
  return {
    object_story_spec: JSON.stringify(spec),
    ...(Object.keys(dof).length ? { degrees_of_freedom_spec: JSON.stringify(dof) } : {}),
    ...(str(creative.url_tags) ? { url_tags: str(creative.url_tags) } : {}),
  }
}

/** Make the new creative, then put it on the ad. On failure the error carries the spare creative's id. */
export async function switchAdForm(s: FormSwitch, ad: AdState, env: Env, opts: NetOpts = {}): Promise<{ creative_id: string }> {
  const acct = numeric(env, 'META_AD_ACCOUNT_ID')
  const d = deadlineIn(20_000)
  const token = systemToken(env)
  const id = str((await graph('POST', `/act_${acct}/adcreatives`, { name: `${s.ad_name} - ${s.form_name}`.slice(0, 200), ...creativeWithForm(ad.creative, s.form_id) }, token, d, opts.fetchImpl)).id)
  if (!ID_RE.test(id)) throw new AdPlatformError('Meta did not return a creative id')
  try {
    await graph('POST', `/${s.ad_id}`, { creative: JSON.stringify({ creative_id: id }) }, token, d, opts.fetchImpl)
  } catch (e) {
    throw new AdPlatformError(e instanceof AdPlatformError ? e.message : 'Meta did not change the ad', { creative_id: id })
  }
  return { creative_id: id }
}
