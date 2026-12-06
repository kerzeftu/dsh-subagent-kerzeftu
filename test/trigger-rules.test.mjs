import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { DEFAULT_CONFIG } from '../index.js'

const text = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

test('resident and PLAN rules describe the same OR scale gate and independent-task gate', () => {
  const { min_files: files, min_modules: modules } = DEFAULT_CONFIG.auto_plan_threshold
  const core = text('rules/orchestrator.core.md')
  const plan = text('rules/plan.rules.md')
  assert.match(core, new RegExp(`默认 ≥${files} 文件或 ≥${modules} 模块`))
  assert.match(core, /允许并发 ≥3、可拆 ≥3 个独立且写路径不重叠/)
  assert.match(core, /两条阈值均未达到才算规模不足/)
  assert.doesNotMatch(core, /≤11 文件/)
  assert.match(plan, /10 文件\/4 模块、12 文件\/2 模块过规模门，11 文件\/3 模块不过/)
  assert.match(plan, /规模达标不能替代独立性/)
})
