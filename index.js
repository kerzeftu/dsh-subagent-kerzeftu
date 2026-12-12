/**
 * dsh-subagent-kerze — prompt-rules sub-agent orchestration for DeepSeek Harness.
 *
 * This bundle adds NO model tools. It contributes:
 *
 * 1. One stable system-prompt section (`subagent-orchestration`) holding the
 *    resident skeleton: when to orchestrate, the state machine, the command
 *    words, the per-phase exit conditions and the hard prohibitions.
 * 2. Four model-invocable skills, one per phase (`plan` / `split` / `subagent` /
 *    `merge`), loaded on demand so a session that never orchestrates pays only
 *    for the skeleton.
 * 3. A settings page (client half) plus its `Config` schema, so the tunables are
 *    edited in 设置 → 插件 instead of a profile patch.
 * 4. Compatibility with saved cleanup preferences; no automatic deletion.
 * 5. An optional human-only host policy diagnostic (no task execution).
 *
 * The rules are the product. They live in `rules/*.md` and are read verbatim at
 * activation; the code below only reads them and registers them. Do not move
 * orchestration logic in here: the model, not this module, executes the protocol.
 *
 * @module dsh-subagent-kerze
 */

import { closeSync, openSync, readFileSync, readSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { zstdDecompressSync } from 'node:zlib'
import { isVolatile } from './vendor/cosmokit/index.js'
import z from './vendor/schemastery/index.mjs'
import { registerHostCheck } from './host-preflight.js'

/** Services this plugin cannot work without. */
export const inject = ['systemPrompt', 'skills']

/** Absolute package root, used to locate `rules/` and `config.default.yaml`. */
const BASE = dirname(fileURLToPath(import.meta.url))

/** Prompt section identity. Changing either invalidates prompt caches. */
const SECTION_NAME = 'subagent-orchestration'
const SECTION_ORDER = 60

/** Defaults; mirrored in `config.default.yaml`, which users read and edit. */
export const DEFAULT_CONFIG = {
  plugin: 'dsh-subagent-kerze',
  confirm_mode: 'prd_only',
  max_parallel: 4,
  task_retry: 0,
  report: true,
  output_root: '.harness/runs/<run_id>/',
  role_pool: ['researcher', 'implementer', 'reviewer', 'writer', 'tester'],
  allow_custom_roles: true,
  // Desired routing; it takes effect only when the current session's native
  // subagent tool exposes authorized provider/model/reasoning_effort fields.
  child_model: { provider: '', model: '', reasoning_effort: 'inherit' },
  role_model_map: {
    enabled: true,
    model: {},
    researcher: { reasoning: 'high' },
    implementer: { reasoning: 'medium', max_output_tokens: 4000 },
    tester: { reasoning: 'low', max_output_tokens: 2000 },
    reviewer: { reasoning: 'high' },
    writer: { reasoning: 'low', max_output_tokens: 2000 },
  },
  merge: { conflict_policy: 'serialize' },
  brief: { enabled: true, max_chars: 600, increment: true },
  dispatch: { one_shot: true, inject_slices: true, max_input_chars: 8000, declare_scope: true },
  result_block: { read_only: true },
  clarify: { enabled: true, max_questions: 3, skip_when_complete: true },
  structure: { enabled: true, path: 'structure.md', max_lines: 150 },
  subagent_guide: { enabled: true, path: 'subagent.md', max_lines: 120, auto_create: true, gitignore: true },
  review: { local_first: true },
  coverage: { required: true },
  cost: { budget: { max_dispatches: 4, warn_ratio: 0.8 } },
  auto_plan_threshold: { min_files: 12, min_modules: 4, multi_perspective_research: false },
  subagent_cleanup: { enabled: false, retention_hours: 24, max_sessions: 200 },
}

/**
 * Configuration schema. The whole object is volatile so every field is a live
 * field the settings form may edit (see @deepseek-ai/dsh-settings). Defaults
 * mirror `DEFAULT_CONFIG`: the loader resolves row config against this schema,
 * `normalizeConfig` then fills anything the schema does not declare.
 */
export const Config = z
  .object({
    plugin: z.string().default(DEFAULT_CONFIG.plugin),
    confirm_mode: z.string().default(DEFAULT_CONFIG.confirm_mode),
    max_parallel: z.number().min(1).max(8).default(DEFAULT_CONFIG.max_parallel),
    task_retry: z.number().min(0).max(5).default(DEFAULT_CONFIG.task_retry),
    report: z.boolean().default(DEFAULT_CONFIG.report),
    output_root: z.string().default(DEFAULT_CONFIG.output_root),
    role_pool: z.array(z.string()).default(DEFAULT_CONFIG.role_pool),
    allow_custom_roles: z.boolean().default(DEFAULT_CONFIG.allow_custom_roles),
    role_model_map: z.any(),
    child_model: z.object({
      provider: z.string().default(''),
      model: z.string().default(''),
      reasoning_effort: z.string().default('inherit'),
    }),
    merge: z.object({ conflict_policy: z.string().default('serialize') }),
    brief: z.object({
      enabled: z.boolean().default(true),
      max_chars: z.number().min(200).max(4000).default(DEFAULT_CONFIG.brief.max_chars),
      increment: z.boolean().default(true),
    }),
    dispatch: z.object({
      one_shot: z.boolean().default(true),
      inject_slices: z.boolean().default(true),
      max_input_chars: z.number().min(1000).max(32000).default(DEFAULT_CONFIG.dispatch.max_input_chars),
      declare_scope: z.boolean().default(true),
    }),
    result_block: z.object({ read_only: z.boolean().default(true) }),
    clarify: z.object({
      enabled: z.boolean().default(true),
      max_questions: z.number().min(1).max(3).default(DEFAULT_CONFIG.clarify.max_questions),
      skip_when_complete: z.boolean().default(true),
    }),
    structure: z.object({
      enabled: z.boolean().default(true),
      path: z.string().default('structure.md'),
      max_lines: z.number().min(20).max(500).default(DEFAULT_CONFIG.structure.max_lines),
    }),
    subagent_guide: z.object({
      enabled: z.boolean().default(true),
      path: z.string().default('subagent.md'),
      max_lines: z.number().min(20).max(300).default(DEFAULT_CONFIG.subagent_guide.max_lines),
      auto_create: z.boolean().default(true),
      gitignore: z.boolean().default(true),
    }),
    review: z.object({ local_first: z.boolean().default(true) }),
    coverage: z.object({ required: z.boolean().default(true) }),
    cost: z.object({
      budget: z.object({
        max_dispatches: z.number().min(1).max(200).default(DEFAULT_CONFIG.cost.budget.max_dispatches),
        warn_ratio: z.number().min(0.1).max(1).default(DEFAULT_CONFIG.cost.budget.warn_ratio),
      }),
    }),
    auto_plan_threshold: z.object({
      min_files: z.number().min(1).max(50).default(DEFAULT_CONFIG.auto_plan_threshold.min_files),
      min_modules: z.number().min(1).max(20).default(DEFAULT_CONFIG.auto_plan_threshold.min_modules),
      multi_perspective_research: z.boolean().default(false),
    }),
    subagent_cleanup: z.object({
      enabled: z.boolean().default(DEFAULT_CONFIG.subagent_cleanup.enabled),
      retention_hours: z.number().min(1).max(168).default(DEFAULT_CONFIG.subagent_cleanup.retention_hours),
      max_sessions: z.number().min(10).max(5000).default(DEFAULT_CONFIG.subagent_cleanup.max_sessions),
    }),
  })
  .volatile()

/**
 * One phase skill: disk file → registered skill name.
 * Names carry the `subagent-orchestration-` prefix so they cannot shadow skills
 * installed by other bundles (R-11.4).
 */
const SKILLS = [
  {
    name: 'subagent-orchestration-plan',
    file: 'rules/plan.rules.md',
    description: 'Sub-agent 编排 · PLAN 阶段：五要素澄清、PRD 八节模板、硬约束出处、锚点定义与确认出口。',
    whenToUse: '用户要求先出方案 / 写 MD / 规划，或生产类任务预估 ≥12 文件 / ≥4 模块且能拆出 ≥3 个互不依赖任务时。',
  },
  {
    name: 'subagent-orchestration-split',
    file: 'rules/split.rules.md',
    description: '主代理 SPLIT：把已确认目标拆成独立任务，核对写范围、Brief 与验收。',
    whenToUse: '已确认方案、准备拆分时。',
  },
  {
    name: 'subagent-orchestration-subagent',
    file: 'rules/subagent.template.md',
    description: '仅主代理 DISPATCH：按 Job 或 Activation 派发、核对回执与重试条件。收到子任务时不要加载。',
    whenToUse: '组装派发提示词、一次性派出全部就绪任务、任务重试时。',
  },
  {
    name: 'subagent-orchestration-merge',
    file: 'rules/merge.rules.md',
    description: '主代理 MERGE：核对写入基线、逐项验收、风险审查、报告与恢复。',
    whenToUse: '全部任务结束（或预算耗尽选择收尾），准备合并、回填与出报告时。',
  },
]

/**
 * Read one package-relative text file as UTF-8.
 * @param relative - path relative to the package root.
 * @returns the file content.
 */
function readText(relative) {
  return readFileSync(join(BASE, relative), 'utf8')
}

/** Cached skeleton text; re-read when the file changes (mtime gate). */
const coreCache = { mtimeMs: -1, text: '' }

/**
 * The resident skeleton, re-read from disk when `rules/orchestrator.core.md`
 * changes. Registering a function keeps rule edits live without a restart,
 * while the prompt prefix stays byte-identical when the file is untouched.
 * @returns the skeleton text, or the last good copy if the file is unreadable.
 */
function readCoreText() {
  const file = join(BASE, 'rules/orchestrator.core.md')
  try {
    const stat = statSync(file)
    if (stat.mtimeMs !== coreCache.mtimeMs) {
      coreCache.text = readFileSync(file, 'utf8').trimEnd()
      coreCache.mtimeMs = stat.mtimeMs
    }
  } catch {
    // Keep the last good skeleton: a broken edit must not blank the section.
  }
  return coreCache.text
}

/**
 * Deep-merge the row configuration over the defaults. Plain objects merge one
 * level at a time; arrays and scalars replace. Unknown keys are dropped so a
 * typo cannot smuggle an unread setting into the injected summary.
 * @param defaults - the default configuration.
 * @param override - the row configuration from `cordis.patch.yml`.
 * @returns the resolved configuration.
 */
function mergeConfig(defaults, override) {
  const out = {}
  for (const [key, value] of Object.entries(defaults)) {
    const next = override !== null && typeof override === 'object' ? override[key] : undefined
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      out[key] = mergeConfig(value, next)
    } else {
      out[key] = next === undefined ? value : next
    }
  }
  return out
}

