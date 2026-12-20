import pkg from '../../package.json'

const VERSION_ENDPOINT = `${import.meta.env.BASE_URL}version.json`
const VERSION_CHECK_INTERVAL_MS = 60_000
const VERSION_RELOAD_FLAG_KEY = 'iett:update-reloaded-version'
const VERSION_RELOAD_TIMESTAMP_KEY = 'iett:update-reloaded-timestamp'
const MIN_RELOAD_INTERVAL_MS = 60_000
const VERSION_CHECK_FAILURE_BASE_DELAY_MS = 15_000
const VERSION_CHECK_FAILURE_MAX_DELAY_MS = 5 * 60_000

type VersionManifest = {
  version?: string
}

async function fetchDeployedVersion(): Promise<string | null> {
  try {
    const url = `${VERSION_ENDPOINT}?t=${Date.now()}`
    const response = await fetch(url, {
      cache: 'no-store',
      headers: {
        'cache-control': 'no-cache',
        pragma: 'no-cache',
      },
    })
    if (!response.ok) return null

    const manifest = (await response.json()) as VersionManifest
    return typeof manifest.version === 'string' ? manifest.version : null
  } catch {
    return null
  }
}

export async function clearOriginCaches(options?: { includePrecache?: boolean }): Promise<void> {
  if (!('caches' in window)) return
  const includePrecache = options?.includePrecache === true
  try {
    const keys = await caches.keys()
    await Promise.all(
      keys
        .filter((key) => includePrecache || !key.startsWith('workbox-precache'))
        .map((key) => caches.delete(key)),
    )
  } catch {
    // Ignore cache API failures and still attempt reload.
  }
}

export function cleanupReloadQueryParams(): void {
  if (typeof window === 'undefined' || !window.history?.replaceState) return
  try {
    const url = new URL(window.location.href)
    if (url.searchParams.has('v') || url.searchParams.has('reload')) {
      url.searchParams.delete('v')
      url.searchParams.delete('reload')
      const clean = url.pathname + (url.search ? url.search : '') + url.hash
      window.history.replaceState(window.history.state, '', clean)
    }
  } catch {
    // Ignore URL parsing errors
  }
}

const SW_ACTIVATE_TIMEOUT_MS = 4_000

function waitForWorkerActivated(worker: ServiceWorker, timeoutMs: number): Promise<boolean> {
  if (worker.state === 'activated') return Promise.resolve(true)
  if (worker.state === 'redundant') return Promise.resolve(false)

  return new Promise<boolean>((resolve) => {
    let settled = false
    const finish = (activated: boolean) => {
      if (settled) return
      settled = true
      window.clearTimeout(timerId)
      worker.removeEventListener('statechange', onStateChange)
      resolve(activated)
    }
    const onStateChange = () => {
      if (worker.state === 'activated') finish(true)
      else if (worker.state === 'redundant') finish(false)
    }
    const timerId = window.setTimeout(() => finish(false), timeoutMs)
    worker.addEventListener('statechange', onStateChange)
  })
}

async function refreshServiceWorkers(options?: {
  activateWaiting?: boolean
  waitForActivation?: boolean
  timeoutMs?: number
}): Promise<boolean> {
  if (!('serviceWorker' in navigator)) return false
  const activateWaiting = options?.activateWaiting === true
  const waitForActivation = options?.waitForActivation === true
  const timeoutMs = options?.timeoutMs ?? SW_ACTIVATE_TIMEOUT_MS
  let activatedAny = false
  try {
    const registrations = await navigator.serviceWorker.getRegistrations()
    await Promise.all(
      registrations.map(async (registration) => {
        try {
          await registration.update()
        } catch {
          // Ignore single registration update failure.
        }

        const pendingWorker = registration.waiting ?? registration.installing
        if (!pendingWorker) return

        if (activateWaiting) {
          pendingWorker.postMessage({ type: 'SKIP_WAITING' })
        }

        if (waitForActivation) {
          const activated = await waitForWorkerActivated(pendingWorker, timeoutMs)
          if (activated) activatedAny = true
        }
      }),
    )
  } catch {
    // Ignore service worker API failures and still attempt reload.
  }
  return activatedAny
}

async function unregisterAllServiceWorkers(): Promise<void> {
  if (!('serviceWorker' in navigator)) return
  try {
    const registrations = await navigator.serviceWorker.getRegistrations()
    await Promise.all(
      registrations.map((reg) => reg.unregister().catch(() => false)),
    )
  } catch {
    // Ignore service worker API failures.
  }
}

