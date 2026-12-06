/**
 * Size guard for the rules files (R-14.1 and the per-skill budgets).
 *
 * The skeleton is a prompt-cache prefix injected into every request, so growth
 * is a standing cost; the phase rules are loaded on demand but are still paid
 * for at load time. This script fails the check when a file outgrows its
 * budget, so a rules edit cannot quietly inflate the resident prompt.
 *
 *   node scripts/check-rules-size.mjs
 */

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const BASE = dirname(dirname(fileURLToPath(import.meta.url)))

/** chars, not tokens: mixed Chinese/ASCII runs ≈1.2–1.7 chars per token. */
const BUDGETS = {
  'rules/orchestrator.core.md': 2100,
  'rules/plan.rules.md': 3000,
  'rules/split.rules.md': 6000,
  'rules/subagent.template.md': 6000,
  'rules/merge.rules.md': 4000,
}

let failed = false
let total = 0
for (const [file, budget] of Object.entries(BUDGETS)) {
  let size
  try {
    size = readFileSync(join(BASE, file), 'utf8').length
  } catch (error) {
    console.error(`MISSING ${file}: ${error instanceof Error ? error.message : String(error)}`)
    failed = true
    continue
  }
  total += size
  const mark = size > budget ? 'FAIL' : 'ok  '
  if (size > budget) failed = true
  console.log(`${mark} ${file} ${size}/${budget} chars`)
}

if (total > 20000) {
  console.error(`FAIL rules total ${total}/20000 chars`)
  failed = true
} else {
  console.log(`ok   rules total ${total}/20000 chars`)
}

process.exitCode = failed ? 1 : 0
