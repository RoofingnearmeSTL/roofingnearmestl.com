import test from 'node:test'
import assert from 'node:assert/strict'
import { loadTs } from './helpers/load-ts.mjs'

const t = loadTs('src/lib/form-tracking.ts', { mocks: { react: {} } })

test('only our own box names are ever reported', () => {
  assert.equal(t.fieldName('phone'), 'phone')
  assert.equal(t.fieldName('size'), 'roof_size')
  for (const other of ['company', 'pat@example.com', '3145550101', '', null, undefined]) assert.equal(t.fieldName(other), '')
  assert.equal(t.errorFields(['state', 'company', 'zip']), 'property_state,zip')
  assert.ok(t.errorFields(Array(40).fill('address')).length <= 100)
})

test('scroll marks', () => {
  assert.deepEqual(t.scrollMarks(0, 800, 700), [])
  assert.deepEqual(t.scrollMarks(0, 800, 4000), [])
  assert.deepEqual(t.scrollMarks(1200, 800, 4000), [25, 50])
  assert.deepEqual(t.scrollMarks(3200, 800, 4000), [25, 50, 75])
})
