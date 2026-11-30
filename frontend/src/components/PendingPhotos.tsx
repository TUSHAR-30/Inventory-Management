import { useState } from 'react'
import { applyPhotoEdit, useObjectUrls } from '../lib/image'
import { PhotoEditor } from './PhotoEditor'

/**
 * Photos picked but not saved yet: each can be rotated/cropped (on the phone,
 * before upload) or removed. Used when adding a product and when adding
 * photos to an existing one.
 */
export function PendingPhotos({ photos, onChange, disabled = false }: {
  photos: Blob[]
  onChange: (photos: Blob[]) => void
  disabled?: boolean
}) {
  const urls = useObjectUrls(photos)
  const [editing, setEditing] = useState<number | null>(null)

  if (photos.length === 0) return null

  return (
    <>
      <ul className="flex gap-2 overflow-x-auto p-1">
        {urls.map((url, i) => (
          <li key={url} className="relative shrink-0">
            <img src={url} alt={`Photo ${i + 1}`}
              className="size-24 rounded-xl bg-white object-cover ring-1 ring-stone-200 dark:ring-stone-800" />
            <button type="button" aria-label={`Remove photo ${i + 1}`} disabled={disabled}
              onClick={() => onChange(photos.filter((_, j) => j !== i))}
              className="absolute top-1 right-1 flex size-7 items-center justify-center rounded-full bg-black/60 text-white hover:bg-red-600">
              ×
            </button>
            <button type="button" aria-label={`Rotate or crop photo ${i + 1}`} title="Rotate or crop" disabled={disabled}
              onClick={() => setEditing(i)}
              className="absolute right-1 bottom-1 flex size-7 items-center justify-center rounded-full bg-black/60 text-white hover:bg-brand-700">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
                strokeLinejoin="round" className="size-4" aria-hidden>
                <path d="M6 2v14a2 2 0 0 0 2 2h14M2 6h14a2 2 0 0 1 2 2v14" />
              </svg>
            </button>
          </li>
        ))}
      </ul>

      {editing !== null && urls[editing] && (
        <PhotoEditor url={urls[editing]} savingLabel="Applying…" onClose={() => setEditing(null)}
          onSave={async ({ rotate, crop }) => {
            const edited = await applyPhotoEdit(photos[editing], rotate, crop)
            onChange(photos.map((p, j) => (j === editing ? edited : p)))
            setEditing(null)
          }} />
      )}
    </>
  )
}
