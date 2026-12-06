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

function findTask(state, taskId) {
  if (state?.schema_version !== 2 || !Array.isArray(state.tasks) || !Number.isSafeInteger(state.revision)) {
    throw new TypeError('expected a schema_version 2 Run state')
  }
  const task = state.tasks.find((entry) => entry.id === taskId)
  if (!task) throw new Error(`unknown task: ${taskId}`)
  return task
}

function replaceTask(state, taskId, updated) {
  return { ...state, revision: state.revision + 1, tasks: state.tasks.map((task) => task.id === taskId ? updated : task) }
}

function assertRevision(state, expectedRevision) {
  if (state.revision !== expectedRevision) throw new Error(`stale Run revision: expected ${expectedRevision}, found ${state.revision}`)
}

export function createRunState({ runId, taskIds, maxDispatches = 6, maxParallel = 8 }) {
  nonempty(runId, 'runId')
  if (!Array.isArray(taskIds) || taskIds.length === 0) throw new TypeError('taskIds must be nonempty')
  for (const id of taskIds) nonempty(id, 'taskId')
  if (new Set(taskIds).size !== taskIds.length) throw new Error('taskIds must be unique')
  positiveInteger(maxDispatches, 'maxDispatches')
  positiveInteger(maxParallel, 'maxParallel')
  return {
    schema_version: 2, run_id: runId, revision: 0,
    limits: { max_dispatches: maxDispatches, max_parallel: maxParallel },
    tasks: taskIds.map((id) => ({ id, status: 'pending', assignments: [] })),
  }
}

export function runCapacity(state) {
  findTask(state, state.tasks?.[0]?.id)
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
export function reserveAttempt(state, taskId, { dispatchKey, expectedRevision, retryApproved = false }) {
  const task = findTask(state, taskId)
  nonempty(dispatchKey, 'dispatchKey')
  const duplicate = state.tasks.flatMap((entry) => entry.assignments.map((attempt) => ({ taskId: entry.id, attempt })))
    .find((entry) => entry.attempt.dispatch_key === dispatchKey)
  if (duplicate) {
    if (duplicate.taskId !== taskId) throw new Error('dispatchKey belongs to another task')
    return state
  }
  assertRevision(state, expectedRevision)
  if (task.status === 'blocked' || task.status === 'cancelled' || task.status === 'succeeded') {
    throw new Error(`task ${taskId} is terminal: ${task.status}`)
  }
  if (task.status !== 'pending' && !retryApproved) throw new Error(`retry of ${taskId} requires explicit approval`)
  if (task.assignments.some((entry) => ACTIVE.has(entry.status))) throw new Error(`task ${taskId} already has an active attempt`)
  const capacity = runCapacity(state)
  if (!capacity.remainingDispatches) throw new Error('dispatch budget exhausted')
  if (!capacity.remainingParallel) throw new Error('parallel capacity exhausted')
  const assignment = {
    attempt: task.assignments.length + 1, dispatch_key: dispatchKey, status: 'reserved',
    agent_id: null, receipt_id: null, effective_execution: null, usage: null,
  }
  return replaceTask(state, taskId, { ...task, status: 'in_flight', assignments: [...task.assignments, assignment] })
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
