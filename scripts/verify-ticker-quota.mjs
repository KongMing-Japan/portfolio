// Run with Node 22.13+ via node scripts/verify-ticker-quota.mjs.
// Exercises the production SQL in memory without calling D1 or the model.
import { DatabaseSync } from 'node:sqlite'
import assert from 'node:assert/strict'
import { reserve } from './ticker-quota.mjs'

const sqlite = new DatabaseSync(':memory:')
sqlite.exec(`CREATE TABLE demo_ip_rate_limits (
  key TEXT PRIMARY KEY NOT NULL, minute_window INTEGER NOT NULL, minute_count INTEGER NOT NULL,
  day_window INTEGER NOT NULL, day_count INTEGER NOT NULL, expires_at INTEGER NOT NULL
)`)
const db = {
  prepare(sql) {
    return { bind: (...params) => () => ({ success: true, results: sqlite.prepare(sql).all(...params) }) }
  },
  batch(ops) {
    return ops.map(run => run())
  },
}
const request = new Request('https://example.invalid', { headers: { 'CF-Connecting-IP': '192.0.2.1' } })
const clock = Date.now
let now = Date.UTC(2026, 0, 1)
try {
  Date.now = () => now
  for (let minute = 0; minute < 4; minute++) {
    for (let i = 0; i < 6; i++) assert.equal(await reserve(db, request), null)
    const limited = await reserve(db, request)
    assert.equal(limited?.status, 429)
    assert.equal(Number(limited.headers.get('Retry-After')), minute === 3 ? 86400 - 180 : 60)
    now += 60000
  }
  assert.equal((await reserve(db, request))?.status, 429)
  now = Date.UTC(2026, 0, 2)
  assert.equal(await reserve(db, request), null)
  assert.equal((await reserve(null, request))?.status, 503)
  console.log('Ticker quota OK: 6/minute, 24/day, resets and storage failure verified.')
} finally {
  Date.now = clock
  sqlite.close()
}
