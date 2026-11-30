import { createPortal } from 'react-dom'
import { useEffect, useRef, useState } from 'react'

/** Longest side of a captured photo. The AI only needs 224px; 1280 keeps
 *  reference photos sharp and uploads small (same as shrinkImage). */
const MAX_SIDE = 1280
const QUALITY = 0.88


/**
 * Full-screen camera inside the page, so the browser never switches to the
 * phone's camera app (which can reload the page or let Android close the tab).
 *
 * - single: one shot → onDone([photo]) and closes.
 * - multiple: take several, then "Done" hands them all over at once.
 * If the camera can't start, `onFallback` offers the phone's camera app.
 */
export function CameraCapture({ multiple = false, maxPhotos = 10, onDone, onClose, onFallback }: {
  multiple?: boolean
  maxPhotos?: number
  onDone: (photos: File[]) => void
  onClose: () => void
  onFallback: () => void
}) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const [torch, setTorch] = useState<boolean | null>(null) // null = not supported
  const [flash, setFlash] = useState(false)
  const [taken, setTaken] = useState<{ file: File; url: string }[]>([])
  const [capturing, setCapturing] = useState(false)

  // Start the back camera; stop it when the camera closes.
  useEffect(() => {
    let cancelled = false
    navigator.mediaDevices
      .getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      })
      .then((stream) => {
        if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return }
        streamRef.current = stream
        const video = videoRef.current
        if (video) {
          video.srcObject = stream
          video.play().catch(() => { /* autoplay is allowed for muted video */ })
        }
        // Torch (flash light) is Android Chrome only; not in TypeScript's types.
        const caps = stream.getVideoTracks()[0]?.getCapabilities?.() as { torch?: boolean } | undefined
        if (caps?.torch) setTorch(false)
      })
      .catch((e: DOMException) => {
        if (cancelled) return
        setError(e.name === 'NotAllowedError'
          ? 'Camera permission was blocked. Allow the camera for this site in Chrome’s site settings, or use the phone’s camera app.'
          : e.name === 'NotFoundError' ? 'No camera found on this device.'
          : `Couldn’t start the camera (${e.message || e.name}).`)
      })
    return () => {
      cancelled = true
      streamRef.current?.getTracks().forEach((t) => t.stop())
      streamRef.current = null
    }
  }, [])

  // Free preview URLs when photos are handed over or discarded.
  const takenRef = useRef(taken)
  useEffect(() => { takenRef.current = taken }, [taken])
  useEffect(() => () => takenRef.current.forEach((p) => URL.revokeObjectURL(p.url)), [])

  // Closing with photos taken (multiple mode) asks first.
  const close = () => {
    if (taken.length && !confirm(`Discard ${taken.length === 1 ? 'this photo' : `these ${taken.length} photos`}?`)) return
    onClose()
  }
  const closeRef = useRef(close)
  useEffect(() => { closeRef.current = close })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closeRef.current() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  async function toggleTorch() {
    const track = streamRef.current?.getVideoTracks()[0]
    if (!track || torch === null) return
    try {
      await track.applyConstraints({ advanced: [{ torch: !torch } as MediaTrackConstraintSet] })
      setTorch(!torch)
    } catch { setTorch(null) }
  }

  async function capture() {
    const video = videoRef.current
    if (!video || !video.videoWidth || capturing) return
    setCapturing(true)
    setFlash(true)
    setTimeout(() => setFlash(false), 150)
    try {
      const scale = Math.min(1, MAX_SIDE / Math.max(video.videoWidth, video.videoHeight))
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(video.videoWidth * scale)
      canvas.height = Math.round(video.videoHeight * scale)
      canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height)
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', QUALITY))
      if (!blob) throw new Error('Could not take the photo')
      const file = new File([blob], `photo-${taken.length + 1}.jpg`, { type: 'image/jpeg' })
      if (!multiple) {
        onDone([file])
        return
      }
      const next = [...taken, { file, url: URL.createObjectURL(file) }]
      setTaken(next)
      if (next.length >= maxPhotos) finish(next)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setCapturing(false)
    }
  }

  function finish(list = taken) {
    onDone(list.map((p) => p.file))
  }

  function removeLast() {
    const last = taken[taken.length - 1]
    if (!last) return
    URL.revokeObjectURL(last.url)
    setTaken(taken.slice(0, -1))
  }

  // Rendered at the top of the page, so no page layout can box it in.
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="Camera"
      className="fixed inset-0 z-50 flex flex-col bg-black text-white">
      {/* Top bar */}
      <div className="flex items-center justify-between p-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <button type="button" onClick={close} aria-label="Close camera"
          className="flex size-11 items-center justify-center rounded-full bg-white/15 text-2xl leading-none">×</button>
        {multiple && <span className="text-sm font-medium">{taken.length}/{maxPhotos} photos</span>}
        {torch !== null ? (
          <button type="button" onClick={toggleTorch} aria-label={torch ? 'Turn light off' : 'Turn light on'}
            aria-pressed={torch}
            className={`flex size-11 items-center justify-center rounded-full ${torch ? 'bg-amber-300 text-black' : 'bg-white/15'}`}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="size-5" aria-hidden>
              <path d="M13 2 4 14h7l-1 8 9-12h-7z" />
            </svg>
          </button>
        ) : <span className="size-11" />}
      </div>

      {/* Viewfinder */}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <video ref={videoRef} playsInline muted autoPlay onLoadedMetadata={() => setReady(true)}
          className="absolute inset-0 size-full object-cover" />
        {ready && !error && (
          <div aria-hidden className="pointer-events-none absolute inset-8 rounded-3xl ring-2 ring-white/50" />
        )}
        {flash && <div aria-hidden className="absolute inset-0 bg-white/70" />}
        {!ready && !error && (
          <p className="absolute inset-0 flex items-center justify-center text-sm text-white/70">Starting camera…</p>
        )}
        {error && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 p-6 text-center">
            <p className="max-w-xs text-sm">{error}</p>
            <button type="button" onClick={onFallback}
              className="min-h-11 rounded-xl bg-white px-4 text-sm font-semibold text-black">
              Use phone camera app
            </button>
          </div>
        )}
      </div>

      {/* Bottom bar */}
      <div className="grid grid-cols-3 items-center px-6 py-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        <div>
          {multiple && taken.length > 0 && (
            <button type="button" onClick={removeLast} aria-label="Remove last photo" className="relative">
              <img src={taken[taken.length - 1].url} alt="" className="size-14 rounded-xl object-cover ring-2 ring-white" />
              <span className="absolute -top-2 -right-2 flex size-6 items-center justify-center rounded-full bg-black text-sm ring-1 ring-white/60">×</span>
            </button>
          )}
        </div>
        <button type="button" onClick={capture} disabled={!ready || !!error || capturing} aria-label="Take photo"
          className="mx-auto flex size-20 items-center justify-center rounded-full ring-4 ring-white disabled:opacity-40">
          <span className="size-16 rounded-full bg-white transition active:scale-90" />
        </button>
        <div className="text-right">
          {multiple && taken.length > 0 && (
            <button type="button" onClick={() => finish()}
              className="min-h-11 rounded-xl bg-white px-4 text-sm font-semibold text-black">
              Done
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}
