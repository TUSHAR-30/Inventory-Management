import type { ButtonHTMLAttributes, ReactNode } from 'react'

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost'

const variants: Record<Variant, string> = {
  primary: 'bg-gradient-to-b from-brand-600 to-brand-700 text-white shadow-warm hover:from-brand-700 hover:to-brand-800 disabled:from-stone-400 disabled:to-stone-400 disabled:shadow-none',
  secondary:
    'bg-white text-stone-800 ring-1 ring-stone-900/10 shadow-warm hover:bg-cream-100 dark:bg-stone-900 dark:text-stone-100 dark:ring-stone-700 dark:hover:bg-stone-800',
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
      className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl px-4 text-sm font-semibold transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60 disabled:active:scale-100 ${variants[variant]} ${className}`}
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
        className={`flex items-center justify-center bg-cream-100 text-2xl dark:bg-stone-800 ${className}`}
        role="img" aria-label="No photo"
      >
        <span aria-hidden className="opacity-50">🎁</span>
      </div>
    )
  }
  return <img src={url} alt={alt} loading="lazy" className={`bg-white object-contain ${className}`} />
}

/** Dot + label. `floating`: frosted chip laid over a photo. */
export function StockBadge({ quantity, floating = false }: { quantity: number; floating?: boolean }) {
  const [label, dot, text] =
    quantity <= 0
      ? ['Out of stock', 'bg-red-500', 'text-red-800 dark:text-red-300']
      : quantity <= LOW_STOCK
        ? [`Low · ${quantity}`, 'bg-gold-500 animate-pulse', 'text-amber-800 dark:text-amber-300']
        : [`${quantity} in stock`, 'bg-emerald-500', 'text-emerald-800 dark:text-emerald-300']
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap ${text} ${
      floating ? 'bg-white/90 shadow-sm backdrop-blur dark:bg-stone-900/85' : 'bg-white ring-1 ring-stone-900/10 dark:bg-stone-900 dark:ring-stone-700'}`}>
      <span aria-hidden className={`size-1.5 rounded-full ${dot}`} />
      {label}
    </span>
  )
}

export const LOW_STOCK = 2

export function ErrorBox({ children }: { children: ReactNode }) {
  return (
    <div role="alert" className="rounded-2xl bg-red-50 p-3 text-sm text-red-800 ring-1 ring-red-200 dark:bg-red-950/50 dark:text-red-300 dark:ring-red-900">
      {children}
    </div>
  )
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={`rounded-3xl bg-white p-4 shadow-warm ring-1 ring-stone-900/5 dark:bg-stone-900 dark:ring-stone-800 ${className}`}
    >
      {children}
    </div>
  )
}

export function PageTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-4 flex items-center justify-between gap-2">
      <h1 className="font-display text-[1.7rem] leading-tight font-bold tracking-tight">{children}</h1>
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
  'w-full rounded-2xl border-0 bg-white px-3.5 py-2.5 text-base shadow-[inset_0_1px_2px_rgb(0_0_0/0.04)] ring-1 ring-stone-900/10 transition placeholder:text-stone-400 focus:ring-2 focus:ring-brand-600 focus:outline-none dark:bg-stone-900 dark:ring-stone-700'
