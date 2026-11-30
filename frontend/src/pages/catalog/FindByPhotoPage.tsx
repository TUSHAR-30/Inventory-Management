import { useEffect, useState } from 'react'
import { useOutletContext } from 'react-router-dom'
import { ApiError, publicApi } from '../../api'
import type { PhotoSearchResult, PublicShop } from '../../api'
import { PhotoInput } from '../../components/PhotoInput'
import { Card, ErrorBox, Spinner } from '../../components/ui'
import { shrinkImage } from '../../lib/image'
import { ProductGrid } from './CatalogPage'
import { VisitUs } from './CatalogLayout'

type State =
  | { phase: 'idle' }
  | { phase: 'searching'; preview: string }
  | { phase: 'done'; preview: string; result: PhotoSearchResult }
  | { phase: 'error'; preview: string; message: string }

/** "Do you have this toy?" for customers. The photo isn't kept by the shop. */
export default function FindByPhotoPage() {
  const shop = useOutletContext<PublicShop | null>()
  const [state, setState] = useState<State>({ phase: 'idle' })

  const preview = state.phase === 'idle' ? null : state.preview
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview) }, [preview])

  async function search(files: File[]) {
    const photo = await shrinkImage(files[0])
    const url = URL.createObjectURL(photo)
    setState({ phase: 'searching', preview: url })
    try {
      setState({ phase: 'done', preview: url, result: await publicApi.searchByPhoto(photo) })
    } catch (e) {
      const message = e instanceof ApiError && e.status === 0
        ? 'Couldn’t reach the shop. Please try again.' : (e as Error).message
      setState({ phase: 'error', preview: url, message })
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold">Do we have this toy?</h1>
        <p className="text-sm text-stone-500">
          Take or choose a photo of a toy. We’ll show you if it’s in our shop, with the price.
        </p>
      </div>

      {state.phase !== 'idle' && (
        <div className="flex items-center gap-3">
          <img src={state.preview} alt="Your photo"
            className="size-20 shrink-0 rounded-xl bg-white object-cover ring-1 ring-stone-200 dark:ring-stone-800" />
          <div className="text-sm">
            {state.phase === 'searching' && (
              <p className="flex items-center gap-2 font-medium text-brand-700 dark:text-brand-500">
                <Spinner className="size-4" /> Looking in our shop…
              </p>
            )}
            {state.phase === 'done' && state.result.status === 'matched' && (
              <p className="text-lg font-bold text-emerald-700 dark:text-emerald-400">🎉 Yes, we have it!</p>
            )}
            {state.phase === 'done' && state.result.status === 'ambiguous' && (
              <p className="font-semibold text-amber-700 dark:text-amber-400">Is it one of these?</p>
            )}
            {state.phase === 'done' && state.result.status === 'unknown' && (
              <p className="font-semibold">We couldn’t find this toy.</p>
            )}
          </div>
        </div>
      )}

      {state.phase === 'error' && <ErrorBox>{state.message}</ErrorBox>}

      {state.phase === 'done' && state.result.matches.length > 0 && <ProductGrid products={state.result.matches} />}

      {state.phase === 'done' && state.result.status === 'unknown' && (
        <Card className="space-y-2 text-sm">
          <p>It may still be in the shop, or we can order it. Give us a call or visit us.</p>
          {shop && <VisitUs shop={shop} compact />}
        </Card>
      )}

      {state.phase !== 'searching' && (
        <PhotoInput onFiles={search} big={state.phase === 'idle'}
          takeLabel={state.phase === 'idle' ? 'Take a photo' : 'Try another photo'} />
      )}

      <p className="text-xs text-stone-400">Your photo is only used for this search and isn’t saved.</p>
    </div>
  )
}
