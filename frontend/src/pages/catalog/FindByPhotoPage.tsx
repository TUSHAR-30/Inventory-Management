import { useEffect, useMemo, useState } from 'react'
import { useOutletContext } from 'react-router-dom'
import { ApiError, publicApi } from '../../api'
import type { PublicMarkedResult, PublicShop } from '../../api'
import { BoxMarker } from '../../components/BoxMarker'
import type { MarkedBox } from '../../components/BoxMarker'
import { PhotoInput } from '../../components/PhotoInput'
import { Button, Card, ErrorBox, Spinner } from '../../components/ui'
import { shrinkImage, useObjectUrls } from '../../lib/image'
import { ProductGrid } from './CatalogPage'
import { ScanIcon, VisitUs } from './CatalogLayout'

const MAX_PRODUCTS = 5 // same limit as the server

type Phase =
  | { name: 'idle' }
  | { name: 'marking'; photo: Blob }
  | { name: 'searching'; photo: Blob }
  | { name: 'results'; photo: Blob; result: PublicMarkedResult }
  | { name: 'error'; photo: Blob; message: string }

const RESULT_STYLE = {
  matched: { ring: 'border-emerald-500', badge: 'bg-emerald-500 text-white' },
  ambiguous: { ring: 'border-amber-400', badge: 'bg-amber-400 text-stone-900' },
  unknown: { ring: 'border-white/80 border-dashed', badge: 'bg-white/90 text-stone-800' },
}

/**
 * The customer's last search, kept in this browser tab's memory only (never
 * sent or stored anywhere), so opening a product and coming Back shows the
 * same results, scrolled to the same place. Cleared by "Clear" / "Another photo".
 */
let kept: { phase: Phase; boxes: MarkedBox[]; scrollY: number } | null = null

/**
 * Customers: "Do you have these products?" They draw a box around each product in
 * their photo, then see a result for each one. The photo isn't kept.
 */