/**
 * Unwrap a resolved configuration. A volatile schema root (and any volatile
 * field) resolves to a reference wrapper whose `.get()` holds the plain value;
 * the settings service does the same through `plainConfig`.
 * @param value - resolved configuration, possibly wrapped.
 * @returns plain configuration.
 */
function plainConfig(value) {
  if (isVolatile(value)) return plainConfig(value.get())
  if (Array.isArray(value)) return value.map(plainConfig)
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, plainConfig(child)]))
  }
  return value
}

/**
 * Normalize the row configuration: only known keys, defaults for the rest.
 * @param raw - raw row configuration.
 * @returns the resolved configuration.
 */
export function normalizeConfig(raw) {
  const resolved = mergeConfig(DEFAULT_CONFIG, raw)
  for (const path of [...Object.keys(RANGES), ...Object.keys(ENUMS)]) {
    const keys = path.split('.')
    const key = keys.pop()
    const parent = keys.reduce((obj, part) => obj[part], resolved)
    const fallback = keys.reduce((obj, part) => obj[part], DEFAULT_CONFIG)
    if (RANGES[path] ? !validNumber(path, parent[key]) : !ENUMS[path].includes(parent[key])) parent[key] = fallback[key]
  }
  const { provider, model, reasoning_effort: effort } = resolved.child_model
  const validName = (value) => typeof value === 'string' && (value === '' || /^[A-Za-z0-9][A-Za-z0-9._:/+-]{0,99}$/.test(value))
  if (!validName(provider) || !validName(model) || Boolean(provider) !== Boolean(model) ||
      (!validName(effort) || effort === '' || (!provider && effort !== 'inherit'))) {
    resolved.child_model = { ...DEFAULT_CONFIG.child_model }
  }
  return resolved
}

