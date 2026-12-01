import { useEffect, useRef, useState } from 'react'
import { useNavigate, useOutletContext, useParams } from 'react-router-dom'
import { publicApi } from '../../api'
import type { PublicProductDetail, PublicShop } from '../../api'
import { ErrorBox } from '../../components/ui'
import { formatPrice } from '../../lib/image'
import { telHref, whatsappHref } from '../../lib/shopLinks'
import { AvailabilityBadge, PhoneIcon, VisitUs, WhatsAppIcon } from './CatalogLayout'

/** One product for customers: photos, price, availability, how to buy. */
export default function CatalogItemPage() {
  const { id = '' } = useParams()
  const shop = useOutletContext<PublicShop | null>()
  const navigate = useNavigate()
  const [product, setProduct] = useState<PublicProductDetail | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    publicApi.product(id).then(setProduct).catch((e) => setError(e.message))
  }, [id])

  const back = (
    <button type="button" onClick={() => (history.length > 1 ? navigate(-1) : navigate('/catalog'))}
      className="mb-3 inline-flex h-9 items-center gap-1.5 rounded-full bg-white pr-4 pl-3 text-sm font-semibold text-stone-700 shadow-warm ring-1 ring-stone-900/5 transition active:scale-95 dark:bg-stone-900 dark:text-stone-300 dark:ring-stone-800">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="size-4" aria-hidden>
        <path d="m15 18-6-6 6-6" />
      </svg>
      {history.length > 1 ? 'Back' : 'All products'}
    </button>
  )

  if (error) return <>{back}<ErrorBox>{error === 'Product not found' ? 'This product is no longer available.' : error}</ErrorBox></>
  if (!product) return <>{back}<ItemSkeleton /></>

  const photos = product.images.length ? product.images : product.thumbnail_url ? [product.thumbnail_url] : []
  const soldOut = product.availability === 'sold_out'
  const link = window.location.href
  const message = soldOut
    ? `Hi! When will "${product.name}" (${formatPrice(product.price)}) be back in stock? ${link}`
    : `Hi! Is "${product.name}" (${formatPrice(product.price)}) available? Please keep one aside for me. ${link}`

  return (
    <div className="pb-24 md:pb-0">
      {back}
      <div className="md:grid md:grid-cols-2 md:items-start md:gap-8">
        <Gallery photos={photos} name={product.name} soldOut={soldOut} />

        <div className="mt-5 animate-rise space-y-3 md:mt-0" style={{ animationDelay: '80ms' }}>
          {product.category && (
            <p className="text-xs font-semibold tracking-[0.14em] text-brand-700 uppercase dark:text-brand-500">{product.category}</p>
          )}
          <h1 className="font-display text-[1.9rem] leading-[1.1] font-bold text-stone-900 dark:text-stone-50">{product.name}</h1>
          <div className="flex flex-wrap items-center gap-3">
            <p className={`font-display text-3xl font-bold ${soldOut ? 'text-stone-400' : 'text-brand-800 dark:text-brand-500'}`}>
              {formatPrice(product.price)}
            </p>
            <AvailabilityBadge value={product.availability} />
          </div>
          {product.description && (
            <p className="whitespace-pre-line text-[15px] leading-relaxed text-stone-700 dark:text-stone-300">{product.description}</p>
          )}

          {shop && (
            <>
              <div className="hidden md:block"><Actions shop={shop} message={message} soldOut={soldOut} name={product.name} /></div>
              <div className="rounded-3xl bg-white p-4 shadow-warm ring-1 ring-stone-900/5 dark:bg-stone-900 dark:ring-stone-800">
                <p className="mb-3 text-sm font-semibold">
                  {soldOut ? 'Sold out right now. Ask us when it’s back.' : '🎀 Available at our shop. Message or call to keep one aside.'}
                </p>
                <VisitUs shop={shop} compact />
              </div>
            </>
          )}
        </div>
      </div>

      {/* Phone: actions stay under the thumb while scrolling. */}
      {shop && (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-cream-200/70 bg-cream-50/90 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-md md:hidden dark:border-stone-800 dark:bg-stone-950/90">
          <div className="mx-auto max-w-3xl"><Actions shop={shop} message={message} soldOut={soldOut} name={product.name} /></div>
        </div>
      )}
    </div>
  )
}

/** WhatsApp (with a ready message), call and share. */
function Actions({ shop, message, soldOut, name }: { shop: PublicShop; message: string; soldOut: boolean; name: string }) {
  const [copied, setCopied] = useState(false)
  if (!shop.phone) return <ShareButton name={name} copied={copied} setCopied={setCopied} wide />
  const round = 'flex size-12 shrink-0 items-center justify-center rounded-full bg-white text-stone-700 shadow-warm ring-1 ring-stone-900/10 transition active:scale-95 dark:bg-stone-900 dark:text-stone-200 dark:ring-stone-700'
  return (
    <div className="flex items-center gap-2">
      <a href={whatsappHref(shop.phone, message)} target="_blank" rel="noopener noreferrer"
        className="flex h-12 flex-1 items-center justify-center gap-2 rounded-full bg-green-700 px-4 font-semibold text-white shadow-warm transition hover:bg-green-800 active:scale-[0.98]">
        <WhatsAppIcon />
        {soldOut ? 'Ask when it’s back' : 'Ask on WhatsApp'}
      </a>
      <a href={telHref(shop.phone)} aria-label={`Call ${shop.phone}`} title={`Call ${shop.phone}`} className={round}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" className="size-5" aria-hidden><PhoneIcon /></svg>
      </a>
      <ShareButton name={name} copied={copied} setCopied={setCopied} className={round} />
    </div>
  )
}

