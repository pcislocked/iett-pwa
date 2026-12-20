const ISTANBUL_WEEKDAY_TO_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
}

export type ServiceDayType = 'H' | 'C' | 'P'

/**
 * Derive the active IETT service day ('H' weekday, 'C' Saturday, 'P' Sunday) from
 * Istanbul wall-clock time using the overnight-service convention (00:00–04:59 belongs
 * to the preceding service day).
 */
export function getIstanbulServiceDayType(now: Date = new Date()): ServiceDayType {
  let weekdayIdx: number | null = null
  let hour: number | null = null
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Europe/Istanbul',
      weekday: 'short',
      hour: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now)
    const wd = parts.find((p) => p.type === 'weekday')?.value
    const hr = parts.find((p) => p.type === 'hour')?.value
    if (wd && wd in ISTANBUL_WEEKDAY_TO_INDEX) {
      weekdayIdx = ISTANBUL_WEEKDAY_TO_INDEX[wd]
    }
    if (hr !== undefined) {
      const parsedHour = Number(hr)
      if (Number.isFinite(parsedHour)) {
        hour = parsedHour === 24 ? 0 : parsedHour
      }
    }
  } catch {
    // Fallback to fixed UTC+3 (permanent Turkey Time)
  }

  if (weekdayIdx === null || hour === null) {
    const ist = new Date(now.getTime() + 3 * 60 * 60 * 1000)
    weekdayIdx = ist.getUTCDay()
    hour = ist.getUTCHours()
  }

  const serviceDayIdx = hour < 5 ? (weekdayIdx + 6) % 7 : weekdayIdx
  if (serviceDayIdx === 0) return 'P'
  if (serviceDayIdx === 6) return 'C'
  return 'H'
}
