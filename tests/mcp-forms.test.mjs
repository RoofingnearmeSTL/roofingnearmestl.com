// Facebook lead form tools (src/lib/mcp/tools-forms.ts, src/lib/ads-launch/form.ts): list -> draft -> Mike's yes -> create,
// then a separate yes to use the form in an ad. Fake Supabase and fake Meta only; every value is made up.
import test from 'node:test'
import assert from 'node:assert/strict'
import { loadTs } from './helpers/load-ts.mjs'
import { fakeSupabase } from './helpers/fake-supabase.mjs'

const cache = new Map()
const server = loadTs('src/lib/mcp/server.ts', { cache })
const form = loadTs('src/lib/ads-launch/form.ts', { cache })
const leads = loadTs('src/lib/meta-leads.ts', { cache })
const { toolsForRole } = loadTs('src/lib/cockpit/chat-tools.ts')

const TOKEN = 'made-up-system-token'
const PAGE_TOKEN = 'made-up-page-token'
const ENV = { ADS_AUTOMATION: 'on', META_SYSTEM_USER_TOKEN: TOKEN, META_PAGE_ID: '7654321', META_AD_ACCOUNT_ID: 'act_1234567' }
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } })

const OLD = {
  id: '500001', name: 'Old form', status: 'ACTIVE', created_time: '2026-11-01T10:00:00+0000', leads_count: 12,
  questions: [{ type: 'CUSTOM', key: 'q', label: 'What do you need?', options: [{ key: 'a', value: 'Roof repair' }, { key: 'b', value: 'Roof replacement' }] }, { type: 'FULL_NAME', key: 'full_name' }, { type: 'PHONE', key: 'phone_number' }],
  context_card: { title: 'Roof inspection', content: ['We send you the photos.'], cover_photo: { id: '9' } },
  thank_you_page: { title: 'Thanks', body: 'We will call you.' },
}
const NEW = { id: '500002', name: 'New form', status: 'ACTIVE', questions: ['FULL_NAME', 'PHONE', 'ZIP', 'EMAIL'].map((type) => ({ type })) }
const GONE = { id: '500003', name: 'Gone', status: 'ARCHIVED', questions: [] }
const creative = (formId = OLD.id) => ({ id: '800001', url_tags: 'utm_source=meta', degrees_of_freedom_spec: { creative_features_spec: { description_automation: { enroll_status: 'OPT_OUT' } } }, object_story_spec: { page_id: '7654321', link_data: { message: 'Our words', name: 'Headline', image_hash: 'h1', picture: 'https://x/y.jpg', link: 'http://fb.me/', call_to_action: { type: 'GET_QUOTE', value: { lead_gen_form_id: formId, link: 'http://fb.me/' } } } } })

function meta({ forms = [OLD, NEW, GONE], ad = {}, on = null } = {}) {
  const calls = []
  const state = { forms: [...forms], ad: { id: '900001', name: 'MO ad', account_id: '1234567', effective_status: 'ACTIVE', creative: creative(), ...ad } }
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url)
    assert.equal(u.host, 'graph.facebook.com')
    const path = u.pathname.replace(/^\/v[\d.]+/, '')
    const method = init.method ?? 'GET'
    const params = Object.fromEntries(init.body instanceof URLSearchParams ? init.body : u.searchParams)
    const call = { path, method, params, auth: init.headers.authorization, url: String(url) }
    calls.push(call)
    const custom = on?.(call)
    if (custom) return custom
    if (path === '/7654321') return json({ access_token: PAGE_TOKEN, id: '7654321' })
    if (path === '/7654321/leadgen_forms' && method === 'GET') return json({ data: state.forms })
    if (path === '/7654321/leadgen_forms') { state.forms.push({ id: '500009', name: params.name, status: 'ACTIVE', questions: JSON.parse(params.questions) }); return json({ id: '500009' }) }
    if (path === '/act_1234567/ads') return json({ data: [state.ad, { id: '900002', name: 'Traffic ad', creative: { object_story_spec: { link_data: { link: 'https://x' } } } }] })
    if (path === '/act_1234567/adcreatives') return json({ id: '800002' })
    if (path === '/900001' && method === 'GET') return json(state.ad)
    if (path === '/900001') return json({ success: true })
    const f = state.forms.find((x) => path === `/${x.id}`)
    return f ? json(f) : json({ error: { code: 100 } }, 400)
  }
  return { calls, fetchImpl, state, writes: () => calls.filter((c) => c.method === 'POST') }
}

