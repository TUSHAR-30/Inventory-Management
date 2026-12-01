import type { ReactNode } from 'react'
import { BrowserRouter, Link, NavLink, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import { Spinner } from './components/ui'
import { AuthProvider, useAuth } from './lib/auth'
import { CartProvider, useCart } from './lib/cart'
import { formatPrice } from './lib/image'
import { useShopName } from './lib/shopName'
import AddProductPage from './pages/AddProductPage'
import CatalogItemPage from './pages/catalog/CatalogItemPage'
import CatalogLayout, { GiftMark } from './pages/catalog/CatalogLayout'
import CatalogPage from './pages/catalog/CatalogPage'
import FindByPhotoPage from './pages/catalog/FindByPhotoPage'
import GalleryPage from './pages/catalog/GalleryPage'
import GalleryManagerPage from './pages/GalleryManagerPage'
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
// Customers (no login): /catalog, /catalog/item/:id, /catalog/find, /catalog/gallery.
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
            <Route path="gallery" element={<GalleryPage />} />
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
            <Route path="settings/gallery" element={<GalleryManagerPage />} />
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
    <div className="relative min-h-dvh bg-cream-50 pb-44 dark:bg-stone-950">
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-72 bg-[radial-gradient(60%_100%_at_50%_0%,rgb(246_189_69/0.18),transparent)] dark:bg-[radial-gradient(60%_100%_at_50%_0%,rgb(20_184_166/0.10),transparent)]" />
      <header className="sticky top-0 z-20 border-b border-cream-200/70 bg-cream-50/85 backdrop-blur-md dark:border-stone-800 dark:bg-stone-950/85">
        <div className="mx-auto flex max-w-2xl items-center gap-2.5 px-4 py-2.5">
          <GiftMark />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-display text-xl leading-6 font-bold tracking-tight">{shopName}</span>
            <span className="block text-[11px] font-semibold tracking-[0.14em] text-brand-700 uppercase dark:text-brand-500">
              {greeting()}
            </span>
          </span>
          <Link to="/catalog" title="See the shop as customers do" aria-label="Customer view"
            className="flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-white px-3.5 text-sm font-semibold text-stone-700 shadow-warm ring-1 ring-stone-900/5 transition hover:text-brand-700 active:scale-95 dark:bg-stone-900 dark:text-stone-300 dark:ring-stone-800">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="size-4" aria-hidden>
              <path d="M3 9.5 5 4h14l2 5.5M3 9.5h18M3 9.5a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0M5 12.5V20h14v-7.5M10 20v-5h4v5" />
            </svg>
            Shop
          </Link>
        </div>
      </header>
      <main className="relative mx-auto max-w-2xl px-4 py-5">
        <Outlet />
      </main>
      <CartBar />
      <Dock />
    </div>
  )
}

function greeting() {
  const hour = new Date().getHours()
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'
}

const icon = (d: ReactNode) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="size-[22px]" aria-hidden>
    {d}
  </svg>
)

/** Floating bottom bar; Scan (the everyday action) is the big round button in the middle. */
function Dock() {
  return (
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <div className="mx-auto grid max-w-md grid-cols-5 items-end rounded-[1.75rem] bg-white/90 px-1.5 pt-1.5 pb-1.5 shadow-warm-lg ring-1 ring-stone-900/5 backdrop-blur-md dark:bg-stone-900/90 dark:ring-stone-800">
        <Tab to="/inventory" label="Inventory" icon={icon(<path d="M3 7l9-4 9 4-9 4zM3 7v10l9 4 9-4V7M12 11v10" />)} />
        <Tab to="/sales" label="Orders" icon={icon(<path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3" />)} />
        <NavLink to="/" end aria-label="Scan" className="group -mt-7 flex flex-col items-center gap-1 pb-1 text-[11px] font-semibold">
          {({ isActive }) => (
            <>
              <span className={`flex size-[3.75rem] items-center justify-center rounded-full bg-gradient-to-br from-brand-500 to-brand-800 text-white shadow-[0_10px_24px_-6px_rgb(15_118_110/0.6)] ring-4 ring-cream-50 transition group-active:scale-95 dark:ring-stone-950 ${
                isActive ? 'scale-105' : ''}`}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="size-7" aria-hidden>
                  <path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2" /><circle cx="12" cy="12" r="3.2" />
                </svg>
              </span>
              <span className={isActive ? 'text-brand-700 dark:text-brand-500' : 'text-stone-500'}>Scan</span>
            </>
          )}
        </NavLink>
        <Tab to="/reports" label="Reports" icon={icon(<path d="M4 20h16M7 16v-5M12 16V7M17 16v-8" />)} />
        <Tab to="/settings" label="Settings" icon={icon(<><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1L7 17M17 7l2.1-2.1" /></>)} />
      </div>
    </nav>
  )
}

/** Floating "order in progress" pill above the dock, shown whenever the cart has items. */
function CartBar() {
  const cart = useCart()
  const { pathname } = useLocation()
  if (cart.count === 0 || pathname === '/cart') return null
  return (
    <Link to="/cart"
      className="fixed inset-x-4 bottom-[calc(6.25rem+env(safe-area-inset-bottom))] z-30 mx-auto flex max-w-md animate-pop items-center gap-3 rounded-full bg-stone-900 py-2 pr-4 pl-2 text-white shadow-warm-lg transition active:scale-[0.98] dark:bg-white dark:text-stone-900">
      <span className="flex size-9 items-center justify-center rounded-full bg-gold-400 font-bold text-stone-900 tabular-nums">{cart.count}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[11px] leading-3 font-semibold tracking-wider text-white/60 uppercase dark:text-stone-500">Order in progress</span>
        <span className="block font-display text-lg leading-6 font-bold tabular-nums">{formatPrice(cart.subtotal)}</span>
      </span>
      <span className="text-sm font-semibold">Review →</span>
    </Link>
  )
}

function Tab({ to, label, icon }: { to: string; label: string; icon: ReactNode }) {
  return (
    <NavLink to={to}
      className={({ isActive }) => `flex flex-col items-center gap-0.5 rounded-2xl py-1.5 text-[11px] font-semibold transition ${
        isActive ? 'text-brand-700 dark:text-brand-500' : 'text-stone-500 hover:text-stone-700 dark:hover:text-stone-300'}`}>
      {({ isActive }) => (
        <>
          <span className={`flex h-8 w-12 items-center justify-center rounded-full transition ${isActive ? 'bg-brand-50 dark:bg-brand-800/30' : ''}`}>{icon}</span>
          {label}
        </>
      )}
    </NavLink>
  )
}