export async function forceReloadForNewVersion(
  nextVersion: string,
  controllerBeforeCheck?: ServiceWorker | null,
  options?: { swActivateTimeoutMs?: number; navigate?: (url: string) => void },
): Promise<void> {
  const now = Date.now()
  try {
    const lastVersion = localStorage.getItem(VERSION_RELOAD_FLAG_KEY)
    const lastTime = Number(localStorage.getItem(VERSION_RELOAD_TIMESTAMP_KEY)) || 0

    // Prevent loop: do not reload if already reloaded for this version within cooldown window
    if (lastVersion === nextVersion && now - lastTime < MIN_RELOAD_INTERVAL_MS) {
      return
    }

    localStorage.setItem(VERSION_RELOAD_FLAG_KEY, nextVersion)
    localStorage.setItem(VERSION_RELOAD_TIMESTAMP_KEY, String(now))
  } catch {
    try {
      const reloadedVersion = sessionStorage.getItem(VERSION_RELOAD_FLAG_KEY)
      if (reloadedVersion === nextVersion) return
      sessionStorage.setItem(VERSION_RELOAD_FLAG_KEY, nextVersion)
    } catch {
      // Ignore storage failures in restricted contexts
    }
  }

  const initialController =
    controllerBeforeCheck !== undefined
      ? controllerBeforeCheck
      : 'serviceWorker' in navigator
        ? navigator.serviceWorker.controller
        : null

  const activated = await refreshServiceWorkers({
    activateWaiting: true,
    waitForActivation: true,
    timeoutMs: options?.swActivateTimeoutMs,
  })
  // If a controlling SW already transitioned to a new worker (e.g. skipWaiting +
  // clientsClaim ran during the pre-check update), preserve it and its precache.
  // Only unregister & wipe precache when the exact pre-check controller is still
  // stuck in place and would otherwise serve the stale index.html across reload.
  const currentController =
    'serviceWorker' in navigator ? navigator.serviceWorker.controller : null
  const controllerChanged =
    currentController !== null && currentController !== initialController
  const hasStaleController =
    currentController !== null && currentController === initialController

  if (!activated && !controllerChanged && hasStaleController) {
    await unregisterAllServiceWorkers()
    await clearOriginCaches({ includePrecache: true })
  } else {
    await clearOriginCaches()
  }

  const nextUrl = new URL(window.location.href)
  nextUrl.searchParams.set('v', nextVersion)
  nextUrl.searchParams.set('reload', String(now))
  const navigate = options?.navigate ?? ((url: string) => window.location.replace(url))
  navigate(nextUrl.toString())
}

let activeUpdateCleanup: (() => void) | null = null

/**
 * Keeps the running app aligned with the latest deployed build.
 * If a newer version is detected, stale SW/cache entries are cleared and
 * the page is force-reloaded with a cache-busting URL.
 */
export function setupAppUpdateChecks(): () => void {
  if (activeUpdateCleanup) {
    return activeUpdateCleanup
  }

  cleanupReloadQueryParams()
  const currentVersion = getCurrentAppVersion()
  let checking = false
  let consecutiveFailures = 0
  let nextAllowedCheckAt = 0

  const checkForUpdate = async () => {
    if (checking) return
    if (Date.now() < nextAllowedCheckAt) return
    checking = true
    try {
      const controllerBeforeCheck =
        'serviceWorker' in navigator ? navigator.serviceWorker.controller : null
      // Force a SW update check first, then compare deployed manifest version.
      await refreshServiceWorkers()
      const deployedVersion = await fetchDeployedVersion()
      if (!deployedVersion) {
        consecutiveFailures += 1
        const delay = Math.min(
          VERSION_CHECK_FAILURE_MAX_DELAY_MS,
          VERSION_CHECK_FAILURE_BASE_DELAY_MS * consecutiveFailures,
        )
        nextAllowedCheckAt = Date.now() + delay
        return
      }

      consecutiveFailures = 0
      nextAllowedCheckAt = 0
      if (deployedVersion === currentVersion) return
      await forceReloadForNewVersion(deployedVersion, controllerBeforeCheck)
    } finally {
      checking = false
    }
  }

  void checkForUpdate()

  const onVisible = () => {
    if (document.visibilityState === 'visible') {
      void checkForUpdate()
    }
  }

  const onPageShow = () => {
    void checkForUpdate()
  }

  window.addEventListener('focus', onVisible)
  window.addEventListener('pageshow', onPageShow)
  document.addEventListener('visibilitychange', onVisible)
  const intervalId = window.setInterval(() => {
    if (document.visibilityState === 'hidden') return
    void checkForUpdate()
  }, VERSION_CHECK_INTERVAL_MS)

  activeUpdateCleanup = () => {
    window.removeEventListener('focus', onVisible)
    window.removeEventListener('pageshow', onPageShow)
    document.removeEventListener('visibilitychange', onVisible)
    window.clearInterval(intervalId)
    activeUpdateCleanup = null
  }
  return activeUpdateCleanup
}


export function getCurrentAppVersion(): string {
  if (typeof __APP_VERSION__ !== 'undefined') {
    return __APP_VERSION__
  }
  return pkg.version || '0.4.12'
}
