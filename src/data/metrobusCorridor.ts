/**
 * Fixed corridor geometry, platform pairs and transfers. Station and terminal
 * names come from the full-length 34G route, keyed by İETT stop code.
 */

export type MetrobusSide = 'EU' | 'AS'

export interface MetrobusStation {
  /** 1-based station order from Beylikdüzü Sondurak (1) to Söğütlüçeşme (44). */
  index: number
  side: MetrobusSide
  /** True when one or more lines start or terminate at this station. */
  isTerminalHub: boolean
  /** Paired 900xxx platform codes: [europeBound (900xx1), anatoliaBound (900xx2)]. */
  platformCodes: [string, string]
  /** Optional rail / tram transfer badges. */
  transfers?: string[]
}

export interface MetrobusLineSpec {
  code: string
  fromIndex: number
  toIndex: number
  color: string
  /** True for 34G (24h / night full-corridor line). */
  isNightCapable?: boolean
}

export interface RailBadgeStyle {
  code: string
  bg: string
  fg: string
}

/**
 * Official Istanbul Railway Network Map (Metro İstanbul v.3 rev.21.2, Dec 2026)
 * line codes and exact brand hex colors for transfer badges.
 */
export const RAIL_LINE_STYLES: Readonly<Record<string, RailBadgeStyle>> = {
  M1A: { code: 'M1A', bg: '#DC2424', fg: '#FFFFFF' },
  M1B: { code: 'M1B', bg: '#DF221E', fg: '#FFFFFF' },
  M2:  { code: 'M2',  bg: '#009B40', fg: '#FFFFFF' },
  M3:  { code: 'M3',  bg: '#00A7E4', fg: '#FFFFFF' },
  M4:  { code: 'M4',  bg: '#EA1D7C', fg: '#FFFFFF' },
  M5:  { code: 'M5',  bg: '#6A3063', fg: '#FFFFFF' },
  M6:  { code: 'M6',  bg: '#CDAD7C', fg: '#111111' },
  M7:  { code: 'M7',  bg: '#F0A0BD', fg: '#111111' },
  M8:  { code: 'M8',  bg: '#4678B3', fg: '#FFFFFF' },
  M9:  { code: 'M9',  bg: '#FED30A', fg: '#111111' },
  M11: { code: 'M11', bg: '#AE558F', fg: '#FFFFFF' },
  M12: { code: 'M12', bg: '#CAD300', fg: '#111111' },
  T1:  { code: 'T1',  bg: '#064B82', fg: '#FFFFFF' },
  T2:  { code: 'T2',  bg: '#93AAA2', fg: '#111111' },
  T3:  { code: 'T3',  bg: '#9B562C', fg: '#FFFFFF' },
  T4:  { code: 'T4',  bg: '#ED7B47', fg: '#FFFFFF' },
  T5:  { code: 'T5',  bg: '#7B73AF', fg: '#FFFFFF' },
  T6:  { code: 'T6',  bg: '#E57D7E', fg: '#111111' },
  B1:  { code: 'B1',  bg: '#65666A', fg: '#FFFFFF' },
  F1:  { code: 'F1',  bg: '#7D7256', fg: '#FFFFFF' },
  F2:  { code: 'F2',  bg: '#7D7256', fg: '#FFFFFF' },
  F3:  { code: 'F3',  bg: '#7D7256', fg: '#FFFFFF' },
  F4:  { code: 'F4',  bg: '#7D7256', fg: '#FFFFFF' },
  TF1: { code: 'TF1', bg: '#6ABAAD', fg: '#111111' },
  TF2: { code: 'TF2', bg: '#6ABAAD', fg: '#111111' },
  YHT: { code: 'YHT', bg: '#262930', fg: '#FFFFFF' },
}