/** Numeric bounds per dotted key; used by `validateConfig`. */
const RANGES = {
  'auto_plan_threshold.min_files': [1, 50],
  'auto_plan_threshold.min_modules': [1, 20],
  max_parallel: [1, 8],
  task_retry: [0, 5],
  'brief.max_chars': [200, 4000],
  'dispatch.max_input_chars': [1000, 32000],
  'structure.max_lines': [20, 500],
  'subagent_guide.max_lines': [20, 300],
  'clarify.max_questions': [1, 3],
  'cost.budget.max_dispatches': [1, 200],
  'cost.budget.warn_ratio': [0.1, 1],
  'subagent_cleanup.retention_hours': [1, 168],
  'subagent_cleanup.max_sessions': [10, 5000],
}

function validNumber(path, value) {
  const [min, max] = RANGES[path]
  return Number.isFinite(value) && value >= min && value <= max &&
    (path === 'cost.budget.warn_ratio' || Number.isInteger(value))
}

/** Allowed string values per dotted key; used by `validateConfig`. */
const ENUMS = {
  confirm_mode: ['prd_only', 'prd_and_split'],
  'merge.conflict_policy': ['serialize', 'reject', 'last_write_wins'],
}

/** Human-readable type name of a JSON-ish value, for warning messages. */
function typeOf(value) {
  if (Array.isArray(value)) return 'array'
  if (value === null) return 'null'
  return typeof value
}

