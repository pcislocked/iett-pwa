import { METROBUS_LINES, METROBUS_STATIONS, type MetrobusLineSpec, type MetrobusStation } from '@/data/metrobusCorridor'

const METROBUS_ROUTE_RE = /^34[A-Z]*$/i
const METROBUS_STOP_RE = /^900\d{3}$/

export function isMetrobusRoute(hatKodu: string | null | undefined): boolean {
  return METROBUS_ROUTE_RE.test((hatKodu ?? '').trim())
}

export function isMetrobusStop(dcode: string | null | undefined): boolean {
  return METROBUS_STOP_RE.test((dcode ?? '').trim())
}

export function getMetrobusLineSpec(hatKodu: string | null | undefined): MetrobusLineSpec | null {
  const norm = (hatKodu ?? '').trim().toUpperCase()
  return METROBUS_LINES.find((l) => l.code === norm) ?? null
}

export function getLinesServingStation(stationIndex: number): MetrobusLineSpec[] {
  return METROBUS_LINES.filter((l) => stationIndex >= l.fromIndex && stationIndex <= l.toIndex)
}

export function findMetrobusStationByStopCode(dcode: string | null | undefined): MetrobusStation | null {
  const clean = (dcode ?? '').trim()
  if (!isMetrobusStop(clean)) return null
  return METROBUS_STATIONS.find((s) => s.platformCodes[0] === clean || s.platformCodes[1] === clean) ?? null
}

/**
 * Paired Metrobüs platform codes toggle suffix 1 <-> 2 (e.g. 900031 <-> 900032).
 */
export function getOppositeMetrobusStopCode(dcode: string | null | undefined): string | null {
  const clean = (dcode ?? '').trim()
  if (!isMetrobusStop(clean)) return null
  const last = clean[clean.length - 1]
  if (last === '1') return `${clean.slice(0, -1)}2`
  if (last === '2') return `${clean.slice(0, -1)}1`
  return null
}

export function getMetrobusPlatformDirectionHint(dcode: string | null | undefined): 'EU' | 'AS' | null {
  const clean = (dcode ?? '').trim()
  if (!isMetrobusStop(clean)) return null
  const last = clean[clean.length - 1]
  if (last === '1') return 'EU' // Avcılar / Beylikdüzü yönü
  if (last === '2') return 'AS' // Söğütlüçeşme yönü
  return null
}
