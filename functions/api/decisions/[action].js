import { getAuthenticatedUser, origin } from '../../_shared/auth'
import { publicData, analyze, validMetrics } from '../../../scripts/ticker-service.mjs'
import { reserve } from '../../../scripts/ticker-quota.mjs'

function reply(status, data = {}, wait) {
  const headers = {
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex',
  }
  if (wait) headers['Retry-After'] = wait
  return Response.json(data, { status, headers })
}

export async function onRequest({ request, env, params }) {
  if (
    new URL(request.url).origin !== origin ||
    request.method !== 'POST' ||
    request.headers.get('origin') !== origin ||
    request.headers.get('sec-fetch-site') === 'cross-site' ||
    request.headers.get('content-type') !== 'application/json'
  )
    return reply(403)
  const size = Number(request.headers.get('content-length'))
  if (!size || size > 4096) return reply(413)
  try {
    const user = await getAuthenticatedUser(request, env)
    if (user?.username !== 'owner') return reply(401)
    const { action } = params
    const data = await request.json().catch(() => null)
    if (!data || typeof data !== 'object' || Array.isArray(data)) return reply(400)
    const ai = !!(env.TICKER_OPENAI_KEY && env.TICKER_QUOTA)
    if (action === 'session') return reply(200, { owner: true, ai })
    if (action === 'review') {
      if (!ai) return reply(503)
      if (!validMetrics(data)) return reply(400)
      // No model, even the optional newsroom, may run without its own reservation.
      const charge = () => reserve(env.TICKER_QUOTA, request)
      const blocked = await charge()
      if (blocked) return blocked
      return await analyze(data, reply, env.TICKER_OPENAI_KEY, charge)
    }
    if (!['prices', 'news'].includes(action)) return reply(404)
    if (typeof data.code !== 'string' || !/^[A-Z0-9][A-Z0-9.-]{0,13}$/.test(data.code)) return reply(400)
    return reply(200, await publicData(action, data.code))
  } catch (error) {
    if (error.message === 'busy') return reply(429, {}, '60')
    return reply(error.name === 'TimeoutError' ? 504 : 503)
  }
}
