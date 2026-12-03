#!/usr/bin/env node
// Meta ads changes from Growth Plan v4 section 3 / Approval Pack 1 section 4 (GP-01, GP-02) plus the website-visitor
// custom audience for retargeting (T-15). DRY-RUN BY DEFAULT: it prints what it would send and writes nothing.
//
// A write happens only when ALL of these hold: the command is run with --apply, ADS_AUTOMATION=on, and
// META_SYSTEM_USER_TOKEN + META_AD_ACCOUNT_ID are set. Reads (GET) run in dry-run only when the keys exist, to show
// an exact diff; with no keys the script prints the static plan and exits 0.
//
//   node scripts/ads/meta-apply.mjs <command> [flags]
//   commands:  plan (default, everything it can) | targeting | copy | form | audience
//   flags:     --adset-id <id>      ad set to change (targeting)
//              --ad-id <id>         ad to change (copy)
//              --page-id <id>       Facebook Page (form); default env META_PAGE_ID
//              --lead-form-id <id>  attach this instant form to the ad (copy); default keeps the current form
//              --pixel-id <id>      Meta pixel (audience); default env NEXT_PUBLIC_META_PIXEL_ID
//              --url-contains <s>   audience rule (default roofingnearmestl.com)
//              --retention-days <n> audience retention, 1-180 (default 30)
//              --schedule-line      also include the "Most projects start about two weeks after signing" sentence.
//                                   OFF by default: it is a company fact (queue item AP-001) that Mike has not confirmed.
//              --apply              actually write (needs ADS_AUTOMATION=on)
//
// API notes (docs read 2026-12-01; https://developers.facebook.com/docs/marketing-api):
//  - Insights/targeting/creative/audience calls go to graph.facebook.com/v27.0 with the token in the Authorization header.
//  - An ad creative cannot be edited after creation (update accepts name/status only), so "copy" CREATES a new creative
//    (new text, description_automation OPT_OUT) and points the ad at it. The ad goes back into review.
//  - Published lead forms cannot be edited, only duplicated or archived, so "form" CREATES a new form and never attaches it.
//  - NOT DOCUMENTED publicly: conditional questions (Missouri -> Q2, Illinois -> closing screen) and per-answer endings.
//    The form this script creates is flat, so it is NOT safe to attach as-is (Illinois people would submit contact
//    details and Meta would count them as roofing leads). Add the branching in Ads Manager, then run "copy --lead-form-id".
//  - Location "expansion" (Advantage audience) is only checked and reported, never switched on.
// Never touches visitor identities: no customer lists, no hashed contacts, no enrichment.

import { pathToFileURL } from 'node:url'

export const GRAPH = 'https://graph.facebook.com/v27.0'
export const PHONES = { MO: '314-202-7663', IL: '618-612-5192' }
export const E164_MO = '+13142027663'
export const PRIVACY_URL = 'https://roofingnearmestl.com/privacy'
export const SCHEDULE_LINE = 'Most projects start about two weeks after signing, depending on scope, materials, and weather.'

export function primaryText({ scheduleLine = false } = {}) {
  return [
    'Missouri homeowners: is your roof leaking, getting older, or are you just not sure?',
    "We'll inspect it free and show you the photos. If it's good, we'll tell you it's good. If it needs work, we'll show you what needs attention now and what can wait.",
    'Straight answers. No runarounds. Born and raised in St. Louis.',
    ...(scheduleLine ? [SCHEDULE_LINE] : []),
    `Missouri roofing: ${PHONES.MO}`,
  ].join('\n\n')
}

export const HEADLINE = 'Free Roof Inspection With Photos'
export const CTA_TYPE = 'GET_QUOTE'

