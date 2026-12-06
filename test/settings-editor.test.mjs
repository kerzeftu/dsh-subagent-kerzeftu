import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createEditor, changeEditor, rebaseEditor, syncEditor, conflictingFields, prepareMutation, acceptMutation, fieldError, modelFields, createModelDirectory } from '../settings-editor.js'

// Real schema-shaped values; these are reducer tests, not a browser preview.
const fields = [
  ...['provider', 'model'].map((key) => ({ path: `child_model.${key}`, label: key, page: 'general', kind: 'text' })),
  { path: 'child_model.reasoning_effort', label: '思考', page: 'general', kind: 'select', options: ['inherit', 'low', 'medium', 'high'].map((key) => [key, key]) },
  { path: 'subagent_cleanup.enabled', page: 'general', kind: 'boolean' },
  { path: 'subagent_cleanup.retention_hours', label: '保留时长', page: 'general', kind: 'number', min: 1, max: 168, step: 1 },
  { path: 'subagent_cleanup.max_sessions', label: '会话数', page: 'general', kind: 'number', min: 10, max: 5000, step: 10 },
  { path: 'max_parallel', label: '并发', page: 'orchestration', kind: 'number', min: 1, max: 8, step: 1 },
  { path: 'cost.budget.warn_ratio', label: '预警', page: 'orchestration', kind: 'number', min: 0.1, max: 1, step: 0.05 },
]
const snapshot = (revision = 1) => ({ status: 'ready', writable: true, revision, value: {
  child_model: { provider: 'deepseek-official', model: 'deepseek-flash', reasoning_effort: 'inherit' },
  subagent_cleanup: { enabled: true, retention_hours: 24, max_sessions: 200 },
  max_parallel: 8, cost: { budget: { warn_ratio: 0.8 } }, hidden: { keep: true },
} })

test('page save submits only dirty paths and keeps other page drafts through acceptance', () => {
  const base = snapshot()
  let editor = createEditor(base, fields)
  editor = changeEditor(editor, 'subagent_cleanup.retention_hours', '48')
  editor = changeEditor(editor, 'max_parallel', '4')
  const mutation = prepareMutation(editor, base, fields, 'general')
  assert.deepEqual(mutation.ops, [{ op: 'set', path: ['subagent_cleanup', 'retention_hours'], value: 48 }])
  const accepted = snapshot(2)
  accepted.value.subagent_cleanup.retention_hours = 48
  editor = acceptMutation(editor, accepted, fields, mutation.submitted)
  assert.deepEqual(editor.dirty, { max_parallel: true })
  assert.equal(editor.draft.max_parallel, '4')
  assert.equal(editor.revision, 2)
  assert.equal(editor.conflict, false)
  assert.deepEqual(prepareMutation(editor, accepted, fields, 'orchestration').ops, [{ op: 'set', path: ['max_parallel'], value: 4 }])
})

test('catalog failure does not block cleanup-only saves, but blocks route edits', () => {
  const base = snapshot()
  const directory = { status: 'error', groups: [] }
  let editor = changeEditor(createEditor(base, fields), 'subagent_cleanup.retention_hours', '48')
  const save = () => prepareMutation(editor, base, modelFields(fields, directory, editor.draft), 'general')
  assert.deepEqual(save().errors, {})
  assert.deepEqual(save().ops, [{ op: 'set', path: ['subagent_cleanup', 'retention_hours'], value: 48 }])
  editor = changeEditor(editor, 'child_model.reasoning_effort', 'high')
  assert.ok(save().errors['child_model.provider'], 'unchanged provider must be validated with route edits')
})

test('external revisions with drafts retain values and block writes until explicit review', () => {
  let editor = changeEditor(createEditor(snapshot(), fields), 'max_parallel', '4')
  const latest = snapshot(2)
  latest.value.max_parallel = 2
  editor = syncEditor(editor, latest, fields)
  assert.equal(editor.draft.max_parallel, '4')
  assert.equal(editor.conflict, true)
  assert.equal(prepareMutation(editor, latest, fields, 'orchestration').blocked, 'conflict')
  assert.deepEqual(conflictingFields(editor, latest, fields).map((field) => field.path), ['max_parallel'])
  const reviewed = rebaseEditor(editor, latest, fields)
  assert.equal(reviewed.draft.max_parallel, '4')
  assert.equal(reviewed.base.max_parallel, 2)
  assert.equal(reviewed.conflict, false)
  assert.equal(prepareMutation(reviewed, latest, fields, 'orchestration').revision, 2)
})

