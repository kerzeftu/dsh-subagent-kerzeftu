import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { zstdCompressSync } from 'node:zlib'

const script = fileURLToPath(new URL('../scripts/collect-metrics.py', import.meta.url))
const now = 1_800_000_000_000
const event = (type, offset, data) => ({ type, time: now + offset, data })
const route = (reasoningEffort) => event('request/header', 1, { header: { config: { provider: 'p', model: 'm', reasoningEffort } } })
const message = (usage) => event('assistant/message', 2, { usage })
const start = (turn, offset) => event('turn/start', offset, { turn })
const end = (turn, offset) => event('turn/end', offset, { turn })
const frame = (...events) => zstdCompressSync(Buffer.from(events.map((entry) => JSON.stringify(entry)).join('\n') + '\n'))

function fixture(t, { frames, cost = 3, api, extra = [] }) {
  const root = mkdtempSync(join(tmpdir(), 'dsh-collect-'))
  t.after(() => import('node:fs/promises').then(({ rm }) => rm(root, { recursive: true, force: true })))
  const dir = join(root, 'bucket', 'parent')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'session.v4.jsonl.zstd'), Buffer.concat(frames))
  const ledger = join(root, 'ledger.json')
  const day = (date, costCny) => ({ date, sessions: [{ id: 'parent', costCny, apiCostCny: api }] })
  writeFileSync(ledger, JSON.stringify({ days: { one: day('2026-01-01', 2), two: day('2026-01-02', cost) } }))
  return spawnSync('python3', [script, '--sessions-root', root, '--ledger', ledger, '--parent', 'parent', '--case', 'small-fix', '--variant', 'candidate', '--repetition', '1', '--cache-mode', 'warm', '--environment-key', 'test', '--workload-hash', 'work', ...extra], { encoding: 'utf8' })
}

const valid = frame(start(1, 0), route('high'), message({ inputTokens: 0 }), end(1, 200))

test('collector merges daily costs and measures non-overlapping turns without idle time', (t) => {
  const result = fixture(t, { frames: [valid, frame(start(2, 300), end(2, 500))] })
  assert.equal(result.status, 0, result.stderr)
  const row = JSON.parse(result.stdout)
  assert.equal(row.wall_ms, 500)
  assert.equal(row.evidence.parent_active_ms, 400)
  assert.equal(row.total_cost_yuan, null)
  assert.equal(row.evidence.combined_yuan, 5)
  assert.equal(row.parent_input_tokens, 0)
  assert.equal(row.evidence.cost_usd, null)
})

test('collector measures overlapping intervals once and preserves unknown usage, price and effort', (t) => {
  const result = fixture(t, { frames: [frame(start(1, 0), route(), message({}), start(2, 100)), frame(end(1, 200), end(2, 300))], cost: null })
  assert.equal(result.status, 0, result.stderr)
  const row = JSON.parse(result.stdout)
  assert.equal(row.wall_ms, 300)
  assert.equal(row.total_cost_yuan, null)
  assert.equal(row.parent_input_tokens, null)
  assert.equal(row.reasoning_effort, null)
})

test('nested seed boundaries exclude inherited calls and split API from equivalent cost', (t) => {
  const header = { createdAt: now }
  const seed = event('session/end-seed', 0)
  const result = fixture(t, { api: 0.5, frames: [frame(header, seed), valid, frame(seed), valid] })
  assert.equal(result.status, 0, result.stderr)
  const row = JSON.parse(result.stdout)
  assert.equal(row.total_cost_yuan, 1)
  assert.equal(row.evidence.subscription_equivalent_yuan, 4)
  assert.equal(row.evidence.parent_messages, 1)
  for (const frames of [[frame(seed), valid], [frame(header, seed, start(0, -1)), valid]]) {
    assert.match(fixture(t, { frames }).stderr, /seed boundary/)
  }
})

test('collector rejects corrupt tails, malformed records, unclosed turns and duplicate sessions', (t) => {
  for (const [options, error] of [
    [{ frames: [valid, frame(route('high')).subarray(0, 8)] }, /incomplete zstd frame/],
    [{ frames: [valid, zstdCompressSync(Buffer.from('{bad}\n'))] }, /invalid JSON/],
    [{ frames: [valid, frame(start(2, 300))] }, /unclosed turns/],
    [{ frames: [valid], extra: ['--child', 'parent'] }, /session ids must be distinct/],
  ]) {
    const result = fixture(t, options)
    assert.equal(result.status, 2, result.stderr)
    assert.equal(result.stdout, '')
    assert.match(result.stderr, error)
  }
})
