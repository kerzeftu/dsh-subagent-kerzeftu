import test from 'node:test'
import assert from 'node:assert/strict'
import { compareRuns } from '../scripts/compare-runs.mjs'

const CASES = ['small-fix', 'independent-three', 'cross-file', 'serial', 'long-build', 'access-block', 'deterministic-failure', 'recovery-retry']
const ELIGIBLE = new Set(['independent-three', 'cross-file', 'long-build'])
const VARIANTS = ['direct', 'v1.6.2', 'candidate']
function fixture() {
  return CASES.flatMap((caseId) => [1, 2, 3].flatMap((repetition) => VARIANTS.map((variant) => {
    const ratio = variant === 'candidate' ? 0.70 : variant === 'direct' ? 0.90 : 1
    return {
      case_id: caseId, repetition, variant, parallel_eligible: ELIGIBLE.has(caseId),
      model_key: 'deepseek-official/deepseek-flash', reasoning_effort: 'high',
      workload_hash: `${caseId}-${repetition}`, environment_key: 'node22-linux-price1',
      cache_mode: repetition === 1 ? 'cold' : 'warm', quality_pass: true,
      total_cost_yuan: ratio, wall_ms: 1000 * ratio, parent_input_tokens: 100 * ratio,
    }
  })))
}

test('do not mix legacy combined costs with API estimates', () => {
  const data = fixture()
  data[0].cost_basis = 'api-estimate'
  assert.throws(() => compareRuns(data), /cost basis/)
})

test('empty and incomplete runs never produce a target verdict', () => {
  assert.equal(compareRuns([]).meets_targets, null)
  const report = compareRuns(fixture().slice(0, 2))
  assert.equal(report.paired_count, 0)
  assert.equal(report.incomplete.length, 1)
  assert.equal(report.targets_met_with_reported_data, null)
})

test('24 complete triples cover eight scenarios and three parallel-eligible cases', () => {
  const report = compareRuns(fixture())
  assert.equal(report.paired_count, 24)
  assert.equal(report.eligible_pair_count, 9)
  assert.equal(report.coverage_complete, true)
  assert.equal(report.eligible_coverage_complete, true)
  assert.equal(report.quality_pass, true)
  assert.equal(report.meets_targets.total_cost_yuan, true)
  assert.equal(report.meets_targets.wall_ms, true)
  assert.equal(report.meets_targets.parent_input_tokens, true)
  assert.equal(report.targets_met_with_reported_data, true)
  assert.ok(Math.abs(report.median_reduction_vs_direct_small_fix.wall_ms - 2 / 9) < 1e-12)
})

test('missing actual usage stays unknown rather than zero or estimated', () => {
  const records = fixture()
  records.find((row) => row.case_id === 'independent-three' && row.variant === 'candidate').total_cost_yuan = null
  const report = compareRuns(records)
  assert.equal(report.metrics_complete, false)
  assert.equal(report.meets_targets, null)
  assert.equal(report.targets_met_with_reported_data, null)
})

test('noneligible and direct rows also require metrics; unknown effort is not a matched control', () => {
  for (const effort of [null, 'inherit', 'unknown']) {
    const records = fixture()
    records[0].reasoning_effort = effort
    const report = compareRuns(records)
    assert.equal(report.controls_complete, false)
    assert.equal(report.meets_targets, null)
  }
  const records = fixture()
  records[0].parent_input_tokens = null
  assert.equal(compareRuns(records).metrics_complete, false)
  assert.equal(compareRuns(records).meets_targets, null)
  records[0].parent_input_tokens = 0
  assert.equal(compareRuns(records).metrics_complete, true)
})

test('quality failures and missing parallel coverage fail the publication gate', () => {
  const records = fixture()
  records.find((row) => row.variant === 'candidate').quality_pass = false
  let report = compareRuns(records)
  assert.equal(report.quality_pass, false)
  assert.equal(report.meets_targets, null)
  for (const row of records) if (row.case_id === 'long-build') row.parallel_eligible = false
  report = compareRuns(records)
  assert.equal(report.eligible_case_count, 2)
  assert.equal(report.eligible_coverage_complete, false)
})

test('rejects unmatched controls, duplicate measurements and fabricated metric values', () => {
  const records = fixture()
  records[1].model_key = 'other/model'
  assert.throws(() => compareRuns(records), /unmatched control variables/)
  assert.throws(() => compareRuns([...fixture(), fixture()[0]]), /duplicate/)
  const invalid = fixture()
  invalid[0].total_cost_yuan = -1
  assert.throws(() => compareRuns(invalid), /finite nonnegative/)
  invalid[0].total_cost_yuan = NaN
  assert.throws(() => compareRuns(invalid), /finite nonnegative/)
})
