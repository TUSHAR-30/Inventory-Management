import { formatPrice } from '../lib/image'

/** "Profit per item ₹150 (30%)" under the price fields; warns when selling at a loss. */
export function ProfitHint({ price, cost }: { price: number | null; cost: number | null }) {
  if (price === null || cost === null || !Number.isFinite(price) || !Number.isFinite(cost)) {
    return <p className="text-xs text-stone-500">Add the purchase price to see profit on every sale.</p>
  }
  const profit = Math.round((price - cost) * 100) / 100
  const margin = price > 0 ? Math.round((profit / price) * 100) : null
  if (profit < 0) {
    return (
      <p className="text-xs font-medium text-red-700 dark:text-red-400">
        ⚠ Selling below the purchase price: a loss of {formatPrice(-profit)} per item.
      </p>
    )
  }
  return (
    <p className="text-xs text-stone-600 dark:text-stone-400">
      Profit per item: <strong className="text-emerald-700 dark:text-emerald-400">{formatPrice(profit)}</strong>
      {margin !== null && ` (${margin}% of the price)`}
    </p>
  )
}
