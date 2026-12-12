// Deterministic Run-state primitives. Not wired to the model-facing delegation tool.
// A persistent caller must use an atomic compare-and-swap on `revision` before saving.
const TERMINAL = new Set(['succeeded', 'partial', 'failed', 'blocked', 'cancelled'])
const ACTIVE = new Set(['reserved', 'running'])

function nonempty(value, label) {
  if (typeof value !== 'string' || !value.trim() || value.length > 128) {
    throw new TypeError(`${label} must be a nonempty string of at most 128 characters`)
  }
  return value
}

function positiveInteger(value, label) {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new TypeError(`${label} must be a positive safe integer`)
  }
  return value
}

function uniqueId(ids, value, label) {
  nonempty(value, label)
  if (ids.has(value)) throw new Error(`duplicate ${label}: ${value}`)
  ids.add(value)
}

// Untrusted snapshots also reach the mutators directly. Never infer pending work
// from missing history, or a freed slot from an unknown attempt status.
function validateState(state) {
  if (state?.schema_version !== 2 || !Array.isArray(state.tasks) || !state.tasks.length ||
      !Number.isSafeInteger(state.revision) || state.revision < 0) {
    throw new TypeError('expected a schema_version 2 Run state')
  }
  nonempty(state.run_id, 'run_id')
  positiveInteger(state.limits?.max_dispatches, 'max_dispatches')
  positiveInteger(state.limits?.max_parallel, 'max_parallel')
  const ids = new Set(), keys = new Set(), agents = new Set(), receipts = new Set()
  for (const task of state.tasks) {
    uniqueId(ids, task.id, 'taskId')
    if (!Array.isArray(task.assignments) || 'attempts' in task || 'attempt' in task) {
      throw new Error('ambiguous attempt history')
    }
    let status = 'pending'
    for (const [index, entry] of task.assignments.entries()) {
      if (entry.attempt !== index + 1 || !['pending', 'failed', 'partial'].includes(status)) {
        throw new Error('invalid attempt sequence')
      }
      uniqueId(keys, entry.dispatch_key, 'dispatchKey')
      if (!ACTIVE.has(entry.status) && !TERMINAL.has(entry.status)) throw new Error('unknown attempt status')
      if (entry.status === 'reserved' && entry.agent_id !== null) throw new Error('reserved attempt has agent')
      if (entry.agent_id !== null || ['running', 'partial', 'succeeded'].includes(entry.status)) {
        uniqueId(agents, entry.agent_id, 'agentId')
      }
      if (TERMINAL.has(entry.status)) uniqueId(receipts, entry.receipt_id, 'receiptId')
      else if (entry.receipt_id !== null) throw new Error('active attempt has receipt')
      status = ACTIVE.has(entry.status) ? 'in_flight' : entry.status
    }
    if (task.status !== status) throw new Error('task status conflicts with attempt history')
  }
  if ('dispatches' in state && state.dispatches !== keys.size) throw new Error('dispatch count mismatch')
}

// Preserve all legacy fields, including opaque attempts, without minting keys,
// resetting counters or promoting a v1 record into a writable v2 state.
export function readRunState(record) {
  if (record?.schema_version === 1) {
    nonempty(record.run_id, 'run_id')
    if (!record.tasks || typeof record.tasks !== 'object') throw new TypeError('missing v1 tasks')
  } else {
    validateState(record)
  }
  return structuredClone(record)
}

function findTask(state, taskId) {
  validateState(state)
  const task = state.tasks.find((entry) => entry.id === taskId)
  if (!task) throw new Error(`unknown task: ${taskId}`)
  return task
}

function replaceTask(state, taskId, updated) {
  return { ...state, revision: state.revision + 1, tasks: state.tasks.map((task) => task.id === taskId ? updated : task) }
}

function assertRevision(state, expectedRevision) {
  if (!Number.isSafeInteger(state.revision + 1)) throw new Error('Run revision overflow')
  if (state.revision !== expectedRevision) throw new Error(`stale Run revision: expected ${expectedRevision}, found ${state.revision}`)
}

export function createRunState({ runId, taskIds, config = {},
  maxDispatches = config.cost?.budget?.max_dispatches ?? 4, maxParallel = config.max_parallel ?? 4,
}) {
  nonempty(runId, 'runId')
  if (!Array.isArray(taskIds) || taskIds.length === 0) throw new TypeError('taskIds must be nonempty')
  for (const id of taskIds) nonempty(id, 'taskId')
  if (new Set(taskIds).size !== taskIds.length) throw new Error('taskIds must be unique')
  positiveInteger(maxDispatches, 'maxDispatches')
  positiveInteger(maxParallel, 'maxParallel')
  return {
    schema_version: 2, run_id: runId, revision: 0,
    limits: { max_dispatches: maxDispatches, max_parallel: maxParallel },
    config_snapshot: structuredClone({
      task_retry: 0, ...config, max_parallel: maxParallel,
      brief: { max_chars: 600, ...config.brief },
      cost: { ...config.cost, budget: { ...config.cost?.budget, max_dispatches: maxDispatches } },
    }),
    tasks: taskIds.map((id) => ({ id, status: 'pending', assignments: [] })),
  }
}

export function runCapacity(state) {
  validateState(state)
  const assignments = state.tasks.flatMap((task) => task.assignments)
  const inFlight = assignments.filter((entry) => ACTIVE.has(entry.status)).length
  return {
    dispatches: assignments.length, inFlight,
    remainingDispatches: Math.max(0, state.limits.max_dispatches - assignments.length),
    remainingParallel: Math.max(0, state.limits.max_parallel - inFlight),
  }
}

