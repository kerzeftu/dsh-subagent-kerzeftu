// Temporary diagnostic: activate the built client half inside a real Cordis
// context with stand-in services, and print the fiber error if activation fails.
import { readFile } from 'node:fs/promises'
import { runInThisContext } from 'node:vm'
import { pathToFileURL } from 'node:url'

const cordis = process.env.DSH_CORDIS
if (!cordis) throw new Error('Set DSH_CORDIS to the installed @deepseek-ai/cordis entry file before running this diagnostic')
const { Context } = await import(pathToFileURL(cordis).href)

const React = {
  createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
  useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
  useRef: (value) => ({ current: value }),
  useEffect: () => {},
  useMemo: (factory) => factory(),
}

const loaded = []
globalThis.window = { __ModuleLoader__: { load: (module) => loaded.push(module) } }
runInThisContext(await readFile(new URL('../dist/client.js', import.meta.url), 'utf8'))
const plugin = loaded[0].factory((name) => {
  if (name === 'react') return React
  throw new Error(`unexpected require: ${name}`)
})

const catalog = async () => ({ ok: true, value: { groups: [], failures: [] } })
const form = {
  getSnapshot: () => ({ status: 'ready', revision: 1, writable: true, value: {} }),
  subscribe: () => () => {},
  mutate: async () => true,
}
const services = {
  slots: { inject: (_slot, callback) => callback(), register: () => () => {} },
  configForms: { get: () => form, whileServed: (_served, register) => register() },
  locale: {
    register: () => () => {}, bind: () => (key) => key,
    getSnapshot: () => ({ revision: 1 }), subscribe: () => () => {},
  },
  remote: { session: { modelCatalog: catalog } },
  'remote.session': { modelCatalog: catalog },
}
const ctx = new Context()
for (const [name, value] of Object.entries(services)) ctx.provide(name, value)

const fiber = ctx.plugin(plugin)
await new Promise((resolve) => setTimeout(resolve, 100))
const names = ['pending', 'loading', 'active', 'failed', 'disposed']
console.log('inject  :', JSON.stringify(plugin.inject))
console.log('state   :', names[fiber.state] ?? fiber.state)
if (fiber._error) {
  console.log('error   :', fiber._error.message)
  console.log(String(fiber._error.stack ?? '').split('\n').slice(0, 6).join('\n'))
}
