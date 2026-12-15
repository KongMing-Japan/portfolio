export const origin = 'https://portfolio.kongmingjapan.com'
export const sessionCookie = '__Host-portfolio'
export type OwnerEnv = Env & { TICKER_QUOTA?: D1Database }
type Owner = { id: string; username: string }
// Public SHA-256 verifier for a 256-bit random code, never a human password.
const verifier = '04d681779bfe6ae69dff85ceb8b7210c1510f99983210fec6a580dadb1e59eb9'

function hex(bytes: Uint8Array) {
  return Array.from(bytes, (n) => n.toString(16).padStart(2, '0')).join('')
}
async function hash(input: string) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input))))
}
export async function matchesCode(input: unknown) {
  if (typeof input !== 'string' || !/^[a-f0-9]{64}$/.test(input)) return false
  const value = await hash(input)
  let diff = 0
  for (let i = 0; i < 64; i++) diff |= value.charCodeAt(i) ^ verifier.charCodeAt(i)
  return diff === 0
}
export async function lookupOwner(env: OwnerEnv) {
  const row = await env.DB.prepare('SELECT id, username FROM users WHERE username = ? LIMIT 1')
    .bind('owner')
    .first<Owner>()
  return row?.id && row.username === 'owner' ? { userId: row.id, username: 'owner' } : null
}
export function tokenOf(request: Request) {
  return request.headers.get('cookie')?.match(/(?:^|;\s*)__Host-portfolio=([a-f0-9]{64})(?:;|$)/)?.[1]
}
export async function endSession(request: Request, env: OwnerEnv) {
  const token = tokenOf(request)
  if (token && env.TICKER_QUOTA) {
    const owner = await lookupOwner(env)
    if (owner)
      await env.TICKER_QUOTA.prepare('DELETE FROM ticker_sessions WHERE digest=?')
        .bind(await hash('portfolio:owner:' + owner.userId + ':' + token))
        .run()
  }
}
export async function startSession(env: OwnerEnv, userId: string) {
  if (!env.TICKER_QUOTA) throw Error('Missing session storage')
  const token = hex(crypto.getRandomValues(new Uint8Array(32)))
  const now = Date.now()
  const result = await env.TICKER_QUOTA.batch([
    env.TICKER_QUOTA.prepare('DELETE FROM ticker_sessions WHERE expires_at<=?').bind(now),
    env.TICKER_QUOTA.prepare('INSERT INTO ticker_sessions (digest,expires_at) VALUES (?,?)').bind(
      await hash('portfolio:owner:' + userId + ':' + token),
      now + 2592000000,
    ),
  ])
  if (result.some((r) => !r.success)) throw Error('Failed to save session')
  return token
}
export async function getAuthenticatedUser(request: Request, env: OwnerEnv) {
  const url = new URL(request.url)
  if (url.origin !== origin) return null
  // A non-browser credential is only accepted on the existing account sync CLI endpoint.
  if (
    url.pathname === '/api/agent/sync' &&
    !request.headers.has('origin') &&
    (await matchesCode(request.headers.get('Authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1]))
  )
    return lookupOwner(env)
  if (
    request.headers.get('Sec-Fetch-Site') === 'cross-site' ||
    (!['GET', 'HEAD'].includes(request.method) && request.headers.get('origin') !== origin)
  )
    return null
  const token = tokenOf(request)
  if (!token || !env.TICKER_QUOTA) return null
  const owner = await lookupOwner(env)
  if (!owner) return null
  const row = await env.TICKER_QUOTA.prepare('SELECT 1 FROM ticker_sessions WHERE digest=? AND expires_at>?')
    .bind(await hash('portfolio:owner:' + owner.userId + ':' + token), Date.now())
    .first()
  return row ? owner : null
}