// A reservation is counted against dispatch budget before any external start operation.
// `dispatchKey` is a caller-generated stable idempotency key, unique across the Run.
export function reserveAttempt(state, taskId, { expectedRevision, ...request }) {
  return reserveBatch(state, [{ ...request, taskId }], { expectedRevision })
}

// One immutable transition for the whole batch. A timeout or a failed Result
// Block alone does not prove termination: the caller must check the original
// execution (or verify that it never started) before requesting another one.
export function reserveBatch(state, requests, { expectedRevision }) {
  if (!Array.isArray(requests) || !requests.length) throw new TypeError('empty batch')
  const capacity = runCapacity(state)
  const tasks = new Map(state.tasks.map((task) => [task.id, task]))
  const owners = new Map()
  for (const task of state.tasks) {
    for (const attempt of task.assignments) owners.set(attempt.dispatch_key, task.id)
  }
  const ids = new Set(), keys = new Set()
  let replayed = 0
  for (const { taskId, dispatchKey } of requests) {
    uniqueId(ids, taskId, 'taskId')
    uniqueId(keys, dispatchKey, 'dispatchKey')
    if (!tasks.has(taskId)) throw new Error(`unknown task: ${taskId}`)
    if (owners.has(dispatchKey)) {
      if (owners.get(dispatchKey) !== taskId) throw new Error('dispatchKey belongs to another task')
      replayed++
    }
  }
  if (replayed === requests.length) return state
  if (replayed) throw new Error('cannot mix replayed and new dispatches')
  assertRevision(state, expectedRevision)
  if (requests.length > capacity.remainingDispatches) throw new Error('dispatch budget exhausted')
  if (requests.length > capacity.remainingParallel) throw new Error('parallel capacity exhausted')
  for (const { taskId, dispatchKey, retryApproved, executionTerminated } of requests) {
    const task = tasks.get(taskId)
    if (task.status === 'in_flight') throw new Error(`task ${taskId} already has an active attempt`)
    if (task.status !== 'pending') {
      if (!['failed', 'partial'].includes(task.status)) throw new Error(`task ${taskId} is terminal: ${task.status}`)
      if (retryApproved !== true) throw new Error(`retry of ${taskId} requires explicit approval`)
      if (executionTerminated !== true) throw new Error(`unverified termination of ${taskId}`)
    }
    const assignment = {
      attempt: task.assignments.length + 1, dispatch_key: dispatchKey, status: 'reserved',
      agent_id: null, receipt_id: null, effective_execution: null, usage: null,
    }
    tasks.set(taskId, { ...task, status: 'in_flight', assignments: [...task.assignments, assignment] })
  }
  const next = { ...state, revision: state.revision + 1, tasks: [...tasks.values()] }
  if ('dispatches' in state) next.dispatches += requests.length
  return next
}

export function attachAgent(state, taskId, { dispatchKey, agentId, expectedRevision }) {
  const task = findTask(state, taskId)
  nonempty(dispatchKey, 'dispatchKey')
  nonempty(agentId, 'agentId')
  const assignment = task.assignments.find((entry) => entry.dispatch_key === dispatchKey)
  if (!assignment) throw new Error(`unknown dispatchKey: ${dispatchKey}`)
  if (assignment.status === 'running' && assignment.agent_id === agentId) return state
  assertRevision(state, expectedRevision)
  if (assignment.status !== 'reserved') throw new Error(`cannot attach agent to ${assignment.status} attempt`)
  if (state.tasks.some((entry) => entry.assignments.some((item) => item.agent_id === agentId))) {
    throw new Error(`agentId already belongs to an attempt: ${agentId}`)
  }
  return replaceTask(state, taskId, {
    ...task, assignments: task.assignments.map((entry) => entry === assignment ? { ...entry, status: 'running', agent_id: agentId } : entry),
  })
}

// Duplicate completion receipts are ignored; conflicting receipts never overwrite history.
// Effective execution and usage stay null unless a caller supplies an actual host receipt.
export function settleAttempt(state, taskId, { dispatchKey, receiptId, status, effectiveExecution = null, usage = null, expectedRevision }) {
  const task = findTask(state, taskId)
  nonempty(dispatchKey, 'dispatchKey')
  nonempty(receiptId, 'receiptId')
  if (!TERMINAL.has(status)) throw new TypeError(`invalid terminal status: ${status}`)
  const assignment = task.assignments.find((entry) => entry.dispatch_key === dispatchKey)
  if (!assignment) throw new Error(`unknown dispatchKey: ${dispatchKey}`)
  if (TERMINAL.has(assignment.status)) {
    if (assignment.receipt_id === receiptId && assignment.status === status) return state
    throw new Error(`conflicting completion for ${dispatchKey}`)
  }
  assertRevision(state, expectedRevision)
  // A reserved attempt may fail before an agent starts, but it cannot succeed or produce partial work.
  if (assignment.status === 'reserved' && (status === 'succeeded' || status === 'partial')) {
    throw new Error(`cannot settle ${status} without an attached agent`)
  }
  if (state.tasks.some((entry) => entry.assignments.some((item) => item.receipt_id === receiptId))) {
    throw new Error(`receiptId already belongs to an attempt: ${receiptId}`)
  }
  return replaceTask(state, taskId, {
    ...task, status,
    assignments: task.assignments.map((entry) => entry === assignment ? {
      ...entry, status, receipt_id: receiptId,
      effective_execution: effectiveExecution, usage,
    } : entry),
  })
}
