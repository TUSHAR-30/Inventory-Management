import type { CartLine } from './cart'

/** Price used for a cart line: the hand-set price if valid, else the stored price. */
export function linePrice(line: CartLine) {
  if (line.priceText == null || line.priceText.trim() === '') return line.price
  const value = Number(line.priceText)
  return Number.isFinite(value) && value >= 0 ? value : line.price
}

export function linePriceValid(line: CartLine) {
  if (line.priceText == null) return true
  const value = Number(line.priceText)
  return line.priceText.trim() !== '' && Number.isFinite(value) && value >= 0
}
