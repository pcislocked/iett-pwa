/**
 * Departure frequency grouping algorithm for high-frequency transit schedules
 * (e.g., UK Ring and 34xx Metrobüs lines).
 *
 * Converts raw HH:MM departure lists into human-readable headway bands such as:
 *   07:00 – 10:00  |  3 dk'da bir  (60 sefer)
 *   10:00 – 16:00  |  5 dk'da bir  (72 sefer)
 *   16:00 – 19:30  |  3 dk'da bir  (70 sefer)
 *
 * Handles post-midnight service-day continuation (00:00–04:29 following 23:xx),
 * tolerates ±1–2 min real-world IETT schedule jitter without fragmenting bands,
 * and splits cleanly when the underlying headway regime shifts.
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
const ROLLOVER_CUTOFF_MIN = 4 * 60 + 30 // 04:30
const EVENING_THRESHOLD_MIN = 18 * 60   // 18:00
const MORNING_THRESHOLD_MIN = 5 * 60    // 05:00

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

/**
 * Allowed min..max interval spread within a single contiguous headway band.
 * Tight enough to split a 5 min -> 3 min regime shift immediately, while absorbing
 * natural +/-1 min timetable jitter (e.g. 4, 5, 5, 4, 5).
 */
function allowedSpread(minGap: number): number {
  if (minGap <= 2) return 1
  if (minGap <= 6) return 1
  if (minGap <= 11) return 2
  if (minGap <= 15) return 3
  return 4
}

function computeMedian(sortedNums: number[]): number {
  if (sortedNums.length === 0) return 0
  const mid = Math.floor(sortedNums.length / 2)
  if (sortedNums.length % 2 === 1) return sortedNums[mid]
  return Math.round((sortedNums[mid - 1] + sortedNums[mid]) / 2)
}

