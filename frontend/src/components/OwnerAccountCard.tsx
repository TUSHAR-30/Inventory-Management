import { useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { authApi } from '../api'
import { useAuth } from '../lib/auth'
import { Button, Card, ErrorBox, Field, Spinner, inputClass } from './ui'

const MIN_PASSWORD = 8

/** Settings: the customer link, change password, log out. */
export function OwnerAccountCard() {
  const auth = useAuth()
  const navigate = useNavigate()
  const [changing, setChanging] = useState(false)
  const [form, setForm] = useState({ current: '', next: '', confirm: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const catalogUrl = `${window.location.origin}/catalog`

  async function change(e: FormEvent) {
    e.preventDefault()
    setError('')
    if (form.next.length < MIN_PASSWORD) return setError(`Use at least ${MIN_PASSWORD} characters`)
    if (form.next !== form.confirm) return setError('The two new passwords don’t match')
    setBusy(true)
    try {
      await authApi.changePassword(form.current, form.next)
      setForm({ current: '', next: '', confirm: '' })
      setChanging(false)
      setNotice('Password changed. Every other phone has been logged out.')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function logout() {
    // Leave the owner screens first; otherwise they'd send us to the login page.
    navigate('/catalog', { replace: true })
    await auth.logout()
  }

  return (
    <Card className="space-y-3 text-sm">
      <p className="font-semibold">Owner account</p>

      <div className="rounded-xl bg-stone-50 p-3 dark:bg-stone-800/50">
        <p className="mb-1 font-medium">Customer link</p>
        <p className="mb-2 text-stone-500">
          Customers can browse your products, prices and availability here, and search by photo.
          They can’t see stock counts, orders or settings, and can’t change anything.
        </p>
        <code className="block rounded bg-white px-2 py-1 font-mono text-xs break-all select-all ring-1 ring-stone-200 dark:bg-stone-900 dark:ring-stone-700">
          {catalogUrl}
        </code>
        <Link to="/catalog" className="mt-2 inline-block font-semibold text-brand-700 dark:text-brand-500">
          See what customers see →
        </Link>
      </div>

      {notice && <p className="font-medium text-emerald-700 dark:text-emerald-400">✓ {notice}</p>}

      {changing ? (
        <form onSubmit={change} className="space-y-3">
          <Field label="Current password">
            <input className={inputClass} type="password" autoComplete="current-password" value={form.current}
              maxLength={200} onChange={(e) => setForm({ ...form, current: e.target.value })} />
          </Field>
          <Field label={`New password (at least ${MIN_PASSWORD} characters)`}>
            <input className={inputClass} type="password" autoComplete="new-password" value={form.next}
              maxLength={200} onChange={(e) => setForm({ ...form, next: e.target.value })} />
          </Field>
          <Field label="New password again">
            <input className={inputClass} type="password" autoComplete="new-password" value={form.confirm}
              maxLength={200} onChange={(e) => setForm({ ...form, confirm: e.target.value })} />
          </Field>
          {error && <ErrorBox>{error}</ErrorBox>}
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" disabled={busy}
              onClick={() => { setChanging(false); setError('') }}>Cancel</Button>
            <Button type="submit" disabled={busy || !form.current || !form.next}>
              {busy ? <Spinner className="size-4" /> : 'Change password'}
            </Button>
          </div>
        </form>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <Button variant="secondary" onClick={() => { setChanging(true); setNotice('') }}>Change password</Button>
          <Button variant="secondary" onClick={logout}>Log out</Button>
        </div>
      )}
    </Card>
  )
}
