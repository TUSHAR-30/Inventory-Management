import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useCart } from '../lib/cart'
import type { CartProductInfo } from '../lib/cart'
import { Button } from './ui'

/** Adds one unit to the counter cart. Strict stock rule: can't add more than in stock. */
export function AddToOrderButton({ product, className = '' }: { product: CartProductInfo; className?: string }) {
  const cart = useCart()
  const [flash, setFlash] = useState(false)
  const inCart = cart.quantityOf(product.id)
  const left = product.quantity - inCart

  if (product.quantity <= 0) {
    return (
      <p className={`rounded-xl bg-red-50 p-2 text-center text-sm text-red-800 dark:bg-red-950/50 dark:text-red-300 ${className}`}>
        Out of stock. Update the stock count before selling.
      </p>
    )
  }

  return (
    <div className={className}>
      <Button
        className="w-full"
        disabled={left <= 0}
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
          {inCart} in order{left <= 0 ? ' (all stock)' : ''} ·{' '}
          <Link to="/cart" className="font-semibold text-brand-700 dark:text-brand-500">View order →</Link>
        </p>
      )}
    </div>
  )
}
