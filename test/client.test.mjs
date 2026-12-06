/**
 * Smoke test for the browser-side settings UI: both mounts (the first-class
 * settings section and the plugin manager row page), the slot keys they
 * register under, and the rendered field groups.
 *
 * The real page runs under React in the web shell; here a tiny createElement
 * stand-in keeps the test free of a DOM and of React itself.
 *
 *   node --test test/*.test.mjs
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInThisContext } from 'node:vm'

/** Minimal React surface used by the page: hooks + createElement. */
const React = {
  createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
  useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
  useRef: (value) => ({ current: value }),
  useEffect: () => {},
  useMemo: (factory) => factory(),
}

/** Every module registered through the loader shim. */
const loaded = []
globalThis.window = {
  __ModuleLoader__: {
    load: (module) => loaded.push(module),
  },
}

// Exercise the exact classic script exported to the browser, not only ESM source.
runInThisContext(await readFile(new URL('../dist/client.js', import.meta.url), 'utf8'))

/** Render a plain tree to text, enough to assert on labels. */
function textOf(node) {
  if (node === null || node === undefined || node === false) return ''
  if (typeof node === 'string') return node
  if (typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (typeof node.type === 'function') return textOf(node.type(node.props))
  return [node.props?.children ?? '', ...(node.children ?? [])].map(textOf).join('')
}

/** Values and a write queue, shaped like the shared settings form. */
function fakeForm(value) {
  const snapshot = { status: 'ready', revision: 1, writable: true, value }
  const writes = []
  return {
    writes,
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    mutate: async (ops) => {
      writes.push(ops)
      return true
    },
  }
}

/** Activate the page and capture both registrations. */
function mount(form, overrides = {}) {
  const module = loaded[0]
  const plugin = module.factory((name) => {
    if (name === 'react') return React
    throw new Error(`unexpected require: ${name}`)
  })
  const captured = []
  const namespaces = []
  const context = {
    effect: (callback) => callback(),
    get: (name) => context[name],
    remote: { session: { modelCatalog: async () => ({ ok: true, value: { groups: [], failures: [] } }) } },
    locale: {
      register: () => () => {}, bind: () => (key) => key,
      getSnapshot: () => ({ revision: 1 }), subscribe: () => () => {},
    },
    slots: {
      inject: (_slot, callback) => callback(),
      register: (options, Component) => captured.push({ options, Component }),
    },
    configForms: {
      get: (namespace) => {
        namespaces.push(namespace)
        return form
      },
      whileServed: (served, register) => {
        namespaces.push(...served)
        return register()
      },
    },
    ...overrides,
  }
  // Cordis gates every service read on `inject`: an undeclared root throws
  // (`cannot get property "remote" without inject`) and so does an undeclared
  // nested path (`cannot get property "remote.session" without inject`). The
  // mock must reproduce both, or these activation failures pass unnoticed.
  const strict = new Proxy(context, {
    get(target, property) {
      if (typeof property === 'symbol' || property === 'effect' || property === 'get') return target[property]
      if (!plugin.inject.includes(property)) throw new Error(`cannot get property "${String(property)}" without inject`)
      const value = target[property]
      if (property !== 'remote' || value === null || typeof value !== 'object') return value
      return new Proxy(value, {
        get(inner, key) {
          if (typeof key === 'symbol') return inner[key]
          const path = `remote.${String(key)}`
          if (!plugin.inject.includes(path)) throw new Error(`cannot get property "${path}" without inject`)
          return inner[key]
        },
      })
    },
  })
  plugin.apply(strict)
  return { captured, namespaces, plugin }
}

test('the client half registers a settings section and a row page', () => {
  assert.equal(loaded.length, 1)
  assert.equal(loaded[0].id, 'dsh-subagent-kerze')

  const { captured, namespaces, plugin } = mount(fakeForm({ max_parallel: 8 }))
  // Both gates must be declared: `remote` for `ctx.remote`, `remote.session`
  // for reading the mounted session behind it.
  assert.ok(plugin.inject.includes('remote'))
  assert.ok(plugin.inject.includes('remote.session'))
  assert.deepEqual(namespaces, ['subagent-orchestration'])

  const row = captured.find((entry) => entry.options.name === 'plugins.row.config')
  assert.deepEqual(row.options, { name: 'plugins.row.config', key: 'dsh-subagent-kerze#subagent-orchestration' })

  const section = captured.find((entry) => entry.options.name === 'settings.section')
  assert.equal(section.options.id, 'subagent-orchestration')
  assert.equal(section.options.order, 12)
  assert.equal(section.options.label(), 'subagent 设置')
})

test('the summary view renders the headline numbers', () => {
  const { captured } = mount(fakeForm({}))
  const row = captured.find((entry) => entry.options.name === 'plugins.row.config')
  const form = {
    state: {
      status: 'ready',
      revision: 1,
      writable: true,
      value: {
        max_parallel: 8,
        cost: { budget: { max_dispatches: 6 } },
        auto_plan_threshold: { min_files: 5 },
        subagent_cleanup: { enabled: true, retention_hours: 24 },
      },
    },
    mutate: async () => true,
  }

  const text = textOf(row.Component({ view: 'summary', form }))
  assert.match(text, /subagent 设置/)
  assert.match(text, /并发 8/)
  assert.match(text, /预算 6/)
  assert.match(text, /清理已停用/)
})

test('the page view renders the editable field groups', () => {
  const { captured } = mount(fakeForm({}))
  const row = captured.find((entry) => entry.options.name === 'plugins.row.config')
  const form = {
    state: {
      status: 'ready',
      revision: 1,
      writable: true,
      value: {
        max_parallel: 8,
        task_retry: 2,
        confirm_mode: 'prd_only',
        cost: { budget: { max_dispatches: 6, warn_ratio: 0.8 } },
        auto_plan_threshold: { min_files: 5, min_modules: 3 },
        brief: { max_chars: 1200 },
        dispatch: { max_input_chars: 8000 },
        structure: { enabled: true, max_lines: 150 },
        subagent_guide: { enabled: true, max_lines: 120 },
        subagent_cleanup: { enabled: true, retention_hours: 24, max_sessions: 200 },
        report: true,
        coverage: { required: true },
        review: { local_first: true },
      },
    },
    mutate: async () => true,
  }

  const text = textOf(row.Component({ view: 'page', form }))
  assert.doesNotMatch(text, /并发上限/)
  assert.doesNotMatch(text, /单 Run 派发上限/)
  assert.doesNotMatch(text, /触发文件数/)
  assert.match(text, /进入具体编排/)
  assert.match(text, /保留时长/)
  assert.match(text, /提供方 ID/)
  assert.match(text, /模型 ID/)
  assert.match(text, /默认思考强度/)
  assert.match(text, /宿主原生 subagent 工具/)
  assert.match(text, /保存/)
  assert.match(text, /恢复本页默认/)
})

test('the settings section renders from the shared form mirror', () => {
  const value = {
    max_parallel: 4,
    cost: { budget: { max_dispatches: 6 } },
    auto_plan_threshold: { min_files: 5 },
    subagent_cleanup: { enabled: true, retention_hours: 48 },
  }
  const { captured } = mount(fakeForm(value))
  const section = captured.find((entry) => entry.options.name === 'settings.section')
  const text = textOf(section.Component({ close: () => {} }))
  assert.match(text, /subagent 设置/)
  assert.match(text, /默认子模型/)
  assert.match(text, /具体编排/)
})

test('a failing slot registration never throws out of apply', () => {
  const errors = []
  const originalError = console.error
  console.error = (...args) => errors.push(args)
  try {
    const { captured } = mount(fakeForm({}), {
      slots: {
        inject: (_slot, callback) => callback(),
        register: () => {
          throw new Error('slot register exploded')
        },
      },
    })
    assert.deepEqual(captured, [])
    assert.equal(errors.length, 2)
    assert.match(String(errors[0][1]?.message), /slot register exploded/)
  } finally {
    console.error = originalError
  }
})

test('a missing configForms namespace still activates and is reported', () => {
  const errors = []
  const originalError = console.error
  console.error = (...args) => errors.push(args)
  try {
    const { captured } = mount(fakeForm({}), {
      configForms: {
        get: () => {
          throw new Error('configForms unavailable')
        },
      },
    })
    assert.deepEqual(captured, [])
    assert.equal(errors.length, 1)
    assert.match(String(errors[0][1]?.message), /configForms unavailable/)
  } finally {
    console.error = originalError
  }
})

test('a missing locale service falls back to identity lookups', () => {
  const { captured } = mount(fakeForm({ max_parallel: 8 }), { locale: undefined })
  const section = captured.find((entry) => entry.options.name === 'settings.section')
  assert.equal(section.options.label(), 'subagent 设置')
})
