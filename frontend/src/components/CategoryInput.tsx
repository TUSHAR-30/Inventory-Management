import { useEffect, useId, useState } from 'react'
import { api } from '../api'
import type { Category } from '../api'
import { inputClass } from './ui'

/** Free-text category with the existing categories as suggestions. */
export function CategoryInput({
  value,
  onChange,
  disabled = false,
}: {
  value: string
  onChange: (value: string) => void
  disabled?: boolean
}) {
  const listId = useId()
  const [categories, setCategories] = useState<Category[]>([])

  useEffect(() => {
    api.listCategories()
      .then((list) => setCategories(Array.isArray(list) ? list : []))
      .catch(() => setCategories([]))
  }, [])

  return (
    <>
      <input className={inputClass} list={listId} value={value} maxLength={60} disabled={disabled}
        placeholder="e.g. Soft toys, Gifts, Board games"
        onChange={(e) => onChange(e.target.value)} />
      <datalist id={listId}>
        {categories.map((c) => <option key={c.name} value={c.name} />)}
      </datalist>
      {categories.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {categories.slice(0, 12).map((c) => (
            <button key={c.name} type="button" disabled={disabled} onClick={() => onChange(c.name)}
              className={`rounded-full px-2.5 py-1 text-xs font-medium ring-1 ${
                value.trim().toLowerCase() === c.name.toLowerCase()
                  ? 'bg-brand-700 text-white ring-brand-700'
                  : 'bg-white text-stone-700 ring-stone-300 dark:bg-stone-900 dark:text-stone-300 dark:ring-stone-700'
              }`}>
              {c.name}
            </button>
          ))}
        </div>
      )}
    </>
  )
}
