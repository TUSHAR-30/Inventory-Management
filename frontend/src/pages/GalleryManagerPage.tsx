import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { galleryApi } from '../api'
import type { GalleryPhoto } from '../api'
import { PendingPhotos } from '../components/PendingPhotos'
import { PhotoInput } from '../components/PhotoInput'
import { Button, Card, ErrorBox, PageTitle, Spinner, inputClass } from '../components/ui'
import { shrinkImageTo } from '../lib/image'

const MAX_UPLOAD = 10 // per upload (server limit)
const SHARP_SIDE = 2000 // shop photos are shown full screen: keep them sharp

/** Owner: photos of the shop for the customer Gallery. The first is the cover. */
export default function GalleryManagerPage() {
  const [photos, setPhotos] = useState<GalleryPhoto[] | null>(null)
  const [pending, setPending] = useState<Blob[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    galleryApi.list().then(setPhotos).catch((e) => setError(e.message))
  }, [])

  const run = async (action: () => Promise<GalleryPhoto[]>) => {
    setBusy(true)
    setError('')
    try {
      setPhotos(await action())
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function pick(files: File[]) {
    const shrunk = await Promise.all(files.map((f) => shrinkImageTo(f, SHARP_SIDE)))
    setPending((p) => [...p, ...shrunk].slice(0, MAX_UPLOAD))
  }

  async function upload() {
    setBusy(true)
    setError('')
    try {
      await galleryApi.add(pending)
      setPending([])
      setPhotos(await galleryApi.list())
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const move = (from: number, to: number) => {
    if (!photos || to < 0 || to >= photos.length) return
    const ids = photos.map((p) => p.id)
    const [id] = ids.splice(from, 1)
    ids.splice(to, 0, id)
    run(() => galleryApi.reorder(ids))
  }

  return (
    <div className="space-y-4">
      <Link to="/settings" className="text-sm font-semibold text-brand-700 dark:text-brand-500">← Settings</Link>
      <PageTitle action={
        <Link to="/catalog/gallery" className="text-sm font-semibold text-brand-700 dark:text-brand-500">Customer view →</Link>
      }>Shop gallery</PageTitle>

      <p className="text-sm text-stone-500">
        Photos of your shop for customers: the front, shelves, festive displays. The first photo is the
        big cover. These are only for the Gallery; the AI doesn’t use them.
      </p>

      {error && <ErrorBox>{error}</ErrorBox>}

      <Card className="space-y-3">
        <p className="font-semibold">Add photos</p>
        <PendingPhotos photos={pending} onChange={setPending} disabled={busy} />
        <PhotoInput onFiles={pick} multiple maxPhotos={MAX_UPLOAD - pending.length}
          disabled={busy || pending.length >= MAX_UPLOAD} />
        {pending.length > 0 && (
          <Button className="w-full" disabled={busy} onClick={upload}>
            {busy ? <Spinner /> : null}
            Upload {pending.length} photo{pending.length === 1 ? '' : 's'}
          </Button>
        )}
      </Card>

      {!photos && !error && <div className="py-6 text-center text-brand-700"><Spinner className="size-6" /></div>}
      {photos && photos.length === 0 && (
        <p className="py-6 text-center text-sm text-stone-500">No shop photos yet. Customers won’t see a Gallery tab until you add some.</p>
      )}

      {photos && photos.length > 0 && (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2" aria-busy={busy}>
          {photos.map((photo, i) => (
            <li key={photo.id}>
              <Card className="space-y-3 !p-3">
                <div className="relative overflow-hidden rounded-xl bg-stone-100 dark:bg-stone-800">
                  <img src={photo.thumb_url} alt={photo.caption || `Shop photo ${i + 1}`} className="aspect-[4/3] w-full object-cover" />
                  <span className="absolute top-2 left-2 rounded-full bg-black/60 px-2.5 py-1 text-xs font-semibold text-white">
                    {i === 0 ? '★ Cover' : `#${i + 1}`}
                  </span>
                </div>
                <CaptionInput key={photo.caption} photo={photo} disabled={busy}
                  onSave={(caption) => run(() => galleryApi.caption(photo.id, caption))} />
                <div className="flex items-center gap-2">
                  <Button variant="secondary" className="!px-3" disabled={busy || i === 0}
                    onClick={() => move(i, i - 1)} aria-label="Move earlier">←</Button>
                  <Button variant="secondary" className="!px-3" disabled={busy || i === photos.length - 1}
                    onClick={() => move(i, i + 1)} aria-label="Move later">→</Button>
                  {i !== 0 && (
                    <Button variant="ghost" className="!px-2" disabled={busy} onClick={() => move(i, 0)}>Make cover</Button>
                  )}
                  <Button variant="danger" className="ml-auto !px-3" disabled={busy} aria-label="Delete photo"
                    onClick={() => { if (confirm('Delete this shop photo?')) run(() => galleryApi.remove(photo.id)) }}>
                    Delete
                  </Button>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** Caption, saved when you leave the box or press Enter (re-created when the saved caption changes). */
function CaptionInput({ photo, disabled, onSave }: {
  photo: GalleryPhoto
  disabled: boolean
  onSave: (caption: string) => void
}) {
  const [text, setText] = useState(photo.caption)
  const save = () => { if (text.trim() !== photo.caption) onSave(text) }
  return (
    <input className={inputClass} value={text} maxLength={120} disabled={disabled}
      placeholder="Caption (optional), e.g. Diwali gift corner"
      aria-label="Caption" onChange={(e) => setText(e.target.value)} onBlur={save}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
  )
}
