import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { linePrice } from './cartPrice'

/** One line in the counter cart. `inStock` is the stock seen when it was added;
 *  the server re-checks stock when the order is completed. */
export interface CartLine {
  productId: string
  name: string
  price: number
  thumbnailUrl: string | null
  inStock: number
  quantity: number
  /** Price typed for this order only (as typed); null = stored price. */
  priceText?: string | null
}

export interface CartProductInfo {
  id: string
  name: string
  price: number
  quantity: number // stock
  thumbnailUrl: string | null
}

interface CartContextValue {
  lines: CartLine[]
  count: number
  subtotal: number
  /** Returns false (and adds nothing) if there isn't enough stock. */
  add: (product: CartProductInfo, quantity?: number) => boolean
  setQuantity: (productId: string, quantity: number) => void
  setPrice: (productId: string, priceText: string | null) => void
  updateStock: (productId: string, inStock: number) => void
  remove: (productId: string) => void
  clear: () => void
  quantityOf: (productId: string) => number
}

const STORAGE_KEY = 'toystock-cart-v1'
const CartContext = createContext<CartContextValue | null>(null)

function loadCart(): CartLine[] {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]')
    return Array.isArray(stored) ? stored : []
  } catch {
    return []
  }
}

export function CartProvider({ children }: { children: ReactNode }) {
  const [lines, setLines] = useState<CartLine[]>(loadCart)

  // Keep the cart across page reloads (per browser).
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(lines))
    } catch {
      /* storage unavailable (private mode): cart still works for this visit */
    }
  }, [lines])

  const quantityOf = useCallback(
    (productId: string) => lines.find((l) => l.productId === productId)?.quantity ?? 0,
    [lines],
  )

  const add = useCallback(
    (product: CartProductInfo, quantity = 1) => {
      const current = lines.find((l) => l.productId === product.id)?.quantity ?? 0
      if (current + quantity > product.quantity) return false
      setLines((prev) => {
        const existing = prev.find((l) => l.productId === product.id)
        if (existing) {
          return prev.map((l) =>
            l.productId === product.id
              ? { ...l, quantity: l.quantity + quantity, inStock: product.quantity, price: product.price, priceText: l.priceText ?? null }
              : l,
          )
        }
        return [...prev, {
          productId: product.id, name: product.name, price: product.price,
          thumbnailUrl: product.thumbnailUrl, inStock: product.quantity, quantity,
        }]
      })
      return true
    },
    [lines],
  )

  const setQuantity = useCallback((productId: string, quantity: number) => {
    setLines((prev) =>
      quantity <= 0
        ? prev.filter((l) => l.productId !== productId)
        : prev.map((l) => (l.productId === productId ? { ...l, quantity } : l)),
    )
  }, [])

  const setPrice = useCallback((productId: string, priceText: string | null) => {
    setLines((prev) => prev.map((l) => (l.productId === productId ? { ...l, priceText } : l)))
  }, [])

  const updateStock = useCallback((productId: string, inStock: number) => {
    setLines((prev) => prev.map((l) => (l.productId === productId ? { ...l, inStock } : l)))
  }, [])

  const remove = useCallback((productId: string) => {
    setLines((prev) => prev.filter((l) => l.productId !== productId))
  }, [])

  const clear = useCallback(() => setLines([]), [])

  const value = useMemo<CartContextValue>(() => ({
    lines,
    count: lines.reduce((sum, l) => sum + l.quantity, 0),
    subtotal: Math.round(lines.reduce((sum, l) => sum + linePrice(l) * l.quantity, 0) * 100) / 100,
    add, setQuantity, setPrice, updateStock, remove, clear, quantityOf,
  }), [lines, add, setQuantity, setPrice, updateStock, remove, clear, quantityOf])

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export function useCart() {
  const context = useContext(CartContext)
  if (!context) throw new Error('useCart must be used inside <CartProvider>')
  return context
}
