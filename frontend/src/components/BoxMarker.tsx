import { useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'

/** A box as fractions (0-1) of the photo. */
export interface MarkedBox { x: number; y: number; width: number; height: number }

const MIN = 0.04 // smallest box side (fraction of the photo); smaller = a stray tap
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

type Drag =
  | { mode: 'draw'; startX: number; startY: number }
  | { mode: 'move' | 'sw' | 'se'; index: number; startX: number; startY: number; start: MarkedBox }

/**
 * The owner marks each item on the photo: drag on an empty spot to draw a
 * box, drag a bottom corner to resize, drag inside to move, × to remove.
 * (The top corners hold the box number and the × button.)
 */
export function BoxMarker({ url, boxes, onChange, max }: {
  url: string
  boxes: MarkedBox[]
  onChange: (boxes: MarkedBox[]) => void
  max: number
}) {
  const frameRef = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const [draft, setDraft] = useState<MarkedBox | null>(null) // the box being drawn

  const point = (e: ReactPointerEvent) => {
    const rect = frameRef.current!.getBoundingClientRect()
    return { x: clamp((e.clientX - rect.left) / rect.width, 0, 1), y: clamp((e.clientY - rect.top) / rect.height, 0, 1) }
  }

  const startDraw = (e: ReactPointerEvent) => {
    if (boxes.length >= max) return
    e.preventDefault()
    ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
    const p = point(e)
    setDrag({ mode: 'draw', startX: p.x, startY: p.y })
    setDraft({ x: p.x, y: p.y, width: 0, height: 0 })
  }

  const startEdit = (index: number, mode: 'move' | 'sw' | 'se') => (e: ReactPointerEvent) => {
    e.preventDefault()
    e.stopPropagation()
    ;(frameRef.current as Element).setPointerCapture(e.pointerId)
    const p = point(e)
    setDrag({ mode, index, startX: p.x, startY: p.y, start: boxes[index] })
  }

  const onMove = (e: ReactPointerEvent) => {
    if (!drag) return
    const p = point(e)
    if (drag.mode === 'draw') {
      setDraft({ x: Math.min(drag.startX, p.x), y: Math.min(drag.startY, p.y),
        width: Math.abs(p.x - drag.startX), height: Math.abs(p.y - drag.startY) })
      return
    }
    const s = drag.start
    const dx = p.x - drag.startX, dy = p.y - drag.startY
    let next: MarkedBox
    if (drag.mode === 'move') {
      next = { ...s, x: clamp(s.x + dx, 0, 1 - s.width), y: clamp(s.y + dy, 0, 1 - s.height) }
    } else {
      let { x, y, width, height } = s
      if (drag.mode.includes('w')) { const nx = clamp(s.x + dx, 0, s.x + s.width - MIN); width = s.width + (s.x - nx); x = nx }
      else width = clamp(s.width + dx, MIN, 1 - s.x)
      if (drag.mode.includes('n')) { const ny = clamp(s.y + dy, 0, s.y + s.height - MIN); height = s.height + (s.y - ny); y = ny }
      else height = clamp(s.height + dy, MIN, 1 - s.y)
      next = { x, y, width, height }
    }
    onChange(boxes.map((b, i) => (i === drag.index ? next : b)))
  }

  const onUp = () => {
    if (drag?.mode === 'draw' && draft && draft.width >= MIN && draft.height >= MIN) {
      onChange([...boxes, draft])
    }
    setDrag(null)
    setDraft(null)
  }

  // Kept inside the box, so they're never cut off at the photo's edge.
  const corner = 'absolute size-6 rounded-full border-2 border-white bg-brand-600 shadow touch-none'

  return (
    <div ref={frameRef} className="relative touch-none select-none overflow-hidden rounded-2xl bg-stone-900"
      onPointerDown={startDraw} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
      <img src={url} alt="Your photo" draggable={false} className="pointer-events-none block w-full" />

      {boxes.map((b, i) => (
        <div key={i} className="absolute cursor-move rounded-md border-[3px] border-brand-500 bg-brand-500/10"
          style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.width * 100}%`, height: `${b.height * 100}%` }}
          onPointerDown={startEdit(i, 'move')}>
          <span className="absolute -top-px -left-px flex size-6 items-center justify-center rounded-br-md bg-brand-500 text-xs font-bold text-white">
            {i + 1}
          </span>
          <button type="button" aria-label={`Remove box ${i + 1}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => onChange(boxes.filter((_, j) => j !== i))}
            className="absolute top-0.5 right-0.5 flex size-7 items-center justify-center rounded-full bg-black/70 text-sm text-white ring-2 ring-white">
            ×
          </button>
          <span role="presentation" className={`${corner} left-0.5 bottom-0.5 cursor-nesw-resize`} onPointerDown={startEdit(i, 'sw')} />
          <span role="presentation" className={`${corner} right-0.5 bottom-0.5 cursor-nwse-resize`} onPointerDown={startEdit(i, 'se')} />
        </div>
      ))}

      {draft && (
        <div aria-hidden className="pointer-events-none absolute rounded-md border-[3px] border-dashed border-white"
          style={{ left: `${draft.x * 100}%`, top: `${draft.y * 100}%`, width: `${draft.width * 100}%`, height: `${draft.height * 100}%` }} />
      )}
    </div>
  )
}
