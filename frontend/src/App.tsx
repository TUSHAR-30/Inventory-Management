import type { ReactNode } from 'react'
import { BrowserRouter, Link, NavLink, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import { Spinner } from './components/ui'
import { AuthProvider, useAuth } from './lib/auth'
import { CartProvider, useCart } from './lib/cart'
import { formatPrice } from './lib/image'
import { useShopName } from './lib/shopName'
import AddProductPage from './pages/AddProductPage'
import CatalogItemPage from './pages/catalog/CatalogItemPage'
import CatalogLayout from './pages/catalog/CatalogLayout'
import CatalogPage from './pages/catalog/CatalogPage'
import FindByPhotoPage from './pages/catalog/FindByPhotoPage'
import LoginPage from './pages/LoginPage'
import CartPage from './pages/CartPage'
import CustomerPage from './pages/CustomerPage'
import CustomersPage from './pages/CustomersPage'
import ExchangePage from './pages/ExchangePage'
import InventoryPage from './pages/InventoryPage'
import OrderPage from './pages/OrderPage'
import OrdersPage from './pages/OrdersPage'
import ProductPage from './pages/ProductPage'
import ReportsPage from './pages/ReportsPage'
import ScanPage from './pages/ScanPage'
import SettingsPage from './pages/SettingsPage'

// Page routes must not collide with API paths (/products, /orders, /shop,
// /public, /auth, ...), which is why orders live under /sales and the cart under /cart.
//
// Customers (no login): /catalog, /catalog/item/:id, /catalog/find.
// Everything else is the owner's app and needs the owner login. The server
// enforces this too; here it only decides which screens to show.
export default function App() {
  return (
    <AuthProvider>
    <CartProvider>
      <BrowserRouter>
        <Routes>
          <Route path="login" element={<LoginPage />} />
          <Route path="catalog" element={<CatalogLayout />}>
            <Route index element={<CatalogPage />} />
            <Route path="item/:id" element={<CatalogItemPage />} />
            <Route path="find" element={<FindByPhotoPage />} />
          </Route>
          <Route element={<RequireOwner><Layout /></RequireOwner>}>
            <Route index element={<ScanPage />} />
            <Route path="inventory" element={<InventoryPage />} />
            <Route path="item/:id" element={<ProductPage />} />
            <Route path="add" element={<AddProductPage />} />
            <Route path="cart" element={<CartPage />} />
            <Route path="sales" element={<OrdersPage />} />
            <Route path="sales/customers" element={<CustomersPage />} />
            <Route path="sales/customers/:key" element={<CustomerPage />} />
            <Route path="reports" element={<ReportsPage />} />
            <Route path="sales/:id" element={<OrderPage />} />
            <Route path="sales/:id/exchange" element={<ExchangePage />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </CartProvider>
    </AuthProvider>
  )
}

/** Owner screens. A visitor opening the shop's address gets the catalogue;
 *  any other owner page asks for the login and comes back afterwards. */
function RequireOwner({ children }: { children: ReactNode }) {
  const auth = useAuth()
  const location = useLocation()
  if (auth.loading) return <div className="py-20 text-center text-brand-700"><Spinner className="size-8" /></div>
  if (auth.owner) return children
  if (location.pathname === '/') return <Navigate to="/catalog" replace />
  return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />
}

function Layout() {
  const shopName = useShopName()
  return (
    <div className="min-h-dvh pb-40">
      <header className="sticky top-0 z-10 border-b border-stone-200 bg-stone-50/90 backdrop-blur dark:border-stone-800 dark:bg-stone-950/90">
        <div className="mx-auto flex max-w-2xl items-center gap-2 px-4 py-3">
          <img src="/favicon.svg" alt="" className="size-7" />
          <span className="min-w-0 truncate text-lg font-bold tracking-tight">{shopName}</span>
        </div>
      </header>
      <main className="mx-auto max-w-2xl px-4 py-5">
        <Outlet />
      </main>
      <CartBar />
      <nav className="fixed inset-x-0 bottom-0 z-20 border-t border-stone-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur dark:border-stone-800 dark:bg-stone-900/95">
        <div className="mx-auto grid max-w-2xl grid-cols-5">
          <Tab to="/" label="Scan" icon={<path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M8 12h8" />} />
          <Tab to="/inventory" label="Inventory" icon={<path d="M3 7l9-4 9 4-9 4zM3 7v10l9 4 9-4V7M12 11v10" />} />
          <Tab to="/sales" label="Orders" icon={<path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3" />} />
          <Tab to="/reports" label="Reports" icon={<path d="M4 20h16M7 16v-5M12 16V7M17 16v-8" />} />
          <Tab to="/settings" label="Settings" icon={<><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1L7 17M17 7l2.1-2.1" /></>} />
        </div>
      </nav>
    </div>
  )
}

/** Floating "order in progress" bar, shown whenever the cart has items. */
function CartBar() {
  const cart = useCart()
  const { pathname } = useLocation()
  if (cart.count === 0 || pathname === '/cart') return null
  return (
    <Link to="/cart"
      className="fixed inset-x-4 bottom-20 z-20 mx-auto flex max-w-2xl items-center justify-between rounded-2xl bg-brand-700 px-4 py-3 text-white shadow-lg mb-[env(safe-area-inset-bottom)]">
      <span className="font-semibold">🛒 {cart.count} item{cart.count === 1 ? '' : 's'} · {formatPrice(cart.subtotal)}</span>
      <span className="text-sm font-semibold">Review order →</span>
    </Link>
  )
}

function Tab({ to, label, icon }: { to: string; label: string; icon: ReactNode }) {
  return (
    <NavLink
      to={to}
      end={to === '/'}
      className={({ isActive }) =>
        `flex flex-col items-center gap-0.5 py-2.5 text-xs font-medium ${
          isActive ? 'text-brand-700 dark:text-brand-500' : 'text-stone-500'
        }`
      }
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="size-6" aria-hidden>
        {icon}
      </svg>
      {label}
    </NavLink>
  )
}
