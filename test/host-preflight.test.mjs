import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkHostStage } from '../host-preflight.js'
import { apply } from '../index.js'

const session = { id: 'session-test' }

test('native reads are exact-session, never pass a wider mode, and are not cached across stages', () => {
  const requests = []
  let mode = 'workspace-write'
  const ctx = { get(key) {
    assert.equal(key, 'sandboxPolicy')
    return { resolve(request) {
      requests.push(request)
      return { sessionId: request.session.id, mode }
    } }
  } }
  assert.equal(checkHostStage(ctx, session, 'evaluate').decision, 'input-only')
  assert.equal(checkHostStage(ctx, session, 'dispatch').decision, 'blocked')
  mode = 'read-only'
  assert.deepEqual(checkHostStage(ctx, session, 'recover'), {
    stage: 'recover', sandboxMode: 'read-only', fileAccess: 'unverified', approval: 'not-requested',
    decision: 'blocked', reason: 'no-host-handoff-or-scoped-delegation',
  })
  assert.deepEqual(requests, [{ session }, { session }, { session }])
})

test('policy mismatch, unavailable policy, and invalid mode fail closed', () => {
  for (const ctx of [
    { get: () => undefined },
    { get() { throw Error('not mounted') } },
    { get: () => ({ resolve: () => ({ sessionId: 'other', mode: 'danger-full-access' }) }) },
    { get: () => ({ resolve: () => ({ sessionId: session.id, mode: 'future-mode' }) }) },
  ]) {
    assert.equal(checkHostStage(ctx, session, 'evaluate').sandboxMode, null)
    assert.equal(checkHostStage(ctx, session, 'dispatch').decision, 'blocked')
  }
  assert.throws(() => checkHostStage({}, session, 'unknown'), /Unknown host orchestration stage/)
})

test('host plugin mounts a disposable human-only diagnostic without approval or tool use', () => {
  let definition, readCount = 0
  const disposers = []
  const ctx = {
    effect(callback) { disposers.push(callback()) },
    systemPrompt: { section() {} }, skills: { register() {} },
    get(key) {
      if (key === 'commands') return { register(command) {
        definition = command
        return () => { definition = undefined }
      } }
      assert.equal(key, 'sandboxPolicy')
      return { resolve() { readCount++; return { sessionId: session.id, mode: 'danger-full-access' } } }
    },
  }
  apply(ctx, { subagent_cleanup: { enabled: false } })
  assert.equal(definition.name, 'subagent-check')
  assert.equal(definition.recordInput, false)
  assert.equal(readCount, 0)
  const { handler } = definition
  const signal = new AbortController().signal
  assert.equal(handler({ rawInput: 'some/path', signal }).kind, 'error')
  assert.equal(handler({ rawInput: '', signal: AbortSignal.abort() }).kind, 'error')
  assert.equal(readCount, 0)
  const result = handler({ rawInput: '', agent: { session }, signal })
  assert.equal(result.kind, 'success')
  assert.match(result.text, /danger-full-access.*不是路径授权/)
  assert.match(result.text, /未自动接管、派发或恢复/)
  assert.equal(readCount, 1)
  for (const dispose of disposers) dispose?.()
  assert.equal(definition, undefined)
})
