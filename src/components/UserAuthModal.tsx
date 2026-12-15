import { useEffect, useState, type FormEvent } from 'react'
import { Lock, LogOut, ShieldCheck, X } from 'lucide-react'
import { loginOwner, logoutOwner } from '../lib/auth'

interface UserAuthModalProps {
  isOpen: boolean
  isUnlocked: boolean
  onClose: () => void
  onUnlockSuccess: () => void
  onLockVault: () => void
}
export function UserAuthModal({
  isOpen,
  isUnlocked,
  onClose,
  onUnlockSuccess,
  onLockVault,
}: UserAuthModalProps) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (isOpen) setError('')
  }, [isOpen])
  if (!isOpen) return null
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    setBusy(true)
    setError('')
    try {
      if (isUnlocked) {
        await logoutOwner()
        onLockVault()
      } else {
        const code = String(new FormData(form).get('password') || '')
        if (!(await loginOwner(code))) {
          setError('访问码无效或登录服务暂不可用。')
          return
        }
        form.reset()
        onUnlockSuccess()
      }
      onClose()
    } catch {
      setError(isUnlocked ? '退出失败，请重试。' : '连接失败，请重试。')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4"
      onClick={(e) => {
        if (!busy && e.target === e.currentTarget) onClose()
      }}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-label="Owner 登录"
        onSubmit={submit}
        method="post"
        className="w-full max-w-[390px] rounded-2xl bg-card border p-6 shadow-lg space-y-5"
      >
        <div className="flex items-center justify-between">
          <h2 className="inline-flex items-center gap-2 font-semibold">
            <ShieldCheck size={19} /> Portfolio · Owner
          </h2>
          <button type="button" disabled={busy} onClick={onClose} aria-label="关闭">
            <X size={18} />
          </button>
        </div>
        {isUnlocked ? (
          <p className="text-sm">已登录 owner。退出会同时锁定持仓与 Decision。</p>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              用原 Ticker 个人访问码登录，解锁我的组合和 Decision。仅在个人设备上使用，登录有效期 30 天。
            </p>
            <input
              readOnly
              name="username"
              autoComplete="username"
              aria-label="用户名"
              value="owner"
              className="rounded-lg bg-muted px-3 py-2 w-full text-sm"
            />
            <input
              required
              name="password"
              type="password"
              placeholder="个人访问码"
              aria-label="个人访问码"
              autoComplete="current-password"
              className="rounded-lg border px-3 py-2 w-full text-sm"
            />
          </>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <button
          disabled={busy}
          type="submit"
          className="w-full inline-flex items-center justify-center gap-2 rounded-lg text-white bg-[#c74937] p-2.5 text-sm"
        >
          {isUnlocked ? <LogOut size={16} /> : <Lock size={16} />}
          {busy ? '处理中…' : isUnlocked ? '退出并锁定' : '登录我的组合'}
        </button>
      </form>
    </div>
  )
}
