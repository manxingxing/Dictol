import { useState } from 'react'
import { Eye, EyeOff, LoaderCircle } from 'lucide-react'

import appIconUrl from '@/assets/icon_320x320.png'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { loginWithToken } from './api'

type AuthGateProps = {
  onAuthenticated: () => void
}

export function AuthGate({ onAuthenticated }: AuthGateProps): React.JSX.Element {
  const [token, setToken] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    const trimmed = token.trim()
    if (!trimmed) {
      setErrorMessage('请输入访问密码。')
      return
    }
    setSubmitting(true)
    setErrorMessage('')
    try {
      await loginWithToken(trimmed)
      onAuthenticated()
    } catch (error) {
      setErrorMessage(
        error instanceof Error && error.message ? error.message : '验证失败，请稍后重试。'
      )
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="relative flex min-h-dvh flex-col justify-center bg-background px-6 py-10 pt-[calc(2.5rem+env(safe-area-inset-top))] pb-[calc(2.5rem+env(safe-area-inset-bottom))]">
      <div className="mx-auto w-full max-w-sm">
        <img alt="Dictol" className="mb-5 size-11 rounded-xl" src={appIconUrl} />
        <h1 className="text-xl font-semibold tracking-tight text-foreground">连接词典服务</h1>
        <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
          当前服务已启用访问保护，请输入桌面端设置的访问密码。
        </p>

        <form className="mt-6 space-y-4" onSubmit={(event) => void handleSubmit(event)}>
          <div className="space-y-1.5">
            <Label className="text-xs font-medium text-muted-foreground" htmlFor="web-auth-token">
              访问密码
            </Label>
            <div className="relative">
              <Input
                autoCapitalize="none"
                autoComplete="current-password"
                autoCorrect="off"
                autoFocus
                className="h-11 rounded-[10px] border-[var(--border-strong)] bg-card pr-10 font-mono text-base tracking-wider shadow-none"
                disabled={submitting}
                enterKeyHint="go"
                id="web-auth-token"
                onChange={(event) => {
                  setToken(event.target.value)
                  if (errorMessage) setErrorMessage('')
                }}
                placeholder="输入访问密码"
                spellCheck={false}
                type={showPassword ? 'text' : 'password'}
                value={token}
              />
              <Button
                aria-label={showPassword ? '隐藏密码' : '显示密码'}
                className="absolute right-1 top-1/2 size-9 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                onClick={() => setShowPassword((prev) => !prev)}
                size="icon"
                type="button"
                variant="ghost"
              >
                {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </Button>
            </div>
            {errorMessage && (
              <p className="text-xs text-destructive" role="alert">
                {errorMessage}
              </p>
            )}
          </div>

          <Button
            className="h-11 w-full rounded-lg text-sm font-medium"
            disabled={submitting}
            type="submit"
          >
            {submitting && <LoaderCircle className="mr-2 size-4 animate-spin" />}
            进入词典
          </Button>
        </form>

        <p className="mt-5 border-t border-border pt-4 text-xs text-muted-foreground">
          验证通过后将保存在当前浏览器中，可通过桌面端关闭或重置密码使旧会话失效。
        </p>
      </div>
    </div>
  )
}
