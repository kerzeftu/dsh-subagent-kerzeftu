// Pure policy: callers supply evidence from an authenticated host adapter.
// Decisions do not grant permissions, open files, or start children.

const MODES = new Set(['no-access', 'read-only', 'writable'])
const OPERATIONS = new Set(['read', 'write'])
const count = (n) => Number.isSafeInteger(n) && n >= 0
const positive = (n) => count(n) && n > 0
const result = (kind, reason) => ({ kind, reason })

export function evaluateTask(input = {}, thresholds = {}) {
  // Unknown origin is not a human request; replays must go through the ledger.
  if (input.source !== 'human' || input.topLevel !== true || input.ownInput !== true) {
    return result('ignore', 'unverified-task-source')
  }
  if (input.intent === 'direct') return result('direct', 'user-opt-out')
  if (input.intent === 'plan-only') return result('plan-only', 'no-execution-requested')
  if (input.intent !== 'execute' && input.intent !== 'parallel') {
    return result('ignore', 'not-an-execution-request')
  }
  if (input.serial === true) return result('direct', 'serial-dependency')
  const minFiles = thresholds.minFiles ?? 12
  const minModules = thresholds.minModules ?? 4
  if (!positive(minFiles) || !positive(minModules)) return result('blocked', 'invalid-thresholds')
  const filesKnown = count(input.files)
  const modulesKnown = count(input.modules)
  const aboveThreshold = (filesKnown && input.files >= minFiles) || (modulesKnown && input.modules >= minModules)
  if (input.intent !== 'parallel' && !aboveThreshold && filesKnown && modulesKnown) {
    return result('direct', 'below-threshold')
  }
  if (count(input.independentSlices) && input.independentSlices < 3) {
    return result('direct', 'insufficient-parallelism')
  }
  if ((input.intent !== 'parallel' && !aboveThreshold) || input.serial !== false ||
      !count(input.independentSlices) || input.disjointWrites !== true) {
    return result('needs-evidence', 'scope-or-independence-unproven')
  }
  return result('candidate', 'parallelism-qualified')
}

export function decideFileAccess(request = {}) {
  const { mode, operation, currentGrant, verifiedScope, required, userRequestedAccess,
    userRequestedModification, nativeApprovalAvailable, previousDecision } = request
  if (!MODES.has(mode) || !OPERATIONS.has(operation)) return result('deny', 'unknown-mode-or-operation')
  if (verifiedScope !== true) return result('deny', 'scope-unverified')
  if (previousDecision === 'denied') return result('deny', 'already-denied')
  // A user request, a mode name, or a Run approval is not a file grant.
  // The adapter must read the current, operation- and scope-specific decision.
  if (currentGrant === 'granted') {
    if (mode === 'read-only' && operation === 'write' &&
        (userRequestedModification !== true || required !== true)) {
      return result('deny', 'read-only-write-not-requested-and-required')
    }
    return result('allow', 'effective-grant')
  }
  if (currentGrant !== 'askable') return result('deny', 'no-confirmed-approval-path')
  if (previousDecision === 'pending') return result('wait', 'approval-pending')
  if (mode === 'read-only' && operation === 'write') {
    if (userRequestedModification !== true || required !== true) {
      return result('deny', 'read-only-write-not-requested-and-required')
    }
  } else if (mode === 'no-access') {
    if (userRequestedAccess !== true && required !== true) return result('deny', 'unnecessary-access')
  } else if (required !== true) {
    return result('deny', 'unnecessary-access')
  }
  if (nativeApprovalAvailable !== true) return result('deny', 'host-approval-unavailable')
  return result('ask', 'minimum-operation-and-paths')
}