function shouldApplyMidnightRollover(rawMinutes: number[]): boolean {
  if (rawMinutes.length < 2) return false
  const hasLateEvening = rawMinutes.some((m) => m >= EVENING_THRESHOLD_MIN)
  const hasEarlyPostMidnight = rawMinutes.some((m) => m < ROLLOVER_CUTOFF_MIN)
  if (!hasLateEvening || !hasEarlyPostMidnight) return false
  // Distinguish a service-day tail (e.g. 23:45 -> 00:00 -> 00:15, gap before 05:00)
  // from a true 24-hour continuous line (departures across 02:30..05:00).
  const hasPreDawnBridge = rawMinutes.some((m) => m >= 2 * 60 + 30 && m < MORNING_THRESHOLD_MIN)
  return !hasPreDawnBridge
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

  const isActiveNow =
    nowServiceMin !== null &&
    nowServiceMin >= startMinute &&
    nowServiceMin <= endMinute

  if (seg.minutes.length < 3 || seg.gaps.length === 0) {
    return {
      kind: 'exact',
      startTime,
      endTime,
      startMinute,
      endMinute,
      minIntervalMin: null,
      maxIntervalMin: null,
      medianIntervalMin: null,
      tripCount: seg.minutes.length,
      times,
      isActiveNow,
    }
  }

  const sortedGaps = [...seg.gaps].sort((a, b) => a - b)
  const minIntervalMin = sortedGaps[0]
  const maxIntervalMin = sortedGaps[sortedGaps.length - 1]
  const medianIntervalMin = computeMedian(sortedGaps)

  if (maxIntervalMin > MAX_INTERVAL_GAP_MIN) {
    return {
      kind: 'exact',
      startTime,
      endTime,
      startMinute,
      endMinute,
      minIntervalMin: null,
      maxIntervalMin: null,
      medianIntervalMin: null,
      tripCount: seg.minutes.length,
      times,
      isActiveNow,
    }
  }

  return {
    kind: 'interval',
    startTime,
    endTime,
    startMinute,
    endMinute,
    minIntervalMin,
    maxIntervalMin,
    medianIntervalMin,
    tripCount: seg.minutes.length,
    times,
    isActiveNow,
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

  const rawList = Array.from(rawUnique).sort((a, b) => a - b)
  const rollover = shouldApplyMidnightRollover(rawList)
  const minutes = rawList
    .map((m) => (rollover && m < ROLLOVER_CUTOFF_MIN ? m + 1440 : m))
    .sort((a, b) => a - b)

  let nowServiceMin: number | null = null
  if (typeof nowMinutes === 'number' && Number.isFinite(nowMinutes)) {
    const clamped = ((Math.floor(nowMinutes) % 1440) + 1440) % 1440
    nowServiceMin = rollover && clamped < ROLLOVER_CUTOFF_MIN ? clamped + 1440 : clamped
  }

  const gaps: number[] = []
  for (let i = 0; i < minutes.length - 1; i++) {
    gaps.push(minutes[i + 1] - minutes[i])
  }

  // Pass 1: greedy segmentation on gap coherence
  const rawSegments: RawSegment[] = []
  let segStart = 0

  while (segStart < minutes.length) {
    if (segStart === minutes.length - 1) {
      rawSegments.push({ minutes: [minutes[segStart]], gaps: [] })
      break
    }

    const firstGap = gaps[segStart]
    if (firstGap > MAX_INTERVAL_GAP_MIN) {
      // Collect consecutive sparse departures into one exact segment
      let endIdx = segStart
      while (endIdx + 1 < minutes.length && gaps[endIdx] > MAX_INTERVAL_GAP_MIN) {
        endIdx++
      }
      rawSegments.push({
        minutes: minutes.slice(segStart, endIdx + 1),
        gaps: gaps.slice(segStart, endIdx),
      })
      segStart = endIdx + 1
      continue
    }

    let minG = firstGap
    let maxG = firstGap
    let endIdx = segStart + 1

    while (endIdx < minutes.length - 1) {
      const nextGap = gaps[endIdx]
      if (nextGap > MAX_INTERVAL_GAP_MIN) break

      const candMin = Math.min(minG, nextGap)
      const candMax = Math.max(maxG, nextGap)

      if (candMax - candMin <= allowedSpread(candMin)) {
        minG = candMin
        maxG = candMax
        endIdx++
        continue
      }

      // 1-step glitch tolerance: if only a single gap deviates slightly (+/-1 past spread)
      // and the following gap returns to our current regime, absorb it instead of fracturing.
      const afterGap = endIdx + 1 < gaps.length ? gaps[endIdx + 1] : null
      if (
        afterGap !== null &&
        afterGap >= minG &&
        afterGap <= maxG &&
        candMax - candMin <= allowedSpread(candMin) + 1
      ) {
        minG = candMin
        maxG = candMax
        endIdx++
        continue
      }

      break
    }

    rawSegments.push({
      minutes: minutes.slice(segStart, endIdx + 1),
      gaps: gaps.slice(segStart, endIdx),
    })

    // Share the boundary departure with the next segment if another dense regime starts immediately
    // e.g. 10:00..16:00 (5 min) -> 16:00..19:30 (3 min): 16:00 ends band 1 and starts band 2.
    if (endIdx < minutes.length - 1 && gaps[endIdx] <= MAX_INTERVAL_GAP_MIN) {
      segStart = endIdx
    } else {
      segStart = endIdx + 1
    }
  }

  // Pass 2: merge adjacent tiny fragments (e.g. 2-trip transition) if compatible with neighbor
  const mergedSegments: RawSegment[] = []
  for (const seg of rawSegments) {
    const prev = mergedSegments[mergedSegments.length - 1]
    if (
      prev &&
      prev.gaps.length > 0 &&
      seg.gaps.length > 0 &&
      prev.minutes[prev.minutes.length - 1] === seg.minutes[0]
    ) {
      const combinedGaps = [...prev.gaps, ...seg.gaps]
      const cMin = Math.min(...combinedGaps)
      const cMax = Math.max(...combinedGaps)
      const isTinyTransition = seg.minutes.length <= 2 || prev.minutes.length <= 2
      if (
        cMax <= MAX_INTERVAL_GAP_MIN &&
        (cMax - cMin <= allowedSpread(cMin) || (isTinyTransition && cMax - cMin <= allowedSpread(cMin) + 1))
      ) {
        prev.minutes = [...prev.minutes, ...seg.minutes.slice(1)]
        prev.gaps = combinedGaps
        continue
      }
    }
    // Also merge adjacent exact sparse segments when separated cleanly
    if (
      prev &&
      prev.minutes.length < 3 &&
      seg.minutes.length < 3 &&
      prev.gaps.every((g) => g > MAX_INTERVAL_GAP_MIN) &&
      seg.gaps.every((g) => g > MAX_INTERVAL_GAP_MIN)
    ) {
      const bridgeGap = seg.minutes[0] - prev.minutes[prev.minutes.length - 1]
      prev.minutes = [...prev.minutes, ...seg.minutes]
      prev.gaps = [...prev.gaps, bridgeGap, ...seg.gaps]
      continue
    }
    mergedSegments.push({ minutes: [...seg.minutes], gaps: [...seg.gaps] })
  }

  const bands = mergedSegments.map((seg) => buildBand(seg, nowServiceMin))

  // Resolve next departure and active band
  let nextDeparture: string | null = null
  if (nowServiceMin !== null) {
    const nextMin = minutes.find((m) => m >= nowServiceMin!)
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

/**
 * Formats a FrequencyBand's interval into concise human-readable copy.
 */
export function formatFrequencyInterval(
  band: Pick<FrequencyBand, 'minIntervalMin' | 'maxIntervalMin' | 'medianIntervalMin'>,
  lang: string = 'tr',
): string {
  const min = band.minIntervalMin
  const max = band.maxIntervalMin
  if (min === null || max === null) return ''

  const isEn = lang.startsWith('en')
  if (min === max) {
    return isEn ? `Every ${min} min` : `${min} dk'da bir`
  }
  return isEn ? `Every ${min}–${max} min` : `${min}–${max} dk'da bir`
}
