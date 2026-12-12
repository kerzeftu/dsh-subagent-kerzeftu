import test from 'node:test'
import assert from 'node:assert/strict'
import { createRunState, readRunState, runCapacity, reserveBatch, reserveAttempt, attachAgent, settleAttempt } from '../run-state.js'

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
  assert.deepEqual(runCapacity(next), { dispatches: 1, inFlight: 1, remainingDispatches: 7, remainingParallel: 7 })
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
  const verified = { retryApproved: true, executionTerminated: true }
  assert.throws(() => reserve(state, 'T01', 'd2', { retryApproved: true }), /unverified termination/)
  assert.throws(() => reserve(state, 'T01', 'd2', { ...verified, retryApproved: 'false' }), /explicit approval/)
  state = reserve(state, 'T01', 'd2', verified)
  assert.equal(state.tasks[0].assignments.at(-1).attempt, 2)
  state = attach(state, 'T01', 'd2', 'agent2')
  state = settle(state, 'T01', 'd2', 'r2', 'partial')
  assert.throws(() => reserve(state, 'T01', 'd3', { ...verified, executionTerminated: false }), /unverified/)
  state = reserve(readRunState(state), 'T01', 'd3', verified)
  state = settle(state, 'T01', 'd3', 'r3', 'blocked')
  assert.throws(() => reserve(state, 'T01', 'd4', verified), /terminal: blocked/)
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

test('defaults admit eight reservations but not a ninth', () => {
  const taskIds = Array.from({ length: 9 }, (_, i) => `T${i}`)
  const state = fresh({ taskIds })
  const batch = taskIds.slice(0, 8).map(taskId => ({ taskId, dispatchKey: `d-${taskId}` }))
  const full = reserveBatch(state, batch, { expectedRevision: 0 })
  assert.deepEqual(runCapacity(full), { dispatches: 8, inFlight: 8, remainingDispatches: 0, remainingParallel: 0 })
  assert.throws(() => reserve(full, 'T8', 'd-T8'), /budget exhausted/)
})

test('configuration snapshot uses effective limits and isolates explicit overrides', () => {
  assert.deepEqual(fresh().limits, { max_dispatches: 8, max_parallel: 8 })
  assert.equal(fresh().config_snapshot.task_retry, 0)
  assert.equal(fresh().config_snapshot.brief.max_chars, 600)
  const config = { max_parallel: 8, task_retry: 2, cost: { budget: { max_dispatches: 6 } }, brief: { max_chars: 1200 } }
  const state = fresh({ config })
  assert.deepEqual(state.config_snapshot, config)
  config.cost.budget.max_dispatches = 1
  assert.equal(state.config_snapshot.cost.budget.max_dispatches, 6)
  assert.deepEqual(state.limits, { max_dispatches: 6, max_parallel: 8 })
  assert.equal(fresh({ config, maxParallel: 2 }).config_snapshot.max_parallel, 2)
})

test('legacy history remains readable but cannot imply permission to dispatch', () => {
  const task = { id: 'T01', status: 'pending', attempt: 2, attempts: [{ job_id: 'job1' }, { name: 'worker' }] }
  for (const tasks of [[task], { T01: task }]) {
    const old = { schema_version: 1, run_id: 'old', tasks, dispatches: 3, budget: 6 }
    const restored = readRunState(old)
    assert.deepEqual(restored, old)
    assert.notEqual(restored.tasks, tasks)
    assert.throws(() => reserve(restored, 'T01', 'd1'), /schema_version 2/)
  }
  assert.throws(() => readRunState({ ...fresh(), schema_version: 3 }), /schema_version 2/)
})

test('v2 read and direct reservation fail closed on incomplete or inconsistent evidence', () => {
  const state = reserve(fresh(), 'T01', 'd1')
  const retry = { retryApproved: true, executionTerminated: true }
  assert.throws(() => reserve(readRunState(state), 'T01', 'd2', retry), /active attempt/)
  for (const damage of [
    s => { s.dispatches = 3 },
    s => { s.tasks[0].status = 'pending' },
    s => { s.tasks[0].assignments[0].status = 'unknown' },
    s => { s.tasks[0].assignments[0].attempt = 3 },
    s => { s.tasks[1].attempts = [{ job_id: 'job' }] },
    s => { s.tasks[1] = { ...s.tasks[0], id: 'T02' } },
    s => { s.tasks[0].status = s.tasks[0].assignments[0].status = 'failed' },
  ]) {
    const damaged = structuredClone(state)
    damage(damaged)
    assert.throws(() => readRunState(damaged))
    assert.throws(() => reserve(damaged, 'T02', 'd2', retry))
  }
  delete state.config_snapshot // pre-snapshot v2 records keep their limits
  assert.deepEqual(readRunState(state), state)
})

const batch = [{ taskId: 'T01', dispatchKey: 'd1' }, { taskId: 'T02', dispatchKey: 'd2' }]
test('batch has one revision, whole replay is idempotent and partial replay is rejected', () => {
  const original = fresh()
  const state = reserveBatch(original, batch, { expectedRevision: 0 })
  assert.equal(state.revision, 1)
  assert.equal(runCapacity(state).dispatches, 2)
  assert.equal(reserveBatch(state, batch, { expectedRevision: 0 }), state)
  assert.throws(() => reserveBatch(state, [batch[0], { taskId: 'T03', dispatchKey: 'd3' }], { expectedRevision: 1 }), /mix/)
  assert.throws(() => reserveBatch(original, batch, { expectedRevision: 1 }), /stale/)
  assert.throws(() => reserve({ ...original, revision: Number.MAX_SAFE_INTEGER }, 'T01', 'd1'), /overflow/)
  for (const duplicate of [{ taskId: 'T01' }, { dispatchKey: 'd1' }]) {
    assert.throws(() => reserveBatch(original, [batch[0], { ...batch[1], ...duplicate }], { expectedRevision: 0 }), /duplicate/)
  }
  assert.deepEqual(original, fresh())
})

test('insufficient budget, capacity or blocked final task never reserves a prefix', () => {
  const blocked = settle(reserve(fresh(), 'T02', 'previous'), 'T02', 'previous', 'receipt', 'blocked')
  for (const [state, reason] of [[fresh({ maxParallel: 1 }), /parallel/], [fresh({ maxDispatches: 1 }), /budget/], [blocked, /blocked/]]) {
    const before = structuredClone(state)
    assert.throws(() => reserveBatch(state, batch, { expectedRevision: state.revision }), reason)
    assert.deepEqual(state, before)
  }
})
