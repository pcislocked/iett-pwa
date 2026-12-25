import React, { Suspense } from 'react'
import './i18n'
import ReactDOM from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import App from './App'
import './index.css'
import { setupAppUpdateChecks } from '@/utils/appUpdate'
import { applyTheme, getInitialTheme } from '@/hooks/useTheme'
import { migrateRetiredApiBase } from '@/utils/settings'
import ErrorBoundary from '@/components/ErrorBoundary'
import { tryGuardedChunkReload } from '@/utils/lazyWithRetry'
import { markStartupSpan, notifyStartupSwUpdating } from '@/utils/startupTrace'
import { LIVE_DATA_STALE_TIME_MS } from '@/utils/queryCache'

markStartupSpan('boot:main')

// Must run synchronously BEFORE React renders — prevents flash of wrong theme
// and scrubs any retired public API host (e.g. iettapi.pcislocked.net) to same-origin /v1/.
applyTheme(getInitialTheme())
migrateRetiredApiBase()

window.addEventListener('vite:preloadError', (event) => {
  if (tryGuardedChunkReload()) {
    event.preventDefault()
  }
})

// When the service worker updates and takes control, reload so the new
// assets are served instead of the old cached bundle.
// Guard prevents reloading on first visit (no prior controller) or rapid reloads.
if ('serviceWorker' in navigator) {
  const hadController = Boolean(navigator.serviceWorker.controller)
  const swUrl = `${import.meta.env.BASE_URL}sw.js`
  void navigator.serviceWorker.register(swUrl, { updateViaCache: 'none' }).catch(() => {
    // Ignore registration failures; app still works without offline support.
  })

  let hasReloadedForSWUpdate = false
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || hasReloadedForSWUpdate) return
    hasReloadedForSWUpdate = true
    notifyStartupSwUpdating()
    window.location.reload()
  })
}

setupAppUpdateChecks()

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: true,
      retry: 1,
      staleTime: LIVE_DATA_STALE_TIME_MS,
    },
  },
})

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <Suspense fallback={
        <div style={{ color: '#94a3b8', padding: 32, textAlign: 'center' }}>…</div>
      }>
        <QueryClientProvider client={queryClient}>
          <App />
        </QueryClientProvider>
      </Suspense>
    </ErrorBoundary>
  </React.StrictMode>,
)
