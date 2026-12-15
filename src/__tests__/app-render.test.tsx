import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import { cleanup, render, screen, fireEvent } from '@testing-library/react'
import App from '../App'

describe('App component', () => {
  beforeEach(() => {
    cleanup()
    try {
      sessionStorage.clear?.()
    } catch {}
    try {
      localStorage.clear?.()
    } catch {}
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  })

  it('renders strictly Warren Buffett Berkshire Hathaway demo data and hides private tabs when locked', () => {
    render(<App />)

    // 1. Must show public sample badge & title
    expect(screen.getAllByText('组合示例').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('投资大师')).toBeDefined()

    // 2. Must NOT render private tabs for unauthenticated visitors
    expect(screen.queryByText('持仓明细')).toBeNull()
    expect(screen.queryByText('日常金融账户')).toBeNull()

    // 3. Hero overview must display 13F sample indicators
    expect(screen.getByText('公开示例 (13F)')).toBeDefined()

    // 4. CIO Card must display Buffett sample review, NOT user specific stocks
    expect(screen.getByText(/月底复盘 · 伯克希尔 \(巴菲特\) 示范组合深度诊断/)).toBeDefined()
    expect(screen.getByText('伯克希尔重仓个股点评与投资哲学')).toBeDefined()

    // 5. Must NOT display the user's private stock reviews
    expect(screen.queryByText('NuScale Power')).toBeNull()
    expect(screen.queryByText('萨莉亚')).toBeNull()
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    window.history.replaceState(null, '', '/')
  })

  it('does not unlock Decision with legacy client state or a deep link', async () => {
    sessionStorage.setItem('portfolio-owner-unlocked-session', '1')
    sessionStorage.setItem('portfolio-owner-ui-v3', '1')
    window.history.replaceState(null, '', '/#ticker')
    const network = vi.fn(async (_url: string) => Response.json({ authenticated: false }))
    vi.stubGlobal('fetch', network)
    render(<App />)
    expect(await screen.findByText('登录我的组合')).toBeDefined()
    expect(screen.queryByText('持仓诊断')).toBeNull()
    expect(screen.queryByText('持仓明细')).toBeNull()
    expect(window.location.hash).toBe('#decision')
    expect(network.mock.calls.every((call) => String(call[0]) === '/api/auth')).toBe(true)
  })

  it('opens Decision for a verified owner and never calls a model automatically', async () => {
    const network = vi.fn(async (url: string) => {
      if (url === '/api/auth') return Response.json({ authenticated: true, user: { username: 'owner' } })
      if (url === '/api/decisions/session') return Response.json({ owner: true, ai: true })
      return Response.json({ isOwner: true, portfolio: null })
    })
    vi.stubGlobal('fetch', network)
    render(<App />)
    fireEvent.click(await screen.findByText('Decision'))
    expect(await screen.findByText('持仓诊断')).toBeDefined()
    expect(screen.getByText('持仓明细')).toBeDefined()
    expect(screen.getByText('日常金融账户')).toBeDefined()
    expect(window.location.hash).toBe('#decision')
    expect(network.mock.calls.some(([url]) => url === '/api/decisions/review')).toBe(false)
  })
})
