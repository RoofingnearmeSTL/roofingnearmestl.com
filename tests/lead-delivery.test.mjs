import test from 'node:test'
import assert from 'node:assert/strict'
import { loadTs } from './helpers/load-ts.mjs'
import { fakeSupabase } from './helpers/fake-supabase.mjs'

const ref = 'be41100a-0123-4321-89ab-123456789012'
const { exceptions, recordStep } = loadTs('src/lib/lead-delivery.ts')
test('crashes before or after each handoff stay visible and unrelated emails never compensate', () => {
  const row = { created_at:'now', delivery_ref:ref, team_mail_id:'a', crm_state:'confirmed' }
  const mail = [{id:'a', last_event:'delivered'}, {id:'other',last_event:'delivered'}]
  assert.deepEqual(exceptions([row],mail,true),[])
  for (const crm_state of [null,'manual','unknown','accepted']) {
    assert.match(exceptions([{...row,crm_state}],mail,true)[0],/CRM/)
  }
  assert.equal(exceptions([{...row,crm_state:'accepted'}],mail,false).length,0)
  for (const last_event of ['sent','delivery_delayed','bounced']) {
    assert.match(exceptions([row],[{id:'a',last_event},mail[1]],true)[0],/team delivery/)
  }
  assert.match(exceptions([{...row,team_mail_id:null,crm_state:null}],mail,true)[0],/team delivery.*CRM/)
})

test('the scheduled check reports a saved lead lacking CRM confirmation even when Meta is complete',async()=>{
  const sent=[]
  const query={
    select(){return this},not(){return this},gte(){return this},lte(){return this},order(){return this},
    limit(){return {data:[{delivery_ref:ref,created_at:'now',team_mail_id:'ok',crm_state:'accepted'}]}},
  }
  const {GET}=loadTs('src/app/api/meta/lead-watch/route.ts',{
    env:{LEAD_DELIVERY_TRACKING:'1',LEAD_CRM_CONFIRMATION:'1',CRON_SECRET:'fake',RESEND_LEAD_CHECK_KEY:'read',RESEND_API_KEY:'send',LEAD_TO_EMAIL:'owner@example.invalid'},
    mocks:{
      'next/server':{NextResponse:{json:(data,opts)=>({data,status:opts?.status??200})}},
      '@/lib/data-store/server-client':{serverSupabase:()=>({from:()=>query})},
      '@/lib/ads-launch/form':{formsMissing:()=>[],recentFormLeads:async()=>[]},
      resend:{Resend:class {emails={list:async()=>({data:{data:[{id:'ok',last_event:'delivered'}]}}),send:async mail=>{sent.push(mail);return {error:null}}}}},
    },
  })
  const r=await GET({headers:{get:()=> 'Bearer fake'}})
  assert.equal(r.status,200)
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
