import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decideFileAccess, evaluateTask } from '../host-policy.js'

const task = { source: 'human', topLevel: true, ownInput: true, intent: 'execute', files: 12,
  modules: 1, serial: false, independentSlices: 3, disjointWrites: true }
const access = { mode: 'no-access', operation: 'read', currentGrant: 'askable', verifiedScope: true,
  nativeApprovalAvailable: true, required: false }
const classify = (overrides) => evaluateTask({ ...task, ...overrides }).kind
const decide = (overrides) => decideFileAccess({ ...access, ...overrides }).kind

test('only a verified own top-level human request can become a candidate', () => {
  assert.equal(classify({}), 'candidate')
  for (const override of [{ source: 'model' }, { topLevel: false }, { ownInput: false }, { source: undefined }]) {
    assert.equal(classify(override), 'ignore')
  }
})

test('opt-out, plan-only and serial work never become dispatch candidates', () => {
  assert.equal(classify({ intent: 'direct' }), 'direct')
  assert.equal(classify({ intent: 'plan-only' }), 'plan-only')
  assert.equal(classify({ intent: 'parallel', serial: true }), 'direct')
})

test('explicit parallel intent bypasses size, not independence or scope', () => {
  assert.equal(classify({ files: 2 }), 'direct')
  assert.equal(classify({ files: 2, modules: 4 }), 'candidate')
  assert.equal(classify({ files: 2, intent: 'parallel' }), 'candidate')
  assert.equal(classify({ files: 2, intent: 'parallel', independentSlices: 2 }), 'direct')
  assert.equal(classify({ disjointWrites: false }), 'needs-evidence')
  assert.equal(classify({ serial: undefined }), 'needs-evidence')
  assert.equal(classify({ files: undefined }), 'needs-evidence')
})

test('no-access never asks for optional access without an explicit request', () => {
  assert.equal(decide({}), 'deny')
  assert.equal(decide({ operation: 'write' }), 'deny')
  assert.equal(decide({ required: true }), 'ask')
  assert.equal(decide({ userRequestedAccess: true }), 'ask')
})

test('read-only write requires both explicit human modification and necessity', () => {
  const write = { mode: 'read-only', operation: 'write' }
  assert.equal(decide({ ...write, required: true }), 'deny')
  assert.equal(decide({ ...write, userRequestedModification: true }), 'deny')
  assert.equal(decide({ ...write, userRequestedModification: true, required: true }), 'ask')
  assert.equal(decide({ ...write, currentGrant: 'granted' }), 'deny')
})

test('scope, native authorization, and prior denial cannot be bypassed', () => {
  assert.equal(decide({ required: true, verifiedScope: false }), 'deny')
  assert.equal(decide({ required: true, nativeApprovalAvailable: false }), 'deny')
  assert.equal(decide({ required: true, previousDecision: 'denied' }), 'deny')
  assert.equal(decide({ required: true, previousDecision: 'pending' }), 'wait')
  assert.equal(decide({ currentGrant: 'granted', mode: 'unknown' }), 'deny')
  assert.equal(decide({ currentGrant: 'granted' }), 'allow')
  assert.equal(decide({ required: true, currentGrant: 'denied', runApproved: true }), 'deny')
})
