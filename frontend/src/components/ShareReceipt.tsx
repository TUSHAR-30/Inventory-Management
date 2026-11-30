import { createPortal } from 'react-dom'
import { useEffect, useRef, useState } from 'react'
import { toBlob } from 'html-to-image'
import { orderApi } from '../api'
import type { Order, Shop } from '../api'
import { canShareFiles } from '../lib/device'
import { ReceiptView } from './ReceiptView'
import { Button, Spinner } from './ui'

/**
 * One "Share receipt" button that shares the receipt as an IMAGE.
 *
 * - Phones that allow it (HTTPS, or the Chrome setting in Settings → Receipt
 *   sharing): the share sheet opens with the image; pick WhatsApp and the chat.
 * - Otherwise (plain http://<PC-IP>): browsers block handing files to apps, so
 *   the image is shown full screen; long-press → "Share image", or Download.
 */
export function ShareReceipt({ order }: { order: Order }) {
  const [shop, setShop] = useState<Shop | null>(null)
  const receiptRef = useRef<HTMLElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [preview, setPreview] = useState<{ file: File; url: string } | null>(null)

  useEffect(() => {
    orderApi.getShop().then(setShop).catch(() => setShop(null))
  }, [])

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url) }, [preview])

  const fileName = `Receipt-${order.number}.png`

  async function makeImage(): Promise<File> {
    const node = receiptRef.current
    if (!node) throw new Error('Receipt is still loading, try again')
    const blob = await toBlob(node, { pixelRatio: 2, backgroundColor: '#ffffff' })
    if (!blob) throw new Error('Could not create the receipt image')
    return new File([blob], fileName, { type: 'image/png' })
  }

  async function share() {
    setBusy(true)
    setError('')
    try {
      const file = await makeImage()
      if (canShareFiles() && navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({ files: [file] })
          return
        } catch (e) {
          if ((e as Error).name === 'AbortError') return // share sheet closed
        }
      }
      setPreview({ file, url: URL.createObjectURL(file) })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  function download() {
    if (!preview) return
    const link = document.createElement('a')
    link.href = preview.url
    link.download = fileName
    document.body.appendChild(link)
    link.click()
    link.remove()
  }

  return (
    <>
      <Button className="w-full" disabled={busy || !shop} onClick={share}>
        {busy ? <Spinner className="size-4" /> : <ShareIcon />}
        Share receipt
      </Button>
      {error && <p className="text-sm text-red-700 dark:text-red-400">{error}</p>}

      {preview && createPortal( // at the top of the page, so no page layout can box it in
        <div role="dialog" aria-modal="true" aria-label="Receipt image"
          className="fixed inset-0 z-50 flex flex-col bg-stone-950/95 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <p className="mb-3 text-center text-sm text-white">
            <strong>Long-press the receipt</strong> and choose <strong>Share image</strong> → WhatsApp
          </p>
          <div className="flex min-h-0 flex-1 items-start justify-center overflow-auto">
            <img src={preview.url} alt={`Receipt #${order.number}`} className="w-full max-w-sm rounded-lg shadow-lg" />
          </div>
          <div className="mx-auto mt-3 grid w-full max-w-sm grid-cols-2 gap-2">
            <Button variant="secondary" onClick={() => setPreview(null)}>Close</Button>
            <Button onClick={download}>Download</Button>
          </div>
          <p className="mt-2 text-center text-xs text-stone-400">
            Want one-tap sharing? See Settings → Phone setup.
          </p>
        </div>,
        document.body,
      )}

      {/* Off-screen copy that the image is made from. */}
      {shop && (
        <div aria-hidden className="pointer-events-none fixed top-0 -left-[10000px] w-96">
          <ReceiptView ref={receiptRef} order={order} shop={shop} />
        </div>
      )}
    </>
  )
}

function ShareIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
      strokeLinejoin="round" className="size-5" aria-hidden>
      <circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" />
      <path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4" />
    </svg>
  )
}
