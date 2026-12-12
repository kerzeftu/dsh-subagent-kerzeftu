/** Pure editor transitions. No writes, browser globals or model execution. */
export const readPath = (object, path) => path.split('.').reduce((value, key) => value == null ? undefined : value[key], object)
const same = (a, b) => a === b || (a !== undefined && b !== undefined && String(a) === String(b))
const valuesOf = (snapshot, fields) => Object.fromEntries(fields.map(({ path }) => [path, readPath(snapshot?.value, path)]))

export function createEditor(snapshot, fields) {
  const base = valuesOf(snapshot, fields)
  return { revision: snapshot?.revision, base, draft: { ...base }, dirty: {}, conflict: false }
}
export function changeEditor(editor, path, value) {
  const dirty = { ...editor.dirty }
  if (same(value, editor.base[path])) delete dirty[path]
  else dirty[path] = true
  return { ...editor, draft: { ...editor.draft, [path]: value }, dirty }
}
export function rebaseEditor(editor, snapshot, fields, dirty = editor.dirty) {
  const base = valuesOf(snapshot, fields)
  const remaining = Object.fromEntries(Object.keys(dirty).filter((path) => !same(editor.draft[path], base[path])).map((path) => [path, true]))
  return { revision: snapshot.revision, base, dirty: remaining, conflict: false,
    draft: { ...base, ...Object.fromEntries(Object.keys(remaining).map((path) => [path, editor.draft[path]])) } }
}
export function syncEditor(editor, snapshot, fields) {
  if (snapshot.status !== 'ready' || editor.revision === snapshot.revision) return editor
  return Object.keys(editor.dirty).length ? { ...editor, conflict: true } : createEditor(snapshot, fields)
}
export function conflictingFields(editor, snapshot, fields) {
  return fields.filter((field) => editor.dirty[field.path] && !same(editor.base[field.path], readPath(snapshot.value, field.path)))
}
export function fieldError(field, value, draft) {
  if (field.kind === 'number') {
    const number = Number(value)
    if (value === '' || value === undefined || (typeof value === 'string' && value.trim() === '') || !Number.isFinite(number) || number < field.min || number > field.max || (field.step >= 1 && !Number.isInteger(number))) {
      return `${field.label}：请输入 ${field.min}–${field.max} 范围内的${field.step >= 1 ? '整数' : '数值'}`
    }
  }
  if (field.validationError) return field.validationError
  if (field.kind === 'select' && !field.options.some(([key, , unavailable]) => key === value && !unavailable)) return `${field.label}：请选择受支持的配置值`
  if (field.kind === 'text' && value !== '' && !/^[A-Za-z0-9][A-Za-z0-9._:/+-]{0,99}$/.test(value ?? '')) return `${field.label}：只允许字母数字及 . _ : / + -（最多 100 字符）`
  if (field.path.startsWith('child_model.')) {
    if (!draft['child_model.provider'] && !draft['child_model.model'] && (draft['child_model.reasoning_effort'] ?? 'inherit') !== 'inherit') return '指定思考强度时必须选择提供方和模型'
    if (Boolean(draft['child_model.provider']) !== Boolean(draft['child_model.model'])) return '提供方与模型必须成对填写；同时清空表示继承'
  }
  return ''
}
/** Resolve selectors from the Host catalog, never from a hard-coded model table. */
export function modelFields(fields, catalog, draft) {
  const provider = draft['child_model.provider'] ?? ''
  const model = draft['child_model.model'] ?? ''
  const group = catalog.groups?.find((item) => item.id === provider)
  const selected = group?.models.find((item) => item.id === model)
  const options = {
    'child_model.provider': [['', '继承提供方与模型'], ...(catalog.groups ?? []).map((item) => [item.id, `${item.name} (${item.id})`])],
    'child_model.model': [['', provider ? '请选择模型' : '继承模型'], ...(group?.models ?? []).map((item) => [item.id, `${item.name} (${item.id})`])],
    'child_model.reasoning_effort': [['inherit', '继承（不指定）'], ...(selected?.reasoning?.efforts ?? []).filter((item) => item.id !== 'inherit').map((item) => [item.id, `${item.name} (${item.id})`])],
  }
  return fields.map((field) => {
    if (!(field.path in options)) return field
    const value = draft[field.path] ?? (field.path.endsWith('reasoning_effort') ? 'inherit' : '')
    const choices = options[field.path]
    const supported = choices.some(([key]) => key === value)
    let validationError = ''
    if (provider && catalog.status !== 'ready') validationError = '模型目录尚不可用，请加载成功后保存模型设置'
    else if (provider && !group) validationError = '所选提供方不在当前可用目录中，历史值已保留'
    else if (provider && !selected) validationError = '请选择该提供方目录中的模型，历史值不会自动替换'
    else if (!supported) validationError = '当前模型不支持此思考档位；历史值已保留，请重新选择'
    return { ...field, kind: 'select', options: supported ? choices : [...choices, [value, `${value}（历史值 / 当前不可用）`, true]], validationError,
      disabled: field.path === 'child_model.provider' ? catalog.status !== 'ready' : catalog.status !== 'ready' || !group || (field.path.endsWith('reasoning_effort') && !selected) }
  })
}