export default function FindByPhotoPage() {
  const shop = useOutletContext<PublicShop | null>()
  // A search still running when they left can't be shown: back to the boxes.
  const [phase, setPhase] = useState<Phase>(() => !kept ? { name: 'idle' }
    : kept.phase.name === 'searching' ? { name: 'marking', photo: kept.phase.photo } : kept.phase)
  const [boxes, setBoxes] = useState<MarkedBox[]>(() => kept?.boxes ?? [])
  const [restoreScroll] = useState(() => kept?.scrollY ?? 0) // read once (dev mode mounts twice)

  useEffect(() => {
    kept = phase.name === 'idle' ? null : { phase, boxes, scrollY: kept?.scrollY ?? 0 }
  }, [phase, boxes])

  // Remember where they are while they scroll (not on leaving: by then the
  // product page may already have moved the window).
  useEffect(() => {
    const onScroll = () => { if (kept) kept.scrollY = window.scrollY }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  // Coming back: scroll to the same place, again once the photo above has
  // loaded (it changes the page height).
  const restore = () => { if (restoreScroll) window.scrollTo(0, restoreScroll) }
  useEffect(() => {
    if (restoreScroll) requestAnimationFrame(() => window.scrollTo(0, restoreScroll))
  }, [restoreScroll])
  const photos = useMemo(() => (phase.name === 'idle' ? [] : [phase.photo]), [phase])
  const [photoUrl] = useObjectUrls(photos)

  async function choose(files: File[]) {
    const photo = await shrinkImage(files[0])
    setBoxes([])
    setPhase({ name: 'marking', photo })
  }

  async function search(photo: Blob) {
    setPhase({ name: 'searching', photo })
    try {
      setPhase({ name: 'results', photo, result: await publicApi.searchByBoxes(photo, boxes) })
    } catch (e) {
      const message = e instanceof ApiError && e.status === 0
        ? 'Couldn’t reach the shop. Please try again.' : (e as Error).message
      setPhase({ name: 'error', photo, message })
    }
  }

  const reset = () => { setPhase({ name: 'idle' }); setBoxes([]) }

  return (
    <div className="space-y-4 pb-24">
      <div>
        <div className="flex items-center justify-between gap-3">
          <h1 className="font-display text-2xl leading-tight font-bold">Do we have these products?</h1>
          {/* Always reachable: start over with a new photo (no reload needed). */}
          {phase.name !== 'idle' && phase.name !== 'searching' && (
            <button type="button" onClick={() => { reset(); window.scrollTo(0, 0) }}
              className="flex shrink-0 items-center gap-1 rounded-full bg-white px-3 py-1.5 text-sm font-semibold text-stone-700 shadow-warm ring-1 ring-stone-900/10 transition hover:bg-cream-100 active:scale-95 dark:bg-stone-900 dark:text-stone-300 dark:ring-stone-700 dark:hover:bg-stone-800">
              <span aria-hidden>✕</span> Clear
            </button>
          )}
        </div>
        {phase.name !== 'idle' && (
          <p className="text-sm text-stone-500">
            {phase.name === 'marking'
              ? 'Draw a box around each product you want to check (drag across it).'
              : 'Mark the products in a photo and we’ll show you which ones we have, with prices.'}
          </p>
        )}
      </div>

      {phase.name === 'idle' && (
        <>
          <HowItWorks />
          <PhotoInput onFiles={choose} big takeLabel="Take a photo" />
          <p className="flex items-center justify-center gap-1.5 text-xs text-stone-500">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="size-3.5" aria-hidden>
              <rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" />
            </svg>
            Your photo is only used for this search and isn’t saved.
          </p>
        </>
      )}

      {phase.name === 'marking' && photoUrl && (
        <>
          <BoxMarker url={photoUrl} boxes={boxes} onChange={setBoxes} max={MAX_PRODUCTS} />
          <p className="text-xs text-stone-500">
            Drag a box to move it, its bottom corners to resize, × to remove.
            {boxes.length >= MAX_PRODUCTS && ` You can check up to ${MAX_PRODUCTS} products at a time.`}
          </p>
          <div className="fixed inset-x-0 bottom-0 z-20 mx-auto max-w-3xl px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
            <Card className="grid grid-cols-[auto_1fr] gap-2 !p-3 shadow-lg">
              <Button variant="secondary" onClick={reset}>Other photo</Button>
              <Button disabled={boxes.length === 0} onClick={() => search(phase.photo)}>
                {boxes.length === 0 ? 'Mark a product first' : `Find ${boxes.length} product${boxes.length === 1 ? '' : 's'}`}
              </Button>
            </Card>
          </div>
        </>
      )}

      {(phase.name === 'searching' || phase.name === 'results' || phase.name === 'error') && photoUrl && (
        <div className="relative overflow-hidden rounded-3xl bg-stone-900 shadow-warm-lg">
          <img src={photoUrl} alt="Your photo" onLoad={restore}
            className={`block w-full ${phase.name === 'searching' ? 'opacity-50' : ''}`} />
          {(phase.name === 'results' ? phase.result.items.map((i) => ({ box: i.box, status: i.status })) :
            boxes.map((b) => ({ box: b, status: null }))).map((m, n) => {
            const style = m.status ? RESULT_STYLE[m.status] : { ring: 'border-white', badge: 'bg-white text-stone-800' }
            return (
              <div key={n} aria-hidden className={`absolute rounded-md border-[3px] ${style.ring}`}
                style={{ left: `${m.box.x * 100}%`, top: `${m.box.y * 100}%`, width: `${m.box.width * 100}%`, height: `${m.box.height * 100}%` }}>
                <span className={`absolute -top-px -left-px flex size-6 items-center justify-center rounded-br-md text-xs font-bold ${style.badge}`}>
                  {n + 1}
                </span>
              </div>
            )
          })}
          {phase.name === 'searching' && (
            <div className="absolute inset-0 text-white" role="status">
              {/* A glowing line sweeps the photo while the shop is searched. */}
              <div aria-hidden className="absolute inset-x-0 h-16 -translate-y-1/2 animate-scan bg-gradient-to-b from-transparent via-brand-500/35 to-transparent">
                <div className="absolute inset-x-0 top-1/2 h-0.5 bg-brand-100 shadow-[0_0_14px_3px_rgb(45_212_191/0.8)]" />
              </div>
              <div className="absolute inset-x-0 bottom-4 flex justify-center">
                <p className="flex items-center gap-2 rounded-full bg-stone-900/75 px-4 py-2 text-sm font-semibold backdrop-blur">
                  <Spinner className="size-4" /> Looking in our shop…
                </p>
              </div>
            </div>
          )}
        </div>
      )}

      {phase.name === 'error' && (
        <div className="space-y-3">
          <ErrorBox>{phase.message}</ErrorBox>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" onClick={() => setPhase({ name: 'marking', photo: phase.photo })}>Edit boxes</Button>
            <Button onClick={() => search(phase.photo)}>Try again</Button>
          </div>
        </div>
      )}

      {phase.name === 'results' && (
        <>
          <ol className="space-y-4">
            {phase.result.items.map((item, n) => (
              <li key={n} className="space-y-2">
                <p className="flex items-center gap-2 font-display text-lg font-bold">
                  <span className={`flex size-6 shrink-0 items-center justify-center rounded-md text-xs font-bold ${RESULT_STYLE[item.status].badge}`}>
                    {n + 1}
                  </span>
                  {item.status === 'matched' ? <span className="text-emerald-700 dark:text-emerald-400">🎉 Yes, we have it!</span>
                    : item.status === 'ambiguous' ? <span className="text-amber-700 dark:text-amber-400">Is it one of these?</span>
                    : <span>We couldn’t find this one.</span>}
                </p>
                {item.matches.length > 0 && <ProductGrid products={item.matches} />}
              </li>
            ))}
          </ol>

          {phase.result.items.some((i) => i.status === 'unknown') && (
            <Card className="space-y-3 !rounded-3xl text-sm shadow-warm">
              <p>A product we couldn’t find may still be in the shop, or we can order it. Call or visit us.</p>
              {shop && <VisitUs shop={shop} compact />}
            </Card>
          )}

          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" onClick={() => setPhase({ name: 'marking', photo: phase.photo })}>Edit boxes</Button>
            <Button onClick={reset}>Another photo</Button>
          </div>
          <p className="text-xs text-stone-400">Your photo is only used for this search and isn’t saved.</p>
        </>
      )}
    </div>
  )
}

/** Start screen: three friendly steps with a little scanning animation. */
function HowItWorks() {
  const steps: [string, string][] = [
    ['Snap', 'Take or choose a photo'],
    ['Mark', 'Box each product'],
    ['See', 'Which we have + prices'],
  ]
  return (
    <section className="relative animate-rise overflow-hidden rounded-[1.75rem] bg-gradient-to-br from-brand-700 via-brand-800 to-brand-900 p-5 text-white shadow-warm-lg">
      <div aria-hidden className="pointer-events-none absolute -top-16 -right-12 size-44 rounded-full bg-gold-400/25 blur-2xl" />
      <div className="relative flex items-center gap-4">
        <div aria-hidden className="relative flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-white/10 ring-1 ring-white/20">
          <span className="text-4xl">🧸</span>
          <ScanIcon className="absolute inset-1.5 size-[4.25rem] text-gold-300" />
          <span className="absolute inset-x-2 h-0.5 animate-scan rounded-full bg-white shadow-[0_0_10px_white]" />
        </div>
        <div className="min-w-0">
          <p className="font-display text-xl leading-tight font-bold">Seen something you like?</p>
          <p className="mt-1 text-sm text-brand-100/90">Show us a photo. We’ll check our shelves for you, up to {MAX_PRODUCTS} products at once.</p>
        </div>
      </div>
      <ol className="relative mt-4 grid grid-cols-3 gap-2">
        {steps.map(([title, text], i) => (
          <li key={title} className="rounded-2xl bg-white/10 p-2.5 ring-1 ring-white/15">
            <span className="flex size-6 items-center justify-center rounded-full bg-gold-400 text-xs font-bold text-brand-900">{i + 1}</span>
            <p className="mt-1.5 text-sm font-semibold">{title}</p>
            <p className="text-xs leading-4 text-brand-100/85">{text}</p>
          </li>
        ))}
      </ol>
    </section>
  )
}
