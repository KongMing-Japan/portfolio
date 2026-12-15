import {
  endSession,
  getAuthenticatedUser,
  lookupOwner,
  matchesCode,
  origin,
  sessionCookie,
  startSession,
} from '../_shared/auth'

function reply(data: unknown, status = 200, token?: string) {
  const headers = new Headers({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' })
  if (token !== undefined)
    headers.set(
      'Set-Cookie',
      sessionCookie +
        '=' +
        token +
        '; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=' +
        (token ? 2592000 : 0),
    )
  return Response.json(data, { headers, status })
}
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  try {
    const owner = await getAuthenticatedUser(request, env)
    return reply(owner ? { authenticated: true, user: { username: 'owner' } } : { authenticated: false })
  } catch {
    return reply({ authenticated: false }, 503)
  }
}
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (
    new URL(request.url).origin !== origin ||
    request.headers.get('Origin') !== origin ||
    request.headers.get('Sec-Fetch-Site') === 'cross-site' ||
    request.headers.get('Content-Type') !== 'application/json'
  )
    return reply({}, 403)
  const length = Number(request.headers.get('Content-Length'))
  if (!length || length > 1024) return reply({}, 413)
  const body = await request.json<Record<string, unknown>>().catch(() => null)
  if (!body) return reply({}, 400)
  try {
    if (body.action === 'logout') {
      await endSession(request, env)
      return reply({ success: true }, 200, '')
    }
    if (body.username !== 'owner' || !(await matchesCode(body.password)))
      return reply({ success: false }, 401)
    const user = await lookupOwner(env)
    if (!user) return reply({ success: false }, 403)
    await endSession(request, env)
    return reply({ success: true, user: { username: 'owner' } }, 200, await startSession(env, user.userId))
  } catch {
    return reply({ success: false }, 503)
  }
}
