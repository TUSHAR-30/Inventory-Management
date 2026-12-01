import { useEffect, useState } from 'react'
import { Link, useNavigate, useOutletContext, useParams } from 'react-router-dom'
import { publicApi } from '../../api'
import type { PublicProductDetail, PublicShop } from '../../api'
import { Card, ErrorBox, Spinner, Thumb } from '../../components/ui'
import { formatPrice } from '../../lib/image'
import { AvailabilityBadge, VisitUs } from './CatalogLayout'

/** One product for customers: photos, price, availability, how to buy. */
export default function CatalogItemPage() {
  const { id = '' } = useParams()
  const shop = useOutletContext<PublicShop | null>()
  const navigate = useNavigate()
  const [product, setProduct] = useState<PublicProductDetail | null>(null)
  const [error, setError] = useState('')
  const [photo, setPhoto] = useState(0)

  useEffect(() => {
    publicApi.product(id).then(setProduct).catch((e) => setError(e.message))
  }, [id])

  if (error) return <ErrorBox>{error === 'Product not found' ? 'This product is no longer available.' : error}</ErrorBox>
  if (!product) return <div className="py-10 text-center text-brand-700"><Spinner className="size-8" /></div>

  const photos = product.images.length ? product.images : [product.thumbnail_url]

  return (
    <div className="space-y-4">
      <button type="button" onClick={() => (history.length > 1 ? navigate(-1) : navigate('/catalog'))}
        className="text-sm font-semibold text-brand-700 dark:text-brand-500">
        {history.length > 1 ? '← Back' : '← All products'}
      </button>

      <div className="md:grid md:grid-cols-2 md:gap-6">
        <div>
          {/* White frame with breathing room, so the photo's own edges are never trimmed. */}
          <div className="rounded-2xl bg-white p-3 ring-1 ring-stone-200 sm:p-4 dark:ring-stone-800">
            <Thumb url={photos[photo]} alt={product.name} className="aspect-square w-full rounded-lg" />
          </div>
          {photos.length > 1 && (
            // p-1: room for the selected outline, which the scrolling row would otherwise clip.
            <ul className="mt-2 flex gap-2 overflow-x-auto p-1" aria-label="More photos">
              {photos.map((url, i) => (
                <li key={`${url}-${i}`} className="shrink-0">
                  <button type="button" onClick={() => setPhoto(i)} aria-label={`Photo ${i + 1}`} aria-pressed={i === photo}
                    className={`block rounded-xl bg-white p-1 transition ${i === photo
                      ? 'ring-2 ring-brand-700'
                      : 'ring-1 ring-stone-200 hover:ring-stone-400 dark:ring-stone-700'}`}>
                    <Thumb url={url} alt="" className="size-16 rounded-lg" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="mt-4 space-y-3 md:mt-0">
          {product.category && <p className="text-sm text-stone-500">{product.category}</p>}
          <h1 className="text-2xl font-bold">{product.name}</h1>
          <p className="text-2xl font-bold">{formatPrice(product.price)}</p>
          {/* Own block: spacing between items doesn't apply to an inline label. */}
          <div><AvailabilityBadge value={product.availability} /></div>
          {product.description && <p className="whitespace-pre-line text-stone-700 dark:text-stone-300">{product.description}</p>}

          <Card className="space-y-2 text-sm">
            <p className="font-semibold">
              {product.availability === 'sold_out'
                ? 'Sold out right now. Call us to ask when it’s back.'
                : 'Available at our shop. Call to keep one aside for you.'}
            </p>
            {shop && <VisitUs shop={shop} compact />}
          </Card>
        </div>
      </div>

      <Link to="/catalog" className="block text-center text-sm font-semibold text-brand-700 dark:text-brand-500">
        See all products
      </Link>
    </div>
  )
}
