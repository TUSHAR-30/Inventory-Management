import { useRef, useState } from 'react'
import { canUseLiveCamera } from '../lib/device'
import { CameraCapture } from './CameraCapture'
import { Button } from './ui'

/**
 * "Take photo" opens a live camera inside the page when the browser allows it
 * (secure page: HTTPS, localhost, or the Chrome setting in Settings → Phone
 * setup). That keeps the browser in front, so the page can't be reloaded or
 * closed while a photo is taken. Otherwise it opens the phone's camera app
 * (works over plain HTTP). "Gallery" picks existing photos.
 */
export function PhotoInput({
  onFiles,
  multiple = false,
  takeLabel = 'Take photo',
  big = false,
  disabled = false,
  maxPhotos = 10,
}: {
  onFiles: (files: File[]) => void
  multiple?: boolean
  maxPhotos?: number
  takeLabel?: string
  big?: boolean
  disabled?: boolean
}) {
  const cameraRef = useRef<HTMLInputElement>(null)
  const galleryRef = useRef<HTMLInputElement>(null)
  const [cameraOpen, setCameraOpen] = useState(false)

  const takePhoto = () => {
    if (canUseLiveCamera()) setCameraOpen(true)
    else cameraRef.current?.click()
  }

  const handle = (input: HTMLInputElement | null) => {
    const files = Array.from(input?.files ?? [])
    if (input) input.value = '' // allow picking the same file again
    if (files.length) onFiles(files)
  }

  return (
    <div className={big ? 'flex flex-col gap-3' : 'flex flex-wrap gap-2'}>
      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(e) => handle(e.currentTarget)}
      />
      <input
        ref={galleryRef}
        type="file"
        accept="image/*"
        multiple={multiple}
        hidden
        onChange={(e) => handle(e.currentTarget)}
      />
      <Button
        disabled={disabled}
        onClick={takePhoto}
        className={big ? 'min-h-16 text-lg' : ''}
      >
        <CameraIcon /> {takeLabel}
      </Button>
      <Button variant="secondary" disabled={disabled} onClick={() => galleryRef.current?.click()}>
        {multiple ? 'Choose photos' : 'Choose from gallery'}
      </Button>
      {cameraOpen && (
        <CameraCapture
          multiple={multiple}
          maxPhotos={maxPhotos}
          onClose={() => setCameraOpen(false)}
          onDone={(photos) => {
            setCameraOpen(false)
            if (photos.length) onFiles(photos)
          }}
          onFallback={() => {
            setCameraOpen(false)
            cameraRef.current?.click() // still inside the tap, so the browser allows it
          }}
        />
      )}
    </div>
  )
}

export function CameraIcon({ className = 'size-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={className} aria-hidden>
      <path d="M4 8a2 2 0 0 1 2-2h1.5l1.2-1.8A1 1 0 0 1 9.5 4h5a1 1 0 0 1 .8.2L16.5 6H18a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" />
      <circle cx="12" cy="12.5" r="3.5" />
    </svg>
  )
}
