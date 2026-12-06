import test from 'node:test'
import assert from 'node:assert/strict'
import { createRunState, runCapacity, reserveAttempt, attachAgent, settleAttempt } from '../run-state.js'

const fresh = (options = {}) => createRunState({ runId: 'R1', taskIds: ['T01', 'T02', 'T03'], ...options })
const reserve = (state, taskId, key, extra = {}) => reserveAttempt(state, taskId, {
  dispatchKey: key, expectedRevision: state.revision, ...extra,
})
const attach = (state, taskId, key, id) => attachAgent(state, taskId, {
  dispatchKey: key, agentId: id, expectedRevision: state.revision,
})
const settle = (state, taskId, key, receipt, status, extra = {}) => settleAttempt(state, taskId, {
  dispatchKey: key, receiptId: receipt, status, expectedRevision: state.revision, ...extra,
})

test('state creates schema v2 with isolated task and immutable revision updates', () => {
  const original = fresh()
  const next = reserve(original, 'T01', 'd1')
  assert.equal(original.revision, 0)
  assert.equal(original.tasks[0].status, 'pending')
  assert.equal(next.revision, 1)
  assert.deepEqual(runCapacity(next), { dispatches: 1, inFlight: 1, remainingDispatches: 5, remainingParallel: 7 })
  assert.equal(next.tasks[0].assignments[0].effective_execution, null)
  assert.equal(next.tasks[0].assignments[0].usage, null)
})

test('reservations consume dispatch budget and parallel capacity before start', () => {
  let state = fresh({ maxDispatches: 2, maxParallel: 1 })
  state = reserve(state, 'T01', 'd1')
  assert.throws(() => reserve(state, 'T02', 'd2'), /parallel capacity exhausted/)
  state = settle(state, 'T01', 'd1', 'r1', 'blocked')
  assert.throws(() => reserve(state, 'T01', 'd3'), /terminal: blocked/)
  state = reserve(state, 'T02', 'd2')
  state = attach(state, 'T02', 'd2', 'agent2')
  assert.throws(() => settle(state, 'T02', 'd2', 'r1', 'succeeded'), /receiptId already belongs/)
  assert.throws(() => reserve(state, 'T03', 'd3'), /dispatch budget exhausted/)
  assert.deepEqual(runCapacity(state), { dispatches: 2, inFlight: 1, remainingDispatches: 0, remainingParallel: 0 })
})

test('stale revision fails, stable dispatch idempotency key does not add another attempt', () => {
  const original = fresh()
  const next = reserve(original, 'T01', 'd1')
  assert.throws(() => reserveAttempt(next, 'T02', { dispatchKey: 'd2', expectedRevision: 0 }), /stale Run revision/)
  assert.equal(reserveAttempt(next, 'T01', { dispatchKey: 'd1', expectedRevision: 0 }), next)
  assert.throws(() => reserveAttempt(next, 'T02', { dispatchKey: 'd1', expectedRevision: 1 }), /belongs to another task/)
})

test('attach keeps agent id unique and completion receipt idempotent', () => {
  let state = reserve(fresh(), 'T01', 'd1')
  state = attach(state, 'T01', 'd1', 'agent1')
  assert.equal(attachAgent(state, 'T01', { dispatchKey: 'd1', agentId: 'agent1', expectedRevision: 1 }), state)
  const other = reserve(state, 'T02', 'd2')
  assert.throws(() => attach(other, 'T02', 'd2', 'agent1'), /already belongs/)
  state = settle(state, 'T01', 'd1', 'receipt1', 'succeeded', {
    effectiveExecution: { provider: 'deepseek-official', model: 'deepseek-flash' }, usage: { outputTokens: 12 },
  })
  assert.equal(settleAttempt(state, 'T01', { dispatchKey: 'd1', receiptId: 'receipt1', status: 'succeeded', expectedRevision: 0 }), state)
  assert.throws(() => settle(state, 'T01', 'd1', 'receipt2', 'failed'), /conflicting completion/)
  assert.equal(state.tasks[0].assignments[0].usage.outputTokens, 12)
})

test('failed or partial retries need explicit approval; blocked never retries', () => {
  let state = reserve(fresh(), 'T01', 'd1')
  state = settle(state, 'T01', 'd1', 'r1', 'failed')
  assert.throws(() => reserve(state, 'T01', 'd2'), /requires explicit approval/)
  state = reserve(state, 'T01', 'd2', { retryApproved: true })
  assert.equal(state.tasks[0].assignments.at(-1).attempt, 2)
  state = attach(state, 'T01', 'd2', 'agent2')
  state = settle(state, 'T01', 'd2', 'r2', 'partial')
  state = reserve(state, 'T01', 'd3', { retryApproved: true })
  state = settle(state, 'T01', 'd3', 'r3', 'blocked')
  assert.throws(() => reserve(state, 'T01', 'd4', { retryApproved: true }), /terminal: blocked/)
})

test('a reservation cannot claim completed work without an attached agent', () => {
  let state = reserve(fresh(), 'T01', 'd1')
  assert.throws(() => settle(state, 'T01', 'd1', 'r1', 'succeeded'), /without an attached agent/)
  assert.throws(() => settle(state, 'T01', 'd1', 'r1', 'partial'), /without an attached agent/)
  assert.equal(state.tasks[0].assignments[0].status, 'reserved')
  state = attach(state, 'T01', 'd1', 'agent1')
  state = settle(state, 'T01', 'd1', 'r1', 'succeeded')
  assert.equal(state.tasks[0].status, 'succeeded')
  const failedBeforeStart = settle(reserve(fresh(), 'T02', 'd2'), 'T02', 'd2', 'r2', 'failed')
  assert.equal(failedBeforeStart.tasks[1].status, 'failed')
})

test('invalid ids, duplicate tasks and unknown statuses are rejected', () => {
  assert.throws(() => fresh({ taskIds: ['T01', 'T01'] }), /unique/)
  assert.throws(() => fresh({ maxParallel: 0 }), /positive safe integer/)
  assert.throws(() => reserve(fresh(), 'missing', 'd1'), /unknown task/)
  const state = reserve(fresh(), 'T01', 'd1')
  assert.throws(() => settle(state, 'T01', 'd1', 'r1', 'in_flight'), /invalid terminal/)
})
