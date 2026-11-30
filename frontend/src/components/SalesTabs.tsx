import { NavLink } from 'react-router-dom'

/** "Orders | Customers" switch at the top of both screens. */
export function SalesTabs() {
  const tab = ({ isActive }: { isActive: boolean }) =>
    `flex-1 rounded-lg py-1.5 text-center text-sm font-semibold transition ${
      isActive ? 'bg-white text-stone-900 shadow-sm dark:bg-stone-800 dark:text-stone-100' : 'text-stone-500'}`
  return (
    <nav aria-label="Sales" className="mb-4 flex rounded-xl bg-stone-200/70 p-1 dark:bg-stone-900">
      <NavLink to="/sales" end className={tab}>Orders</NavLink>
      <NavLink to="/sales/customers" className={tab}>Customers</NavLink>
    </nav>
  )
}
