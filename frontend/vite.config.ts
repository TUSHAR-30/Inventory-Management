import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// During development the API runs separately (uvicorn on :8000). Vite forwards
// API paths to it, so the app always calls same-origin URLs and needs no CORS.
const API = 'http://127.0.0.1:8000'
const apiPaths = ['/products', '/recognize', '/scans', '/admin', '/health', '/media', '/orders', '/shop', '/categories', '/auth', '/public', '/stats', '/customers', '/docs', '/openapi.json']

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss()],
  server: {
    host: true, // reachable from a phone on the same Wi-Fi
    // Quick Cloudflare tunnels get a new random *.trycloudflare.com name each
    // run; the leading dot allows every subdomain.
    allowedHosts: ['.trycloudflare.com'],
    // `npm run dev` (phone mode): no live-reload connection. Vite reloads the
    // page when that connection drops, which happens whenever a phone switches
    // to its camera app, so a photo just taken would be lost. Reload the page
    // by hand after code changes. `npm run dev:hot` = live reload, desktop only.
    ...(mode === 'phone' ? { hmr: false, ws: false } : {}),
    proxy: Object.fromEntries(apiPaths.map((path) => [path, API])),
  },
}))
