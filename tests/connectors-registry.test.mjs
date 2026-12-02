import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { loadTs } from './helpers/load-ts.mjs'

// The connector registry (src/lib/connectors/registry.ts): one list of every outside service, the settings it needs and
// what it unlocks. These tests keep it in step with the real connectors and with docs/automation-setup.md.

const reg = loadTs('src/lib/connectors/registry.ts')

const fullEnv = () => Object.fromEntries(reg.allEnvNames().map((k) => [k, 'set-for-test']))

test('every data connector that runs in a sync job has a registry entry with the same keys', () => {
  const byName = new Map(reg.INTEGRATIONS.map((i) => [i.name, i]))
  assert.ok(reg.DATA_CONNECTORS.length >= 11)
  for (const c of reg.DATA_CONNECTORS) {
    const entry = byName.get(c.name)
    assert.ok(entry, `registry is missing ${c.name}`)
    assert.equal(c.configured({}), false, `${c.name} must be off without keys`)
    const onlyItsKeys = Object.fromEntries(entry.env.flat().map((k) => [k, 'x']))
    // PlePer also checks the base URL shape, so give it a valid one.
    if (c.name === 'pleper') onlyItsKeys.PLEPER_API_BASE = 'https://pleper.com/api'
    assert.equal(c.configured(onlyItsKeys), true, `${c.name}: the registry keys must be enough to switch it on`)
  }
})

test('status reports names only, never values, and lists what is missing', () => {
  const none = reg.integrationStatus({})
  assert.ok(none.every((i) => !i.configured && i.missing.length > 0))
  const all = reg.integrationStatus(fullEnv())
  assert.ok(all.every((i) => i.configured && i.missing.length === 0))
  assert.doesNotMatch(JSON.stringify(all), /set-for-test/)
  const chat = reg.integrationStatus({ VERCEL_ANTHROPIC_API_KEY: 'k' }).find((i) => i.name === 'cockpit_chat')
  assert.equal(chat.configured, true, 'either Anthropic key is enough')
  const email = reg.integrationStatus({ RESEND_API_KEY: 'k' }).find((i) => i.name === 'report_email')
  assert.deepEqual(email.missing, ['OWNER_EMAIL or LEAD_TO_EMAIL'])
})

test('docs/automation-setup.md names every setting in the registry', () => {
  const doc = fs.readFileSync('docs/automation-setup.md', 'utf8')
  for (const k of reg.allEnvNames()) assert.ok(doc.includes(k), `docs/automation-setup.md does not mention ${k}`)
})

test('the connections_status MCP tool answers without a database and without values', async () => {
  const s = loadTs('src/lib/mcp/server.ts')
  assert.ok(s.toolList().some((t) => t.name === 'connections_status'))
  const r = await s.callTool('connections_status', { only_missing: true }, { getClient: () => null, env: { LOCAL_FALCON_API_KEY: 'secret-value' } })
  const text = r.content[0].text
  assert.doesNotMatch(text, /secret-value/)
  const payload = JSON.parse(text)
  assert.equal(payload.configured, 1)
  assert.ok(!payload.services.some((i) => i.name === 'local_falcon'))
  assert.ok(payload.services.some((i) => i.name === 'ga4' && i.missing.includes('GA4_PROPERTY_ID')))
})
