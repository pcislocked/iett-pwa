/**
 * UK groups departures locally. The Metrobüs corridor receives its bands
 * from the middle service and shares only the compact interval formatter.
 */

export interface FrequencyBand {
  kind: 'interval' | 'exact'
  startTime: string
  endTime: string
  startMinute: number
  endMinute: number
  minIntervalMin: number | null
  maxIntervalMin: number | null
  medianIntervalMin: number | null
  tripCount: number
  times: string[]
  isActiveNow: boolean
}

export interface FrequencySummary {
  bands: FrequencyBand[]
  totalDepartures: number
  firstDeparture: string | null
  lastDeparture: string | null
  nextDeparture: string | null
  activeBandIndex: number | null
  /** True when grouping significantly improves readability over a raw minute grid. */
  isDense: boolean
}

const MAX_INTERVAL_GAP_MIN = 20
export const UK_SERVICE_DAY_START_HOUR = 5

export function toUkServiceMinute(minute: number): number {
  return minute < UK_SERVICE_DAY_START_HOUR * 60 ? minute + 1440 : minute
}

export function parseTimeToMinutes(hhmm: string): number | null {
  const match = /^(\d{1,2}):(\d{2})/.exec(hhmm.trim())
  if (!match) return null
  const h = Number(match[1])
  const m = Number(match[2])
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return null
  }
  return h * 60 + m
}