test('clean editors sync; reverting an edit clears dirty; explicit reload discards drafts', () => {
  let editor = createEditor(snapshot(), fields)
  editor = changeEditor(editor, 'max_parallel', '4')
  editor = changeEditor(editor, 'max_parallel', '8')
  assert.deepEqual(editor.dirty, {})
  const latest = snapshot(2)
  latest.value.max_parallel = 3
  assert.equal(syncEditor(editor, latest, fields).draft.max_parallel, 3)
  assert.deepEqual(createEditor(latest, fields).dirty, {})
})

test('reset unsets this page only, including clean fields; inherited values are read back', () => {
  const base = snapshot()
  let editor = changeEditor(createEditor(base, fields), 'max_parallel', '4')
  editor = changeEditor(editor, 'child_model.model', 'other')
  const mutation = prepareMutation(editor, base, fields, 'general', true)
  assert.equal(mutation.ops.length, 6)
  assert.ok(mutation.ops.every((op) => op.op === 'unset' && ['child_model', 'subagent_cleanup'].includes(op.path[0])))
  assert.ok(!mutation.ops.some((op) => op.path.includes('hidden') || op.path.includes('allowedModels')))
  const accepted = snapshot(2) // The bundle still supplies Flash after unset.
  editor = acceptMutation(editor, accepted, fields, mutation.submitted)
  assert.equal(editor.draft['child_model.model'], 'deepseek-flash')
  assert.deepEqual(editor.dirty, { max_parallel: true })
})

test('read-only, loading, unavailable and stale revision mutations are fenced', () => {
  const base = snapshot()
  const editor = changeEditor(createEditor(base, fields), 'max_parallel', '4')
  for (const status of ['loading', 'unavailable']) assert.equal(prepareMutation(editor, { ...base, status }, fields, 'orchestration').blocked, 'unavailable')
  assert.equal(prepareMutation(editor, { ...base, writable: false }, fields, 'orchestration').blocked, 'unavailable')
  assert.equal(prepareMutation(editor, snapshot(2), fields, 'orchestration').blocked, 'conflict')
  // Preparing a rejected write cannot mutate or erase drafts.
  const copy = structuredClone(editor)
  prepareMutation(editor, snapshot(2), fields, 'orchestration')
  assert.deepEqual(editor, copy)
})

test('numeric validation catches blank, non-finite, fractional integer and range errors', () => {
  const integer = fields.find((field) => field.path === 'max_parallel')
  for (const value of ['', ' ', undefined, 'NaN', Infinity, '1.5', '0', '9']) assert.ok(fieldError(integer, value, {}), String(value))
  for (const value of ['1', '8']) assert.equal(fieldError(integer, value, {}), '')
  assert.equal(fieldError(fields.at(-1), '0.85', {}), '')
})

const catalog = { status: 'ready', groups: [
  { id: 'deepseek-official', name: 'DeepSeek', models: [
    { id: 'deepseek-flash', name: 'Flash', reasoning: { efforts: [{ id: 'high', name: '高' }, { id: 'max', name: '最大' }] } },
    { id: 'plain', name: 'No reasoning' },
  ] },
  { id: 'other', name: 'Other', models: [{ id: 'reasoner', name: 'Reasoner', reasoning: { efforts: [{ id: 'medium', name: '中' }] } }] },
], failures: [] }

test('provider and model selectors are linked; efforts follow capabilities including max', () => {
  const base = snapshot()
  let editor = createEditor(base, fields)
  const resolve = () => modelFields(fields, catalog, editor.draft)
  assert.deepEqual(resolve().find((f) => f.path === 'child_model.provider').options.map(([id]) => id), ['', 'deepseek-official', 'other'])
  assert.deepEqual(resolve().find((f) => f.path === 'child_model.model').options.map(([id]) => id), ['', 'deepseek-flash', 'plain'])
  editor = changeEditor(editor, 'child_model.reasoning_effort', 'max')
  assert.deepEqual(prepareMutation(editor, base, resolve(), 'general').errors, {})
  assert.equal(prepareMutation(editor, base, resolve(), 'general').ops[0].value, 'max')
  editor = changeEditor(editor, 'child_model.reasoning_effort', 'medium')
  assert.ok(prepareMutation(editor, base, resolve(), 'general').errors['child_model.reasoning_effort'])
  assert.equal(editor.draft['child_model.reasoning_effort'], 'medium')
  assert.equal(resolve().find((f) => f.path === 'child_model.reasoning_effort').options.at(-1)[2], true)
  editor = changeEditor(editor, 'child_model.provider', 'other')
  editor = changeEditor(editor, 'child_model.model', 'reasoner')
  assert.deepEqual(prepareMutation(editor, base, resolve(), 'general').errors, {})
  assert.deepEqual(resolve().find((f) => f.path === 'child_model.reasoning_effort').options.map(([id]) => id), ['inherit', 'medium'])
})

