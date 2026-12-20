import type { QueryClient } from '@tanstack/react-query'
import { clearOriginCaches } from '@/utils/appUpdate'

/**
 * Wipe all local app state (localStorage, sessionStorage, React Query cache,
 * and browser runtime Cache Storage) so the app starts cleanly from factory defaults.
 */
export async function nukeAllAppData(queryClient?: QueryClient): Promise<void> {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.clear()
    }
  } catch {
    // Ignore storage access errors in restricted contexts
  }

  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.clear()
    }
  } catch {
    // Ignore storage access errors in restricted contexts
  }

  try {
    queryClient?.clear()
  } catch {
    // Ignore query cache errors
  }

  try {
    await clearOriginCaches()
  } catch {
    // Ignore cache storage errors
  }
}
