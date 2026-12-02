// Typed client for the ToyStock FastAPI backend (same origin; Vite proxies in dev).

export type ImageSource = 'catalog' | 'upload' | 'scan' | 'legacy'

export interface ProductImage {
  id: string
  url: string | null // null for legacy references without a saved photo
  source: ImageSource
  public: boolean // shown to customers (the AI uses every photo)
  created_at: string | null
}

export interface Product {
  id: string
  name: string
  description: string
  category: string // "" = uncategorised
  quantity: number
  price: number
  cost: number | null // purchase price (owner only); null = not set
  image_count: number
  thumbnail_url: string | null
  created_at: string | null
  updated_at: string | null
}

export interface ProductDetail extends Product {
  images: ProductImage[]
}

export interface Category {
  name: string
  count: number
}

/** One page of a product list, plus what the filter bar needs. */
export interface ProductPage<T> {
  items: T[]
  total: number // matching search + filters
  searched: number // matching the search only
  page: number
  pages: number
  page_size: number
  categories: Category[] // counts within the search
  uncategorised: number
  price_bounds: { low: number; high: number } | null
}

export interface PageQuery {
  q?: string
  category?: string
  min_price?: number
  max_price?: number
  sort?: string
  page?: number
}

/** Query string from an object, skipping empty values. */
function queryString(params: object) {
  const entries = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '' && v !== false)
    .map(([k, v]) => [k, String(v)])
  return entries.length ? `?${new URLSearchParams(entries)}` : ''
}

export interface Match {
  product_id: string
  name: string
  quantity: number
  price: number
  similarity: number
  thumbnail_url: string | null
  matched_image: ProductImage | null
}

export type ScanStatus = 'matched' | 'ambiguous' | 'unknown'

export interface RecognizeResult {
  scan_id: string
  status: ScanStatus
  message: string
  best_match: Match | null
  matches: Match[]
  views_used: number // 1 = fast path was confident, 2 = refined
}

export interface MultiScanItem {
  box: { x: number; y: number; width: number; height: number } // fractions of the photo
  background: boolean // probably on a shelf behind: not ticked by default
  status: ScanStatus
  best_match: Match | null
  matches: Match[]
  scan_id: string // confirm like a single scan to teach the AI
}

export interface MultiScanResult {
  width: number
  height: number
  items: MultiScanItem[]
  dropped: number // empty table / shelf patches ignored
  seconds: { find: number; recognise: number }
}

export interface Health {
  status: 'healthy' | 'needs-reindex'
  ai_engine: string
  products: number
  products_needing_reindex: number
  match_threshold: number
  ambiguity_margin: number
}

export interface ReindexJob {
  state: 'idle' | 'running' | 'finished' | 'failed'
  done: number
  total: number
  started_at: string | null
  finished_at: string | null
  summary: {
    reembedded: number
    imported: string[]
    missing_files: string[]
    failed: { file: string; error: string }[]
    legacy_without_photo: string[]
  } | null
  error: string | null
}

export interface Shortage {
  product_id: string
  name: string
  requested: number
  in_stock: number
}

export class ApiError extends Error {
  status: number
  details: { shortages?: Shortage[] } | null
  constructor(status: number, message: string, details: { shortages?: Shortage[] } | null = null) {
    super(message)
    this.status = status
    this.details = details
  }
}

