import type { AracSessionCredentials } from '@/api/client'
import { resolveStrictApiDestination } from '@/utils/settings'

const STORAGE_PREFIX = 'arac-session-'

export interface StoredAracSession extends AracSessionCredentials {
  apiOrigin: string
  savedAt: string
}

function getKey(kapino?: string): string {
  return kapino ? `${STORAGE_PREFIX}${kapino}` : `${STORAGE_PREFIX}global`
}

function resolveSessionOrigin(explicitOrigin?: string): string | null {
  if (typeof explicitOrigin === 'string' && explicitOrigin.trim() !== '') {
    return explicitOrigin.trim()
  }
  const dest = resolveStrictApiDestination()
  return dest.ok ? dest.origin : null
}

export function loadAracSession(kapino?: string, expectedOrigin?: string): StoredAracSession | null {
  const currentOrigin = resolveSessionOrigin(expectedOrigin)
  if (!currentOrigin) return null
  const key = getKey(kapino)
  try {
    const raw = sessionStorage.getItem(key)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<StoredAracSession>
    if (
      !parsed ||
      typeof parsed.sessionId !== 'string' ||
      typeof parsed.sessionKey !== 'string' ||
      typeof parsed.apiOrigin !== 'string' ||
      !parsed.apiOrigin ||
      parsed.apiOrigin !== currentOrigin
    ) {
      // Invalidate legacy unbound or cross-origin sessions so serialized cookies are
      // never replayed to a different API origin.
      try {
        sessionStorage.removeItem(key)
      } catch {
        // ignore storage removal failures
      }
      return null
    }
    return {
      sessionId: parsed.sessionId,
      sessionKey: parsed.sessionKey,
      apiOrigin: parsed.apiOrigin,
      savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : new Date().toISOString(),
    }
  } catch {
    return null
  }
}

export function saveAracSession(
  session: AracSessionCredentials,
  kapino?: string,
  explicitOrigin?: string,
): StoredAracSession {
  const resolvedOrigin = resolveSessionOrigin(explicitOrigin ?? session.apiOrigin)
  const stored: StoredAracSession = {
    sessionId: session.sessionId,
    sessionKey: session.sessionKey,
    apiOrigin: resolvedOrigin ?? '',
    savedAt: new Date().toISOString(),
  }
  if (!resolvedOrigin) {
    return stored
  }
  try {
    const key = getKey(kapino)
    sessionStorage.setItem(key, JSON.stringify(stored))
  } catch {
    // Storage failures should not crash aracapi flow.
  }
  return stored
}

export function clearAracSession(kapino?: string): void {
  try {
    if (kapino) {
      sessionStorage.removeItem(getKey(kapino))
    } else {
      Object.keys(sessionStorage).forEach((k) => {
        if (k.startsWith(STORAGE_PREFIX)) {
          sessionStorage.removeItem(k)
        }
      })
    }
  } catch {
    // Storage failures should not crash aracapi flow.
  }
}
