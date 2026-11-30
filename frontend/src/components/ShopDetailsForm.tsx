import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { orderApi } from '../api'
import { setShopName } from '../lib/shopName'
import type { Shop } from '../api'
import { Button, Card, ErrorBox, Field, Spinner, inputClass } from './ui'

/** Shop name / address / phone / footer printed on receipts. */
export function ShopDetailsForm() {
  const [saved, setSaved] = useState<Shop | null>(null)
  const [form, setForm] = useState<Shop>({ name: '', address: '', phone: '', footer: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    orderApi.getShop().then((shop) => { setSaved(shop); setForm(shop) }).catch((e) => setError(e.message))
  }, [])

  const dirty = saved && (Object.keys(form) as (keyof Shop)[]).some((k) => form[k].trim() !== saved[k])

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!form.name.trim()) return setError('Shop name is required')
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const shop = await orderApi.updateShop(form)
      setShopName(shop.name)
      setSaved(shop)
      setForm(shop)
      setNotice('Saved')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const set = (key: keyof Shop) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value })

  return (
    <Card>
      <p className="font-semibold">Shop details</p>
      <p className="mb-3 text-sm text-stone-500">Printed at the top and bottom of receipts.</p>
      {!saved && !error ? <Spinner className="size-5 text-brand-700" /> : (
        <form onSubmit={save} className="space-y-3">
          <Field label="Shop name *"><input className={inputClass} maxLength={100} value={form.name} onChange={set('name')} /></Field>
          <Field label="Address"><textarea className={inputClass} rows={2} maxLength={300} value={form.address} onChange={set('address')} /></Field>
          <Field label="Phone"><input className={inputClass} type="tel" maxLength={40} value={form.phone} onChange={set('phone')} /></Field>
          <Field label="Receipt footer"><input className={inputClass} maxLength={300} value={form.footer} onChange={set('footer')} /></Field>
          {error && <ErrorBox>{error}</ErrorBox>}
          {notice && <p className="text-sm font-medium text-emerald-700 dark:text-emerald-400">✓ {notice}</p>}
          <Button type="submit" className="w-full" disabled={busy || !dirty}>
            {busy ? <Spinner className="size-4" /> : 'Save shop details'}
          </Button>
        </form>
      )}
    </Card>
  )
}