const mk = () => fakeSupabase({ tables: { departments: [], work_queue: [] } })
async function call(client, name, args, net, env = ENV) {
  const r = await server.callTool(name, args, { getClient: () => client, env, fetchImpl: net?.fetchImpl ?? (async () => { throw new Error('no network expected') }) })
  assert.ok(!('__unknownTool' in r), name)
  const text = r.content[0].text
  assert.ok(!text.includes(TOKEN) && !text.includes(PAGE_TOKEN), 'a token leaked')
  return { isError: r.isError === true, text, out: JSON.parse(text) }
}
const yes = (c, id) => call(c, 'queue_decide', { id, decision: 'yes' })
const args = (over = {}) => ({ state: 'MO', name: 'MO inspection with ZIP', ...over })

test('tool list: only listing is read-only; creating and switching are the owner\'s', async () => {
  const all = server.toolList()
  const staff = toolsForRole('staff', all).map((t) => t.name)
  const owner = toolsForRole('owner', all).map((t) => t.name)
  for (const n of ['fb_form_create', 'fb_ad_form_switch']) { assert.ok(!staff.includes(n), n); assert.ok(owner.includes(n), n) }
  for (const n of ['fb_form_list', 'fb_form_draft', 'fb_ad_form_draft']) assert.ok(staff.includes(n), n)
  const res = await server.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { getClient: () => null })
  const by = Object.fromEntries(res.result.tools.map((t) => [t.name, t.annotations.readOnlyHint]))
  assert.equal(by.fb_form_list, true)
  for (const n of ['fb_form_draft', 'fb_form_create', 'fb_ad_form_draft', 'fb_ad_form_switch']) assert.equal(by[n], false, n)
})

test('fb_form_list shows questions, gaps and ads, uses the Page token, and never asks for leads', async () => {
  const net = meta()
  const r = await call(mk(), 'fb_form_list', {}, net)
  assert.deepEqual(r.out.forms.map((f) => f.id), [OLD.id, NEW.id])
  const [old, fresh] = r.out.forms
  assert.equal(old.leads, 12)
  assert.match(old.missing.join(' '), /no ZIP.*no email/)
  assert.deepEqual(fresh.missing, [])
  assert.equal(old.used_by_ads[0].ad_id, '900001')
  assert.deepEqual(fresh.used_by_ads, [])
  assert.equal(net.calls.find((c) => c.path.endsWith('/leadgen_forms')).auth, `Bearer ${PAGE_TOKEN}`)
  assert.ok(net.calls.every((c) => !/\/leads\b|field_data/.test(c.url) && !c.url.includes(TOKEN)))
  assert.equal(net.writes().length, 0)
  assert.equal((await call(mk(), 'fb_form_list', { include_archived: true }, meta())).out.forms.length, 3)
})

test('fb_form_list works without the ad account, retries without extra fields, and explains a permission error', async () => {
  const noAcct = { ...ENV, META_AD_ACCOUNT_ID: '' }
  const r = await call(mk(), 'fb_form_list', {}, meta({ on: (c) => (c.params.fields?.includes('leads_count') ? json({ error: { code: 100 } }, 400) : null) }), noAcct)
  assert.equal(r.out.forms.length, 2)
  assert.match(r.out.ads_note, /META_AD_ACCOUNT_ID/)
  const denied = await call(mk(), 'fb_form_list', {}, meta({ on: () => json({ error: { code: 10, message: 'secret detail' } }, 403) }))
  assert.match(denied.out.error, /code 10\).*system user may be missing access/)
  assert.ok(!denied.text.includes('secret detail'))
  assert.match((await call(mk(), 'fb_form_list', {}, null, {})).out.message, /META_SYSTEM_USER_TOKEN, META_PAGE_ID/)
})

test('a new form always asks ZIP, name, phone and email; drafting it calls nothing', async () => {
  for (const state of ['MO', 'IL']) {
    const c = mk()
    const r = await call(c, 'fb_form_draft', args({ state }), null, {})
    assert.equal(r.out.saved, true, JSON.stringify(r.out))
    assert.match(r.out.preview.join('\n'), /ZIP code, full name, phone, email/)
    if (state === 'IL') assert.ok(!/roof/i.test(r.out.preview.join('\n').replace(/roofingnearmestl/g, '')), 'Illinois form mentions roofing')
    const ins = c.calls.find((x) => x.table === 'work_queue' && x.op === 'insert').payload
    assert.equal(ins.area, 'ads')
    assert.equal(ins.status, 'needs_decision')
  }
})

