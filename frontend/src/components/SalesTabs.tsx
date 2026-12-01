import { NavLink } from 'react-router-dom'

/** "Orders | Customers" switch at the top of both screens. */
export function SalesTabs() {
  const tab = ({ isActive }: { isActive: boolean }) =>
    `flex h-9 flex-1 items-center justify-center rounded-full text-sm font-semibold transition ${
      isActive ? 'bg-stone-900 text-white shadow-sm dark:bg-white dark:text-stone-900' : 'text-stone-600 hover:bg-cream-100 dark:text-stone-400 dark:hover:bg-stone-800'}`
  return (
    <nav aria-label="Sales" className="mb-4 flex gap-1 rounded-full bg-white p-1 shadow-warm ring-1 ring-stone-900/5 dark:bg-stone-900 dark:ring-stone-800">
      <NavLink to="/sales" end className={tab}>Orders</NavLink>
      <NavLink to="/sales/customers" className={tab}>Customers</NavLink>
    </nav>
  )
}