/** Phone share sheet ("send to family"), or copy the link where there is none. */
function ShareButton({ name, copied, setCopied, className = '', wide = false }: {
  name: string
  copied: boolean
  setCopied: (v: boolean) => void
  className?: string
  wide?: boolean
}) {
  const share = async () => {
    const url = window.location.href
    if (navigator.share) {
      try { await navigator.share({ title: name, text: `${name} at our shop`, url }) } catch { /* closed */ }
      return
    }
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch { /* not allowed */ }
  }
  const icon = copied
    ? <path d="m5 12 5 5 9-10" />
    : <><circle cx="18" cy="5" r="2.5" /><circle cx="6" cy="12" r="2.5" /><circle cx="18" cy="19" r="2.5" /><path d="m8.2 10.9 7.6-4.4M8.2 13.1l7.6 4.4" /></>
  return (
    <button type="button" onClick={share} aria-label={copied ? 'Link copied' : 'Share'} title={copied ? 'Link copied' : 'Share'}
      className={wide ? 'flex h-12 w-full items-center justify-center gap-2 rounded-full bg-brand-700 font-semibold text-white' : className}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
        className={`size-5 ${copied ? 'text-emerald-600' : ''}`} aria-hidden>{icon}</svg>
      {wide && (copied ? 'Link copied' : 'Share')}
    </button>
  )
}

/** Swipe between photos (phone), dots and thumbnails show where you are. */
function Gallery({ photos, name, soldOut }: { photos: string[]; name: string; soldOut: boolean }) {
  const track = useRef<HTMLDivElement>(null)
  const [index, setIndex] = useState(0)

  const go = (i: number) => {
    const el = track.current
    if (el) el.scrollTo({ left: i * el.clientWidth, behavior: 'smooth' })
  }
  const onScroll = () => {
    const el = track.current
    if (el) setIndex(Math.round(el.scrollLeft / Math.max(1, el.clientWidth)))
  }

  return (
    <div className="animate-rise">
      <div className="relative overflow-hidden rounded-[1.75rem] bg-gradient-to-b from-white to-cream-100 shadow-warm ring-1 ring-stone-900/5 dark:from-stone-100 dark:to-stone-200 dark:ring-stone-800">
        {photos.length === 0 ? (
          <div aria-hidden className="flex aspect-square items-center justify-center text-7xl opacity-60">🎁</div>
        ) : (
          <div ref={track} onScroll={onScroll} className="flex snap-x snap-mandatory overflow-x-auto no-scrollbar"
            aria-label="Photos" tabIndex={0}>
            {photos.map((url, i) => (
              <img key={`${url}-${i}`} src={url} alt={i === 0 ? name : `${name}, photo ${i + 1}`} loading={i ? 'lazy' : 'eager'}
                className={`aspect-square w-full shrink-0 snap-center object-contain p-5 sm:p-6 ${soldOut ? 'opacity-70 grayscale' : ''}`} />
            ))}
          </div>
        )}
        {photos.length > 1 && (
          <>
            <span className="absolute top-3 right-3 rounded-full bg-stone-900/70 px-2.5 py-1 text-xs font-semibold text-white tabular-nums backdrop-blur">
              {index + 1} / {photos.length}
            </span>
            <div className="absolute inset-x-0 bottom-3 flex justify-center gap-1.5">
              {photos.map((_, i) => (
                <button key={i} type="button" onClick={() => go(i)} aria-label={`Photo ${i + 1}`} aria-current={i === index}
                  className={`h-2 rounded-full transition-all ${i === index ? 'w-5 bg-brand-700' : 'w-2 bg-stone-900/25'}`} />
              ))}
            </div>
          </>
        )}
      </div>

      {photos.length > 1 && (
        <ul className="mt-3 flex gap-2 overflow-x-auto p-1 no-scrollbar" aria-label="More photos">
          {photos.map((url, i) => (
            <li key={`${url}-${i}`} className="shrink-0">
              <button type="button" onClick={() => go(i)} aria-label={`Show photo ${i + 1}`} aria-pressed={i === index}
                className={`block overflow-hidden rounded-2xl bg-white p-1 transition ${i === index
                  ? 'ring-2 ring-brand-700'
                  : 'opacity-70 ring-1 ring-stone-900/10 hover:opacity-100 dark:ring-stone-700'}`}>
                <img src={url} alt="" loading="lazy" className="size-16 rounded-xl object-contain" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function ItemSkeleton() {
  return (
    <div className="md:grid md:grid-cols-2 md:gap-8" aria-label="Loading">
      <div className="aspect-square rounded-[1.75rem] skeleton" />
      <div className="mt-5 space-y-3 md:mt-0">
        <div className="h-3 w-24 rounded-full skeleton" />
        <div className="h-8 w-3/4 rounded-full skeleton" />
        <div className="h-8 w-28 rounded-full skeleton" />
        <div className="h-20 rounded-2xl skeleton" />
      </div>
    </div>
  )
}
