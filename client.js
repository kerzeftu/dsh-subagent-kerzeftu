/**
 * Settings UI for dsh-subagent-kerze.
 *
 * Two mounts over one form:
 *
 * - a first-class settings section (`settings.section`, id `subagent-orchestration`)
 *   so the page stands beside General / Models / Plugins in the settings nav;
 * - the plugin manager's per-row page (`plugins.row.config`, key
 *   `<package>#<row id>`) for users who open the bundle row instead.
 *
 * The host half owns the `Config` schema; this page projects the fields the
 * schema marks volatile and writes them back through the shared settings mirror
 * (`ctx.configForms.get(ns)`), which serializes writes and carries the latest
 * revision. No bespoke RPC, no extra host service.
 *
 * Field labels follow the Chinese prose of the rules, because that is the
 * vocabulary the same user meets in the PRD and the report.
 */

import { readPath, createEditor, changeEditor, rebaseEditor, syncEditor, conflictingFields, prepareMutation, acceptMutation, modelFields, createModelDirectory } from './settings-editor.js'

window.__ModuleLoader__.load({
  id: 'dsh-subagent-kerze',
  factory(require) {
    const React = require('react')
    let translate = (text) => text
    const localize = (child) => typeof child === 'string' ? translate(child) : Array.isArray(child) ? child.map(localize) : child
    const h = (type, props, ...children) => React.createElement(type, props?.['aria-label'] ? { ...props, 'aria-label': translate(props['aria-label']) } : props, ...children.map(localize))
    const { useEffect, useRef, useState } = React
    let locale
    let modelDirectory

    /** Settings namespace: the host entry id `subagent-orchestration`. */
    const NS = 'subagent-orchestration'

    /** Row id from cordis.patch.yml; must match the host row. */
    const ROW_KEY = `dsh-subagent-kerze#${NS}`

    /** Every editable field: path, label, unit and allowed input. */
    const FIELDS = [
      { group: '派发', path: 'max_parallel', label: '并发上限', hint: '同一 step 最多同时派出几个子 agent（1–8）', kind: 'number', min: 1, max: 8, step: 1 },
      { group: '派发', path: 'task_retry', label: '重试次数', hint: '显式获准后的重派上限（0–5）；blocked 不自动重试', kind: 'number', min: 0, max: 5, step: 1 },
      { group: '派发', path: 'confirm_mode', label: '确认模式', hint: '拆分后是否再确认一次', kind: 'select', options: [['prd_only', '只确认 PRD'], ['prd_and_split', 'PRD 与拆分都确认']] },
      { group: '子模型', path: 'child_model.provider', label: '提供方 ID', hint: '自动读取宿主目录，选择后联动模型；继承不改变全局模型偏好', kind: 'select', options: [] },
      { group: '子模型', path: 'child_model.model', label: '模型 ID', hint: '仅列出所选提供方的模型；宿主子代理授权仍须另外满足', kind: 'select', options: [] },
      { group: '子模型', path: 'child_model.reasoning_effort', label: '默认思考强度', hint: '自动读取所选模型支持的档位（含支持时的 max），不推测或补造能力', kind: 'select', options: [] },
      { group: '预算', path: 'cost.budget.max_dispatches', label: '单 Run 派发上限', hint: '含重试的次数预算，不是硬金额上限；达到上限停派并请人工加预算', kind: 'number', min: 1, max: 200, step: 1 },
      { group: '预算', path: 'cost.budget.warn_ratio', label: '预警比例', hint: '达到该比例时在对话里报账（0.1–1）', kind: 'number', min: 0.1, max: 1, step: 0.05 },
      { group: '触发', path: 'auto_plan_threshold.min_files', label: '触发文件数', hint: '改动达到几个文件时主动进入 PLAN（默认 12，只为并行加速）', kind: 'number', min: 1, max: 50, step: 1 },
      { group: '触发', path: 'auto_plan_threshold.min_modules', label: '触发模块数', hint: '涉及几个模块时主动进入 PLAN（默认 4）', kind: 'number', min: 1, max: 20, step: 1 },
      { group: '简报', path: 'brief.max_chars', label: 'Brief 上限', hint: '全局简报的字符预算（200–4000，默认 600）', kind: 'number', min: 200, max: 4000, step: 100 },
      { group: '简报', path: 'dispatch.max_input_chars', label: '输入切片上限', hint: '单个任务注入的输入字符数上限（1000–32000）', kind: 'number', min: 1000, max: 32000, step: 500 },
      { group: '文档', path: 'structure.max_lines', label: 'structure.md 行数', hint: '结构图上限（20–500）', kind: 'number', min: 20, max: 500, step: 10 },
      { group: '文档', path: 'subagent_guide.max_lines', label: 'subagent.md 行数', hint: '子 agent 操作手册上限（20–300）', kind: 'number', min: 20, max: 300, step: 10 },
      { group: '清理', path: 'subagent_cleanup.retention_hours', label: '保留时长（小时）', hint: '保留兼容配置（1–168）；当前不执行清理', kind: 'number', min: 1, max: 168, step: 1 },
      { group: '清理', path: 'subagent_cleanup.max_sessions', label: '最多保留会话', hint: '保留兼容配置（10–5000）；当前不执行清理', kind: 'number', min: 10, max: 5000, step: 10 },
    ]

    /** Boolean switches, rendered as checkboxes. */
    const TOGGLES = ([
      { group: '开关', path: 'report', label: '生成 report.md', hint: '小 Run 可只留对话结论与 state 记录' },
      { group: '开关', path: 'coverage.required', label: '强制锚点覆盖', hint: 'SPLIT 出口必须提交锚点矩阵，空锚点不得派发' },
      { group: '开关', path: 'structure.enabled', label: '维护 structure.md', hint: '设计定稿时写结构图，review 先读它' },
      { group: '开关', path: 'subagent_guide.enabled', label: '维护 subagent.md', hint: '首次派发前生成子 agent 操作手册，MERGE 时复核' },
      { group: '开关', path: 'review.local_first', label: 'review 先局部', hint: '满足三条判据时先局部审，否则整体兜底' },
      { group: '开关', path: 'subagent_cleanup.enabled', label: '自动清理子会话（旧设置）', hint: '当前停用；即使已勾选，也不会删除任何会话' },
    ]).map((field) => ({ ...field, kind: 'boolean' }))

    /** One registry drives ownership, rendering, validation and mutation scopes. */
    const ALL_FIELDS = [...FIELDS, ...TOGGLES].map((field) => ({
      ...field,
      page: field.path.startsWith('child_model.') || field.path.startsWith('subagent_cleanup.') ? 'general' : 'orchestration',
      section: ['触发', '派发'].includes(field.group) ? '触发与派发'
        : ['预算', '简报'].includes(field.group) ? '预算与输入'
          : ['子模型', '清理'].includes(field.group) ? field.group : '文档与验收',
    }))
    const SECTIONS = ['触发与派发', '预算与输入', '文档与验收']
    const initialEditor = (snapshot) => createEditor(snapshot, ALL_FIELDS)
    const rebase = (editor, snapshot) => rebaseEditor(editor, snapshot, ALL_FIELDS)
    const border = '1px solid var(--dsw-alias-border-l1)'
    const buttonStyle = { padding: '6px 12px', borderRadius: 8, border, background: 'var(--dsw-alias-bg-layer-1)', color: 'var(--dsw-alias-label-primary)', cursor: 'pointer', maxWidth: '100%' }

    /** Render a nested object value for the summary line. */
    function summaryText(value) {
      if (value === undefined) return '—'
      const parts = [
        `并发 ${String(readPath(value, 'max_parallel') ?? '—')}`,
        `预算 ${String(readPath(value, 'cost.budget.max_dispatches') ?? '—')}`,
        `触发 ${String(readPath(value, 'auto_plan_threshold.min_files') ?? '—')} 文件`,
        '清理已停用',
      ]
      return parts.join(' · ')
    }

    /** One inline-styled text input / select / checkbox row. */
    function FieldRow(props) {
      const { field, draft, disabled, onChange, error } = props
      const controlStyle = { width: '100%', maxWidth: 280, minWidth: 0, padding: '6px 8px', boxSizing: 'border-box', borderRadius: 6, border, background: 'var(--dsw-alias-bg-layer-1)', color: 'var(--dsw-alias-label-primary)' }
      const id = `subagent-orchestration-${field.path.replace(/\\./g, '-')}`
      const value = draft[field.path]
      const accessibility = { 'aria-invalid': Boolean(error), 'aria-describedby': `${id}-hint${error ? ` ${id}-error` : ''}` }
      let control
      if (field.kind === 'select') {
        control = h(
          'select',
          {
            id,
            ...accessibility,
            disabled: disabled || field.disabled,
            value: value ?? '',
            onChange: (event) => onChange(field.path, event.target.value),
            style: controlStyle,
          },
          field.options.map(([optionValue, optionLabel, unavailable]) => h('option', { key: optionValue, value: optionValue, disabled: Boolean(unavailable) }, optionLabel)),
        )
      } else if (field.kind === 'boolean') {
        control = h('input', {
          id,
          ...accessibility,
          type: 'checkbox',
          disabled,
          checked: value === true,
          onChange: (event) => onChange(field.path, event.target.checked),
          style: { width: 16, height: 16, accentColor: 'var(--dsw-alias-brand-primary)' },
        })
      } else {
        control = h('input', {
          id,
          ...accessibility,
          type: field.kind === 'text' ? 'text' : 'number',
          disabled,
          value: value ?? '',
          min: field.min,
          max: field.max,
          step: field.step,
          onChange: (event) => onChange(field.path, event.target.value),
          style: controlStyle,
        })
      }
      return h(
        'div',
        { key: field.path, style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '10px 0', minWidth: 0 } },
        h('label', { htmlFor: id, style: { fontSize: 13, opacity: 0.9 } }, field.label),
        control,
        h('span', { id: `${id}-hint`, style: { width: '100%', fontSize: 12, color: 'var(--dsw-alias-label-secondary)' } }, field.hint ?? ''),
        error ? h('span', { id: `${id}-error`, role: 'alert', style: { width: '100%', color: 'var(--dsw-alias-state-error-primary)' } }, error) : null,
      )
    }

    /** One mounted shell keeps both pages' drafts; no Host navigation hooks. */
    function SettingsShell({ form }) {
      const [, setLocaleRevision] = useState(() => locale.getSnapshot().revision)
      useEffect(() => locale.subscribe(() => setLocaleRevision(locale.getSnapshot().revision)), [])
      const [catalog, setCatalog] = useState(() => modelDirectory.getSnapshot())
      useEffect(() => {
        const dispose = modelDirectory.subscribe(() => setCatalog(modelDirectory.getSnapshot()))
        void modelDirectory.refresh()
        return dispose
      }, [])
      const [snapshot, setSnapshot] = useState(() => form.getSnapshot())
      const [editor, setEditor] = useState(() => initialEditor(snapshot))
      const [page, setPage] = useState('general')
      const [section, setSection] = useState(SECTIONS[0])
      const [note, setNote] = useState('')
      const [busy, setBusy] = useState(false)
      const [resetConfirm, setResetConfirm] = useState(false)
      const [reviewRevision, setReviewRevision] = useState(null)
      const [errors, setErrors] = useState({})
      // Synchronous fence also prevents two clicks before React re-renders.
      const inFlight = useRef(false)
      const currentEditor = useRef(editor)
      currentEditor.current = editor
      useEffect(() => {
        const update = () => setSnapshot(form.getSnapshot())
        const dispose = form.subscribe(update)
        update()
        return dispose
      }, [form])
      useEffect(() => {
        if (snapshot.status !== 'ready' || inFlight.current) return
        setEditor((previous) => syncEditor(previous, snapshot, ALL_FIELDS))
      }, [snapshot])

      const resolvedFields = modelFields(ALL_FIELDS, catalog, editor.draft)
      const fields = resolvedFields.filter((field) => field.page === page)
      const changed = fields.filter((field) => editor.dirty[field.path])
      const unavailable = snapshot.status !== 'ready' || snapshot.writable === false
      const conflict = editor.conflict || (snapshot.status === 'ready' && editor.revision !== snapshot.revision && Object.keys(editor.dirty).length > 0)
      const disabled = unavailable || busy || conflict
      const navigate = (next) => { setPage(next); setResetConfirm(false); setNote(''); setErrors({}) }
      const onChange = (path, value) => {
        if (inFlight.current || unavailable) return
        setEditor((previous) => {
          let next = changeEditor(previous, path, value)
          if (path === 'child_model.provider' && previous.draft[path] !== value) {
            next = changeEditor(changeEditor(next, 'child_model.model', ''), 'child_model.reasoning_effort', 'inherit')
          }
          return next
        })
        setErrors({}); setNote(''); setResetConfirm(false); setReviewRevision(null)
      }
      const write = async (reset = false) => {
        const latest = form.getSnapshot()
        const local = currentEditor.current
        if (inFlight.current || latest.status !== 'ready' || latest.writable === false) return
        const mutation = prepareMutation(local, latest, modelFields(ALL_FIELDS, modelDirectory.getSnapshot(), local.draft), page, reset)
        if (mutation.blocked) { setEditor((previous) => ({ ...previous, conflict: true })); return }
        const { submitted, ops, errors: invalid } = mutation
        if (!submitted.length) { setNote('本页没有改动'); return }
        setErrors(invalid)
        if (Object.keys(invalid).length) { setNote('未保存：请检查标出的字段'); return }
        inFlight.current = true; setBusy(true); setNote('')
        try {
          const ok = await form.mutate(ops, local.revision)
          if (!ok) { setNote('未保存：宿主拒绝了修改，草稿已保留'); return }
          const accepted = form.getSnapshot()
          if (accepted.status !== 'ready') { setNote('修改已提交，但配置尚不可读取；草稿保留，待同步后复核'); return }
          setEditor((previous) => acceptMutation(previous, accepted, ALL_FIELDS, submitted))
          setSnapshot(accepted); setResetConfirm(false); setErrors({}); setReviewRevision(null)
          setNote(reset ? '已撤销本页覆盖，以当前继承配置为准' : '已保存本页期望配置；另一页未保存修改仍保留')
        } catch (error) {
          setNote(`未保存：${error instanceof Error ? error.message : String(error)}；草稿已保留`)
        } finally {
          inFlight.current = false; setBusy(false)
          // A rejection can refresh the mirror too; always check its revision.
          setSnapshot(form.getSnapshot())
        }
      }
      const button = (text, onClick, blocked = false, extra = {}) => h('button', { type: 'button', onClick, disabled: blocked, style: buttonStyle, ...extra }, text)
      const dirtyCount = (target) => ALL_FIELDS.filter((field) => field.page === target && editor.dirty[field.path]).length
      const overlaps = conflictingFields(editor, snapshot, ALL_FIELDS)
      const renderFields = (group) => h('section', { key: group, 'aria-label': group, style: { marginTop: 16, borderTop: border, paddingTop: 8 } },
        h('h4', { style: { margin: '0 0 8px' } }, group === '子模型' ? '默认子模型' : group === '清理' ? '会话清理' : group),
        ...fields.filter((field) => field.section === group).map((field) => h(FieldRow, { key: field.path, field, draft: editor.draft, disabled: unavailable || busy, onChange, error: errors[field.path] || field.validationError })))

      return h('div', { style: { fontSize: 13, lineHeight: 1.6, padding: '4px 0 16px', minWidth: 0, overflowWrap: 'anywhere', color: 'var(--dsw-alias-label-primary)' } },
        h('h3', { style: { margin: '0 0 6px', fontSize: 16 } }, page === 'general' ? 'subagent 设置' : 'subagent 设置 / 具体编排'),
        h('p', { style: { color: 'var(--dsw-alias-label-secondary)' } }, '当前 profile · 只保存本页修改。关闭设置或刷新页面会丢弃未保存草稿。'),
        snapshot.status === 'loading' ? h('p', { role: 'status' }, '正在读取配置…') : null,
        unavailable ? h('p', { role: 'status' }, '配置暂不可写（读取中、只读或不可用）；不会提交修改。') : null,
        page === 'general' ? h('p', null, '期望配置可编辑；模型权限由宿主原生 subagent 工具对新会话授权决定，旧会话不追溯。当前页未检测实际子请求，保存不代表已授权或已生效。') : h('p', null, '文件/模块阈值之外，仍须至少三个独立、不重叠写入任务；串行链直接做，仅要方案不派发。次数预算不是硬金额上限；运行中 Run 的固定参数不追溯更改。'),
        conflict ? h('section', { role: 'alert', style: { border, padding: 12 } },
          h('strong', null, '配置已在其他窗口改变，本地草稿保留；保存已暂停。'),
          h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8 } },
            button('载入最新并放弃全部本地修改', () => { setEditor(initialEditor(form.getSnapshot())); setErrors({}); setReviewRevision(null); setNote('已载入最新配置'); setResetConfirm(false) }, unavailable || busy),
            button('基于最新值重新检查修改', () => setReviewRevision(snapshot.revision), unavailable || busy)),
          reviewRevision !== null ? h('div', null,
            h('p', null, overlaps.length ? '以下字段也被外部修改，确认后将保留你的本地值：' : '没有同字段冲突；确认后保留本地草稿并重新校验。'),
            ...overlaps.map((field) => h('p', { key: field.path }, `${field.label}：原值 ${String(editor.base[field.path])} → 最新 ${String(readPath(snapshot.value, field.path))}；本地 ${String(editor.draft[field.path])}`)),
            button('确认基于最新值保留本地修改', () => {
              const latest = form.getSnapshot()
              if (latest.status !== 'ready' || latest.revision !== reviewRevision) { setReviewRevision(null); setNote('配置再次变化，请重新检查'); return }
              setEditor((previous) => rebase(previous, latest)); setReviewRevision(null); setErrors({}); setNote('已重新比对，尚未保存')
            }, unavailable || busy || reviewRevision !== snapshot.revision)) : null) : null,
        page === 'general' ? h('div', null,
          renderFields('子模型'),
          button(catalog.status === 'loading' ? '正在加载模型目录…' : '刷新提供方与模型目录', () => void modelDirectory.refresh(), catalog.status === 'loading' || busy),
          catalog.status === 'error' ? h('p', { role: 'alert' }, `模型目录加载失败：${catalog.error}；历史配置保留，请刷新重试。`) : null,
          catalog.status === 'ready' && !catalog.groups.length ? h('p', { role: 'status' }, '宿主尚无可用提供方；请先在宿主配置模型提供方。') : null,
          ...((catalog.failures ?? []).map((failure, index) => h('p', { key: index, role: 'status' }, `部分提供方加载失败：${failure.name} (${failure.id}) · ${failure.message}`))),
          h('p', null, '提供方、模型与思考档位读取宿主模型目录；选择提供方后联动模型列表，并清空原模型、恢复继承思考档。只有模型声明支持 max 时才显示 max；无思考能力仅可继承。'),
          h('p', null, '不指定思考档时省略 reasoning_effort。显式选路时新版 DSH 使用目标模型默认档；路由全空则沿用宿主默认。目录可用不等于已授权，实际路由以子会话回执为准。'),
          renderFields('清理'),
          h('p', null, '当前宿主没有经过验证的安全删除接口。本插件不自动删除任何会话。'),
          h('section', { style: { marginTop: 16, border, padding: 12, borderRadius: 8 } },
            h('h4', { style: { margin: 0 } }, '具体编排'), h('p', null, summaryText(snapshot.value)),
            button(`进入具体编排 →${dirtyCount('orchestration') ? `（${dirtyCount('orchestration')} 项未保存）` : ''}`, () => navigate('orchestration'), busy)))
          : h('div', null,
            button(`← 返回 subagent 设置${dirtyCount('general') ? `（${dirtyCount('general')} 项未保存）` : ''}`, () => navigate('general'), busy),
            h('nav', { 'aria-label': '具体编排分组', style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 16 } },
              ...SECTIONS.map((name) => button(`${name}${fields.filter((field) => field.section === name && editor.dirty[field.path]).length ? `（${fields.filter((field) => field.section === name && editor.dirty[field.path]).length}）` : ''}`, () => setSection(name), busy, { key: name, 'aria-pressed': section === name }))),
            renderFields(section)),
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 20 } },
          button(busy ? '提交中…' : `${page === 'general' ? '保存常规设置' : '保存本页修改'}（${changed.length} 项）`, () => write(), disabled || changed.length === 0),
          button('恢复本页默认', () => setResetConfirm(true), disabled)),
        resetConfirm ? h('section', { role: 'group', 'aria-label': '恢复本页确认', style: { border, padding: 12, marginTop: 10 } },
          h('p', null, '将撤销以下本页覆盖并丢弃本页草稿；其他页、隐藏键和宿主 allowlist 不变。继承的 bundle 值可能仍是 Flash，并非源码默认。'),
          h('p', null, fields.map((field) => field.label).join('、')),
          button('确认撤销本页覆盖', () => write(true), disabled), ' ', button('取消恢复', () => setResetConfirm(false), busy)) : null,
        h('p', { role: 'status', 'aria-live': 'polite' }, note),
        h('p', { style: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)' } }, '规则按下一次读取生效；模型权限仅对符合条件的新会话生效；实际模型和思考档仍须回执验证。'))
    }

    /** Both entry points use the exact same controller and shell. */
    function makePages(ctx) {
      const form = ctx.configForms.get(NS)
      return {
        SectionPage: () => h(SettingsShell, { form }),
        RowPage: (props) => props.view === 'summary'
          ? h('span', null, `subagent 设置 · ${summaryText(props.form?.state?.value)}`)
          : h(SettingsShell, { form }),
      }
    }

    /** The client locale service is optional: without it, keys read as-is. */
    const IDENTITY_LOCALE = {
      register: () => () => {},
      bind: () => (text) => text,
      getSnapshot: () => ({ active: 'en', locales: [], revision: 0 }),
      subscribe: () => () => {},
    }

    /**
     * Report activation failures in the page instead of only failing the boot.
     *
     * The shell renders an entry that threw while applying as `failed` and drops
     * the underlying error, so a logged-and-shown failure here is the only place
     * the real cause stays readable.
     */
    function reportFailures(failures) {
      for (const failure of failures) {
        try {
          console.error(`[dsh-subagent-kerze] ${failure.label} failed`, failure.error)
        } catch {}
      }
      try {
        if (typeof document === 'undefined' || !document.body) return
        const box = document.createElement('pre')
        box.setAttribute('data-dsh-subagent-error', '')
        box.style.cssText = 'position:fixed;z-index:2147483647;left:8px;bottom:8px;max-width:min(720px,80vw);max-height:40vh;overflow:auto;margin:0;padding:8px;border-radius:6px;background:#3a1113;color:#ffd7d7;font:12px/1.45 ui-monospace,monospace;white-space:pre-wrap'
        box.textContent = ['[dsh-subagent-kerze] 设置页激活失败，请把这段发回给开发者：']
          .concat(failures.map((failure) => `\n\n${failure.label}: ${failure.error?.stack ?? failure.error}`))
          .join('')
        document.body.appendChild(box)
      } catch {}
    }

    return {
      // Cordis gates every service read on `inject`: the root `remote` gates
      // `ctx.remote`, and the nested path gates `ctx.remote.session`. Declaring
      // only one of them throws `cannot get property "…" without inject`.
      inject: ['slots', 'configForms', 'locale', 'remote', 'remote.session'],
      apply(ctx) {
        // Each step is isolated: one failing registration must not take the whole
        // web boot down, and its cause must stay readable.
        const failures = []
        const guard = (label, run) => {
          try {
            return run()
          } catch (error) {
            failures.push({ label, error })
            return undefined
          }
        }

        const localeService = guard('locale service', () => ctx.locale) ?? IDENTITY_LOCALE
        locale = localeService
        // Resolve the session lazily: the model directory is read when the page
        // opens, not at activation, so a session that arrives late still works.
        // `ctx.get` is the un-gated accessor and works even if a path gate is
        // missing, so a throw from the gated read must not escape first.
        const readSession = () => {
          try {
            const direct = ctx.remote?.session
            if (direct !== undefined) return direct
          } catch {}
          return ctx.get('remote.session')
        }
        // A session that is not mounted yet is not fatal: the directory reports it
        // when the page opens, and the session is re-read on every refresh.
        try {
          readSession()
        } catch {}
        modelDirectory = createModelDirectory({
          modelCatalog: async (...args) => {
            let session
            try {
              session = readSession()
            } catch (error) {
              return { ok: false, error: { code: 'unavailable', message: String(error?.message ?? error) } }
            }
            if (session === undefined || typeof session.modelCatalog !== 'function') {
              return { ok: false, error: { code: 'unavailable', message: '宿主未提供模型目录' } }
            }
            return session.modelCatalog(...args)
          },
        })
        ctx.effect(() => () => modelDirectory.invalidate())

        // Existing Chinese rule vocabulary remains the fallback for untranslated prose.
        const dictionary = { 'subagent 设置': 'subagent settings', '具体编排': 'Orchestration', '默认子模型': 'Default child model', '会话清理': 'Session cleanup', '恢复本页默认': 'Reset this page', '确认撤销本页覆盖': 'Confirm reset', '取消恢复': 'Cancel reset', '提供方 ID': 'Provider ID', '模型 ID': 'Model ID', '默认思考强度': 'Reasoning effort' }
        const registerLocale = (code, entries) => guard(`locale ${code}`, () => {
          try {
            return localeService.register('dsh-subagent-settings', code, entries)
          } catch (error) {
            // A second activation over the same locale service keeps the first
            // dictionary; that is not a failure.
            if (/already has locale/.test(String(error?.message))) return () => {}
            throw error
          }
        })
        ctx.effect(() => registerLocale('en', dictionary) ?? (() => {}))
        ctx.effect(() => registerLocale('zh-CN', Object.fromEntries(Object.keys(dictionary).map((key) => [key, key]))) ?? (() => {}))
        translate = guard('locale bind', () => localeService.bind('dsh-subagent-settings')) ?? ((text) => text)

        const pages = guard('configForms namespace', () => makePages(ctx))
        if (pages !== undefined) {
          guard('slot plugins.row.config', () => ctx.slots.inject('plugins.row.config', () =>
            ctx.slots.register(
              {
                name: 'plugins.row.config',
                key: ROW_KEY,
              },
              pages.RowPage,
            ),
          ))
          guard('slot settings.section', () => ctx.slots.inject('settings.section', () =>
            ctx.slots.register(
              {
                name: 'settings.section',
                id: NS,
                order: 12,
                label: () => translate('subagent 设置'),
              },
              pages.SectionPage,
            ),
          ))
        }
        // Without pages there is nothing to mount; the guard already recorded why.

        if (failures.length > 0) reportFailures(failures)
      },
    }
  },
})
