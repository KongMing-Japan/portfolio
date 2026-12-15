// @vitest-environment node
import { it, expect, vi, afterEach } from 'vitest'
import { onRequest } from '../functions/api/decisions/[action].js'
import { origin, startSession, endSession } from '../functions/_shared/auth'
import { validMetrics, recentNews, analyze } from '../scripts/ticker-service.mjs'
import { decisionInputs } from '../src/ticker/engine'
const rows = [
  { value: 65, currency: 'USD', cash: false, name: 'secret', code: 'AAPL' },
  { value: 35, currency: 'JPY', cash: true, name: 'vault', code: '' },
]
const input = decisionInputs(rows, 20, 5, 'JPY', 'balanced', [65, 0, 0, 35], null, false)
const req = (token = '') =>
  new Request(origin + '/api/decisions/review', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: origin,
      'Content-Length': '2',
      Cookie: '__Host-portfolio=' + token,
    },
    body: '{}',
  })
const run = (env, request, action = 'session') => onRequest({ request, env, params: { action } })
afterEach(() => vi.unstubAllGlobals())

it('requires an active session tied to this exact owner row, including news, and revokes on logout', async () => {
  let id = 'a',
    username = 'owner'
  const sessions = new Set()
  const env = {
    DB: { prepare: () => ({ bind: () => ({ first: async () => ({ id, username }) }) }) },
    TICKER_QUOTA: {
      prepare: (sql) => ({
        bind: (key) => ({
          sql,
          key,
          first: async () => (sessions.has(key) ? {} : null),
          run: async () => sessions.delete(key),
        }),
      }),
      batch: async (ops) => {
        sessions.add(ops[1].key)
        return [{ success: true }, { success: true }]
      },
    },
    TICKER_OPENAI_KEY: 'test',
  }
  const net = vi.fn()
  vi.stubGlobal('fetch', net)
  for (const action of ['session', 'prices', 'news', 'review', 'login']) {
    expect((await run(env, req(), action)).status).toBe(401)
  }
  const token = await startSession(env, id)
  expect((await run(env, req(token))).status).toBe(200)
  username = 'guest'
  expect((await run(env, req(token), 'review')).status).toBe(401)
  username = 'owner'
  id = 'b'
  expect((await run(env, req(token))).status).toBe(401)
  id = 'a'
  await endSession(req(token), env)
  expect((await run(env, req(token))).status).toBe(401)
  expect(net).not.toHaveBeenCalled()
})

it('validates anonymous inputs, rejects extra fields, and computes scenario deltas before inference', () => {
  expect(validMetrics(input)).toBe(true)
  expect(JSON.stringify(input)).not.toMatch(/AAPL|secret|vault/)
  expect(input.loss).toBe(15.6)
  expect(input.reserveLoss).toBe(12.5)
  expect(validMetrics({ ...input, account: 'x' })).toBe(false)
  expect(validMetrics({ ...input, top: [{ code: 'AAPL', weight: 65, quantity: 1 }] })).toBe(false)
})
const rss =
  '<rss><item><title>Apple results</title><source>Wire</source><pubDate>' +
  new Date(Date.now() - 60000).toUTCString() +
  '</pubDate><link>https://news.google.com/story</link></item></rss>'
it('only includes recent provider links', () => {
  expect(recentNews({ xml: rss }, 'AAPL')).toHaveLength(1)
  expect(recentNews({ xml: rss }, 'AAPL', Date.now() + 604800000)).toHaveLength(0)
  expect(recentNews({ xml: rss.replace('news.google.com', 'example.com') }, 'AAPL')).toHaveLength(0)
})
it('skips a second paid call if the optional news reservation fails', async () => {
  const models = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, init) => {
      if (url.startsWith('https://news.google.com/')) return new Response(rss)
      const { model } = JSON.parse(init.body)
      models.push(model)
      const data = {
        stance: 'keep',
        view: 'v',
        risk: 'r',
        comparison: 'compare',
        counter: 'c',
        trigger: 't',
        uncertainty: 'u',
        news: 'unused',
      }
      return Response.json({
        status: 'completed',
        model,
        output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(data) }] }],
      })
    }),
  )
  const report = await analyze(
    { ...input, top: [{ code: 'AAPL', weight: 65 }] },
    (_, out) => out,
    'test',
    async () => new Response(null, { status: 429 }),
  )
  expect(models).toEqual(['gpt-6.3-astra'])
  expect(report.newsStatus).toBe('quota')
  expect(report.news).toBe('')
})
