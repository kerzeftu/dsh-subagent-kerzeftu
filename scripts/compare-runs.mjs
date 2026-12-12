// Offline paired-run analyzer; never estimates missing provider usage or pricing.
import { readFile, stat } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

const CASES = ['small-fix', 'independent-three', 'cross-file', 'serial', 'long-build', 'access-block', 'deterministic-failure', 'recovery-retry']
const VARIANTS = ['direct', 'v1.6.2', 'candidate']
const METRICS = ['total_cost_yuan', 'wall_ms', 'parent_input_tokens']
const TARGETS = { total_cost_yuan: 0.15, wall_ms: 0.20, parent_input_tokens: 0.25 }

function requiredString(value, name) {
  if (typeof value !== 'string' || !value.trim()) throw new TypeError(`${name} must be a nonempty string`)
  return value
}

function metric(value, name) {
  if (value === null || value === undefined) return null
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new TypeError(`${name} must be a finite nonnegative number or null`)
  return value
}

function median(values) {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

function pairMetrics(base, next) {
  return Object.fromEntries(METRICS.map((key) => {
    const before = base[key], after = next[key]
    return [key, before === null || after === null || before === 0 ? null : (before - after) / before]
  }))
}

export function compareRuns(records) {
  if (!Array.isArray(records)) throw new TypeError('benchmark input must be an array of run records')
  const groups = new Map()
  const bases = new Set(records.map((row) => row?.cost_basis ?? 'legacy'))
  if (bases.size > 1 || [...bases].some((basis) => !['legacy', 'api-estimate'].includes(basis))) throw new Error('incompatible cost basis')
  for (const [index, record] of records.entries()) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) throw new TypeError(`record ${index} must be an object`)
    if (!CASES.includes(record.case_id)) throw new TypeError(`record ${index}: unknown case_id`)
    if (!VARIANTS.includes(record.variant)) throw new TypeError(`record ${index}: unknown variant`)
    if (!Number.isSafeInteger(record.repetition) || record.repetition < 1) throw new TypeError(`record ${index}: repetition must be a positive integer`)
    if (typeof record.quality_pass !== 'boolean') throw new TypeError(`record ${index}: quality_pass must be boolean`)
    if (typeof record.parallel_eligible !== 'boolean') throw new TypeError(`record ${index}: parallel_eligible must be boolean`)
    const row = {
      ...record,
      model_key: requiredString(record.model_key, 'model_key'),
      reasoning_effort: record.reasoning_effort == null || ['inherit', 'unknown'].includes(record.reasoning_effort) ? null : requiredString(record.reasoning_effort, 'reasoning_effort'),
      workload_hash: requiredString(record.workload_hash, 'workload_hash'),
      environment_key: requiredString(record.environment_key, 'environment_key'),
      cache_mode: requiredString(record.cache_mode, 'cache_mode'),
    }
    if (!['cold', 'warm'].includes(row.cache_mode)) throw new TypeError(`record ${index}: cache_mode must be cold or warm`)
    for (const key of METRICS) row[key] = metric(record[key], `${key} in record ${index}`)
    const key = `${row.case_id}:${row.repetition}`
    if (!groups.has(key)) groups.set(key, new Map())
    if (groups.get(key).has(row.variant)) throw new Error(`duplicate ${key} ${row.variant}`)
    groups.get(key).set(row.variant, row)
  }

  const paired = []
  const incomplete = []
  for (const [key, variants] of groups.entries()) {
    if (variants.size !== VARIANTS.length) { incomplete.push(key); continue }
    const [direct, baseline, candidate] = VARIANTS.map((name) => variants.get(name))
    const comparable = ['model_key', 'workload_hash', 'environment_key', 'cache_mode', 'parallel_eligible']
      .every((field) => direct[field] === baseline[field] && baseline[field] === candidate[field])
    const efforts = [direct, baseline, candidate].map((row) => row.reasoning_effort)
    if (!comparable || new Set(efforts.filter((value) => value !== null)).size > 1) throw new Error(`unmatched control variables in ${key}`)
    paired.push({ case_id: baseline.case_id, repetition: baseline.repetition, cache_mode: baseline.cache_mode,
      parallel_eligible: baseline.parallel_eligible,
      quality_pass: VARIANTS.every((name) => variants.get(name).quality_pass),
      controls_known: efforts.every((value) => value !== null),
      metrics_known: [direct, baseline, candidate].every((row) => METRICS.every((name) => row[name] !== null)),
      candidate_vs_baseline: pairMetrics(baseline, candidate), candidate_vs_direct: pairMetrics(direct, candidate),
    })
  }

  const counts = Object.fromEntries(CASES.map((caseId) => [caseId, paired.filter((row) => row.case_id === caseId).length]))
  const coverageComplete = CASES.every((caseId) => counts[caseId] >= 3) && incomplete.length === 0
  const allQualityPass = paired.length > 0 && paired.every((row) => row.quality_pass)
  // A missing metric in any paired run prevents a publishable target check; no imputation.
  const eligible = paired.filter((row) => row.parallel_eligible)
  const eligibleCases = [...new Set(eligible.map((row) => row.case_id))]
  const enoughEligible = eligibleCases.length >= 3 && eligibleCases.every((caseId) => eligible.filter((row) => row.case_id === caseId).length >= 3)
  const allMetricsKnown = paired.length > 0 && paired.every((row) => row.metrics_known)
  const controlsComplete = paired.length > 0 && paired.every((row) => row.controls_known)
  const targetsComparable = eligible.every((row) => METRICS.every((name) => row.candidate_vs_baseline[name] !== null))
  const medianReduction = Object.fromEntries(METRICS.map((name) => [name,
    median(eligible.filter((row) => row.controls_known).map((row) => row.candidate_vs_baseline[name]).filter((value) => value !== null)),
  ]))
  const ready = coverageComplete && allQualityPass && enoughEligible && allMetricsKnown && controlsComplete && targetsComparable
  const smallFix = paired.filter((row) => row.case_id === 'small-fix' && row.controls_known)
  const smallFixVsDirect = Object.fromEntries(METRICS.map((name) => [name,
    median(smallFix.map((row) => row.candidate_vs_direct[name]).filter((value) => value !== null)),
  ]))
  return {
    paired_count: paired.length, counts, incomplete, coverage_complete: coverageComplete,
    eligible_case_count: eligibleCases.length, eligible_pair_count: eligible.length, eligible_coverage_complete: enoughEligible,
    quality_pass: allQualityPass, metrics_complete: allMetricsKnown, controls_complete: controlsComplete,
    median_reduction_vs_v1_6_2: medianReduction,
    median_reduction_vs_direct_small_fix: smallFixVsDirect,
    meets_targets: ready ? Object.fromEntries(METRICS.map((name) => [name, medianReduction[name] >= TARGETS[name]])) : null,
    targets_met_with_reported_data: ready ? METRICS.every((name) => medianReduction[name] >= TARGETS[name]) : null,
    caveat: 'Full controlled benchmark and manual quality review required; matching keys and quality flags are caller-supplied, not independently verified.',
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const file = process.argv[2]
    if (!file || process.argv.length !== 3) throw new Error('usage: node scripts/compare-runs.mjs <records.json>')
    if ((await stat(file)).size > 1024 * 1024) throw new Error('records.json exceeds 1 MiB')
    const text = await readFile(file, 'utf8')
    if (Buffer.byteLength(text) > 1024 * 1024) throw new Error('records.json exceeds 1 MiB')
    process.stdout.write(`${JSON.stringify(compareRuns(JSON.parse(text)), null, 2)}\n`)
  } catch (error) {
    process.stderr.write(`${error.message}\n`)
    process.exitCode = 2
  }
}
