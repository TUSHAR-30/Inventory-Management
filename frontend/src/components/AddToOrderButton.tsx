import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useCart } from '../lib/cart'
import type { CartProductInfo } from '../lib/cart'
import { Button } from './ui'

/** Adds one unit to the counter cart. Allowed beyond the stock count (stock then stays at 0). */
export function AddToOrderButton({ product, className = '' }: { product: CartProductInfo; className?: string }) {
  const cart = useCart()
  const [flash, setFlash] = useState(false)
  const inCart = cart.quantityOf(product.id)
  const beyond = Math.max(0, inCart - Math.max(0, product.quantity))

  return (
    <div className={className}>
      <Button
        className="w-full"
        onClick={() => {
          if (cart.add(product)) {
            setFlash(true)
            setTimeout(() => setFlash(false), 1200)
          }
        }}
      >
        {flash ? '✓ Added' : inCart ? 'Add one more' : 'Add to order'}
      </Button>
      {inCart > 0 && (
        <p className="mt-1 text-center text-xs text-stone-500">
          {inCart} in order ·{' '}
          <Link to="/cart" className="font-semibold text-brand-700 dark:text-brand-500">View order →</Link>
        </p>
      )}
      {(product.quantity <= 0 || beyond > 0) && (
        <p className="mt-1 text-center text-xs text-amber-700 dark:text-amber-400">
          {product.quantity <= 0 ? 'Stock count is 0' : `Only ${product.quantity} in stock`}: you can still sell it; stock stays at 0.
        </p>
      )}
    </div>
  )
}