/**
 * Validate the row configuration against the defaults: unknown keys, wrong
 * types and out-of-range values are reported instead of silently normalized.
 * Validation never throws — a broken row must not disable the bundle.
 * @param raw - raw row configuration, as given to `apply`.
 * @returns a list of human-readable warnings; empty when the row is clean.
 */
export function validateConfig(raw) {
  const warnings = []
  if (raw === undefined || raw === null) return warnings
  if (typeOf(raw) !== 'object') return [`config 必须是对象，实际是 ${typeOf(raw)}（已全部忽略）`]

  const walk = (defaults, override, prefix) => {
    for (const [key, value] of Object.entries(override)) {
      const path = prefix === '' ? key : `${prefix}.${key}`
      if (!(key in defaults)) {
        warnings.push(`未知配置项 ${path}（已忽略）`)
        continue
      }
      const expected = defaults[key]
      if (expected !== null && typeof expected === 'object' && !Array.isArray(expected)) {
        if (typeOf(value) !== 'object') {
          warnings.push(`配置项 ${path} 应为对象，实际是 ${typeOf(value)}（已忽略该分支）`)
          continue
        }
        walk(expected, value, path)
        continue
      }
      if (Array.isArray(expected) !== Array.isArray(value)) {
        warnings.push(`配置项 ${path} 应为 ${typeOf(expected)}，实际是 ${typeOf(value)}（已忽略）`)
        continue
      }
      if (Array.isArray(expected)) continue
      if (typeof value !== typeof expected) {
        warnings.push(`配置项 ${path} 应为 ${typeof expected}，实际是 ${typeof value}（已忽略）`)
        continue
      }
      const range = RANGES[path]
      if (range !== undefined && !validNumber(path, value)) {
        warnings.push(`配置项 ${path} 应在 ${range[0]}–${range[1]}，实际是 ${String(value)}（已回退默认值）`)
      }
      const options = ENUMS[path]
      if (options !== undefined && !options.includes(value)) {
        warnings.push(`配置项 ${path} 只能是 ${options.join(' / ')}，实际是 ${String(value)}`)
      }
    }
  }

  walk(DEFAULT_CONFIG, raw, '')
  if (raw.child_model !== undefined && typeOf(raw.child_model) === 'object') {
    const { provider = '', model = '', reasoning_effort: effort = 'inherit' } = raw.child_model
    const validName = (value) => typeof value === 'string' && (value === '' || /^[A-Za-z0-9][A-Za-z0-9._:/+-]{0,99}$/.test(value))
    if (!validName(provider) || !validName(model) || Boolean(provider) !== Boolean(model) ||
        (!validName(effort) || effort === '' || (!provider && effort !== 'inherit'))) {
      warnings.push('child_model 必须成对填写安全的 provider/model 且 reasoning_effort 为非空安全标识（本组已回退默认值）；实际支持档位由宿主模型目录与派发校验决定')
    }
  }
  return warnings
}

/**
 * Render the one-line effective-config summary injected after the skeleton.
 * Kept short on purpose: the skeleton is a cache prefix and must stay small
 * (R-14.1); the full default file is named for the model to read if needed.
 * @param config - the resolved configuration.
 * @returns a single line of `key=value` pairs.
 */
export function renderConfigSummary(config) {
  const budget = config.cost.budget
  const structure = config.structure
  return [
    `confirm_mode=${config.confirm_mode}`,
    `max_parallel=${config.max_parallel}`,
    `task_retry=${config.task_retry}`,
    `trigger=${config.auto_plan_threshold.min_files} 文件 / ${config.auto_plan_threshold.min_modules} 模块`,
    `brief.max_chars=${config.brief.max_chars}`,
    `structure=${structure.enabled ? `${structure.path} ≤${structure.max_lines} 行` : 'off'}`,
    `dispatch.max_input_chars=${config.dispatch.max_input_chars}`,
    `declare_scope=${config.dispatch.declare_scope}`,
    `guide=${config.subagent_guide.enabled ? `${config.subagent_guide.path} ≤${config.subagent_guide.max_lines}` : 'off'}`,
    `local_first=${config.review.local_first}`,
    `coverage=${config.coverage.required}`,
    `budget=${budget.max_dispatches}（预警 ${Math.round(budget.warn_ratio * 100)}%）`,
    `report=${config.report}`,
    'cleanup=off',
  ].join(' | ')
}

