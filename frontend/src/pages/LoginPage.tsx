import { useState } from 'react'
import type { FormEvent } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { authApi } from '../api'
import { Button, Card, ErrorBox, Field, Spinner, inputClass } from '../components/ui'
import { useAuth } from '../lib/auth'
import { useShopName } from '../lib/shopName'

const MIN_PASSWORD = 8

/** Owner login. The very first time it asks the owner to choose a password. */
export default function LoginPage() {
  const auth = useAuth()
  const shopName = useShopName()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const next = safeNext(params.get('next'))
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  if (auth.loading) return <div className="py-20 text-center text-brand-700"><Spinner className="size-8" /></div>
  if (auth.owner) return <Navigate to={next} replace />

  const setup = auth.setupNeeded

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError('')
    if (setup) {
      if (password.length < MIN_PASSWORD) return setError(`Use at least ${MIN_PASSWORD} characters`)
      if (password !== confirm) return setError('The two passwords don’t match')
    }
    setBusy(true)
    try {
      await (setup ? authApi.setup(password) : authApi.login(password))
      await auth.refresh()
      navigate(next, { replace: true })
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-4 py-10">
      <div className="mb-6 flex items-center justify-center gap-2">
        <img src="/favicon.svg" alt="" className="size-9" />
        <span className="min-h-8 text-2xl font-bold tracking-tight">{shopName}</span>
      </div>

      <Card>
        <form onSubmit={submit} className="space-y-4">
          <div>
            <h1 className="text-lg font-bold">{setup ? 'Choose the owner password' : 'Owner login'}</h1>
            <p className="text-sm text-stone-500">
              {setup
                ? 'This protects stock, prices, orders and settings. Customers never need it.'
                : 'Log in to manage stock, orders and settings.'}
            </p>
          </div>

          <Field label={setup ? `New password (at least ${MIN_PASSWORD} characters)` : 'Password'}>
            <div className="relative">
              <input className={`${inputClass} pr-16`} type={show ? 'text' : 'password'} value={password}
                autoComplete={setup ? 'new-password' : 'current-password'} autoFocus maxLength={200}
                onChange={(e) => setPassword(e.target.value)} />
              <button type="button" onClick={() => setShow(!show)}
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded-lg px-2 py-1 text-xs font-semibold text-stone-500">
                {show ? 'Hide' : 'Show'}
              </button>
            </div>
          </Field>

          {setup && (
            <Field label="Type it again">
              <input className={inputClass} type={show ? 'text' : 'password'} value={confirm}
                autoComplete="new-password" maxLength={200} onChange={(e) => setConfirm(e.target.value)} />
            </Field>
          )}

          {error && <ErrorBox>{error}</ErrorBox>}

          <Button type="submit" className="w-full" disabled={busy || !password}>
            {busy ? <Spinner className="size-4" /> : setup ? 'Save password and continue' : 'Log in'}
          </Button>

          {setup && (
            <p className="text-xs text-stone-500">
              Write it down somewhere safe. If it’s forgotten, it can only be reset on the shop PC
              (delete <code className="font-mono">backend/data/auth.json</code> and choose a new one).
            </p>
          )}
        </form>
      </Card>

      <Link to="/catalog" className="mt-6 text-center text-sm font-semibold text-brand-700 dark:text-brand-500">
        ← Shop catalogue
      </Link>
    </div>
  )
}

/** Only go back to a page inside this app after logging in. */
function safeNext(next: string | null) {
  return next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/login') ? next : '/'
}