/** Fired when the server says the owner must log in (e.g. the login expired). */
export const LOGIN_REQUIRED_EVENT = 'toystock:login-required'

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(path, init)
  } catch {
    throw new ApiError(0, 'Cannot reach the server. Is the backend running?')
  }
  // A web page instead of data means the request never reached the API: in
  // development, the Vite dev server doesn't forward this path (restart it
  // after vite.config.ts changes). Fail loudly instead of showing nothing.
  if ((response.headers.get('content-type') ?? '').includes('text/html')) {
    throw new ApiError(0, `The server didn’t recognise ${path.split('?')[0]}. ` +
      'If you’re using the development server (npm run dev), stop it and start it again.')
  }
  const body = await response.json().catch(() => null)
  if (!response.ok) {
    // FastAPI errors: {detail: "msg"} or validation {detail: [{msg}]}
    const detail = body?.detail
    const message = Array.isArray(detail)
      ? detail.map((d: { msg?: string }) => d.msg).join(', ')
      : detail || `Request failed (${response.status})`
    if (response.status === 401 && !path.startsWith('/auth/')) {
      window.dispatchEvent(new Event(LOGIN_REQUIRED_EVENT))
    }
    throw new ApiError(response.status, message, body?.details ?? null)
  }
  return body as T
}

const json = (method: string, data: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(data),
})

function filesForm(files: Blob[], fields: Record<string, string | number> = {}) {
  const form = new FormData()
  for (const [key, value] of Object.entries(fields)) form.append(key, String(value))
  files.forEach((file, i) => form.append('files', file, `photo-${i + 1}.jpg`))
  return form
}

export const api = {
  health: () => request<Health>('/health'),

  listProducts: (q?: string) =>
    request<Product[]>(`/products${q ? `?q=${encodeURIComponent(q)}` : ''}`),

  listCategories: () => request<Category[]>('/categories'),

  /** Inventory screen: one page, filtered and sorted on the server. */
  productsPage: (query: PageQuery & { stock?: 'all' | 'low' | 'out' }) =>
    request<ProductPage<Product>>(`/products/page${queryString(query)}`),

  getProduct: (id: string) => request<ProductDetail>(`/products/${id}`),

  createProduct: (
    fields: { name: string; quantity: number; price: number; description: string; category: string; cost: number | null },
    photos: Blob[],
  ) => {
    const { cost, ...rest } = fields
    return request<ProductDetail>('/products', {
      method: 'POST', body: filesForm(photos, cost === null ? rest : { ...rest, cost }),
    })
  },

  updateProduct: (
    id: string,
    fields: Partial<Pick<Product, 'name' | 'description' | 'category' | 'quantity' | 'price' | 'cost'>>,
  ) => request<ProductDetail>(`/products/${id}`, json('PATCH', fields)),

  deleteProduct: (id: string) => request<unknown>(`/products/${id}`, { method: 'DELETE' }),

  addImages: (id: string, photos: Blob[]) =>
    request<ProductImage[]>(`/products/${id}/images`, { method: 'POST', body: filesForm(photos) }),

  /** Rotate (clockwise, quarter turns) and/or crop (fractions of the rotated photo). */
  editImage: (id: string, imageId: string,
    edit: { rotate: 0 | 90 | 180 | 270; crop: { x: number; y: number; width: number; height: number } | null }) =>
    request<ProductDetail>(`/products/${id}/images/${imageId}/edit`, json('POST', edit)),

  /** Show a photo to customers or hide it (the AI keeps using it). */
  setImagePublic: (id: string, imageId: string, show: boolean) =>
    request<ProductDetail>(`/products/${id}/images/${imageId}`, json('PATCH', { public: show })),

  /** Make this the product's main photo (its thumbnail everywhere). */
  setMainImage: (id: string, imageId: string) =>
    request<ProductDetail>(`/products/${id}/images/${imageId}/main`, { method: 'POST' }),

  deleteImage: (id: string, imageId: string) =>
    request<unknown>(`/products/${id}/images/${imageId}`, { method: 'DELETE' }),

  /** Several products in one photo (~20-35 s): boxes + matches to review. */
  recognizeMulti: (photo: Blob) => {
    const form = new FormData()
    form.append('file', photo, 'counter.jpg')
    return request<MultiScanResult>('/recognize/multi', { method: 'POST', body: form })
  },

  /** Items marked by hand: just match each box (~2 s per box). */
  recognizeBoxes: (photo: Blob, boxes: { x: number; y: number; width: number; height: number }[]) => {
    const form = new FormData()
    form.append('file', photo, 'counter.jpg')
    form.append('boxes', JSON.stringify(boxes))
    return request<MultiScanResult>('/recognize/boxes', { method: 'POST', body: form })
  },

  recognize: (photo: Blob) => {
    const form = new FormData()
    form.append('file', photo, 'scan.jpg')
    return request<RecognizeResult>('/recognize', { method: 'POST', body: form })
  },

  confirmScan: (scanId: string, productId: string) =>
    request<ProductImage>(`/scans/${scanId}/confirm`, json('POST', { product_id: productId })),

  startReindex: () => request<ReindexJob>('/admin/reindex', { method: 'POST' }),
  reindexStatus: () => request<ReindexJob>('/admin/reindex'),
}

