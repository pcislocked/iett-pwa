import { describe, it, expect } from 'vitest'
import {
  classifyUkSchedule,
  classifyUkVariant,
  formatUkArrivalDestination,
  isUkRoute,
  selectUkLoopStops,
} from '@/utils/ukRouteRules'
import {
  findMetrobusStationByStopCode,
  getLinesServingStation,
  getOppositeMetrobusStopCode,
  isMetrobusRoute,
  isMetrobusStop,
} from '@/utils/metrobusRules'
import { METROBUS_LINES, METROBUS_STATIONS } from '@/data/metrobusCorridor'

describe('UK ring route rules', () => {
  it('identifies UK strictly and hides ghost variant UK_G_D7178', () => {
    expect(isUkRoute('UK')).toBe(true)
    expect(isUkRoute('uk')).toBe(true)
    expect(isUkRoute('134UK')).toBe(false)

    expect(classifyUkVariant('UK_G_D0', 'G')).toBe('full_ring')
    expect(classifyUkVariant('UK_D_D7105', 'D')).toBe('uzuncayir_to_kadikoy')
    expect(classifyUkVariant('UK_G_D7104', 'G')).toBe('kadikoy_to_uzuncayir')
    expect(classifyUkVariant('UK_G_D7178', 'G')).toBe('ghost')
  })

  it('merges G and D trips chronologically and filters ghost trips', () => {
    const schedule = [
      { route_code: 'UK', route_name: 'UK', route_variant: 'UK_G_D0', direction: 'G', day_type: 'P', service_type: 'Normal', departure_time: '05:30' },
      { route_code: 'UK', route_name: 'UK', route_variant: 'UK_D_D7105', direction: 'D', day_type: 'P', service_type: 'Normal', departure_time: '05:10' },
      { route_code: 'UK', route_name: 'UK', route_variant: 'UK_G_D7104', direction: 'G', day_type: 'P', service_type: 'Normal', departure_time: '08:10' },
      { route_code: 'UK', route_name: 'UK', route_variant: 'UK_G_D7178', direction: 'G', day_type: 'P', service_type: 'Normal', departure_time: '06:00' },
    ]
    const all = classifyUkSchedule(schedule, 'P', 'all')
    expect(all.map((d) => d.departure_time)).toEqual(['05:10', '05:30', '08:10'])
    expect(classifyUkSchedule(schedule, 'P', 'full_ring')).toHaveLength(1)
    expect(classifyUkSchedule(schedule, 'P', 'uzuncayir_to_kadikoy')).toHaveLength(1)
  })

  it('selects full UK_G_D0 stop loop and formats StopPage arrival destination', () => {
    const stops = [
      { route_code: 'UK_G_D7178', direction: 'G', sequence: 1, stop_code: '999', stop_name: 'GHOST', latitude: 41, longitude: 29, district: null },
      { route_code: 'UK_G_D0', direction: 'G', sequence: 2, stop_code: '292212', stop_name: 'UZUNÇAYIR', latitude: 41, longitude: 29, district: null },
      { route_code: 'UK_G_D0', direction: 'G', sequence: 1, stop_code: '414031', stop_name: 'KADIKÖY', latitude: 41, longitude: 29, district: null },
    ]
    expect(selectUkLoopStops(stops).map((s) => s.stop_code)).toEqual(['414031', '292212'])

    expect(formatUkArrivalDestination({ route_code: 'UK', destination: 'UZUNÇAYIR - KADIKÖY' }))
      .toBe('Ring · Kadıköy > Uzunçayır > Kadıköy')
    expect(formatUkArrivalDestination({ route_code: 'UK', destination: 'KADIKÖY' }))
      .toBe('Uzunçayır → Kadıköy')
    expect(formatUkArrivalDestination({ route_code: '14M', destination: 'KADIKÖY' }))
      .toBe('KADIKÖY')
  })
})

describe('Metrobüs 34xx & 900xxx rules', () => {
  it('matches only true 34xx Metrobüs lines and excludes 134* / KM34', () => {
    for (const line of METROBUS_LINES) {
      expect(isMetrobusRoute(line.code)).toBe(true)
    }
    expect(isMetrobusRoute('134')).toBe(false)
    expect(isMetrobusRoute('134UK')).toBe(false)
    expect(isMetrobusRoute('KM34')).toBe(false)
    expect(isMetrobusRoute('500T')).toBe(false)
  })

  it('contains all 44 ordered stations and resolves 900xxx platform pairs', () => {
    expect(METROBUS_STATIONS).toHaveLength(44)
    expect(METROBUS_STATIONS[0].name).toContain('Beylikdüzü')
    expect(METROBUS_STATIONS[43].name).toBe('Söğütlüçeşme')

    expect(isMetrobusStop('900031')).toBe(true)
    expect(isMetrobusStop('401031')).toBe(false)
    expect(getOppositeMetrobusStopCode('900031')).toBe('900032')
    expect(getOppositeMetrobusStopCode('900032')).toBe('900031')

    const st = findMetrobusStationByStopCode('900031')
    expect(st?.name).toBe('Uzunçayır')
    expect(st?.index).toBe(42)
    expect(getLinesServingStation(42).map((l) => l.code)).toEqual(['34G', '34AS', '34Z', '34A', '34U'])
  })
})
