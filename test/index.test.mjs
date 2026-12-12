/**
 * Unit tests for the bundle's thin shell: config normalization, validation,
 * registration shape and graceful degradation. The rules themselves are prose
 * and are exercised by the conformance runs, not here.
 *
 *   node --test test/
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { renameSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  apply,
  validateConfig,
  normalizeConfig,
  renderConfigSummary,
  DEFAULT_CONFIG,
  Config,
} from '../index.js'
import { isVolatile, updateVolatile } from '../vendor/cosmokit/index.js'

const BASE = dirname(dirname(fileURLToPath(import.meta.url)))
const SKILL_NAMES = [
  'subagent-orchestration-plan',
  'subagent-orchestration-split',
  'subagent-orchestration-subagent',
  'subagent-orchestration-merge',
]

/** Minimal stand-in for the Cordis plugin context used at activation time. */
function mockContext() {
  const sections = []
  const skills = []
  const warnings = []
  const ctx = {
    effect: (callback) => callback(),
    get: () => undefined,
    systemPrompt: { section: (section) => sections.push(section) },
    skills: { register: (skill) => skills.push(skill) },
    logger: { warn: (message) => warnings.push(message) },
  }
  return { ctx, sections, skills, warnings }
}

test('render re-reads volatile values, limits child prompts and rejects invalid overrides', () => {
  const { ctx, sections } = mockContext()
  const settings = Config({ max_parallel: 8 })
  apply(ctx, settings)
  const render = sections[0].text
  assert.match(render(), /max_parallel=8/)
  updateVolatile(settings, Config({ max_parallel: 3, dispatch: { max_input_chars: 1234 }, review: { local_first: false } }))
  assert.match(render(), /max_parallel=3.*1234.*local_first=false/)
  assert.doesNotMatch(render({ scope: { origin: 'subagent' } }), /PLAN|budget=/)
  assert.match(render({ scope: {} }), /PLAN/)
  const invalid = { max_parallel: 1.2, child_model: { reasoning_effort: 'high' } }
  assert.equal(normalizeConfig(invalid).max_parallel, 4)
  assert.deepEqual(normalizeConfig(invalid).child_model, DEFAULT_CONFIG.child_model)
  assert.equal(validateConfig(invalid).length, 2)
})

test('apply registers one skeleton section with stable identity', () => {
  const { ctx, sections } = mockContext()
  apply(ctx, {})
  assert.equal(sections.length, 1)
  const [section] = sections
  assert.equal(section.name, 'subagent-orchestration')
  assert.equal(section.order, 60)
  assert.equal(section.interpolate, false)
  const text = typeof section.text === 'function' ? section.text() : section.text
  assert.match(text, /## 生效配置/)
  assert.match(text, /budget=4/)
  assert.match(text, /trigger=12 文件 \/ 4 模块/)
  assert.match(text, /config\.default\.yaml/)
  assert.doesNotMatch(text, /按 wave/)
})

test('skeleton stays inside the resident budget (R-14.1)', () => {
  const { ctx, sections } = mockContext()
  apply(ctx, {})
  // The skeleton is a prompt-cache prefix; keep it small. 2400 chars ≈ 1400
  // tokens for mixed Chinese/ASCII, the ceiling agreed for the resident part.
  const section = sections[0]
  const text = typeof section.text === 'function' ? section.text() : section.text
  assert.ok(text.length <= 2400, `skeleton is ${text.length} chars`)
})

test('apply registers the four phase skills under the prefixed names', () => {
  const { ctx, skills } = mockContext()
  apply(ctx, {})
  assert.deepEqual(skills.map((s) => s.name), SKILL_NAMES)
  for (const skill of skills) {
    assert.ok(skill.name.startsWith('subagent-orchestration-'))
    assert.ok(skill.content.length > 500, `${skill.name} content is too short`)
    assert.deepEqual(skill.invocation, { modelInvocable: true, userInvocable: true })
    assert.deepEqual(skill.resourceBase, { kind: 'directory', path: BASE })
  }
  const byName = Object.fromEntries(skills.map((s) => [s.name, s.content]))
  assert.match(byName['subagent-orchestration-plan'], /PRD/)
  assert.match(byName['subagent-orchestration-split'], /TaskSpec/)
  assert.match(byName['subagent-orchestration-subagent'], /Result Block/)
  assert.match(byName['subagent-orchestration-merge'], /report\.md/)
})

test('a missing phase file degrades to a warning, not a dead bundle', () => {
  const missing = join(BASE, 'rules/plan.rules.md')
  const parked = `${missing}.test-bak`
  assert.ok(existsSync(missing))
  renameSync(missing, parked)
  try {
    const { ctx, skills, warnings } = mockContext()
    apply(ctx, {})
    assert.deepEqual(skills.map((s) => s.name), SKILL_NAMES.filter((n) => !n.endsWith('-plan')))
    assert.equal(warnings.length, 1)
    assert.match(warnings[0], /plan\.rules\.md/)
  } finally {
    renameSync(parked, missing)
  }
})

test('normalizeConfig deep-merges and replaces arrays', () => {
  const config = normalizeConfig({
    max_parallel: 4,
    brief: { max_chars: 800 },
    role_pool: ['implementer'],
  })
  assert.equal(config.max_parallel, 4)
  assert.equal(config.brief.max_chars, 800)
  assert.equal(config.brief.enabled, true, 'sibling defaults survive')
  assert.equal(config.task_retry, DEFAULT_CONFIG.task_retry)
  assert.deepEqual(config.role_pool, ['implementer'], 'arrays replace, never concatenate')
})

test('unknown keys are dropped from the resolved config', () => {
  const config = normalizeConfig({ max_paralel: 3, merge: { conflict_policy: 'serialize', typo: 1 } })
  assert.equal('max_paralel' in config, false)
  assert.equal('typo' in config.merge, false)
})

test('validateConfig accepts a clean row', () => {
  assert.deepEqual(validateConfig(undefined), [])
  assert.deepEqual(validateConfig({}), [])
  assert.deepEqual(validateConfig({ max_parallel: 6, brief: { max_chars: 900 } }), [])
})

test('validateConfig reports unknown keys, wrong types and out-of-range values', () => {
  const unknown = validateConfig({ typo: true })
  assert.equal(unknown.length, 1)
  assert.match(unknown[0], /未知配置项 typo/)

  const wrongType = validateConfig({ max_parallel: '8' })
  assert.equal(wrongType.length, 1)
  assert.match(wrongType[0], /应为 number/)

  const guideRange = validateConfig({ subagent_guide: { max_lines: 900 } })
  assert.equal(guideRange.length, 1)
  assert.match(guideRange[0], /应在 20–300/)

  const range = validateConfig({ max_parallel: 99 })
  assert.equal(range.length, 1)
  assert.match(range[0], /应在 1–8/)

  const enumValue = validateConfig({ confirm_mode: 'always' })
  assert.equal(enumValue.length, 1)
  assert.match(enumValue[0], /prd_only/)

  const nested = validateConfig({ brief: 'short' })
  assert.equal(nested.length, 1)
  assert.match(nested[0], /brief 应为对象/)

  const scalarRow = validateConfig('nope')
  assert.equal(scalarRow.length, 1)
  assert.match(scalarRow[0], /必须是对象/)
})

test('apply surfaces config warnings through the logger', () => {
  const { ctx, warnings } = mockContext()
  apply(ctx, { max_parallel: 99 })
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /配置校验/)
})