// ---------------------------------------------------------------- orders

export type PaymentMethod = 'cash' | 'upi' | 'card' | 'other'

export interface Discount {
  type: 'flat' | 'percent'
  value: number
}

export interface Customer {
  name?: string | null
  phone?: string | null
}

export interface OrderItem {
  product_id: string
  name: string
  unit_price: number
  quantity: number
  line_total: number
  list_price?: number | null // stored price, when unit_price was set by hand
  returned_quantity: number
  thumbnail_url?: string | null // current product photo; null if the product was deleted
  unit_cost?: number | null // purchase price per unit at the time of sale
  cost_estimated?: boolean // sold before purchase prices were recorded: today's price used
  stock_taken?: number | null // units that came out of stock (less than quantity: sold with no stock left)
}

export interface OrderReturn {
  id: string
  items: { product_id: string; name: string; quantity: number; unit_price: number; amount: number }[]
  refund_amount: number
  suggested_refund: number | null // what the app calculated
  refund_manual: boolean // owner typed a different amount
  refund_method: PaymentMethod | null // null: no money paid out (unpaid order, or all used in an exchange)
  restocked: boolean
  reason: string
  created_at: string
  /** Set when this return was part of an exchange. */
  exchange?: { order_id: string; number: number; credit_applied: number; cash_refund: number } | null
}

export interface NewExchange {
  return_items: { product_id: string; quantity: number }[]
  new_items: { product_id: string; quantity: number; unit_price?: number | null }[] // unit_price: this exchange only
  restock: boolean
  reason?: string
  refund_amount?: number | null // override the credit for the returned items
  payment: { status: 'paid' | 'unpaid'; method?: PaymentMethod | null } // for any difference owed
  refund_method?: PaymentMethod | null // for leftover credit paid back
  note?: string
}

export interface ExchangeResult {
  original: Order
  new_order: Order
  credit: number
  credit_applied: number
  cash_refund: number
  amount_due: number
  stock_not_restored: string[]
}

export interface NewReturn {
  items: { product_id: string; quantity: number }[]
  restock: boolean
  reason?: string
  refund_method?: PaymentMethod | null
  refund_amount?: number | null // omit to use the suggested amount
}

export interface Order {
  id: string
  number: number
  status: 'completed' | 'cancelled'
  items: OrderItem[]
  subtotal: number // sum of item prices (as charged)
  discount: Discount | null
  discount_amount: number
  total: number // subtotal - discount
  customer: Customer | null
  payment: { status: 'paid' | 'unpaid'; method: PaymentMethod | null; paid_at: string | null }
  note: string
  created_at: string
  updated_at: string
  cancelled_at: string | null
  returns: OrderReturn[]
  returned_amount: number
  net_total: number // total minus refunds for returned items
  amount_due: number // still owed (unpaid orders, after any exchange credit)
  /** Set on orders created by an exchange. */
  exchange_from: { order_id: string; number: number; return_id: string; credit_applied: number } | null
  return_status: 'none' | 'partial' | 'full'
  stock_not_restored?: string[] | null
  cost: number | null // purchase price of the goods the customer kept
  profit: number | null // net_total - cost; null if cancelled or a purchase price is missing
  profit_estimated: boolean // some purchase prices are today's, not the sale day's
  cost_missing: string[] // items whose product has no purchase price
}

