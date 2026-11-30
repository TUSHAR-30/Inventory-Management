// The shop's name (Settings → Shop details) wherever the app shows a name:
// owner header, login page, customer site, browser tab. Loaded once from the
// public shop details, so it works before logging in too.
import { useEffect, useSyncExternalStore } from 'react'
import { publicApi } from '../api'

let name: string | null = null
let loading = false
const listeners = new Set<() => void>()

function publish(next: string) {
  name = next
  document.title = next
  listeners.forEach((listener) => listener())
}

/** Call after the owner saves a new shop name, so every screen updates at once. */
export function setShopName(next: string) {
  if (next.trim()) publish(next.trim())
}

function load() {
  if (name !== null || loading) return
  loading = true
  publicApi.shop()
    .then((shop) => publish(shop.name))
    .catch(() => {}) // keep the fallback; tried again on the next screen
    .finally(() => { loading = false })
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The shop name, or '' until it has loaded. */
export function useShopName() {
  const current = useSyncExternalStore(subscribe, () => name)
  useEffect(load, [])
  return current ?? ''
}