test('Config schema exposes inherited child target to settings', () => {
  const candidate = Config({})
  const config = isVolatile(candidate) ? candidate.get() : candidate
  assert.deepEqual(config.child_model, DEFAULT_CONFIG.child_model)
})

test('child route retains a valid pair and effort, without inventing tool support', () => {
  const child_model = { provider: 'deepseek-official', model: 'deepseek-flash', reasoning_effort: 'low' }
  assert.deepEqual(validateConfig({ child_model }), [])
  assert.deepEqual(normalizeConfig({ child_model }).child_model, child_model)
  const { ctx, sections } = mockContext()
  apply(ctx, { child_model })
  const text = sections[0].text()
  assert.match(text, /deepseek-official\/deepseek-flash/)
  assert.match(text, /工具 schema 暴露且授权/)
  assert.match(text, /不得声称已切换/)
})

test('child route rejects partial, unsafe and unsupported settings', () => {
  for (const child_model of [
    { provider: 'deepseek-official' },
    { provider: 'deepseek-official', model: 'bad\n## fake' },
    { reasoning_effort: 'max\nunsafe' },
  ]) {
    assert.match(validateConfig({ child_model }).join(' | '), /child_model/)
    assert.deepEqual(normalizeConfig({ child_model }).child_model, DEFAULT_CONFIG.child_model)
  }
  const { ctx, sections } = mockContext()
  apply(ctx, { child_model: { provider: 'deepseek-official' } })
  assert.doesNotMatch(sections[0].text(), /子 agent 期望路由/)
})

test('safe catalog effort IDs including max survive normalization and prompt rendering', () => {
  for (const effort of ['max', 'off', 'adaptive']) {
    const child_model = { provider: 'deepseek-official', model: 'deepseek-flash', reasoning_effort: effort }
    assert.deepEqual(validateConfig({ child_model }), [])
    assert.deepEqual(normalizeConfig({ child_model }).child_model, child_model)
    const { ctx, sections } = mockContext()
    apply(ctx, { child_model })
    assert.ok(sections[0].text().includes(effort))
  }
})

test('renderConfigSummary is one short line', () => {
  const summary = renderConfigSummary(normalizeConfig({}))
  assert.equal(summary.includes('\n'), false)
  assert.ok(summary.length <= 480, `summary is ${summary.length} chars`)
  assert.match(summary, /max_parallel=4/)
  assert.match(summary, /预警 80%/)
})