/** zstd frame magic; a session file is a concatenation of frames. */
const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])

/**
 * Read the session header from the first zstd frame of a session file.
 * The header is the first JSONL record and carries `origin: "subagent"` for
 * delegated sessions. Unreadable files return `null` and are never deleted.
 * @param file - absolute path to `session.v4.jsonl.zstd`.
 * @returns the parsed header, or null.
 */
export function readSessionHeader(file) {
  let fd
  try {
    fd = openSync(file, 'r')
    const buffer = Buffer.alloc(8192)
    const read = readSync(fd, buffer, 0, buffer.length, 0)
    const head = buffer.subarray(0, read)
    const next = head.indexOf(ZSTD_MAGIC, 4)
    const frame = head.subarray(0, next === -1 ? head.length : next)
    const text = zstdDecompressSync(frame).toString('utf8')
    const line = text.split('\n').find((candidate) => candidate.trim() !== '')
    return line === undefined ? null : JSON.parse(line)
  } catch {
    return null
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

/**
 * Legacy entry point, kept as a no-op for compatibility. Even a supplied live
 * registry cannot prove that durable deletion is safe across processes.
 */
export function pruneSubagentSessions() {
  return { removed: [], candidates: 0 }
}

/**
 * Register the resident skeleton, the four phase skills, the settings-facing
 * Config and the optional host diagnostics.
 * Registrations are Cordis effects owned by this plugin's context, so unloading
 * the bundle removes the section, the skills and the command without further
 * teardown code.
 * @param ctx - the plugin context.
 * @param config - the row configuration.
 */
export function apply(ctx, config) {
  const raw = plainConfig(config)
  const resolved = normalizeConfig(raw)
  for (const warning of validateConfig(raw)) {
    ctx.logger?.warn?.(`dsh-subagent-kerze: 配置校验：${warning}`)
  }

  const renderSection = (context) => {
    if (context?.scope?.origin === 'subagent') return '只做所派任务，不加载编排技能、不转派。权限拒绝立即停止并报告 blocked。'
    const current = plainConfig(config)
    const live = normalizeConfig(current)
    const configSummary = renderConfigSummary(live)
    const { provider, model, reasoning_effort: effort } = live.child_model
    const routingInstruction = validateConfig(current).some(w => w.includes('child_model'))
      ? '模型配置无效，停派并请用户修正。'
      : !provider ? '' : `子 agent 期望路由：${provider}/${model}，${effort === 'inherit' ? '省略 reasoning_effort' : `reasoning_effort=${effort}`}。仅当原生工具 schema 暴露且授权所需参数才传入，否则停派询问，不得声称已切换。记录请求和实际回执，缺失记 unknown。`
    return [
      readCoreText(),
      '',
      '## 生效配置（本次装配）',
      '',
      configSummary,
      ...(routingInstruction ? [routingInstruction] : []),
      '',
      `完整默认值与注释：${join(BASE, 'config.default.yaml')}；规则原文：${join(BASE, 'rules')}/`,
    ].join('\n')
  }

  ctx.effect(() =>
    ctx.systemPrompt.section({
      name: SECTION_NAME,
      order: SECTION_ORDER,
      interpolate: false,
      text: renderSection,
    }),
  )

  for (const skill of SKILLS) {
    let content
    try {
      content = readText(skill.file)
    } catch (error) {
      // A missing phase file must not take the whole bundle down: the other
      // phases still work and the failure is visible in the log.
      ctx.logger?.warn?.(`dsh-subagent-kerze: 读取 ${skill.file} 失败：${error instanceof Error ? error.message : String(error)}`)
      continue
    }
    ctx.effect(() =>
      ctx.skills.register({
        name: skill.name,
        description: skill.description,
        whenToUse: skill.whenToUse,
        content,
        source: 'runtime',
        invocation: { modelInvocable: true, userInvocable: true },
        resourceBase: { kind: 'directory', path: BASE },
      }),
    )
  }

  ctx.effect(() => {
    try {
      return registerHostCheck(ctx)
    } catch {
      ctx.logger?.warn?.('dsh-subagent-kerze: /subagent-check unavailable; normal sessions are unchanged')
    }
  })

  // A process-local live registry cannot authorize durable session deletion.
  // Do not register a sweeper until the host can coordinate deletion with restore.
  if (resolved.subagent_cleanup.enabled) {
    ctx.logger?.warn?.('dsh-subagent-kerze: 自动清理未启用：宿主无已验证的安全删除契约；保留现有会话')
  }
}
