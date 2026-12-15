import { useState, useEffect, useMemo, useRef } from 'react'
import {
  ArrowUpRight,
  ChartNoAxesColumnIncreasing,
  ChevronDown,
  History,
  Play,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  X,
  Plus,
  Check,
  LoaderCircle,
} from 'lucide-react'
import { formatExactMoney, aggregateHoldings } from '../lib/portfolio'
import { calculateLayerDrift, SINGLE_SECURITY_CAP } from '../lib/rebalance'
import type { Holding, BaseCurrency } from '../types'
import { Chart } from './Chart'
import {
  positions,
  ratio,
  metrics,
  scenario,
  historyReturn,
  decisionInputs,
  compare,
  type Mark,
  type Quote,
  type Review,
} from './engine'
import './desk.css'

const pct = (n: number) => (n * 100).toFixed(1) + '%'
const signed = (n: number) => (n > 0 ? '+' : '') + (n * 100).toFixed(2) + '%'
const time = (ms: number) =>
  new Date(ms).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
const key = 'portfolio:ticker:v1:'
const stance = { keep: '维持原仓', trim: '转出投资的 10%', reserve: '转出投资的 20%' }
const taps = ['持仓诊断', 'AI 决策', '复盘'] as const
type Headline = { title: string; link: string; source: string; date: string }
function read<T>(name: string, init: T): T {
  try {
    return JSON.parse(localStorage.getItem(key + name) ?? 'null') ?? init
  } catch {
    return init
  }
}
async function call(kind: string, body: object) {
  const r = await fetch('/api/decisions/' + kind, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(kind === 'review' ? 115000 : 16000),
  })
  if (r.status === 401) throw Error('登录已失效，请刷新并重新登录 owner。')
  if (!(r.headers.get('content-type') || '').includes('application/json'))
    throw Error('服务正在更新，请稍后重试。')
  if (r.status === 429) {
    const wait = r.headers.get('Retry-After')
    const seconds = wait
      ? /^\d+$/.test(wait)
        ? Number(wait)
        : Math.ceil((Date.parse(wait) - Date.now()) / 1000)
      : 0
    throw Error(seconds > 0 ? '已达请求上限。请在 ' + seconds + ' 秒后重试。' : '已达请求上限，请稍后再试。')
  }
  if (!r.ok)
    throw Error(r.status === 503 ? '服务暂不可用，请核对服务配置或模型权限。' : '未取得数据，请稍后重试。')
  return r.json()
}
function parseNews(xml: string) {
  const doc = new DOMParser().parseFromString(xml, 'text/xml')
  return Array.from(doc.querySelectorAll('item'))
    .slice(0, 8)
    .flatMap((node) => {
      const get = (name: string) => node.querySelector(name)?.textContent ?? ''
      const link = get('link'),
        source = get('source'),
        date = Date.parse(get('pubDate'))
      if (!/^https:\/\/news\.google\.com\//.test(link) || !Number.isFinite(date)) return []
      return [{ title: get('title').replace(' - ' + source, ''), link, date: time(date), source }]
    })
}

type Props = {
  holdings: Holding[]
  base: BaseCurrency
  updatedAt: string | null
  onBack: () => void
}
export default function Decisions({ holdings, base, updatedAt, onBack }: Props) {
  const money = (n: number) =>
    Math.abs(n) >= 1e9
      ? new Intl.NumberFormat('zh-CN', {
          notation: 'compact',
          style: 'currency',
          currency: base,
          maximumFractionDigits: 2,
        }).format(n)
      : formatExactMoney(n, base)
  const incomplete = holdings.filter((h) => !Number.isFinite(h.valueInBase)).length
  const unsupported = holdings.some((h) => (h.valueInBase ?? 0) < 0)
  const asOf = updatedAt ? time(Date.parse(updatedAt)) : '时间未知'
  const [withNews, setWithNews] = useState(false)
  const [ai, setAi] = useState<boolean | null>(null)
  const [codes, setCodes] = useState(() => read<Record<string, string>>('codes', {}))
  const [marks, setMarks] = useState(() => read<Mark[]>('history', []))
  const [quotes, setQuotes] = useState<Record<string, Quote>>({})
  const [failed, setFailed] = useState<string[]>([])
  const [selected, setSelected] = useState('')
  const [windowSize, setWindow] = useState(22)
  const [news, setNews] = useState<Headline[]>([])
  const [newsState, setNewsState] = useState('')
  const [tab, setTab] = useState<(typeof taps)[number]>('持仓诊断')
  const [view, setView] = useState<'组合' | '情景对比' | '快讯'>('组合')
  const [style, setStyle] = useState('balanced')
  const [drop, setDrop] = useState(20),
    [fx, setFx] = useState(0)
  const [loading, setLoading] = useState(false),
    [busy, setBusy] = useState(false)
  const [alert, setAlert] = useState(''),
    [saved, setSaved] = useState('')
  const [available, setAvailable] = useState(false)
  const [rev, setRev] = useState(0)
  const [mobile, setMobile] = useState('行情')
  const [input, setInput] = useState('')
  const editor = useRef<HTMLDialogElement>(null)
  const rows = useMemo(() => positions(holdings, codes), [holdings, codes])
  const investments = rows.filter((r) => !r.cash)
  const asset = investments.find((r) => r.id === selected) ?? investments[0]
  const code = asset?.code ?? ''
  const quote = quotes[code],
    points = quote?.points.slice(-windowSize) ?? []
  const change = historyReturn(points),
    last = points.at(-1)
  const m = metrics(rows, drop, fx, base)
  const mode = 'owner:' + base
  const log = marks.filter((i) => i.mode === mode)
  const drift = calculateLayerDrift(aggregateHoldings(holdings), m.total)
  const request = decisionInputs(
    rows,
    drop,
    fx,
    base,
    style,
    drift.map((d) => Math.round(d.currentWeight * 1000) / 10),
    updatedAt,
    withNews,
  )
  const canReview = m.total > 0 && !unsupported && !incomplete
  const newsCodes = request.top.map((t) => t.code).filter(Boolean)
  const review = log.find(
    (i) =>
      i.review &&
      i.withNews === withNews &&
      i.updatedAt === updatedAt &&
      JSON.stringify(i.layers) === JSON.stringify(request.layers) &&
      i.drop === drop &&
      i.fx === fx &&
      i.style === style &&
      JSON.stringify(i.rows) === JSON.stringify(rows),
  )?.review
  const codesKey = JSON.stringify(
    [...new Set([code, ...investments.map((a) => a.code)].filter(Boolean))].slice(0, 20).sort(),
  )
  const canQuery = available
  const riskSeries = Array.from({ length: 41 }, (_, i) => ({
    date: '−' + i + '%',
    price: scenario(rows, i, fx, 0, base),
  }))
  const sampleNotice = '我的组合'
  function save<T>(name: string, value: T) {
    try {
      localStorage.setItem(key + name, JSON.stringify(value))
      return true
    } catch {
      setAlert('浏览器无法保存。当前操作只在本页生效。')
      return false
    }
  }
  function record(result?: Review) {
    const entry: Mark = {
      time: Date.now(),
      rows,
      mode,
      drop,
      fx,
      style,
      layers: request.layers,
      withNews,
      updatedAt,
      review: result,
    }
    const next = [entry, ...marks].slice(0, 180)
    setMarks(next)
    if (save('history', next)) setSaved('已记录 ' + time(entry.time))
  }
  useEffect(() => {
    let gone = false
    call('session', {})
      .then((r) => {
        if (!gone && r.owner) {
          setAi(r.ai)
        }
      })
      .catch(() => {
        if (!gone) setAi(false)
      })
    return () => {
      gone = true
    }
  }, [])
  useEffect(() => {
    let dead = false
    const list: string[] = JSON.parse(codesKey)
    setQuotes({})
    setFailed([])
    setLoading(false)
    if (!canQuery || !list.length) return
    setLoading(true)
    const pool = async () => {
      while (list.length && !dead) {
        const symbol = list.shift()!
        try {
          const q = await call('prices', { code: symbol })
          if (!dead) setQuotes((old) => ({ ...old, [symbol]: q }))
        } catch {
          if (!dead) setFailed((old) => [...old, symbol])
        }
      }
    }
    void Promise.all([pool(), pool(), pool()]).then(() => {
      if (!dead) setLoading(false)
    })
    return () => {
      dead = true
    }
  }, [codesKey, canQuery, rev])
  useEffect(() => {
    let dead = false
    setNews([])
    setNewsState('')
    if (!canQuery || !code) return
    setNewsState('正在查找相关报道…')
    call('news', { code })
      .then((result) => {
        if (dead) return
        const articles = Array.isArray(result.items)
          ? result.items
              .filter((item: { link: string }) =>
                /^https:\/\/([a-z]+\.)?finance\.yahoo\.com\//.test(item.link),
              )
              .map((item: Headline & { at: number }) => ({ ...item, date: time(item.at) }))
          : parseNews(result.xml)
        setNews(articles)
        setNewsState(articles.length ? '' : '近七天未找到匹配的报道。')
      })
      .catch(() => {
        if (!dead) setNewsState('新闻源暂不可用，可稍后刷新。')
      })
    return () => {
      dead = true
    }
  }, [code, canQuery, rev])
  async function analyze() {
    if (busy || !canReview || !ai) return
    setBusy(true)
    setAlert('')
    setSaved('')
    try {
      const res: Review = await call('review', request)
      record(res)
    } catch (e) {
      setAlert(e instanceof Error ? e.message : '分析未完成。')
    } finally {
      setBusy(false)
    }
  }
  function choose(id: string) {
    setSelected(id)
    setMobile('行情')
    setView('组合')
  }
  function edit() {
    setInput(code)
    editor.current?.showModal()
  }
  function seeNews() {
    setView('快讯')
    setMobile('行情')
  }
  const listTitle = sampleNotice + ' · ' + base
  const marketInfo = canQuery
    ? newsState || news[0]?.title || '选择股票查看快讯'
    : '关联代码后可按需查询公开行情与新闻'
  return (
    <section className="dc" lang="zh-CN" data-mobile={mobile}>
      <header className="dc-wire">
        <button onClick={seeNews}>
          <i />
          市场快讯
        </button>
        <button onClick={seeNews}>
          <b>{code}</b>
          <span>{marketInfo}</span>
          <ArrowUpRight />
        </button>
        <a href="#portfolio">
          返回组合 <ArrowUpRight />
        </a>
      </header>
      <nav className="dc-mobile">
        {['持仓', '行情', '决策'].map((name) => (
          <button key={name} aria-pressed={mobile === name} onClick={() => setMobile(name)}>
            {name}
          </button>
        ))}
      </nav>
      <div className="dc-grid">
        <aside className="dc-side">
          <div className="dc-logo">
            <ChartNoAxesColumnIncreasing />
            Decision <small>投资决策</small>
          </div>
          <div className="dc-row">
            <h2>{listTitle}</h2>
            <small>{String(investments.length).padStart(2, '0')}</small>
          </div>
          <div className="dc-watch">
            {investments.map((r) => {
              const q = quotes[r.code],
                p = q?.points.slice(-windowSize) ?? [],
                move = historyReturn(p)
              return (
                <button key={r.id} aria-pressed={asset?.id === r.id} onClick={() => choose(r.id)}>
                  <span>
                    <b>{r.code || r.name}</b>
                    <small>{r.code ? r.name : r.currency}</small>
                  </span>
                  <Chart points={p} mini />
                  <span>
                    <b>{q ? q.points.at(-1)?.price.toFixed(2) : pct(ratio(r.value, m.total))}</b>
                    <small data-dir={move === null ? '' : move >= 0 ? 'up' : 'down'}>
                      {move === null ? (failed.includes(r.code) ? '暂缺报价' : '组合占比') : signed(move)}
                    </small>
                  </span>
                </button>
              )
            })}
          </div>
          {!investments.length && <p>暂无可用的投资记录。可在持仓页添加股票或基金。</p>}
          <section className="dc-controls">
            <h2>模拟设置</h2>
            <label>
              分析风格
              <span>
                <select disabled={busy} value={style} onChange={(e) => setStyle(e.target.value)}>
                  <option value="balanced">均衡型</option>
                  <option value="defensive">防守型</option>
                </select>
                <ChevronDown />
              </span>
            </label>
            <label>
              投资价格跌幅
              <span>
                <select disabled={busy} value={drop} onChange={(e) => setDrop(+e.target.value)}>
                  {[0, 10, 20, 30, 40].map((n) => (
                    <option key={n} value={n}>
                      {n ? '下跌 ' + n + '%' : '不变'}
                    </option>
                  ))}
                </select>
                <ChevronDown />
              </span>
            </label>
            <label>
              外币兑{base}跌幅
              <span>
                <select disabled={busy} value={fx} onChange={(e) => setFx(+e.target.value)}>
                  {[0, 5, 10, 15, 20].map((n) => (
                    <option key={n} value={n}>
                      {n ? '下跌 ' + n + '%' : '不变'}
                    </option>
                  ))}
                </select>
                <ChevronDown />
              </span>
            </label>
            <a href="#holdings">
              编辑持仓 <ArrowUpRight />
            </a>
          </section>
        </aside>
        <section className="dc-middle">
          <div className="dc-box dc-chart">
            <div className="dc-row dc-start">
              <div>
                <h1>
                  {last ? asset?.name : '组合压力测试'}{' '}
                  {asset && <small>{last ? code : code || asset.name}</small>}
                </h1>
                {last ? (
                  <div className="dc-price">
                    {last.price.toLocaleString('en-US', {
                      maximumFractionDigits: 2,
                      minimumFractionDigits: 2,
                    })}
                    <span data-dir={change !== null && change >= 0 ? 'up' : 'down'}>
                      {change !== null ? signed(change) : '—'}
                    </span>
                  </div>
                ) : (
                  <div className="dc-price">
                    {money(m.total)}
                    <span>组合估值</span>
                  </div>
                )}
              </div>
              <div className="dc-meta">
                {asset && (
                  <button onClick={edit} disabled={busy}>
                    <Plus />
                    {code ? '更改代码' : '关联代码'}
                  </button>
                )}
                <small>{last ? quote.currency + ' · ' + last.date : base + ' · 情景推演'}</small>
                {last && (
                  <div>
                    {[
                      [5, '5 日'],
                      [22, '1 月'],
                      [66, '3 月'],
                    ].map(([n, name]) => (
                      <button key={n} aria-pressed={windowSize === n} onClick={() => setWindow(Number(n))}>
                        {name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
            {last ? (
              <Chart points={points} key={code + windowSize} unit={quote.currency} />
            ) : (
              <Chart points={riskSeries} unit={base} />
            )}
            <div className="dc-row dc-caption">
              <span>
                <i />
                {last ? (quote.snapshot ? '历史快照' : '日线报价') : '假设投资下跌后的总额'}
              </span>
              <span>
                {last
                  ? quote.snapshot
                    ? loading
                      ? '正在更新行情'
                      : 'Yahoo Finance · 快照未更新'
                    : 'Yahoo Finance · 可能延迟'
                  : loading
                    ? '行情载入中'
                    : failed.includes(code)
                      ? '报价获取失败，图为情景推演'
                      : '横轴为假设跌幅，非预测'}
              </span>
            </div>
            {code && !canQuery && (
              <button className="dc-query" onClick={() => setAvailable(true)}>
                允许查询所选及前 20 项代码 · Yahoo Finance 与 Google 新闻
              </button>
            )}
          </div>
          <div className="dc-box dc-book">
            <div className="dc-tabs">
              {(['组合', '情景对比', '快讯'] as const).map((t) => (
                <button key={t} onClick={() => setView(t)} aria-pressed={view === t}>
                  {t}
                </button>
              ))}
              <small>{sampleNotice}</small>
            </div>
            {view === '组合' ? (
              <>
                <div className="dc-metrics">
                  {[
                    ['组合估值', money(m.total)],
                    ['情景损失', money(m.loss)],
                    ['可用现金', money(m.cash)],
                  ].map(([label, v]) => (
                    <div key={label}>
                      <small>{label}</small>
                      <strong>{v}</strong>
                    </div>
                  ))}
                </div>
                <div className="dc-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>资产</th>
                        <th>计价</th>
                        <th>折合{base}</th>
                        <th>占比</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => (
                        <tr key={r.id}>
                          <td>
                            {r.cash ? (
                              r.name
                            ) : (
                              <button onClick={() => choose(r.id)}>{r.code || r.name}</button>
                            )}
                          </td>
                          <td>{r.currency}</td>
                          <td>{money(r.value)}</td>
                          <td>{pct(ratio(r.value, m.total))}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!rows.length && <a href="#portfolio">回到组合添加持仓 →</a>}
                </div>
                <div className="dc-row dc-bottom">
                  <span>投资仓位 {pct(ratio(m.invested, m.total))}</span>
                  <span>{'组合估值 · ' + asOf}</span>
                </div>
              </>
            ) : view === '情景对比' ? (
              <div className="dc-scroll dc-text">
                <p>
                  投资价格下跌 {drop}%，外币兑{base}下跌 {fx}%。先按比例模拟卖出并保留{base}，忽略税费。
                </p>
                {[0, 0.1, 0.2].map((f) => {
                  const result = scenario(rows, drop, fx, f, base)
                  return (
                    <div key={f} className="dc-option">
                      <div className="dc-row">
                        <b>{f ? '转出投资的 ' + f * 100 + '%' : '维持原仓'}</b>
                        <span>{money(result)}</span>
                      </div>
                      <progress value={ratio(result, m.total)} max="1" />
                    </div>
                  )
                })}
                <p>这是单次下跌情景。提高现金比例也会减少上涨时的收益。</p>
              </div>
            ) : (
              <div className="dc-scroll dc-text">
                {!canQuery || !code ? (
                  <p>请先关联股票代码，再允许查询行情。</p>
                ) : newsState ? (
                  <>
                    <p>{newsState}</p>
                    {!newsState.startsWith('正在') && (
                      <a
                        className="dc-link"
                        rel="noreferrer"
                        target="_blank"
                        href={
                          'https://news.google.com/search?' +
                          new URLSearchParams({ q: code + (code.endsWith('.T') ? ' 株価' : ' stock') })
                        }
                      >
                        在 Google 新闻查看 {code} ↗
                      </a>
                    )}
                  </>
                ) : (
                  news.map((a) => (
                    <a className="dc-story" key={a.link} target="_blank" rel="noreferrer" href={a.link}>
                      {a.title}
                      <small>
                        {a.source} · {a.date} ·{' '}
                        {a.link.startsWith('https://news.google.com/') ? 'Google 新闻' : 'Yahoo Finance'} ↗
                      </small>
                    </a>
                  ))
                )}
              </div>
            )}
          </div>
        </section>
        <aside className="dc-box dc-right">
          <div className="dc-tabs">
            {taps.map((t) => (
              <button key={t} onClick={() => setTab(t)} aria-pressed={tab === t}>
                {t}
              </button>
            ))}
          </div>
          <div className="dc-row dc-strip">
            <span>
              {tab === '复盘'
                ? log.length + ' 条记录'
                : tab === 'AI 决策'
                  ? 'GPT-6.3 Astra'
                  : '组合分析 · ' + base}
            </span>
            <span>{style === 'balanced' ? '均衡型' : '防守型'}</span>
          </div>
          <div className="dc-flow">
            {tab === '持仓诊断' ? (
              <>
                <article>
                  <h3>
                    <SlidersHorizontal />
                    组合压力测试
                  </h3>
                  <strong className="dc-big">{money(m.total - m.loss)}</strong>
                  <p>
                    投资价格下跌 {drop}%，外币兑{base}下跌 {fx}% 后，组合估值减少{' '}
                    <b>{pct(ratio(m.loss, m.total))}</b>。
                  </p>
                  <button
                    className="dc-link"
                    onClick={() => {
                      setView('情景对比')
                      setMobile('行情')
                    }}
                  >
                    比较三种仓位 <ArrowUpRight />
                  </button>
                </article>
                <article>
                  <h3>
                    <ChartNoAxesColumnIncreasing />
                    持仓分布
                  </h3>
                  {[
                    [m.largest, '最大单项投资'],
                    [m.exposure, '外币计价'],
                    [m.cash, '可用现金'],
                  ].map(([v, label]) => (
                    <div className="dc-option" key={label}>
                      <div className="dc-row">
                        <span>{label}</span>
                        <b>{pct(ratio(Number(v), m.total))}</b>
                      </div>
                      <progress max="1" value={ratio(Number(v), m.total)} />
                    </div>
                  ))}
                  <p>
                    {ratio(m.largest, m.total) > SINGLE_SECURITY_CAP ? '最大单项超过 15% 参考线。' : ''}
                    计价币种不等于底层外汇敞口。
                  </p>
                </article>
                <article>
                  <h3>
                    <ShieldCheck />
                    分层配置 · 相对默认目标
                  </h3>
                  {drift.map((d) => (
                    <div key={d.layer} className="dc-option">
                      <div className="dc-row">
                        <span>
                          {
                            { Core: '核心仓', Satellite: '卫星仓', Defensive: '防御仓', Cash: '现金' }[
                              d.layer
                            ]
                          }{' '}
                          {pct(d.currentWeight)}
                        </span>
                        <b>
                          {d.driftAbsolute > 0 ? '+' : ''}
                          {(100 * d.driftAbsolute).toFixed(1)} 个百分点
                        </b>
                      </div>
                      <progress max="1" value={d.currentWeight} />
                    </div>
                  ))}
                  <p>默认目标为核心仓 60%、卫星仓 20%、防御仓 15%、现金 5%。</p>
                </article>
              </>
            ) : tab === 'AI 决策' ? (
              <>
                <article>
                  <h3>
                    <ShieldCheck />
                    组合决策 · GPT-6.3 Astra
                  </h3>
                  <p>
                    按当前组合估值，比较维持、转出投资的 10% 和 20% 至 {base} 现金。这里只做模拟，不会下单。
                  </p>
                  <div className="dc-options">
                    {(
                      [
                        ['维持原仓', request.loss],
                        ['转出 10%', request.trimLoss],
                        ['转出 20%', request.reserveLoss],
                      ] as const
                    ).map(([label, value]) => (
                      <div className="dc-row" key={label}>
                        <span>{label}</span>
                        <b>情景损失 {value.toFixed(1)}%</b>
                      </div>
                    ))}
                  </div>
                  <p>默认向 OpenAI 提交匿名占比、估值时效和情景参数，不含账户、数量和金额。</p>
                  <label className="dc-news-opt">
                    <input
                      type="checkbox"
                      checked={withNews}
                      disabled={busy || !investments.slice(0, 3).some((r) => r.code)}
                      onChange={(e) => setWithNews(e.target.checked)}
                    />
                    加入前三大持仓的近 7 天新闻
                  </label>
                  <p>
                    {withNews
                      ? '查询 ' +
                        (newsCodes.join('、') || '无可用代码') +
                        '。向 Google 新闻或 Yahoo Finance 查询代码，并将代码与标题交给 OpenAI。GPT-6 Luna 筛选后交给 Astra 分析。'
                      : '勾选后才会向外部服务提供前三大持仓中的可用代码。'}
                  </p>
                  <p>
                    本次{withNews ? '最多 2 次' : ' 1 次'}模型调用 · 每分钟 6 次，每天 24 次。只在点击时计费。
                  </p>
                  {!canReview && <p>请先核对是否有空组合、缺少估值或负仓位。</p>}
                  {ai === false ? (
                    <p>请刷新后重新登录 owner。若仍不可用，请检查模型配置。</p>
                  ) : (
                    <button className="dc-primary" disabled={busy || !canReview || !ai} onClick={analyze}>
                      {busy ? <LoaderCircle className="dc-turn" /> : <Play />}
                      {busy ? '正在分析，请保持页面打开…' : ai === null ? '核对权限…' : '生成决策分析'}
                    </button>
                  )}
                </article>
                {alert && <p role="alert">{alert}</p>}
                {review && (
                  <article>
                    <small>
                      {time(Date.parse(review.at))} · {review.model}
                    </small>
                    <h3>模拟方案 · {stance[review.stance]}</h3>
                    <p>{review.view}</p>
                    <h4>三种方案的取舍</h4>
                    <p>{review.comparison}</p>
                    {withNews && (
                      <>
                        <h4>新闻与持仓</h4>
                        <p>
                          {review.news ||
                            (review.newsStatus === 'quota'
                              ? '已保留本次组合分析额度，跳过新闻筛选。'
                              : review.newsStatus === 'unavailable'
                                ? '新闻筛选暂不可用，本次只分析仓位。'
                                : '未找到可核实的相关标题，本次只分析仓位。')}
                        </p>
                        {!!review.sources?.length && (
                          <small>{review.newsModel} · 仅核对标题，请查看原文</small>
                        )}
                        {review.sources?.map(
                          (a, index) =>
                            /^https:\/\/(news\.google\.com|([a-z]+\.)?finance\.yahoo\.com)\//.test(
                              a.link,
                            ) && (
                              <a
                                key={a.link + index}
                                className="dc-source"
                                href={a.link}
                                target="_blank"
                                rel="noreferrer"
                              >
                                [{index + 1}] {a.code} · {a.date} · {a.source} · {a.title} ↗
                              </a>
                            ),
                        )}
                      </>
                    )}
                    <h4>需要核实</h4>
                    <p>{review.risk}</p>
                    <h4>反方观点</h4>
                    <p>{review.counter}</p>
                    <h4>何时重新评估</h4>
                    <p>{review.trigger}</p>
                    <h4>数据局限</h4>
                    <p>{review.uncertainty}</p>
                    <button
                      className="dc-link"
                      onClick={() => {
                        setView('情景对比')
                        setMobile('行情')
                      }}
                    >
                      查看情景对比 ↗
                    </button>
                  </article>
                )}
              </>
            ) : (
              <>
                <article>
                  <h3>
                    <History />
                    本机记录
                  </h3>
                  <p>保留最近 180 条快照与 AI 分析。估值变化可能包括出入金，不等于投资回报。</p>
                  <button className="dc-link" onClick={() => record()} disabled={busy || !m.total}>
                    ＋ 记录当前组合
                  </button>
                </article>
                {log.map((entry) => {
                  const diff = compare(entry, rows)
                  return (
                    <article key={entry.time}>
                      <small>
                        {time(entry.time)} · 投资 −{entry.drop}% · 外币 −{entry.fx}%
                      </small>
                      <h3>{entry.review ? stance[entry.review.stance] : '组合快照'}</h3>
                      <p>
                        {diff
                          ? '记录时 ' + money(diff.original) + '，至今变动 ' + money(diff.diff) + '。'
                          : '持仓构成已变化，无法直接对比。'}
                      </p>
                      {entry.review && (
                        <>
                          <p>{entry.review.view}</p>
                          <details>
                            <summary>查看核实项与反方观点</summary>
                            <p>{entry.review.comparison}</p>
                            <p>{entry.review.news}</p>
                            <p>{entry.review.risk}</p>
                            <p>{entry.review.counter}</p>
                            <p>{entry.review.trigger}</p>
                            <p>{entry.review.uncertainty}</p>
                          </details>
                        </>
                      )}
                    </article>
                  )
                })}
              </>
            )}
            {alert && tab !== 'AI 决策' && <p role="alert">{alert}</p>}
          </div>
          <div className="dc-safe">
            <ShieldCheck />
            复盘保存在本机 · 不执行交易
          </div>
        </aside>
      </div>
      <footer className="dc-foot">
        <div>
          <b>
            <i />
            {sampleNotice}
          </b>
          <small>
            {incomplete
              ? incomplete + ' 项缺少估值，未计入'
              : unsupported
                ? '含负仓位，暂停 AI 分析'
                : '已排除日常账户 · ' + base}
          </small>
        </div>
        <span role="status">{saved}</span>
        <button
          className="dc-icon"
          disabled={loading || !canQuery}
          title="刷新行情，数据缓存 15 分钟"
          aria-label="刷新行情"
          onClick={() => setRev((v) => v + 1)}
        >
          <RefreshCw className={loading ? 'dc-turn' : ''} />
        </button>
        <button disabled={busy} onClick={onBack}>
          返回组合
        </button>
        <button
          className="dc-primary"
          onClick={() => {
            setTab('AI 决策')
            setMobile('决策')
          }}
        >
          <Play />
          AI 决策
        </button>
      </footer>
      <dialog ref={editor} aria-label="关联行情代码">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (asset) {
              const next = { ...codes, [asset.id]: input.trim().toUpperCase() }
              setCodes(next)
              save('codes', next)
              setAvailable(false)
            }
            editor.current?.close()
          }}
        >
          <div className="dc-row">
            <h2>关联行情代码</h2>
            <button type="button" aria-label="关闭" onClick={() => editor.current?.close()}>
              <X />
            </button>
          </div>
          <p>{asset?.name} · 仅用于查看报价，留空可取消关联。</p>
          <input
            aria-label="股票代码"
            placeholder="例如 7203.T 或 AAPL"
            maxLength={14}
            pattern="[a-zA-Z0-9][a-zA-Z0-9.\-]{0,13}"
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />
          <button className="dc-primary">
            <Check />
            保存在本机
          </button>
        </form>
      </dialog>
    </section>
  )
}
