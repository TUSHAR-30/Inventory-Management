import { createPortal } from 'react-dom'
import { useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { Button, Spinner } from './ui'

/** Crop box as fractions (0-1) of the rotated photo. */
export interface Crop { x: number; y: number; width: number; height: number }
export type Rotation = 0 | 90 | 180 | 270

const FULL: Crop = { x: 0, y: 0, width: 1, height: 1 }
const MIN = 0.08 // smallest crop side (fraction of the photo)
const PREVIEW = 1000 // preview canvas size (the server edits the full-size original)

const isFull = (c: Crop) => c.x <= 0.001 && c.y <= 0.001 && c.width >= 0.999 && c.height >= 0.999
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** Keep the crop on the same part of the photo when it turns a quarter. */
const turnRight = (c: Crop): Crop => ({ x: 1 - (c.y + c.height), y: c.x, width: c.height, height: c.width })
const turnLeft = (c: Crop): Crop => ({ x: c.y, y: 1 - (c.x + c.width), width: c.height, height: c.width })

type Drag = { mode: 'move' | 'nw' | 'ne' | 'sw' | 'se'; startX: number; startY: number; start: Crop }

/**
 * Rotate in quarter turns and crop with a box you drag by its corners or move
 * with a finger. Only the instructions are sent; the server applies them to
 * the full-size original.
 */
export function PhotoEditor({ url, onSave, onClose, savingLabel = 'Saving… re-analysing the photo (about 15 s)' }: {
  url: string
  savingLabel?: string
  onSave: (edit: { rotate: Rotation; crop: Crop | null }) => Promise<void>
  onClose: () => void
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const frameRef = useRef<HTMLDivElement>(null)
  const [image, setImage] = useState<HTMLImageElement | null>(null)
  const [loadError, setLoadError] = useState('')
  const [rotate, setRotate] = useState<Rotation>(0)
  const [crop, setCrop] = useState<Crop>(FULL)
  const [drag, setDrag] = useState<Drag | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const img = new Image()
    img.onload = () => setImage(img)
    img.onerror = () => setLoadError('Couldn’t load this photo')
    img.src = url
  }, [url])

  // Draw the rotated preview.
  useEffect(() => {
    const canvas = canvasRef.current
    if (!image || !canvas) return
    const scale = Math.min(1, PREVIEW / Math.max(image.naturalWidth, image.naturalHeight))
    const w = Math.round(image.naturalWidth * scale)
    const h = Math.round(image.naturalHeight * scale)
    const sideways = rotate === 90 || rotate === 270
    canvas.width = sideways ? h : w
    canvas.height = sideways ? w : h
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.save()
    ctx.translate(canvas.width / 2, canvas.height / 2)
    ctx.rotate((rotate * Math.PI) / 180)
    ctx.drawImage(image, -w / 2, -h / 2, w, h)
    ctx.restore()
  }, [image, rotate])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !saving) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, saving])

  const turn = (dir: 1 | -1) => {
    setRotate((r) => (((r + dir * 90) % 360 + 360) % 360) as Rotation)
    setCrop((c) => (dir === 1 ? turnRight(c) : turnLeft(c)))
  }

  /** Square crop, as large as fits, centred on the current box. */
  const square = () => {
    const canvas = canvasRef.current
    if (!canvas) return
    const W = canvas.width, H = canvas.height
    const side = Math.min(crop.width * W, crop.height * H, W, H)
    const cx = (crop.x + crop.width / 2) * W, cy = (crop.y + crop.height / 2) * H
    const x = clamp(cx - side / 2, 0, W - side), y = clamp(cy - side / 2, 0, H - side)
    setCrop({ x: x / W, y: y / H, width: side / W, height: side / H })
  }

  const startDrag = (mode: Drag['mode']) => (e: ReactPointerEvent) => {
    e.preventDefault()
    e.stopPropagation()
    ;(e.target as Element).setPointerCapture(e.pointerId)
    setDrag({ mode, startX: e.clientX, startY: e.clientY, start: crop })
  }

  const onMove = (e: ReactPointerEvent) => {
    const frame = frameRef.current
    if (!drag || !frame) return
    const rect = frame.getBoundingClientRect()
    const dx = (e.clientX - drag.startX) / rect.width
    const dy = (e.clientY - drag.startY) / rect.height
    const s = drag.start
    if (drag.mode === 'move') {
      setCrop({ ...s, x: clamp(s.x + dx, 0, 1 - s.width), y: clamp(s.y + dy, 0, 1 - s.height) })
      return
    }
    let { x, y, width, height } = s
    if (drag.mode.includes('w')) {
      const nx = clamp(s.x + dx, 0, s.x + s.width - MIN)
      width = s.width + (s.x - nx); x = nx
    } else {
      width = clamp(s.width + dx, MIN, 1 - s.x)
    }
    if (drag.mode.includes('n')) {
      const ny = clamp(s.y + dy, 0, s.y + s.height - MIN)
      height = s.height + (s.y - ny); y = ny
    } else {
      height = clamp(s.height + dy, MIN, 1 - s.y)
    }
    setCrop({ x, y, width, height })
  }

  const changed = rotate !== 0 || !isFull(crop)

  async function save() {
    setSaving(true)
    setError('')
    try {
      await onSave({ rotate, crop: isFull(crop) ? null : crop })
    } catch (e) {
      setError((e as Error).message)
      setSaving(false)
    }
  }

  const corner = 'absolute size-7 -m-3.5 rounded-full border-2 border-white bg-brand-600 shadow touch-none'

  // Rendered at the top of the page, so no page layout can box it in.
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="Edit photo"
      className="fixed inset-0 z-50 flex flex-col bg-stone-950 text-white">
      <div className="flex items-center justify-between p-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <button type="button" onClick={onClose} disabled={saving} className="rounded-lg px-3 py-2 text-sm font-semibold disabled:opacity-40">
          Cancel
        </button>
        <p className="text-sm font-semibold">Rotate &amp; crop</p>
        <button type="button" onClick={() => { setRotate(0); setCrop(FULL) }} disabled={saving || !changed}
          className="rounded-lg px-3 py-2 text-sm font-semibold disabled:opacity-40">
          Reset
        </button>
      </div>

      <div className="flex min-h-0 flex-1 items-center justify-center p-4" onPointerMove={onMove}
        onPointerUp={() => setDrag(null)} onPointerCancel={() => setDrag(null)}>
        {loadError ? <p className="text-sm">{loadError}</p> : !image ? <Spinner className="size-8" /> : (
          <div ref={frameRef} className="relative max-h-full max-w-full select-none">
            <canvas ref={canvasRef} className="block max-h-[calc(100dvh-14rem)] max-w-full" />
            {/* crop box; the shadow darkens everything outside it */}
            <div className="absolute overflow-visible touch-none outline-2 outline-white outline-solid"
              style={{
                left: `${crop.x * 100}%`, top: `${crop.y * 100}%`, width: `${crop.width * 100}%`, height: `${crop.height * 100}%`,
                boxShadow: '0 0 0 9999px rgb(0 0 0 / 0.55)', cursor: 'move',
              }}
              onPointerDown={startDrag('move')}>
              {/* rule-of-thirds guides */}
              <div aria-hidden className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
                {Array.from({ length: 9 }, (_, i) => <span key={i} className="border border-white/25" />)}
              </div>
              <span role="presentation" className={`${corner} left-0 top-0 cursor-nwse-resize`} onPointerDown={startDrag('nw')} />
              <span role="presentation" className={`${corner} right-0 top-0 cursor-nesw-resize`} onPointerDown={startDrag('ne')} />
              <span role="presentation" className={`${corner} left-0 bottom-0 cursor-nesw-resize`} onPointerDown={startDrag('sw')} />
              <span role="presentation" className={`${corner} right-0 bottom-0 cursor-nwse-resize`} onPointerDown={startDrag('se')} />
            </div>
          </div>
        )}
      </div>

      {error && <p className="px-4 text-center text-sm text-red-300">{error}</p>}

      <div className="space-y-3 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <div className="flex justify-center gap-2">
          <ToolButton label="Rotate left" onClick={() => turn(-1)} disabled={saving || !image}
            d="M4 4v6h6M4.5 15a8 8 0 1 0 1.9-8.3L4 10" />
          <ToolButton label="Rotate right" onClick={() => turn(1)} disabled={saving || !image}
            d="M20 4v6h-6M19.5 15a8 8 0 1 1-1.9-8.3L20 10" />
          <ToolButton label="Square" onClick={square} disabled={saving || !image} d="M5 5h14v14H5z" />
        </div>
        <Button className="mx-auto flex w-full max-w-sm" disabled={saving || !changed} onClick={save}>
          {saving ? <><Spinner className="size-4" /> {savingLabel}</> : 'Save photo'}
        </Button>
        <p className="text-center text-xs text-stone-400">Drag the corners to crop, or drag inside the box to move it.</p>
      </div>
    </div>,
    document.body,
  )
}

function ToolButton({ label, d, onClick, disabled }: { label: string; d: string; onClick: () => void; disabled: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-label={label} title={label}
      className="flex min-h-11 items-center gap-1.5 rounded-xl bg-white/10 px-3 text-sm font-semibold hover:bg-white/20 disabled:opacity-40">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="size-5" aria-hidden>
        <path d={d} />
      </svg>
      {label}
    </button>
  )
}