export function leadFormSpec() {
  return {
    name: 'MO roof inspection (Approval Pack 1)',
    locale: 'EN_US',
    context_card: {
      title: 'Free roof inspection with photos',
      style: 'PARAGRAPH_STYLE',
      content: ['Roof inspections are for homes in Missouri. In Illinois we do siding, gutters, soffit, fascia and wraps.'],
      button_text: 'Continue',
    },
    questions: [
      { type: 'CUSTOM', key: 'property_state', label: 'Where is the property?', options: [{ value: 'Missouri', key: 'mo' }, { value: 'Illinois', key: 'il' }, { value: 'Somewhere else', key: 'other' }] },
      { type: 'CUSTOM', key: 'service_needed', label: 'What do you need?', options: [{ value: 'Roof repair', key: 'repair' }, { value: 'Roof replacement', key: 'replacement' }, { value: 'Not sure', key: 'unsure' }] },
      { type: 'STREET_ADDRESS' },
      { type: 'ZIP' },
      { type: 'FULL_NAME' },
      { type: 'PHONE' },
      { type: 'EMAIL' },
    ],
    privacy_policy: { url: PRIVACY_URL, link_text: 'Privacy policy' },
    thank_you_page: {
      title: 'Request received',
      body: `During business hours, we call as soon as your request comes in. Call ${PHONES.MO}.`,
      button_type: 'CALL_BUSINESS',
      button_text: 'Call us',
      business_phone_number: E164_MO,
      country_code: 'US',
    },
  }
}

// What Ads Manager must still do by hand (not available in the public API docs).
export const MANUAL_FORM_STEPS = [
  'Q1 "Where is the property?": Missouri continues to Q2; Illinois ends the form with the Illinois ending; Somewhere else ends the form.',
  // Exterior only, and no roofing or license wording at all (Mike, Dec 1 2026; scripts/compliance-scan.mjs, lintContent).
  `Illinois ending text: "We do siding, gutters, soffit, fascia and wraps in Illinois. Call ${PHONES.IL} and we'll talk through your project."`,
  'Then attach it: node scripts/ads/meta-apply.mjs copy --ad-id <id> --lead-form-id <new form id> --apply',
]

export const audienceRule = ({ pixelId, urlContains, retentionDays }) => ({
  inclusions: {
    operator: 'or',
    rules: [
      {
        event_sources: [{ id: pixelId, type: 'pixel' }],
        retention_seconds: retentionDays * 86400,
        filter: { operator: 'and', filters: [{ field: 'url', operator: 'i_contains', value: urlContains }] },
      },
    ],
  },
})

const ID_RE = /^\d{5,25}$/

export function parseArgs(argv) {
  const out = { command: 'plan', flags: {} }
  const rest = [...argv]
  if (rest[0] && !rest[0].startsWith('--')) out.command = rest.shift()
  while (rest.length) {
    const a = rest.shift()
    if (!a.startsWith('--')) throw new Error(`unexpected argument: ${a}`)
    const k = a.slice(2)
    if (['apply', 'schedule-line', 'json'].includes(k)) out.flags[k] = true
    else out.flags[k] = rest.shift()
  }
  return out
}

/** Why a write is not allowed right now, or null when it is. */
export function writeBlocker(flags, env) {
  if (!flags.apply) return 'dry-run (no --apply)'
  if (env.ADS_AUTOMATION !== 'on') return 'ADS_AUTOMATION is not "on"'
  if (!env.META_SYSTEM_USER_TOKEN?.trim() || !env.META_AD_ACCOUNT_ID?.trim()) return 'META_SYSTEM_USER_TOKEN / META_AD_ACCOUNT_ID missing'
  return null
}

