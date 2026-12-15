import { publicData, analyze } from '../../../scripts/ticker-service.mjs'
import { reserve } from '../../../scripts/ticker-quota.mjs'

const origin = 'https://portfolio.kongmingjapan.com'
const sample = new Set(['AAPL','AXP','KO','BAC','CVX','OXY','KHC','MCO','GOOGL','DAL'])
// Only the SHA-256 digest of a random 256-bit personal access code is stored here.
const ownerDigest = '04d681779bfe6ae69dff85ceb8b7210c1510f99983210fec6a580dadb1e59eb9'
const cookie = '__Host-ticker'
const reply = (status, data = {}, wait, session) => {
  const headers = {
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex',
  }
  if (wait) headers['Retry-After'] = wait
  if (session !== undefined)
    headers['Set-Cookie'] =
      cookie +
      '=' +
      session +
      '; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=' +
      (session ? 2592000 : 0)
  return Response.json(data, { status, headers })
}
async function authorized(value) {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) return false
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  const expected = Uint8Array.from(ownerDigest.match(/../g), (v) => parseInt(v, 16))
  const actual = new Uint8Array(digest)
  let diff = 0
  for (let i = 0; i < expected.length; i++) diff |= expected[i] ^ actual[i]
  return diff === 0
}
function hex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}
async function digest(value) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))))
}
export function validMetrics(data) {
  const fields = ['invested', 'largest', 'foreign', 'fx', 'drawdown', 'loss']
  return (
    !!data &&
    Object.keys(data).length === 10 &&
    fields.every((k) => Number.isInteger(data[k]) && data[k] >= 0 && data[k] <= 100) &&
    ['JPY','USD','CNY'].includes(data.base) &&
    Array.isArray(data.layers) && data.layers.length === 4 &&
    data.layers.every(n => Number.isInteger(n) && n >= 0 && n <= 100) &&
    Math.abs(data.layers.reduce((sum, n) => sum+n, 0)-100) <= 2 &&
    ['defensive', 'balanced'].includes(data.horizon) &&
    typeof data.sample === 'boolean'
  )
}
export async function onRequest({ request, env, params }) {
  const url = new URL(request.url)
  if (
    url.origin !== origin ||
    request.method !== 'POST' ||
    request.headers.get('origin') !== origin ||
    request.headers.get('sec-fetch-site') === 'cross-site' ||
    request.headers.get('content-type') !== 'application/json'
  )
    return reply(403)
  const action = params.action
  const size = Number(request.headers.get('content-length'))
  if (!size || size > 4096) return reply(413)
  let data
  try {
    data = await request.json()
  } catch {
    return reply(400)
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return reply(400)
  const token = request.headers.get('cookie')?.match(/(?:^|;\s*)__Host-ticker=([a-f0-9]{64})(?:;|$)/)?.[1]
  const db = env.TICKER_QUOTA
  const ai = !!(env.TICKER_OPENAI_KEY && db)
  try {
    if (action === 'login') {
      if (!(await authorized(data.pass))) return reply(401)
      if (!db) return reply(503)
      const session = hex(crypto.getRandomValues(new Uint8Array(32)))
      const stamp = Date.now()
      await db.batch([
        db.prepare('DELETE FROM ticker_sessions WHERE expires_at <= ?').bind(stamp),
        db
          .prepare('INSERT INTO ticker_sessions (digest,expires_at) VALUES (?,?)')
          .bind(await digest(session), stamp + 2592000000),
      ])
      return reply(200, { owner: true, ai }, null, session)
    }
    if (action === 'logout') {
      if (token && db)
        await db
          .prepare('DELETE FROM ticker_sessions WHERE digest=?')
          .bind(await digest(token))
          .run()
      return reply(200, {}, null, '')
    }
    const needsOwner = action === 'session' || action === 'review' || !sample.has(data.code)
    if (needsOwner) {
      if (
        !token ||
        !db ||
        !(await db
          .prepare('SELECT 1 FROM ticker_sessions WHERE digest=? AND expires_at>?')
          .bind(await digest(token), Date.now())
          .first())
      )
        return reply(401)
    }
    if (action === 'session') return reply(200, { owner: true, ai })
    if (action === 'review') {
      if (!ai) return reply(503)
      if (!validMetrics(data)) return reply(400)
      const blocked = await reserve(env.TICKER_QUOTA, request)
      if (blocked) return blocked
      return await analyze(data, reply, env.TICKER_OPENAI_KEY)
    }
    if (!['prices', 'news'].includes(action)) return reply(404)
    const { code } = data
    if (typeof code !== 'string' || !/^[A-Z0-9][A-Z0-9.-]{0,13}$/.test(code)) return reply(400)
    return reply(200, await publicData(action, code))
  } catch (error) {
    if (error.message === 'busy') return reply(429, {}, '60')
    const fault = /^upstream-\d{3}$/.test(error.message)
      ? error.message
      : error.name === 'TimeoutError'
        ? 'timeout'
        : 'unavailable'
    return reply(424, { fault })
  }
}
