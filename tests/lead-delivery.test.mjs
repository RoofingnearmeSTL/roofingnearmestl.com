import test from 'node:test'
import assert from 'node:assert/strict'
import { loadTs } from './helpers/load-ts.mjs'
import { fakeSupabase } from './helpers/fake-supabase.mjs'

const ref = 'be41100a-0123-4321-89ab-123456789012'
const { exceptions, recordStep } = loadTs('src/lib/lead-delivery.ts')
test('crashes before or after each handoff stay visible and unrelated emails never compensate', () => {
  const row = { created_at:new Date().toISOString(), delivery_ref:ref, team_mail_id:'a', crm_state:'confirmed' }
  const mail = [{id:'a', last_event:'delivered'}, {id:'other',last_event:'delivered'}]
  assert.deepEqual(exceptions([row],mail,Date.now()),[])
  for (const crm_state of [null,'manual','unknown','accepted']) {
    assert.match(exceptions([{...row,crm_state}],mail,Date.now())[0],/CRM/)
  }
  assert.equal(exceptions([{...row,crm_state:'accepted'}],mail,Date.now()).length,1)
  for (const last_event of ['sent','delivery_delayed','bounced']) {
    assert.match(exceptions([row],[{id:'a',last_event},mail[1]],Date.now())[0],/team delivery/)
  }
  assert.match(exceptions([{...row,team_mail_id:null,crm_state:null}],mail,Date.now())[0],/team delivery.*CRM/)
})

test('strict heartbeat rejects false success and rate limiting',async()=>{
  const {heartbeat}=loadTs('src/lib/lead-delivery.ts',{env:{LEAD_WATCH_HEARTBEAT_URL:'https://example.invalid',LEAD_WATCH_REQUIRE_OK:'1'}})
  const orig=globalThis.fetch
  try {
    for (const body of ['OK (not found)','OK (rate limited)','', 'OK']) {
      globalThis.fetch=async()=>new Response(body)
      assert.equal(await heartbeat(),body==='OK')
    }
  } finally { globalThis.fetch=orig }
})

test('a timeout callback uses a conditional update and reports a protected state',async()=>{
  let filter
  const builder={update(p){assert.equal(p.crm_state,'unknown');return this},eq(){return this},or(f){filter=f;return this},select:async()=>({data:[]})}
  const {POST}=loadTs('src/app/api/lead-receipt/route.ts',{
    env:{LEAD_DELIVERY_TRACKING:'1',LEAD_RECEIPT_SECRET:'fake'},
    mocks:{'@/lib/data-store/server-client':{serverSupabase:()=>({from:()=>builder})}},
  })
  const response=await POST({headers:{get:()=> 'Bearer fake'},json:async()=>({outcome:'unknown',delivery_ref:ref})})
  assert.equal(response.status,409)
  assert.equal(filter,'crm_state.is.null,crm_state.in.(accepted,unknown)')
})

test('operations alerts fall back to the existing inbox and reveal no customer details', async () => {
  const {incident, retryable}=loadTs('src/lib/lead-delivery.ts',{env:{LEAD_TO_EMAIL:'owner@example.invalid',RESEND_API_KEY:'test'}})
  const mail=[]
  class Sender {emails={send:async data=>{mail.push(data);return {error:null}}}}
  await incident(Sender,'CRM handoff',ref)
  assert.equal(mail[0].to,'owner@example.invalid')
  assert.ok(!mail[0].text.includes(ref))
  assert.equal(retryable('concurrent_idempotent_requests'),true)
  assert.equal(retryable('validation_error'),false)
})
test('an older accepted handoff remains flagged after the mail window',()=>{
  const row={created_at:new Date(Date.now()-3*86400000).toISOString(),team_mail_id:'a',crm_state:'accepted'}
  const result=exceptions([row],[],Date.now())
  assert.match(result[0],/CRM unconfirmed/)
  assert.doesNotMatch(result[0],/team delivery/)
})

test('the scheduled check reports a saved lead lacking CRM confirmation even when Meta is complete',async()=>{
  const sent=[]
  const query={
    select(){return this},not(){return this},gte(){return this},lte(){return this},order(){return this},
    limit(){return {data:[{delivery_ref:ref,created_at:'now',team_mail_id:'ok',crm_state:'accepted'}]}},
  }
  const {GET}=loadTs('src/app/api/meta/lead-watch/route.ts',{
    env:{LEAD_DELIVERY_TRACKING:'1',CRON_SECRET:'fake',RESEND_LEAD_CHECK_KEY:'read',RESEND_API_KEY:'send',LEAD_TO_EMAIL:'owner@example.invalid'},
    mocks:{
      'next/server':{NextResponse:{json:(data,opts)=>({data,status:opts?.status??200})}},
      '@/lib/data-store/server-client':{serverSupabase:()=>({from:()=>query})},
      '@/lib/ads-launch/form':{formsMissing:()=>[],recentFormLeads:async()=>[]},
      resend:{Resend:class {emails={list:async()=>({data:{data:[{id:'ok',last_event:'delivered'}]}}),send:async mail=>{sent.push(mail);return {error:null}}}}},
    },
  })
  const r=await GET({headers:{get:()=> 'Bearer fake'}})
  assert.equal(r.status,200)
  assert.equal(r.data.deliveryReview,true)
  assert.equal(r.data.ok,false)
  assert.equal(sent.length,1)
  assert.match(sent[0].text,/CRM unconfirmed/)
  assert.ok(!sent[0].text.includes(ref))
})

test('authenticated callback only completes its own lead, late webhook responses cannot overwrite it',async()=>{
  const db=fakeSupabase({tables:{leads:[{delivery_ref:ref},{name:'old'}]}})
  const {POST}=loadTs('src/app/api/lead-receipt/route.ts',{
    env:{LEAD_DELIVERY_TRACKING:'1',LEAD_RECEIPT_SECRET:'fake'},
    mocks:{'@/lib/data-store/server-client':{serverSupabase:()=>db}},
  })
  const post=(outcome,auth='Bearer fake')=>POST({headers:{get:()=>auth},json:async()=>({outcome,delivery_ref:ref})})
  assert.equal((await post('confirmed','no')).status,401)
  assert.equal((await post('bad')).status,400)
  assert.equal((await post('confirmed')).status,204)
  await recordStep(db,ref,{crm_state:'unknown'})
  assert.equal(db.table('leads')[0].crm_state,'confirmed')
  assert.deepEqual(db.table('leads')[1],{name:'old'})
})

test('broken independent monitor fails the heartbeat without sending lead data',async()=>{
  const {heartbeat}=loadTs('src/lib/lead-delivery.ts',{env:{LEAD_WATCH_HEARTBEAT_URL:'https://example.invalid'}})
  const original=globalThis.fetch
  let options
  try {
    globalThis.fetch=async(_,o)=>{ options=o;return {ok:false} }
    assert.equal(await heartbeat(),false)
    assert.equal(options.body,undefined)
    assert.equal(options.redirect,'error')
  } finally {globalThis.fetch=original}
})