export async function run(argv, env = process.env, fetchImpl = globalThis.fetch, log = console.log) {
  const { command, flags } = parseArgs(argv)
  const known = ['plan', 'targeting', 'copy', 'form', 'audience']
  if (!known.includes(command)) throw new Error(`unknown command: ${command}`)
  const token = env.META_SYSTEM_USER_TOKEN?.trim()
  const acct = env.META_AD_ACCOUNT_ID?.trim().replace(/^act_/, '')
  const haveKeys = !!token && !!acct
  if (acct && !ID_RE.test(acct)) throw new Error('META_AD_ACCOUNT_ID must be numeric')
  const blocker = writeBlocker(flags, env)
  const writing = blocker === null
  const report = { mode: writing ? 'APPLY' : 'DRY-RUN', reason: blocker, steps: [], manual: [] }
  const say = (s) => { report.steps.push(s); if (!flags.json) log(s) }
  if (!flags.json) log(`meta-apply: ${report.mode}${blocker ? ` (${blocker})` : ''}`)

  async function api(method, path, params) {
    const url = `${GRAPH}${path}`
    const headers = { authorization: `Bearer ${token}` }
    let res
    if (method === 'GET') res = await fetchImpl(`${url}${params ? `?${new URLSearchParams(params)}` : ''}`, { headers })
    else res = await fetchImpl(url, { method, headers: { ...headers, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params) })
    const text = await res.text()
    let json = null
    try { json = JSON.parse(text) } catch { /* not JSON */ }
    if (!res.ok) throw new Error(`Meta API ${method} ${path.replace(/\d{5,}/g, '<id>')} failed (${res.status})`) // never print the body
    return json
  }

  const wants = (c) => command === 'plan' || command === c

  // ---- GP-01 targeting: exclude Illinois ----
  if (wants('targeting')) {
    const adsetId = flags['adset-id']
    if (!adsetId) say('targeting: skipped (pass --adset-id). Plan: keep St. Louis + 80 mi, add excluded_geo_locations region Illinois, leave location expansion off.')
    else if (!ID_RE.test(adsetId)) throw new Error('--adset-id must be numeric')
    else if (!haveKeys) say(`targeting: would exclude Illinois on ad set ${adsetId} (no keys: nothing read)`)
    else {
      const cur = (await api('GET', `/${adsetId}`, { fields: 'name,targeting' })).targeting ?? {}
      const search = await api('GET', '/search', { type: 'adgeolocation', location_types: JSON.stringify(['region']), q: 'Illinois', country_code: 'US' })
      const il = (search.data ?? []).find((r) => r.name === 'Illinois' && r.country_code === 'US')
      if (!il) throw new Error('could not resolve the Illinois region key')
      const excluded = cur.excluded_geo_locations ?? {}
      const regions = excluded.regions ?? []
      if (regions.some((r) => String(r.key) === String(il.key))) say('targeting: Illinois already excluded (no change)')
      else {
        const next = { ...cur, excluded_geo_locations: { ...excluded, regions: [...regions, { key: String(il.key) }] } }
        say(`targeting: add Illinois (region ${il.key}) to excluded_geo_locations on ad set ${adsetId}`)
        if (writing) await api('POST', `/${adsetId}`, { targeting: JSON.stringify(next) })
      }
      if (cur.targeting_automation?.advantage_audience === 1) say('targeting: WARNING advantage audience (location expansion) is ON; the plan says leave it off. Not changed by this script.')
      else say('targeting: location expansion is off (as planned)')
    }
  }

  // ---- GP-01 copy: new text, automatic descriptions off ----
  if (wants('copy')) {
    const adId = flags['ad-id']
    const text = primaryText({ scheduleLine: !!flags['schedule-line'] })
    say(`copy: primary text (${text.length} chars), headline "${HEADLINE}", button ${CTA_TYPE}, description_automation OPT_OUT`)
    if (!adId) say('copy: skipped (pass --ad-id)')
    else if (!ID_RE.test(adId)) throw new Error('--ad-id must be numeric')
    else if (!haveKeys) say(`copy: would create a new creative for ad ${adId} and attach it (no keys: nothing read)`)
    else {
      const ad = await api('GET', `/${adId}`, { fields: 'name,creative{id,name,object_story_spec,degrees_of_freedom_spec}' })
      const oss = structuredClone(ad.creative?.object_story_spec ?? null)
      const slot = oss?.link_data ? 'link_data' : oss?.video_data ? 'video_data' : null
      if (!slot) say('copy: this ad has no editable link_data/video_data story spec (maybe an existing post or Advantage+ creative). Edit the text in Ads Manager by hand.')
      else {
        const d = oss[slot]
        d.message = text
        if (slot === 'link_data') d.name = HEADLINE
        else d.title = HEADLINE
        const formId = flags['lead-form-id'] ?? d.call_to_action?.value?.lead_gen_form_id
        d.call_to_action = { type: CTA_TYPE, value: { ...(d.call_to_action?.value ?? {}), ...(formId ? { lead_gen_form_id: String(formId) } : {}) } }
        const dof = structuredClone(ad.creative?.degrees_of_freedom_spec ?? {})
        dof.creative_features_spec = { ...(dof.creative_features_spec ?? {}), description_automation: { enroll_status: 'OPT_OUT' } }
        say(`copy: create a new creative from ad ${adId}'s story spec with the new text and attach it${flags['lead-form-id'] ? ` (lead form ${flags['lead-form-id']})` : ' (keeps the current lead form)'}`)
        if (writing) {
          const created = await api('POST', `/act_${acct}/adcreatives`, { name: `MO roof inspection copy ${new Date().toISOString().slice(0, 10)}`, object_story_spec: JSON.stringify(oss), degrees_of_freedom_spec: JSON.stringify(dof) })
          await api('POST', `/${adId}`, { creative: JSON.stringify({ creative_id: created.id }) })
        }
      }
    }
  }

  // ---- GP-02 instant form ----
  if (wants('form')) {
    const pageId = flags['page-id'] ?? env.META_PAGE_ID
    const spec = leadFormSpec()
    say(`form: create instant form "${spec.name}" with ${spec.questions.length} questions (flat; NOT attached to any ad)`)
    report.manual.push(...MANUAL_FORM_STEPS)
    if (!pageId || !ID_RE.test(String(pageId))) say('form: skipped (needs --page-id or META_PAGE_ID)')
    else if (!haveKeys) say('form: no keys, nothing sent')
    else if (writing) {
      const params = { name: spec.name, locale: spec.locale, context_card: JSON.stringify(spec.context_card), questions: JSON.stringify(spec.questions), privacy_policy: JSON.stringify(spec.privacy_policy), thank_you_page: JSON.stringify(spec.thank_you_page) }
      const created = await api('POST', `/${pageId}/leadgen_forms`, params)
      say(`form: created ${created.id}`)
    }
  }

  // ---- T-15 website visitor custom audience (retargeting; first-party pixel data only) ----
  if (wants('audience')) {
    const pixelId = flags['pixel-id'] ?? env.NEXT_PUBLIC_META_PIXEL_ID
    const retentionDays = Math.min(Math.max(Number(flags['retention-days'] ?? 30) || 30, 1), 180)
    const urlContains = flags['url-contains'] ?? 'roofingnearmestl.com'
    say(`audience: website visitors, URL contains "${urlContains}", ${retentionDays} days, prefill on (pixel activity only; no lists, no hashed contacts)`)
    if (!pixelId || !ID_RE.test(String(pixelId))) say('audience: skipped (needs --pixel-id or NEXT_PUBLIC_META_PIXEL_ID)')
    else if (!haveKeys) say('audience: no keys, nothing sent')
    else if (writing) {
      const created = await api('POST', `/act_${acct}/customaudiences`, { name: `Website visitors ${retentionDays}d`, rule: JSON.stringify(audienceRule({ pixelId: String(pixelId), urlContains, retentionDays })), prefill: '1' })
      say(`audience: created ${created.id}. Add it to a Missouri-only ad set yourself (Illinois stays excluded).`)
    }
    report.manual.push('If Meta answers "Custom Audience Terms Not Accepted" (code 200, subcode 1870090), accept the Custom Audience terms once in Ads Manager.')
  }

  if (flags.json) log(JSON.stringify(report, null, 2))
  else for (const m of report.manual) log(`manual: ${m}`)
  return report
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run(process.argv.slice(2)).catch((e) => {
    console.error(`meta-apply failed: ${e instanceof Error ? e.message : 'unknown error'}`)
    process.exit(1)
  })
}
