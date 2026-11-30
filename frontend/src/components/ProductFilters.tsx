// Filter controls shared by the owner Inventory and the customer catalogue.
import { useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { PILL_ACTIVE, PILL_IDLE, PRICE_PRESETS, priceLabel, toPrice } from '../lib/filters'
import { inputClass } from './ui'

export function SearchBox({ value, onChange, placeholder = 'Search products…' }: {
  value: string
  onChange: (value: string) => void
  placeholder?: string
}) {
  return (
    <div className="relative">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden
        className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-stone-400">
        <circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" />
      </svg>
      <input className={`${inputClass} pl-10`} type="search" placeholder={placeholder} value={value}
        aria-label={placeholder.replace('…', '')} onChange={(e) => onChange(e.target.value)} />
    </div>
  )
}

function Chevron({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden
      className={`pointer-events-none absolute top-1/2 right-2 size-3.5 -translate-y-1/2 text-stone-500 transition ${className}`}>
      <path d="m6 9 6 6 6-6" />
    </svg>
  )
}

/** Compact dropdown that looks like a pill; filled when a filter is active. */
export function PillSelect({ label, active, value, onChange, children }: {
  label: string
  active: boolean
  value: string
  onChange: (value: string) => void
  children: ReactNode
}) {
  return (
    <div className="relative min-w-0">
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}
        className={`h-9 w-full appearance-none truncate rounded-full py-0 pr-6 pl-3 text-sm font-medium ring-1 focus:ring-2 focus:ring-brand-600 focus:outline-none sm:w-auto sm:max-w-52 ${
          active ? PILL_ACTIVE : PILL_IDLE}`}>
        {children}
      </select>
      <Chevron />
    </div>
  )
}

/** The "Price" pill; shows the range once set. */
export function PriceButton({ min, max, open, onToggle }: {
  min: number | null
  max: number | null
  open: boolean
  onToggle: () => void
}) {
  const active = min !== null || max !== null
  return (
    <button type="button" aria-expanded={open} aria-controls="price-panel" onClick={onToggle}
      className={`relative flex h-9 min-w-0 items-center rounded-full pr-6 pl-3 text-sm font-medium ring-1 sm:min-w-28 ${
        active || open ? PILL_ACTIVE : PILL_IDLE}`}>
      <span className="truncate">{active ? priceLabel(min, max) : 'Price'}</span>
      <Chevron className={open ? 'rotate-180' : ''} />
    </button>
  )
}

/** Round icon button for sorting; a dot shows when the order isn't the default. */
export function SortButton<T extends string>({ value, options, defaultValue, onChange }: {
  value: T
  options: Record<T, string>
  defaultValue: T
  onChange: (value: T) => void
}) {
  return (
    <div className={`relative size-9 shrink-0 rounded-full ring-1 focus-within:ring-2 focus-within:ring-brand-600 sm:ml-auto ${PILL_IDLE}`}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden
        className="pointer-events-none absolute inset-0 m-auto size-4">
        <path d="M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4" />
      </svg>
      {value !== defaultValue && (
        <span aria-hidden className="absolute top-0 right-0 size-2.5 rounded-full bg-brand-700 ring-2 ring-white dark:ring-stone-900" />
      )}
      {/* Invisible native select on top: the phone shows its own picker. */}
      <select aria-label={`Sort: ${options[value]}`} title={`Sort: ${options[value]}`} value={value}
        onChange={(e) => onChange(e.target.value as T)}
        className="absolute inset-0 cursor-pointer appearance-none rounded-full opacity-0">
        {(Object.entries(options) as [T, string][]).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
      </select>
    </div>
  )
}

/** Min/max boxes plus quick ranges; opens under the filter row. */
export function PricePanel({ min, max, bounds, onApply, onClose }: {
  min: number | null
  max: number | null
  bounds: { low: number; high: number } | null
  onApply: (min: number | null, max: number | null) => void
  onClose: () => void
}) {
  const [minText, setMinText] = useState(min === null ? '' : String(min))
  const [maxText, setMaxText] = useState(max === null ? '' : String(max))
  const minValue = toPrice(minText)
  const maxValue = toPrice(maxText)
  const invalid = (minText.trim() !== '' && minValue === null) || (maxText.trim() !== '' && maxValue === null)
  const nothingSet = min === null && max === null && !minText && !maxText

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!invalid) onApply(minValue, maxValue)
  }

  const box = (label: string, value: string, set: (v: string) => void, hint: number | undefined) => (
    <label className="relative min-w-0 flex-1">
      <span className="mb-1 block text-xs font-medium text-stone-500">{label}</span>
      <span aria-hidden className="pointer-events-none absolute bottom-2.5 left-3 text-stone-400">₹</span>
      <input className={`${inputClass} pl-7 tabular-nums`} inputMode="decimal" value={value}
        placeholder={hint === undefined ? '' : hint.toLocaleString('en-IN')}
        onChange={(e) => set(e.target.value.replace(/[^0-9.]/g, ''))} />
    </label>
  )

  return (
    <form id="price-panel" onSubmit={submit} onKeyDown={(e) => { if (e.key === 'Escape') onClose() }}
      className="mt-2 space-y-3 rounded-2xl bg-white p-3 shadow-sm ring-1 ring-stone-200 dark:bg-stone-900 dark:ring-stone-800">
      <div className="flex items-end gap-2">
        {box('Min', minText, setMinText, bounds?.low)}
        <span aria-hidden className="pb-2.5 text-stone-400">–</span>
        {box('Max', maxText, setMaxText, bounds?.high)}
      </div>

      <div className="flex flex-wrap gap-1.5">
        {PRICE_PRESETS.map((p) => (
          <button key={p.label} type="button" onClick={() => onApply(p.min, p.max)}
            className={`rounded-full px-2.5 py-1 text-xs font-medium ring-1 ${
              p.min === min && p.max === max ? PILL_ACTIVE : PILL_IDLE}`}>
            {p.label}
          </button>
        ))}
      </div>

      {invalid && <p className="text-xs text-red-700 dark:text-red-400">Enter prices as numbers, e.g. 250</p>}

      <div className="flex items-center justify-between gap-2 border-t border-stone-200 pt-3 dark:border-stone-800">
        <button type="button" onClick={() => onApply(null, null)} disabled={nothingSet}
          className="px-1 text-sm font-semibold text-stone-500 disabled:opacity-40">
          Clear
        </button>
        <button type="submit" disabled={invalid}
          className="min-h-9 rounded-xl bg-brand-700 px-5 text-sm font-semibold text-white disabled:opacity-50">
          Apply
        </button>
      </div>
    </form>
  )
}

/** "7 of 64 · Clear filters" — only while a filter is on. */
export function FilterSummary({ shown, total, onClear }: { shown: number; total: number; onClear: () => void }) {
  return (
    <div className="mt-2 mb-3 flex h-5 items-center gap-2 text-sm text-stone-500">
      <span>{shown} of {total}</span>
      <button type="button" onClick={onClear} className="font-semibold text-brand-700 dark:text-brand-500">
        Clear filters
      </button>
    </div>
  )
}