test('copying keeps the old questions and wording, adds ZIP and email, and says what was left behind', async () => {
  const c = mk()
  const net = meta()
  const r = await call(c, 'fb_form_draft', args({ copy_from: OLD.id }), net)
  assert.equal(r.out.saved, true, JSON.stringify(r.out))
  const text = r.out.preview.join('\n')
  assert.match(text, /Roof inspection\. We send you the photos\./)
  assert.match(text, /What do you need\? \[Roof repair \/ Roof replacement\]/)
  assert.match(r.out.not_copied.join(' '), /cover photo/)
  assert.equal(net.writes().length, 0)
  const foreign = await call(mk(), 'fb_form_draft', args({ copy_from: '599999' }), meta())
  assert.match(foreign.out.error, /not on our Facebook Page/)
})

test('a form that breaks the rules is not saved', async () => {
  const q = (label, choices) => ({ questions: [{ label, ...(choices ? { choices } : {}) }] })
  const cases = [
    [args({ state: 'IL', intro_title: 'Roof repair' }), /illinois_roofing/],
    [args({ state: 'IL', ...q('What do you need?', ['Roof repair', 'Siding']) }), /illinois_roofing/],
    [args({ state: 'IL', thank_you_text: 'Call 314-202-7663.' }), /wrong_phone/],
    [args({ intro_text: 'New shingles from $5,000' }), /dollar_amount/],
    [args(q('What is your insurance policy number?')), /does not allow/],
    [args(q('What do you need?', ['Only one'])), /2-8/],
    [args({ name: '' }), /name/],
  ]
  for (const [a, re] of cases) {
    const c = mk()
    const r = await call(c, 'fb_form_draft', a, null)
    assert.equal(r.out.saved, false, JSON.stringify(a))
    assert.match(r.out.problems.join(' | '), re)
    assert.equal(c.calls.filter((x) => x.op === 'insert').length, 0)
  }
})

test('fb_form_create needs the yes and the switch, creates once, and a timed-out try is found by name', async () => {
  const c = mk()
  const { id } = (await call(c, 'fb_form_draft', args(), null)).out
  const net = meta()
  assert.match((await call(c, 'fb_form_create', { id }, net)).text, /not_approved/)
  await yes(c, id)
  assert.match((await call(c, 'fb_form_create', { id }, net, { ...ENV, ADS_AUTOMATION: '' })).out.message, /ADS_AUTOMATION/)
  assert.equal(net.calls.length, 0)
  const made = await call(c, 'fb_form_create', { id }, net)
  assert.equal(made.out.created, true, JSON.stringify(made.out))
  assert.equal(made.out.form_id, '500009')
  const [post] = net.writes()
  assert.equal(post.auth, `Bearer ${PAGE_TOKEN}`)
  assert.deepEqual(JSON.parse(post.params.questions).map((x) => x.type), ['CUSTOM', 'ZIP', 'FULL_NAME', 'PHONE', 'EMAIL'])
  assert.equal(JSON.parse(post.params.thank_you_page).business_phone_number, '+13142027663')
  assert.match(JSON.parse(post.params.privacy_policy).url, /roofingnearmestl\.com\/privacy$/)
  assert.equal((await call(c, 'fb_form_create', { id }, net)).out.already, true)
  assert.equal(net.writes().length, 1)

  const c2 = mk()
  const d2 = (await call(c2, 'fb_form_draft', args({ name: 'new FORM' }), null)).out
  await yes(c2, d2.id)
  const dup = meta()
  assert.equal((await call(c2, 'fb_form_create', { id: d2.id }, dup)).out.form_id, NEW.id)
  assert.equal(dup.writes().length, 0)
})

test('a draft changed in the database after the yes is refused', async () => {
  const c = mk()
  const { id } = (await call(c, 'fb_form_draft', args(), null)).out
  await yes(c, id)
  const row = (await c.from('work_queue').select('*').eq('id', id)).data[0]
  await c.from('work_queue').update({ detail: row.detail.replaceAll('Not sure', 'Whatever') }).eq('id', id)
  assert.match((await call(c, 'fb_form_create', { id }, null)).text, /wrong_item/)
  assert.match((await call(c, 'ad_create_paused', { id }, null)).text, /not_an_ad_draft/)
})

test('the answers of a created form are read correctly by the lead webhook', () => {
  const draft = { v: 1, state: 'MO', name: 'n', intro_title: 't', intro_text: 't', ask_street_address: true, thank_you_title: 't', thank_you_text: 't',
    questions: [form.SERVICE_QUESTION.MO, { label: 'Where is the work needed?', choices: ['Front', 'Back'] }, { label: 'How soon?', choices: [] }] }
  const qs = form.metaQuestions(draft)
  assert.deepEqual(qs.map((q) => q.key), ['service_needed', 'question_2', 'how_soon', 'street_address', 'zip_code', 'full_name', 'phone_number', 'email'])
  const answer = { service_needed: 'roof_repair', question_2: 'front', how_soon: 'this week', street_address: '1 Example St', zip_code: '63101', full_name: 'Test Person', phone_number: '+13145550100', email: 'a@example.com' }
  for (const order of [qs, [...qs].reverse()]) {
    const m = leads.mapGraphLead({ field_data: order.map((q) => ({ name: q.key, values: [answer[q.key]] })) })
    assert.deepEqual([m.name, m.phone, m.email, m.zip, m.address, m.state, m.service], ['Test Person', '+13145550100', 'a@example.com', '63101', '1 Example St', 'MO', 'roof_repair'])
  }
})

