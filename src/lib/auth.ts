import { isOwnerSessionUnlocked, setOwnerSessionUnlocked } from './storage'

export function getAuthenticatedUsername() {
  return isOwnerSessionUnlocked() ? 'owner' : null
}

export async function hasOwnerSession() {
  try {
    const res = await fetch('/api/auth', { cache: 'no-store' })
    if (!res.ok) return false
    const data = await res.json()
    return data.authenticated === true && data.user?.username === 'owner'
  } catch {
    return false
  }
}

async function auth(body: object) {
  return fetch('/api/auth', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
  })
}
export async function loginOwner(code: string) {
  const res = await auth({ username: 'owner', password: code.trim() })
  if (!res.ok) return false
  const data = await res.json()
  return data.success === true && data.user?.username === 'owner'
}
export async function logoutOwner() {
  const res = await auth({ action: 'logout' })
  if (!res.ok || !(await res.json()).success) throw Error('无法退出，请重试')
  setOwnerSessionUnlocked(false)
  try {
    localStorage.setItem('portfolio:locked', String(Date.now()))
  } catch {}
}
