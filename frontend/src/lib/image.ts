import { useEffect, useMemo, useRef } from 'react'

// Phone photos are 3-5 MB; the AI only looks at 224px. Shrinking to ~1280px
// JPEG before upload makes scans several times faster with no accuracy loss.
const MAX_SIDE = 1280
const QUALITY = 0.88

export const shrinkImage = (file: File) => shrinkImageTo(file, MAX_SIDE)

/** Same, to a chosen size (shop gallery photos are kept sharper). */
export async function shrinkImageTo(file: File, maxSide: number): Promise<Blob> {
  try {
    // 'from-image' applies the phone's EXIF rotation.
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
    const width = Math.round(bitmap.width * scale)
    const height = Math.round(bitmap.height * scale)

    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) return file
    ctx.fillStyle = '#fff' // transparent PNGs -> white, not black
    ctx.fillRect(0, 0, width, height)
    ctx.drawImage(bitmap, 0, 0, width, height)
    bitmap.close()

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', QUALITY),
    )
    return blob && blob.size < file.size ? blob : file
  } catch {
    return file // unsupported format in this browser: let the server decide
  }
}

export function formatPrice(price: number) {
  return `₹${price.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
}

/** Typed text -> amount; null when empty or not a valid amount (0 or more). */
export function parseAmount(text: string): number | null {
  if (text.trim() === '') return null
  const n = Number(text)
  return Number.isFinite(n) && n >= 0 ? n : null
}

/**
 * Rotate (clockwise, quarter turns) then crop (fractions 0-1 of the rotated
 * photo) a photo that hasn't been uploaded yet. Same maths as the server's
 * edit of saved photos, so the result looks the same.
 */
export async function applyPhotoEdit(
  photo: Blob,
  rotate: 0 | 90 | 180 | 270,
  crop: { x: number; y: number; width: number; height: number } | null,
): Promise<Blob> {
  const bitmap = await createImageBitmap(photo, { imageOrientation: 'from-image' })
  const sideways = rotate === 90 || rotate === 270
  const W = sideways ? bitmap.height : bitmap.width
  const H = sideways ? bitmap.width : bitmap.height
  const c = crop ?? { x: 0, y: 0, width: 1, height: 1 }
  const sx = Math.round(c.x * W), sy = Math.round(c.y * H)
  const sw = Math.max(1, Math.min(W - sx, Math.round(c.width * W)))
  const sh = Math.max(1, Math.min(H - sy, Math.round(c.height * H)))

  const canvas = document.createElement('canvas')
  canvas.width = sw
  canvas.height = sh
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('This browser can’t edit photos')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, sw, sh)
  // Place the rotated photo so the crop's top-left lands at (0, 0).
  ctx.translate(-sx, -sy)
  ctx.translate(W / 2, H / 2)
  ctx.rotate((rotate * Math.PI) / 180)
  ctx.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2)
  bitmap.close()

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', QUALITY))
  if (!blob) throw new Error('Couldn’t save the edited photo')
  return blob
}

/**
 * Temporary in-browser addresses (blob: URLs) for photos not uploaded yet,
 * released once they're no longer shown.
 *
 * React's development check mounts, unmounts and re-mounts every component.
 * Releasing the addresses on that fake unmount broke anything opened later
 * (the photo editor showed "Couldn't load this photo"), so the release waits
 * a moment and is cancelled if the same photos come straight back.
 */
export function useObjectUrls(photos: Blob[]): string[] {
  const urls = useMemo(() => photos.map((p) => URL.createObjectURL(p)), [photos])
  const pending = useRef<{ urls: string[]; timer: number } | null>(null)
  useEffect(() => {
    if (pending.current?.urls === urls) { // same photos re-mounted: keep them
      clearTimeout(pending.current.timer)
      pending.current = null
    }
    return () => {
      pending.current = { urls, timer: window.setTimeout(() => urls.forEach(URL.revokeObjectURL), 1000) }
    }
  }, [urls])
  return urls
}