/** Sales count on the day they were made, returns on the day they came back. */
export interface OrderSummary {
  orders: number
  items_sold: number
  items_returned: number
  gross_sales: number
  revenue: number // net sales = gross_sales - returns_amount
  unpaid_orders: number
  unpaid_amount: number
  cancelled: number
  returns: number
  returns_amount: number
}

export interface NewOrder {
  items: { product_id: string; quantity: number; unit_price?: number | null }[] // unit_price: this order only
  discount?: Discount | null
  customer?: Customer | null
  payment: { status: 'paid' | 'unpaid'; method?: PaymentMethod | null }
  note?: string
}

export interface OrderFilters {
  status?: 'completed' | 'cancelled'
  payment?: 'paid' | 'unpaid'
  q?: string
  from?: string
  to?: string
}

export interface Shop {
  name: string
  address: string
  phone: string
  footer: string
}

const query = (params: object) => {
  const entries = Object.entries(params).filter(([, v]) => v !== undefined && v !== '')
  return entries.length ? `?${new URLSearchParams(entries as [string, string][])}` : ''
}

export const orderApi = {
  create: (order: NewOrder) => request<Order>('/orders', json('POST', order)),
  list: (filters: OrderFilters = {}) => request<Order[]>(`/orders${query(filters)}`),
  summary: (range: { from?: string; to?: string } = {}) =>
    request<OrderSummary>(`/orders/summary${query(range)}`),
  get: (id: string) => request<Order>(`/orders/${id}`),
  update: (id: string, fields: Partial<Pick<NewOrder, 'payment' | 'customer' | 'note'>>) =>
    request<Order>(`/orders/${id}`, json('PATCH', fields)),
  cancel: (id: string) => request<Order>(`/orders/${id}/cancel`, { method: 'POST' }),
  createReturn: (id: string, ret: NewReturn) => request<Order>(`/orders/${id}/returns`, json('POST', ret)),
  exchange: (id: string, ex: NewExchange) =>
    request<ExchangeResult>(`/orders/${id}/exchange`, json('POST', ex)),
  getShop: () => request<Shop>('/shop'),
  updateShop: (shop: Partial<Shop>) => request<Shop>('/shop', json('PUT', shop)),
}

// ---------------------------------------------------------------- owner login

export interface AuthStatus {
  owner: boolean // logged in as the shop owner on this device
  setup_needed: boolean // no owner password chosen yet
}

export const authApi = {
  status: () => request<AuthStatus>('/auth/status'),
  setup: (password: string) => request<unknown>('/auth/setup', json('POST', { password })),
  login: (password: string) => request<unknown>('/auth/login', json('POST', { password })),
  logout: () => request<unknown>('/auth/logout', { method: 'POST' }),
  changePassword: (current: string, next: string) =>
    request<unknown>('/auth/password', json('POST', { current, new: next })),
}

// ---------------------------------------------------------------- customer site (no login)

export type Availability = 'in_stock' | 'low' | 'sold_out'

export interface PublicProduct {
  id: string
  name: string
  description: string
  category: string
  price: number
  availability: Availability // never the exact stock count
  thumbnail_url: string | null
}

export interface PublicProductDetail extends PublicProduct {
  images: string[]
}

export interface PublicShop {
  name: string
  address: string
  phone: string
  gallery_count: number // shop photos (no Gallery tab when 0)
}

/** A photo of the shop (not a product photo; the AI doesn't use these). */
export interface GalleryPhoto {
  id: string
  url: string // up to 2000 px, for full screen
  thumb_url: string // up to 720 px, for the photo wall
  caption: string
  width: number
  height: number
}

