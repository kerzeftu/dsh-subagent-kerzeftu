/**
 * Regression tests for disabled cleanup and the legacy header reader.
 *
 *   node --test test/*.test.mjs
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'

import { apply, DEFAULT_CONFIG, pruneSubagentSessions, readSessionHeader } from '../index.js'

/** Create one session directory holding a two-frame session file. */
function writeSession(home, bucket, id, header, mtimeMs) {
  const dir = join(home, 'sessions', bucket, id)
  mkdirSync(dir, { recursive: true })
  const first = zstdCompressSync(Buffer.from(`${JSON.stringify(header)}\n`))
  const second = zstdCompressSync(Buffer.from('{"type":"session/event"}\n'))
  const file = join(dir, 'session.v4.jsonl.zstd')
  writeFileSync(file, Buffer.concat([first, second]))
  if (mtimeMs !== undefined) {
    const at = new Date(mtimeMs)
    utimesSync(file, at, at)
  }
  return dir
}

/** Fresh temporary DSH home for one test. */
function makeHome() {
  const home = mkdtempSync(join(tmpdir(), 'dsh-subagent-cleanup-'))
  mkdirSync(join(home, 'sessions'), { recursive: true })
  return home
}

test('readSessionHeader decodes the header from the first frame', () => {
  const home = makeHome()
  try {
    const dir = writeSession(home, '--work--', 'session-child-1', {
      id: 'session-child-1',
      origin: 'subagent',
      cwd: '/tmp/work',
      parentSession: 'session-parent',
    })
    const header = readSessionHeader(join(dir, 'session.v4.jsonl.zstd'))
    assert.equal(header.id, 'session-child-1')
    assert.equal(header.origin, 'subagent')
    assert.equal(header.parentSession, 'session-parent')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('readSessionHeader returns null for a file that is not a session', () => {
  const home = makeHome()
  try {
    const dir = join(home, 'sessions', '--work--', 'session-broken')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, 'session.v4.jsonl.zstd')
    writeFileSync(file, 'not zstd at all')
    assert.equal(readSessionHeader(file), null)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('legacy cleanup keeps both expired and live sessions even with a local liveness callback', () => {
  const home = makeHome()
  try {
    const now = Date.UTC(2026, 10, 1, 4, 0, 0)
    const hour = 3600_000
    const oldChild = writeSession(home, '--work--', 'session-old-child', { id: 'session-old-child', origin: 'subagent' }, now - 48 * hour)
    const freshChild = writeSession(home, '--work--', 'session-fresh-child', { id: 'session-fresh-child', origin: 'subagent' }, now - 2 * hour)
    const liveChild = writeSession(home, '--work--', 'session-live-child', { id: 'session-live-child', origin: 'subagent' }, now - 72 * hour)
    const main = writeSession(home, '--work--', 'session-main', { id: 'session-main' }, now - 96 * hour)

    const result = pruneSubagentSessions({
      home,
      retentionHours: 24,
      maxSessions: 200,
      isLive: (id) => id === 'session-live-child',
      now,
    })

    assert.deepEqual(result.removed, [])
    assert.equal(existsSync(oldChild), true)
    assert.equal(existsSync(freshChild), true)
    assert.equal(existsSync(liveChild), true)
    assert.equal(existsSync(main), true)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('legacy cleanup without a registry does not delete over-cap sessions', () => {
  const home = makeHome()
  try {
    const now = Date.UTC(2026, 10, 1, 4, 0, 0)
    const minute = 60_000
    const dirs = []
    for (let index = 0; index < 12; index += 1) {
      dirs.push(
        writeSession(home, '--work--', `session-child-${index}`, { id: `session-child-${index}`, origin: 'subagent' }, now - index * minute),
      )
    }

    const result = pruneSubagentSessions({ home, retentionHours: 24, maxSessions: 10, now })

    assert.deepEqual(result.removed, [])
    assert.equal(dirs.filter((dir) => existsSync(dir)).length, 12)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('a saved enabled preference does not register a cleanup effect', () => {
  assert.equal(DEFAULT_CONFIG.subagent_cleanup.enabled, false)
  const mount = (config) => {
    const effects = []
    const warnings = []
    apply({ effect: (fn) => effects.push(fn), logger: { warn: (message) => warnings.push(message) } }, config)
    return { effectCount: effects.length, warnings }
  }
  const defaults = mount({})
  const legacy = mount({ subagent_cleanup: { enabled: true } })
  assert.equal(legacy.effectCount, defaults.effectCount)
  assert.match(legacy.warnings.join('\n'), /自动清理未启用/)
  assert.doesNotMatch(defaults.warnings.join('\n'), /自动清理未启用/)
})
