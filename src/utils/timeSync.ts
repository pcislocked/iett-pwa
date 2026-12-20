import { api } from '@/api/client'

let cachedServerOffsetMs: number | null = null
let syncPromise: Promise<number | null> | null = null
let lastSampleAt: number | null = null

/** Reuse the timestamp from a live Home response, never a cached React Query value. */
export function recordBundleTime(timestamp: number | undefined, sent: number, received: number) {
  const rtt = received - sent
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) || timestamp <= 0 ||
      rtt < 0 || rtt > 3000 || (lastSampleAt !== null && sent < lastSampleAt && received >= lastSampleAt)) return
  cachedServerOffsetMs = Math.round(timestamp - (sent + rtt / 2))
  lastSampleAt = received
}

export function syncIfStale() {
  const age = lastSampleAt === null ? Infinity : Date.now() - lastSampleAt
  if (age < 0 || age > 30_000) void syncServerTime()
}

/**
 * Synchronize server clock using SNTP midpoint algorithm.
 * Accounts for network Round Trip Time (RTT).
 */
export async function syncServerTime(init?: RequestInit): Promise<number | null> {
  if (syncPromise) {
    return syncPromise
  }

  syncPromise = (async () => {
    try {
      const t0 = Date.now()
      const res = await api.system?.time(init)
      const t1 = Date.now()

      if (!res) {
        return cachedServerOffsetMs
      }

      let serverEpochMs: number
      if (typeof res.timestamp_ms === 'number' && !Number.isNaN(res.timestamp_ms)) {
        serverEpochMs = res.timestamp_ms
      } else if (res.iso) {
        const parsed = Date.parse(res.iso)
        serverEpochMs = Number.isNaN(parsed)
          ? (typeof res.timestamp === 'number' ? res.timestamp * 1000 : Date.now())
          : parsed
      } else if (typeof res.timestamp === 'number') {
        serverEpochMs = res.timestamp * 1000
      } else if (typeof res.time === 'string') {
        const parts = res.time.split(':').map(Number)
        const d = new Date()
        d.setHours(parts[0] || 0, parts[1] || 0, parts[2] || 0, 0)
        serverEpochMs = d.getTime()
      } else {
        serverEpochMs = Date.now()
      }

      // SNTP Midpoint calculation:
      // t0 = client request dispatch time
      // t1 = client response arrival time
      // RTT = t1 - t0
      // clientMidpoint = t0 + (RTT / 2)
      // offset = serverEpochMs - clientMidpoint
      const rtt = Math.max(0, t1 - t0)
      const clientMidpoint = t0 + rtt / 2
      const offset = Math.round(serverEpochMs - clientMidpoint)

      if (lastSampleAt !== null && lastSampleAt > t0 && lastSampleAt <= t1) return cachedServerOffsetMs
      cachedServerOffsetMs = offset
      lastSampleAt = t1
      return offset
    } catch (err) {
      console.warn('Failed to sync server time:', err)
      return cachedServerOffsetMs
    } finally {
      syncPromise = null
    }
  })()

  return syncPromise
}

export function getServerOffsetMs(): number | null {
  return cachedServerOffsetMs
}

export function resetServerOffsetForTesting(): void {
  cachedServerOffsetMs = null
  lastSampleAt = null
  syncPromise = null
}
