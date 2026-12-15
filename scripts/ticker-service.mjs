const cache = new Map()

let requests = []
export async function publicData(kind, code) {
  const key = kind + code
  const hit = cache.get(key)
  if (hit?.until > Date.now()) return hit.value

  requests = requests.filter((t) => Date.now() - t < 60000)
  if (requests.length >= 42) throw Error('busy')
  requests.push(Date.now())

  const jp = code.endsWith('.T')
  const url =
    kind === 'prices'
      ? 'https://query1.finance.yahoo.com/v8/finance/chart/' + code + '?range=3mo&interval=1d'
      : 'https://news.google.com/rss/search?' +
        new URLSearchParams({
          q: code + ' ' + (jp ? '株価' : 'stock') + ' when:7d',
          hl: jp ? 'ja' : 'en-US',
          gl: jp ? 'JP' : 'US',
          ceid: jp ? 'JP:ja' : 'US:en',
        })
  const options = {
    signal: AbortSignal.timeout(kind === 'news' ? 5200 : 12000),
    headers: { 'User-Agent': 'Mozilla/5.0 Portfolio/1.0' },
    redirect: 'manual',
  }
  const response = await fetch(url, options).catch(() => null)
  let value
  if (kind === 'prices') {
    if (!response?.ok) throw Error('upstream-' + (response?.status || 500))

    const item = (await response.json()).chart.result[0]
    const { currency, exchangeTimezoneName, symbol } = item.meta
    if (symbol.toUpperCase() !== code) throw Error('symbol mismatch')
    const date = new Intl.DateTimeFormat('sv-SE', { timeZone: exchangeTimezoneName })
    const prices = item.indicators.quote[0].close
    const points = item.timestamp.flatMap((t, i) =>
      Number.isFinite(prices[i]) && prices[i] > 0 ? [{ date: date.format(t * 1000), price: prices[i] }] : [],
    )
    if (!points.length) throw Error('empty')
    value = { currency, points: points.slice(-70) }
  } else {
    const raw = response?.ok ? await response.text().catch(() => '') : ''
    if (raw.includes('<rss') && raw.includes('<item>')) value = { xml: raw.slice(0, 500000) }
    else {
      // Company headlines only. ADR prices are never substituted for Tokyo quotes.
      const issuer = code === '7203.T' ? 'TM' : code === '6758.T' ? 'SONY' : code
      const fallback = await fetch(
        'https://query1.finance.yahoo.com/v1/finance/search?' +
          new URLSearchParams({ q: issuer, newsCount: '8', quotesCount: '0' }),
        { ...options, signal: AbortSignal.timeout(7500) },
      )
      if (!fallback.ok) throw Error('upstream-' + fallback.status)
      const articles = (await fallback.json()).news || []
      value = {
        items: articles
          .filter(
            (a) =>
              a.relatedTickers?.includes(issuer) &&
              /^https:\/\/([a-z]+\.)?finance\.yahoo\.com\//.test(a.link) &&
              typeof a.title === 'string' &&
              a.providerPublishTime * 1000 > Date.now() - 604800000 &&
              a.providerPublishTime * 1000 <= Date.now(),
          )
          .slice(0, 8)
          .map((a) => ({
            title: a.title.slice(0, 280),
            source: String(a.publisher || 'Yahoo Finance').slice(0, 100),
            link: a.link,
            at: a.providerPublishTime * 1000,
          })),
      }
    }
  }
  if (cache.size > 100) cache.delete(cache.keys().next().value)
  cache.set(key, { value, until: Date.now() + 900000 })
  return value
}

const format = {
  type: 'json_schema',
  name: 'review',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['view', 'risk', 'counter', 'stance'],
    properties: {
      view: { type: 'string' },
      risk: { type: 'string' },
      counter: { type: 'string' },
      stance: { type: 'string', enum: ['keep', 'trim', 'reserve'] },
    },
  },
}

// Only call after reserving both durable quotas.
export async function analyze(data, reply, key) {
  if (!key) return reply(503, {})
  const result = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(35000),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
    body: JSON.stringify({
      model: 'gpt-6-luna',
      store: false,
      max_output_tokens: 900,
      reasoning: { effort: 'none' },
      instructions:
        '用简体中文写组合压力测试复盘，仅限模拟比较。invested 为可动用资产中投资占比，largest 为最大单条投资记录占比（可能是整类基金），foreign 为外币计价占比，fx 为假设外币兑基准币种贬值百分比，drawdown 为假设投资跌幅，loss 为叠加汇率情景后总损失比例，前述数字单位均为百分比。base 为基准币种，layers 依次是核心仓、卫星仓、防御仓、现金占比，参考比例分别为60%、20%、15%、5%。sample 为真时说明是公开示例。horizon 为模拟风格。只使用输入事实，不能假设行情、行业、个人目标或推荐买卖证券。view 解释主要风险，risk 给一个可核实的问题，counter 说明反方理由，每项不超过60字。stance 选择用于模拟的资金安排，keep 保持仓位，trim 将投资部分的10%转成现金，reserve 转出20%，不执行交易。',
      input: JSON.stringify(data),
      text: { format },
    }),
  })
  if (!result.ok) {
    if (result.status === 429) return reply(429, {}, result.headers.get('retry-after'))
    return reply([401, 403, 404].includes(result.status) ? 503 : 502, {})
  }
  const raw = await result.json()
  if (raw.status !== 'completed') return reply(502, {})
  const item = raw.output.find((i) => i.type === 'message')?.content?.find((i) => i.type === 'output_text')
  const { view, risk, counter, stance } = JSON.parse(item.text)
  if (
    ![view, risk, counter].every((v) => typeof v === 'string' && v.length > 0 && v.length <= 450) ||
    !['keep', 'trim', 'reserve'].includes(stance)
  )
    return reply(502, {})
  return reply(200, { view, risk, counter, stance, at: new Date().toISOString(), model: raw.model })
}
