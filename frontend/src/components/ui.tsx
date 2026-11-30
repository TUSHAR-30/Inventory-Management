import type { ButtonHTMLAttributes, ReactNode } from 'react'

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost'

const variants: Record<Variant, string> = {
  primary: 'bg-brand-700 text-white hover:bg-brand-800 disabled:bg-stone-400',
  secondary:
    'bg-white text-stone-800 ring-1 ring-stone-300 hover:bg-stone-100 dark:bg-stone-900 dark:text-stone-100 dark:ring-stone-700 dark:hover:bg-stone-800',
  danger: 'bg-white text-red-700 ring-1 ring-red-300 hover:bg-red-50 dark:bg-stone-900 dark:text-red-400 dark:ring-red-900',
  ghost: 'text-brand-700 hover:bg-brand-50 dark:text-brand-500 dark:hover:bg-stone-800',
}

export function Button({
  variant = 'primary',
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      type="button"
      className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-60 ${variants[variant]} ${className}`}
      {...props}
    />
  )
}

export function Spinner({ className = 'size-5' }: { className?: string }) {
  return (
    <span
      role="status"
      aria-label="Loading"
      className={`inline-block animate-spin rounded-full border-2 border-current border-r-transparent ${className}`}
    />
  )
}

export function Thumb({
  url,
  alt,
  className = '',
}: {
  url: string | null | undefined
  alt: string
  className?: string
}) {
  if (!url) {
    return (
      <div
        className={`flex items-center justify-center bg-stone-200 text-xs text-stone-500 dark:bg-stone-800 ${className}`}
      >
        No photo
      </div>
    )
  }
  return <img src={url} alt={alt} loading="lazy" className={`bg-white object-contain ${className}`} />
}

export function StockBadge({ quantity }: { quantity: number }) {
  const [label, style] =
    quantity <= 0
      ? ['Out of stock', 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300']
      : quantity <= LOW_STOCK
        ? [`Low · ${quantity}`, 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300']
        : [`${quantity} in stock`, 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300']
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${style}`}>{label}</span>
}

export const LOW_STOCK = 2

export function ErrorBox({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-xl bg-red-50 p-3 text-sm text-red-800 ring-1 ring-red-200 dark:bg-red-950/50 dark:text-red-300 dark:ring-red-900">
      {children}
    </div>
  )
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={`rounded-2xl bg-white p-4 shadow-sm ring-1 ring-stone-200 dark:bg-stone-900 dark:ring-stone-800 ${className}`}
    >
      {children}
    </div>
  )
}

export function PageTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-4 flex items-center justify-between gap-2">
      <h1 className="text-xl font-bold">{children}</h1>
      {action}
    </div>
  )
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-stone-600 dark:text-stone-400">{label}</span>
      {children}
    </label>
  )
}

export const inputClass =
  'w-full rounded-xl border-0 bg-white px-3 py-2.5 text-base ring-1 ring-stone-300 focus:ring-2 focus:ring-brand-600 focus:outline-none dark:bg-stone-900 dark:ring-stone-700'