test('absent capabilities only allow inherit; stale routes, loading and errors never erase IDs', () => {
  const base = snapshot()
  let editor = changeEditor(createEditor(base, fields), 'child_model.model', 'plain')
  const resolve = (value = catalog) => modelFields(fields, value, editor.draft)
  assert.deepEqual(resolve()[2].options.map(([id]) => id), ['inherit'])
  editor = changeEditor(editor, 'child_model.reasoning_effort', 'max')
  assert.ok(prepareMutation(editor, base, resolve(), 'general').errors['child_model.reasoning_effort'])
  editor = changeEditor(editor, 'child_model.model', 'gone')
  assert.ok(resolve()[1].options.some(([id, , disabled]) => id === 'gone' && disabled))
  for (const status of ['loading', 'error']) {
    assert.ok(prepareMutation(editor, base, resolve({ ...catalog, status }), 'general').errors['child_model.model'])
    assert.deepEqual(prepareMutation(editor, base, resolve({ ...catalog, status }), 'orchestration').errors, {})
    assert.deepEqual(prepareMutation(editor, base, resolve({ ...catalog, status }), 'general', true).errors, {})
  }
  assert.equal(editor.draft['child_model.model'], 'gone')
  editor = changeEditor(editor, 'child_model.provider', '')
  editor = changeEditor(editor, 'child_model.model', '')
  editor = changeEditor(editor, 'child_model.reasoning_effort', 'inherit')
  assert.deepEqual(prepareMutation(editor, base, resolve({ status: 'ready', groups: [] }), 'general').errors, {})
})

test('model directory unwraps RemoteResult, reports partial failures and fences racing refreshes', async () => {
  const pending = []
  const directory = createModelDirectory({ modelCatalog: () => new Promise((resolve, reject) => pending.push({ resolve, reject })) })
  let updates = 0
  const dispose = directory.subscribe(() => updates++)
  const old = directory.refresh()
  const fresh = directory.refresh()
  pending[1].resolve({ ok: true, value: { groups: catalog.groups, failures: [{ id: 'broken', name: 'Broken', message: 'offline' }] } })
  await fresh
  pending[0].resolve({ ok: true, value: { groups: [], failures: [] } })
  await old
  assert.equal(directory.getSnapshot().groups.length, 2)
  assert.equal(directory.getSnapshot().failures.length, 1)
  const failure = directory.refresh()
  pending[2].resolve({ ok: false, error: { code: 'OFFLINE', message: 'retry later' } })
  await failure
  assert.equal(directory.getSnapshot().status, 'error')
  assert.match(directory.getSnapshot().error, /OFFLINE/)
  assert.equal(directory.getSnapshot().groups.length, 2)
  const abandoned = directory.refresh()
  directory.invalidate()
  pending[3].resolve({ ok: true, value: { groups: [], failures: [] } })
  await abandoned
  assert.equal(directory.getSnapshot().status, 'error')
  const rejected = directory.refresh()
  pending[4].reject(new Error('transport failed'))
  await rejected
  assert.match(directory.getSnapshot().error, /transport failed/)
  dispose()
  const previous = updates
  directory.invalidate()
  assert.equal(updates, previous)
})

test('invalid model drafts do not block saving the orchestration page', () => {
  const base = snapshot()
  let editor = changeEditor(createEditor(base, fields), 'child_model.provider', '')
  editor = changeEditor(editor, 'max_parallel', '4')
  assert.deepEqual(prepareMutation(editor, base, fields, 'orchestration').errors, {})
  assert.equal(prepareMutation(editor, base, fields, 'orchestration').ops.length, 1)
})

test('accepted write does not hide an external overlap with the other page', () => {
  const base = snapshot()
  let editor = changeEditor(createEditor(base, fields), 'subagent_cleanup.retention_hours', '48')
  editor = changeEditor(editor, 'max_parallel', '4')
  const mutation = prepareMutation(editor, base, fields, 'general')
  const accepted = snapshot(3)
  accepted.value.subagent_cleanup.retention_hours = 48
  accepted.value.max_parallel = 2
  const next = acceptMutation(editor, accepted, fields, mutation.submitted)
  assert.equal(next.conflict, true)
  assert.equal(next.draft.max_parallel, '4')
  assert.deepEqual(next.dirty, { max_parallel: true })
})