export function formatMinutesToHHMM(totalMinutes: number): string {
  const normalized = ((totalMinutes % 1440) + 1440) % 1440
  const h = Math.floor(normalized / 60)
  const m = normalized % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

/** Detect a sustained change, without splitting alternating 3/4 minute intervals. */
function isHeadwayChange(gaps: readonly number[], i: number): boolean {
  if (i < 2 || i + 1 >= gaps.length) return false
  const before = gaps[i - 1]
  const after = gaps[i]
  if (before === after || gaps[i - 2] !== before || gaps[i + 1] !== after) return false
  return Math.abs(before - after) >= 2 || (gaps[i - 3] === before && gaps[i + 2] === after)
}

function computeMedian(sortedNums: number[]): number {
  if (sortedNums.length === 0) return 0
  const mid = Math.floor(sortedNums.length / 2)
  if (sortedNums.length % 2 === 1) return sortedNums[mid]
  return Math.round((sortedNums[mid - 1] + sortedNums[mid]) / 2)
}


interface RawSegment {
  minutes: number[]
  gaps: number[]
}

function buildBand(seg: RawSegment, nowServiceMin: number | null): FrequencyBand {
  const times = seg.minutes.map(formatMinutesToHHMM)
  const startMinute = seg.minutes[0]
  const endMinute = seg.minutes[seg.minutes.length - 1]
  const startTime = times[0]
  const endTime = times[times.length - 1]

  const sortedGaps = [...seg.gaps].sort((a, b) => a - b)
  const minIntervalMin = sortedGaps[0]
  const maxIntervalMin = sortedGaps[sortedGaps.length - 1]
  const interval = seg.gaps.length >= 2 && maxIntervalMin <= MAX_INTERVAL_GAP_MIN

  return {
    kind: interval ? 'interval' : 'exact',
    startTime,
    endTime,
    startMinute,
    endMinute,
    minIntervalMin: interval ? minIntervalMin : null,
    maxIntervalMin: interval ? maxIntervalMin : null,
    medianIntervalMin: interval ? computeMedian(sortedGaps) : null,
    tripCount: seg.minutes.length,
    times,
    isActiveNow: nowServiceMin !== null && (interval
      ? nowServiceMin >= startMinute && nowServiceMin <= endMinute
      : seg.minutes.includes(nowServiceMin)),
  }
}

/**
 * Groups raw HH:MM departure times into contiguous frequency bands.
 */
export function groupDepartureFrequencies(
  departureTimes: readonly string[],
  nowMinutes?: number | null,
): FrequencySummary {
  const rawUnique = new Set<number>()
  for (const t of departureTimes) {
    const mins = parseTimeToMinutes(t)
    if (mins !== null) rawUnique.add(mins)
  }

  if (rawUnique.size === 0) {
    return {
      bands: [],
      totalDepartures: 0,
      firstDeparture: null,
      lastDeparture: null,
      nextDeparture: null,
      activeBandIndex: null,
      isDense: false,
    }
  }

  const minutes = Array.from(rawUnique, toUkServiceMinute).sort((a, b) => a - b)
  const nowServiceMin = typeof nowMinutes === 'number' && Number.isFinite(nowMinutes)
    ? toUkServiceMinute(((Math.floor(nowMinutes) % 1440) + 1440) % 1440)
    : null

  const gaps: number[] = []
  for (let i = 0; i < minutes.length - 1; i++) {
    gaps.push(minutes[i + 1] - minutes[i])
  }

  // Measure gaps by their starting hour. A sustained change can split an hour
  // earlier, e.g. a 5-minute service becoming a 10-minute service at 22:30.
  const segments: RawSegment[] = []
  let start = 0
  for (let i = 1; i < minutes.length; i++) {
    const last = i === minutes.length - 1
    const sparse = gaps[i - 1] > MAX_INTERVAL_GAP_MIN
    const nextSparse = gaps[i] > MAX_INTERVAL_GAP_MIN
    // Prefer a nearby timetable change over an hour boundary that would
    // otherwise leave a single interval on its own.
    const newHour = Math.floor(minutes[i] / 60) !== Math.floor(minutes[i - 1] / 60)
    const splitHour = newHour && !isHeadwayChange(gaps, i + 1)
    const splitDense = !sparse && (splitHour || isHeadwayChange(gaps, i))
    if (!last && sparse === nextSparse && !splitDense) continue

    // Exclude the endpoints of service breaks already covered by adjacent
    // bands. A long break with no intervening departures needs no row.
    const first = sparse && start > 0 ? start + 1 : start
    const end = sparse && !last ? i - 1 : i
    start = i
    if (first > end) continue
    const segment = { minutes: minutes.slice(first, end + 1), gaps: gaps.slice(first, end) }
    const prev = segments[segments.length - 1]
    // Only identical ranges coalesce. A 3-minute hour followed by a 4-minute
    // hour must not become one "3–4 min" period spanning most of the day.
    if (
      prev && !sparse && prev.minutes[prev.minutes.length - 1] === minutes[first] &&
      Math.min(...prev.gaps) === Math.min(...segment.gaps) &&
      Math.max(...prev.gaps) === Math.max(...segment.gaps)
    ) {
      prev.minutes.push(...segment.minutes.slice(1))
      prev.gaps.push(...segment.gaps)
    } else {
      segments.push(segment)
    }
  }
  if (minutes.length === 1) segments.push({ minutes, gaps: [] })

  const bands = segments.map((segment) => buildBand(segment, nowServiceMin))
  // Adjacent bands share a boundary departure. Highlight only the new band.
  for (let i = 1; i < bands.length; i++) {
    if (bands[i].isActiveNow) bands[i - 1].isActiveNow = false
  }

  // Resolve next departure and active band
  let nextDeparture: string | null = null
  if (nowServiceMin !== null) {
    const nextMin = minutes.find((m) => m >= nowServiceMin)
    if (nextMin !== undefined) {
      nextDeparture = formatMinutesToHHMM(nextMin)
    }
  }

  let activeBandIndex: number | null = null
  for (let i = 0; i < bands.length; i++) {
    if (bands[i].isActiveNow) {
      activeBandIndex = i
      break
    }
  }

  const intervalBandCount = bands.filter((b) => b.kind === 'interval').length
  const isDense = minutes.length >= 24 && intervalBandCount > 0

  return {
    bands,
    totalDepartures: departureTimes.length,
    firstDeparture: formatMinutesToHHMM(minutes[0]),
    lastDeparture: formatMinutesToHHMM(minutes[minutes.length - 1]),
    nextDeparture,
    activeBandIndex,
    isDense,
  }
}

/** Compact interval shared by UK and Metrobüs. */
export function formatCompactHeadway(
  minIntervalMin: number | null,
  maxIntervalMin: number | null,
  lang: string,
): string | null {
  if (minIntervalMin === null || maxIntervalMin === null) return null
  const unit = lang.startsWith('en') ? 'min' : 'dk'
  if (minIntervalMin === maxIntervalMin) return `${minIntervalMin} ${unit}`
  return `${minIntervalMin}–${maxIntervalMin} ${unit}`
}