async function switchReady(net, c = mk()) {
  const d = await call(c, 'fb_ad_form_draft', { ad_id: '900001', form_id: NEW.id }, net)
  assert.equal(d.out.saved, true, JSON.stringify(d.out))
  return { c, id: d.out.id, d }
}

test('switching an ad: own yes, only the form changes, done once', async () => {
  const net = meta()
  const { c, id, d } = await switchReady(net)
  assert.match(d.out.question_for_mike, /from the form "Old form" to "New form"/)
  assert.equal(net.writes().length, 0)
  assert.match((await call(c, 'fb_ad_form_switch', { id }, net)).text, /not_approved/)
  await yes(c, id)
  assert.match((await call(c, 'fb_ad_form_switch', { id }, net, { ...ENV, ADS_AUTOMATION: 'off' })).out.message, /ADS_AUTOMATION/)
  assert.equal(net.writes().length, 0)
  const r = await call(c, 'fb_ad_form_switch', { id }, net)
  assert.equal(r.out.switched, true, JSON.stringify(r.out))
  assert.match(r.out.undo, new RegExp(OLD.id))
  const [made, put] = net.writes()
  const want = creative(NEW.id).object_story_spec
  delete want.link_data.picture
  assert.deepEqual(JSON.parse(made.params.object_story_spec), want)
  assert.equal(made.params.url_tags, 'utm_source=meta')
  assert.deepEqual(put, { ...put, path: '/900001', params: { creative: '{"creative_id":"800002"}' } })
  assert.equal((await call(c, 'fb_ad_form_switch', { id }, net)).out.already, true)
  assert.equal(net.writes().length, 2)
})

test('switching refuses ads it cannot copy safely and ads changed since the yes', async () => {
  const cases = [
    [{ creative: { ...creative(), asset_feed_spec: { bodies: [{}] } } }, /Ads Manager/],
    [{ creative: { id: '800001' } }, /existing post/],
    [{ creative: creative(NEW.id) }, /already uses/],
    [{ account_id: '999999' }, /not in our ad account/],
  ]
  for (const [ad, re] of cases) assert.match((await call(mk(), 'fb_ad_form_draft', { ad_id: '900001', form_id: NEW.id }, meta({ ad }))).out.error, re)
  assert.match((await call(mk(), 'fb_ad_form_draft', { ad_id: '900001', form_id: GONE.id }, meta())).out.error, /archived/)
  const { c, id } = await switchReady(meta())
  await yes(c, id)
  const changed = meta({ ad: { creative: { ...creative(), id: '800077' } } })
  assert.match((await call(c, 'fb_ad_form_switch', { id }, changed)).out.error, /changed after Mike saw this/)
  assert.equal(changed.writes().length, 0)
})

test('when Meta refuses the last step, the tool says it is unconfirmed and does not record a switch', async () => {
  const { c, id } = await switchReady(meta())
  await yes(c, id)
  const r = await call(c, 'fb_ad_form_switch', { id }, meta({ on: (x) => (x.method === 'POST' && x.path === '/900001' ? json({ error: { code: 200 } }, 403) : null) }))
  assert.equal(r.out.switched, false)
  assert.match(r.out.error, /ads_management/)
  assert.match(r.out.note, /did not confirm/)
  assert.equal((await call(c, 'fb_ad_form_switch', { id }, meta())).out.switched, true)
})

test('a carousel gets the new form on every card', () => {
  const card = (id) => ({ name: 'c', call_to_action: { type: 'SIGN_UP', value: { lead_gen_form_id: id } } })
  const cr = { object_story_spec: { link_data: { child_attachments: [card('1'), card('1')] } } }
  assert.deepEqual(form.formsInCreative(cr), ['1'])
  const spec = JSON.parse(form.creativeWithForm(cr, '2').object_story_spec)
  assert.deepEqual(spec.link_data.child_attachments.map((x) => x.call_to_action.value.lead_gen_form_id), ['2', '2'])
  assert.equal(cr.object_story_spec.link_data.child_attachments[0].call_to_action.value.lead_gen_form_id, '1', 'the input is not changed')
})
