import { describe, it, expect } from 'vitest'
import {
  formatFrequencyInterval,
  groupDepartureFrequencies,
} from '@/utils/scheduleFrequency'

function seq(startMin: number, endMin: number, stepMin: number): string[] {
  const out: string[] = []
  for (let m = startMin; m <= endMin; m += stepMin) {
    const n = ((m % 1440) + 1440) % 1440
    out.push(`${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`)
  }
  return out
}

describe('groupDepartureFrequencies', () => {
  it('splits cleanly when headway shifts from 5 min (10:00-16:00) to 3 min (16:00-19:30)', () => {
    const times = [
      ...seq(10 * 60, 16 * 60, 5),
      ...seq(16 * 60 + 3, 19 * 60 + 30, 3),
    ]
    const summary = groupDepartureFrequencies(times, 17 * 60 + 10)

    expect(summary.bands).toHaveLength(2)
    expect(summary.bands[0]).toMatchObject({
      kind: 'interval',
      startTime: '10:00',
      endTime: '16:00',
      minIntervalMin: 5,
      maxIntervalMin: 5,
    })
    expect(summary.bands[1]).toMatchObject({
      kind: 'interval',
      startTime: '16:00',
      endTime: '19:30',
      minIntervalMin: 3,
      maxIntervalMin: 3,
      isActiveNow: true,
    })
    expect(summary.activeBandIndex).toBe(1)
    expect(summary.nextDeparture).toBe('17:12')
    expect(summary.isDense).toBe(true)
  })

  it('absorbs +/-1 min timetable jitter without shattering bands', () => {
    // 4, 5, 5, 4, 5, 5, 4, 5 min gaps from 10:00
    const times = ['10:00', '10:04', '10:09', '10:14', '10:18', '10:23', '10:28', '10:32', '10:37']
    const summary = groupDepartureFrequencies(times)
    expect(summary.bands).toHaveLength(1)
    expect(summary.bands[0].kind).toBe('interval')
    expect(formatFrequencyInterval(summary.bands[0], 'tr')).toBe("4–5 dk'da bir")
    expect(formatFrequencyInterval(summary.bands[0], 'en')).toBe('Every 4–5 min')
  })

  it('handles post-midnight rollover (23:40 -> 00:00 -> 00:20) continuously', () => {
    const times = [
      ...seq(6 * 60, 8 * 60, 10),
      '23:30', '23:40', '23:50', '00:00', '00:10', '00:20',
    ]
    const summary = groupDepartureFrequencies(times, 5) // 00:05
    expect(summary.firstDeparture).toBe('06:00')
    expect(summary.lastDeparture).toBe('00:20')
    const lastBand = summary.bands[summary.bands.length - 1]
    expect(lastBand.startTime).toBe('23:30')
    expect(lastBand.endTime).toBe('00:20')
    expect(lastBand.isActiveNow).toBe(true)
    expect(summary.nextDeparture).toBe('00:10')
  })

  it('keeps sparse early departures as exact times rather than misleading intervals', () => {
    const times = ['05:10', '05:45', '06:20']
    const summary = groupDepartureFrequencies(times)
    expect(summary.bands).toHaveLength(1)
    expect(summary.bands[0].kind).toBe('exact')
    expect(summary.bands[0].times).toEqual(['05:10', '05:45', '06:20'])
    expect(summary.isDense).toBe(false)
  })
})