/** RemoteResult decoding + generation fence shared by both page mounts. */
export function createModelDirectory(remote) {
  let state = { status: 'loading', groups: [], failures: [], error: '' }
  let generation = 0
  const listeners = new Set()
  const publish = (next) => { state = next; for (const listener of listeners) listener() }
  return {
    getSnapshot: () => state,
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener) },
    invalidate: () => { generation++; publish({ ...state, status: 'error', error: '模型目录已失效，请刷新' }) },
    async refresh() {
      const request = ++generation
      publish({ ...state, status: 'loading', error: '' })
      try {
        const response = await remote.modelCatalog()
        if (!response.ok) throw new Error(`${response.error.code}: ${response.error.message}`)
        if (request === generation) publish({ status: 'ready', groups: response.value.groups, failures: response.value.failures, error: '' })
      } catch (error) {
        if (request === generation) publish({ ...state, status: 'error', error: error instanceof Error ? error.message : String(error) })
      }
    },
  }
}

/** Only this page's dirty fields may be submitted. Reset is an explicit scope. */
export function prepareMutation(editor, snapshot, fields, page, reset = false) {
  if (snapshot.status !== 'ready' || snapshot.writable === false) return { blocked: 'unavailable' }
  if (editor.conflict || snapshot.revision !== editor.revision) return { blocked: 'conflict' }
  const scope = fields.filter((field) => field.page === page)
  const submitted = reset ? scope : scope.filter((field) => editor.dirty[field.path])
  const routeField = (field) => field.path.startsWith('child_model.')
  const validate = submitted.some(routeField) ? scope.filter((field) => editor.dirty[field.path] || routeField(field)) : submitted
  const errors = reset ? {} : Object.fromEntries(validate.map((field) => [field.path, fieldError(field, editor.draft[field.path], editor.draft)]).filter(([, error]) => error))
  const ops = submitted.map((field) => reset ? { op: 'unset', path: field.path.split('.') }
    : { op: 'set', path: field.path.split('.'), value: field.kind === 'number' ? Number(editor.draft[field.path]) : editor.draft[field.path] })
  return { errors, ops, submitted, revision: editor.revision }
}
/** Called only on accepted writes; failures must leave the editor untouched. */
export function acceptMutation(editor, snapshot, fields, submitted) {
  const dirty = { ...editor.dirty }
  for (const field of submitted) delete dirty[field.path]
  // An external change to an unsaved field must not be silently rebased.
  if (conflictingFields({ ...editor, dirty }, snapshot, fields).length) return { ...editor, dirty, conflict: true }
  return rebaseEditor(editor, snapshot, fields, dirty)
}