export const galleryApi = {
  list: () => request<GalleryPhoto[]>('/gallery'),
  add: (photos: Blob[]) => request<GalleryPhoto[]>('/gallery', { method: 'POST', body: filesForm(photos) }),
  caption: (id: string, caption: string) => request<GalleryPhoto[]>(`/gallery/${id}`, json('PATCH', { caption })),
  reorder: (ids: string[]) => request<GalleryPhoto[]>('/gallery/order', json('PUT', { ids })),
  remove: (id: string) => request<GalleryPhoto[]>(`/gallery/${id}`, { method: 'DELETE' }),
}

/** Customer "do you have these toys?": one result per box they drew. */
export interface PublicMarkedResult {
  items: {
    box: { x: number; y: number; width: number; height: number }
    status: ScanStatus
    matches: PublicProduct[] // the product, or up to 3 options when unsure
  }[]
}

export const publicApi = {
  shop: () => request<PublicShop>('/public/shop'),
  gallery: () => request<GalleryPhoto[]>('/public/gallery'),
  products: () => request<PublicProduct[]>('/public/products'),
  /** Catalogue: one page, filtered and sorted on the server. */
  productsPage: (query: PageQuery & { available?: boolean }) =>
    request<ProductPage<PublicProduct>>(`/public/products/page${queryString(query)}`),
  product: (id: string) => request<PublicProductDetail>(`/public/products/${encodeURIComponent(id)}`),
  searchByBoxes: (photo: Blob, boxes: { x: number; y: number; width: number; height: number }[]) => {
    const form = new FormData()
    form.append('file', photo, 'photo.jpg')
    form.append('boxes', JSON.stringify(boxes))
    return request<PublicMarkedResult>('/public/search-by-boxes', { method: 'POST', body: form })
  },
}

// ---------------------------------------------------------------- reports & customers (owner)

export interface SalesReport {
  totals: {
    gross_sales: number
    refunds: number
    net_sales: number
    cost: number
    profit: number
    margin: number | null // % of net sales
    orders: number
    avg_order: number
    items_sold: number
    items_returned: number
    returns: number
    cancelled: number
    unpaid_orders: number
    unpaid_amount: number
  }
  profit_complete: boolean // false: some sold products have no purchase price
  profit_estimated: boolean
  missing_cost: { product_id: string; name: string; units: number; revenue: number }[]
  days: { date: string; net_sales: number; profit: number; orders: number }[]
  payments: { method: PaymentMethod | 'unpaid' | 'credit'; amount: number; orders: number }[]
  products: {
    product_id: string; name: string; category: string; thumbnail_url: string | null
    units: number; revenue: number; cost: number; profit: number | null
  }[]
  categories: { name: string; units: number; revenue: number; profit: number | null }[]
  customers: CustomerSummary[]
  not_selling: {
    product_id: string; name: string; thumbnail_url: string | null
    quantity: number; price: number; last_sold_at: string | null
  }[]
  not_selling_count: number
}

export interface ProductSales {
  units: number
  revenue: number
  orders: number
  profit: number | null
  last_sold_at: string | null
  sales: {
    order_id: string; number: number; created_at: string; customer_name: string | null
    quantity: number; returned_quantity: number; unit_price: number; revenue: number
    unit_cost: number | null; cost_estimated: boolean; profit: number | null
  }[]
}

export interface CustomerSummary {
  key: string
  name: string
  phone: string
  orders: number
  spent: number
  profit: number | null
  amount_due: number
  first_order_at: string
  last_order_at: string
}

export interface CustomerDetail extends CustomerSummary {
  products: { product_id: string; name: string; thumbnail_url: string | null; units: number }[]
  history: Order[] // newest first (orders = how many)
}

export const reportApi = {
  sales: (range: { from: string; to: string }) =>
    request<SalesReport>(`/stats/sales${query({ ...range, tz_offset: -new Date().getTimezoneOffset() })}`),
  productSales: (id: string) => request<ProductSales>(`/products/${id}/sales`),
  customers: (q?: string, limit?: number) => request<CustomerSummary[]>(`/customers${query({ q, limit })}`),
  customer: (key: string) => request<CustomerDetail>(`/customers/${encodeURIComponent(key)}`),
}
