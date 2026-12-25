/// <reference types="vitest" />
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import path from 'path'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { mockApiDevPlugin } from './src/dev/mockApiPlugin'

const { version: APP_VERSION } = JSON.parse(
  readFileSync(fileURLToPath(new URL('./package.json', import.meta.url)), 'utf-8'),
) as { version: string }

const BUILD_TIMESTAMP = new Date().toISOString()

const emitVersionManifest: Plugin = {
  name: 'emit-version-manifest',
  apply: 'build',
  generateBundle() {
    this.emitFile({
      type: 'asset',
      fileName: 'version.json',
      source: JSON.stringify(
        {
          version: APP_VERSION,
          builtAt: BUILD_TIMESTAMP,
        },
        null,
        2,
      ),
    })
  },
}

const loadPublicLocalesWithoutAssetWarning: Plugin = {
  name: 'load-public-locales-without-asset-warning',
  enforce: 'pre',
  resolveId(source, importer) {
    if (importer?.startsWith('\0virtual-locale:')) return
    if (!source.includes('public') || !source.includes('.json')) return
    const cleanSource = source.split(/[?#]/)[0].replace(/\\/g, '/')
    const match = /(?:^|\/)public\/locales\/(tr|en|ku)\.json$/.exec(cleanSource)
    if (!match) return
    const lang = match[1]
    const expectedPath = path.resolve(__dirname, 'public', 'locales', `${lang}.json`)
    if (importer && cleanSource.startsWith('.')) {
      const resolved = path.resolve(path.dirname(importer), cleanSource)
      if (resolved !== expectedPath) return
    }
    // Omit .json suffix so Vite/Rolldown parses the returned ESM code as JS, not JSON
    return `\0virtual-locale:${lang}`
  },
  load(id) {
    if (id.startsWith('\0virtual-locale:')) {
      const lang = id.slice('\0virtual-locale:'.length)
      const jsonPath = path.resolve(__dirname, 'public', 'locales', `${lang}.json`)
      this.addWatchFile(jsonPath)
      const raw = readFileSync(jsonPath, 'utf-8').replace(/^\uFEFF/, '')
      return `export default ${JSON.stringify(JSON.parse(raw))}`
    }
  },
  handleHotUpdate({ file, server }) {
    const normalizedFile = path.resolve(file)
    for (const lang of ['tr', 'en', 'ku'] as const) {
      if (normalizedFile === path.resolve(__dirname, 'public', 'locales', `${lang}.json`)) {
        const mod = server.moduleGraph.getModuleById(`\0virtual-locale:${lang}`)
        if (mod) {
          server.moduleGraph.invalidateModule(mod)
          return [mod]
        }
      }
    }
  },
}

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(APP_VERSION),
  },
  resolve: {
    alias: { '@': path.resolve(__dirname, 'src') },
  },
  plugins: [
    ...(process.env.VITE_MOCK_API === '1' ? [mockApiDevPlugin()] : []),
    loadPublicLocalesWithoutAssetWarning,
    react(),
    emitVersionManifest,
    VitePWA({
      injectRegister: false,
      registerType: 'autoUpdate',
      manifest: {
        name: 'iett-pwa',
        short_name: 'iett-pwa',
        description: 'İstanbul otobüslerini gerçek zamanlı takip et',
        theme_color: '#000000',
        background_color: '#000000',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/',
        scope: '/',
        icons: [
          {
            src: '/icons/logo.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any',
          },
          {
            src: '/icons/icon-maskable.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'maskable',
          },
          {
            src: '/icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any maskable',
          },
          {
            src: '/icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
          },
        ],
        share_target: {
          action: '/share-target',
          method: 'GET',
          params: {
            title: 'title',
            text: 'text',
            url: 'url',
          },
        },
      },
      workbox: {
        clientsClaim: true,
        skipWaiting: true,
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        globIgnores: ['**/runtime-config.js'],
        cleanupOutdatedCaches: true,
        // Embed documents require their own framing headers from the server.
        navigateFallbackDenylist: [/^\/embed\//],
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname.endsWith('/runtime-config.js'),
            handler: 'NetworkOnly',
          },
          {
            urlPattern: ({ url }) => url.pathname.endsWith('/version.json'),
            handler: 'NetworkOnly',
          },
          {
            urlPattern: ({ url }) => {
              const p = url.pathname.replace(/\/+$/, '')
              return p === '/v1/fleet/meta' || p.endsWith('/v1/fleet/meta') || p.endsWith('/cache/refresh')
            },
            handler: 'NetworkOnly',
          },
          {
            urlPattern: ({ url }) => {
              const p = url.pathname.replace(/\/+$/, '')
              return (
                p.includes('/v1/') &&
                !p.includes('/v1/arac/') &&
                p !== '/v1/fleet/meta' &&
                !p.endsWith('/v1/fleet/meta') &&
                !p.endsWith('/cache/refresh')
              )
            },
            handler: 'NetworkFirst',
            options: {
              cacheName: 'iett-api',
              networkTimeoutSeconds: 4,
              expiration: { maxEntries: 100, maxAgeSeconds: 20 },
              cacheableResponse: {
                statuses: [200],
              },
            },
          },
          {
            urlPattern: /arcgisonline\.com|cartocdn\.com|cartodb\.com|openstreetmap\.org|openfreemap\.org/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'map-tiles-v3',
              expiration: { maxEntries: 2000, maxAgeSeconds: 2592000 },
              cacheableResponse: {
                statuses: [200],
              },
            },
          },
        ],
      },
    }),
  ],
  build: {
    cssCodeSplit: true,
    rolldownOptions: {
      output: {
        codeSplitting: {
          includeDependenciesRecursively: false,
          groups: [
            {
              name: 'vendor-react',
              test: /[\\/]node_modules[\\/](react|react-dom|scheduler|react-router|react-router-dom)[\\/]/,
              priority: 30,
            },
            {
              name: 'vendor-map',
              test: /[\\/]node_modules[\\/](leaflet|react-leaflet|@react-leaflet)[\\/]/,
              priority: 20,
            },
            {
              name: 'vendor-motion',
              test: /[\\/]node_modules[\\/](framer-motion|motion-dom|motion-utils)[\\/]/,
              priority: 10,
            },
          ],
        },
      },
    },
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    allowedHosts: process.env.VITE_ALLOWED_HOSTS ? process.env.VITE_ALLOWED_HOSTS.split(',') : true,
    proxy: {
      '/v1': {
        target: process.env.DEV_API_PROXY_TARGET ?? process.env.VITE_API_BASE_URL ?? 'http://localhost:8000',
        changeOrigin: true,
      },
      '/docs': {
        target: process.env.DEV_API_PROXY_TARGET ?? process.env.VITE_API_BASE_URL ?? 'http://localhost:8000',
        changeOrigin: true,
      },
      '/openapi.json': {
        target: process.env.DEV_API_PROXY_TARGET ?? process.env.VITE_API_BASE_URL ?? 'http://localhost:8000',
        changeOrigin: true,
      },
    },
  },
})
