import { defineConfig } from 'vite'

export default defineConfig({
  // ── Multi-page app: one entry per HTML page ──────────────
  build: {
    outDir: 'dist',
    rollupOptions: {
      input: {
        index:     'index.html',
        auth:      'auth.html',
        upload:    'upload.html',
        download:  'download.html',
        reviews:   'reviews.html',
        dashboard: 'dashboard.html',
      },
    },
  },

  // ── Dev server ────────────────────────────────────────────
  server: {
    port: 5173,
    open: true,   // auto-opens browser on npm run dev

    proxy: {
      // All /api requests are forwarded to the Supabase-backed Node server.
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
        secure: false,
      },
    },
  },
})