export const METROBUS_STATIONS: readonly MetrobusStation[] = [
  { index: 1,  side: 'EU', isTerminalHub: true,  platformCodes: ['900441', '900442'] },
  { index: 2,  side: 'EU', isTerminalHub: false, platformCodes: ['900431', '900432'] },
  { index: 3,  side: 'EU', isTerminalHub: false, platformCodes: ['900421', '900422'] },
  { index: 4,  side: 'EU', isTerminalHub: false, platformCodes: ['900411', '900412'] },
  { index: 5,  side: 'EU', isTerminalHub: false, platformCodes: ['900401', '900402'] },
  { index: 6,  side: 'EU', isTerminalHub: false, platformCodes: ['900391', '900392'] },
  { index: 7,  side: 'EU', isTerminalHub: false, platformCodes: ['900381', '900382'] },
  { index: 8,  side: 'EU', isTerminalHub: false, platformCodes: ['900371', '900372'] },
  { index: 9,  side: 'EU', isTerminalHub: false, platformCodes: ['900361', '900362'] },
  { index: 10, side: 'EU', isTerminalHub: false, platformCodes: ['900351', '900352'] },
  { index: 11, side: 'EU', isTerminalHub: false, platformCodes: ['900341', '900342'] },
  { index: 12, side: 'EU', isTerminalHub: true,  platformCodes: ['900331', '900332'] },
  { index: 13, side: 'EU', isTerminalHub: false, platformCodes: ['900321', '900322'] },
  { index: 14, side: 'EU', isTerminalHub: false, platformCodes: ['900311', '900312'] },
  { index: 15, side: 'EU', isTerminalHub: false, platformCodes: ['900301', '900302'], transfers: ['B1'] },
  { index: 16, side: 'EU', isTerminalHub: false, platformCodes: ['900291', '900292'] },
  { index: 17, side: 'EU', isTerminalHub: false, platformCodes: ['900281', '900282'] },
  { index: 18, side: 'EU', isTerminalHub: false, platformCodes: ['900271', '900272'] },
  { index: 19, side: 'EU', isTerminalHub: false, platformCodes: ['900261', '900262'] },
  { index: 20, side: 'EU', isTerminalHub: false, platformCodes: ['900251', '900252'], transfers: ['M1A', 'M9'] },
  { index: 21, side: 'EU', isTerminalHub: false, platformCodes: ['900241', '900242'], transfers: ['M1A'] },
  { index: 22, side: 'EU', isTerminalHub: false, platformCodes: ['900231', '900232'], transfers: ['M1A'] },
  { index: 23, side: 'EU', isTerminalHub: false, platformCodes: ['900221', '900222'], transfers: ['M1A', 'M3'] },
  { index: 24, side: 'EU', isTerminalHub: false, platformCodes: ['900211', '900212'], transfers: ['M1A', 'T1'] },
  { index: 25, side: 'EU', isTerminalHub: false, platformCodes: ['900201', '900202'], transfers: ['M1A'] },
  { index: 26, side: 'EU', isTerminalHub: true,  platformCodes: ['900191', '900192'], transfers: ['T1'] },
  { index: 27, side: 'EU', isTerminalHub: true,  platformCodes: ['900181', '900182'], transfers: ['T1', 'T4'] },
  { index: 28, side: 'EU', isTerminalHub: false, platformCodes: ['900171', '900172'] },
  { index: 29, side: 'EU', isTerminalHub: false, platformCodes: ['900161', '900162'], transfers: ['T4'] },
  { index: 30, side: 'EU', isTerminalHub: false, platformCodes: ['900151', '900152'] },
  { index: 31, side: 'EU', isTerminalHub: false, platformCodes: ['900141', '900142'] },
  { index: 32, side: 'EU', isTerminalHub: false, platformCodes: ['900131', '900132'] },
  { index: 33, side: 'EU', isTerminalHub: false, platformCodes: ['900121', '900122'] },
  { index: 34, side: 'EU', isTerminalHub: false, platformCodes: ['900111', '900112'] },
  { index: 35, side: 'EU', isTerminalHub: false, platformCodes: ['900101', '900102'] },
  { index: 36, side: 'EU', isTerminalHub: false, platformCodes: ['900091', '900092'], transfers: ['M2', 'M7'] },
  { index: 37, side: 'EU', isTerminalHub: true,  platformCodes: ['900081', '900082'], transfers: ['M2', 'M11'] },
  { index: 38, side: 'AS', isTerminalHub: false, platformCodes: ['900071', '900072'] },
  { index: 39, side: 'AS', isTerminalHub: false, platformCodes: ['900061', '900062'] },
  { index: 40, side: 'AS', isTerminalHub: false, platformCodes: ['900051', '900052'], transfers: ['M5'] },
  { index: 41, side: 'AS', isTerminalHub: false, platformCodes: ['900041', '900042'] },
  { index: 42, side: 'AS', isTerminalHub: true,  platformCodes: ['900031', '900032'], transfers: ['M4'] },
  { index: 43, side: 'AS', isTerminalHub: false, platformCodes: ['900021', '900022'] },
  { index: 44, side: 'AS', isTerminalHub: true,  platformCodes: ['900011', '900012'], transfers: ['B1', 'YHT'] },
]

// Static canonical order: widest / highest-frequency backbone (34G) on the left -> rarest (34T, 34U) on the right
export const METROBUS_LINES: readonly MetrobusLineSpec[] = [
  { code: '34G',  fromIndex: 1,  toIndex: 44, color: '#a855f7', isNightCapable: true },
  { code: '34BZ', fromIndex: 1,  toIndex: 37, color: '#00AFF0' },
  { code: '34AS', fromIndex: 12, toIndex: 44, color: '#fbbf24' },
  { code: '34C',  fromIndex: 1,  toIndex: 26, color: '#10b981' },
  { code: '34Z',  fromIndex: 37, toIndex: 44, color: '#ec4899' },
  { code: '34B',  fromIndex: 1,  toIndex: 12, color: '#3b82f6' },
  { code: '34',   fromIndex: 12, toIndex: 37, color: '#f97316' },
  { code: '34A',  fromIndex: 26, toIndex: 44, color: '#ef4444' },
  { code: '34T',  fromIndex: 12, toIndex: 27, color: '#14b8a6' },
  { code: '34U',  fromIndex: 37, toIndex: 42, color: '#84cc16' },
]
