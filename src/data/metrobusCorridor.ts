/**
 * Official 44-station Istanbul Metrobüs corridor (West -> East: Beylikdüzü -> Söğütlüçeşme)
 * and the 10 active 34xx IETT Metrobüs lines verified against live IETT data.
 *
 * Kept static for 0 ms corridor rendering with zero upfront API fan-out.
 */

export type MetrobusSide = 'EU' | 'AS'

export interface MetrobusStation {
  /** 1-based station order from Beylikdüzü Sondurak (1) to Söğütlüçeşme (44). */
  index: number
  name: string
  shortName: string
  side: MetrobusSide
  /** True when one or more 34xx lines start or terminate at this station. */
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
  fromName: string
  toName: string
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
  { index: 1,  name: 'Beylikdüzü Sondurak (TÜYAP)', shortName: 'Beylikdüzü (TÜYAP)', side: 'EU', isTerminalHub: true,  platformCodes: ['900441', '900442'] },
  { index: 2,  name: 'Beykent',                     shortName: 'Beykent',            side: 'EU', isTerminalHub: false, platformCodes: ['900431', '900432'] },
  { index: 3,  name: 'Cumhuriyet Mahallesi',        shortName: 'Cumhuriyet Mah.',    side: 'EU', isTerminalHub: false, platformCodes: ['900421', '900422'] },
  { index: 4,  name: 'Beylikdüzü Belediye',         shortName: 'Beylikdüzü Bel.',    side: 'EU', isTerminalHub: false, platformCodes: ['900411', '900412'] },
  { index: 5,  name: 'Beylikdüzü',                  shortName: 'Beylikdüzü',         side: 'EU', isTerminalHub: false, platformCodes: ['900401', '900402'] },
  { index: 6,  name: 'Güzelyurt',                   shortName: 'Güzelyurt',          side: 'EU', isTerminalHub: false, platformCodes: ['900391', '900392'] },
  { index: 7,  name: 'Haramidere',                  shortName: 'Haramidere',         side: 'EU', isTerminalHub: false, platformCodes: ['900381', '900382'] },
  { index: 8,  name: 'Haramidere Sanayi',           shortName: 'Haramidere Sanayi',  side: 'EU', isTerminalHub: false, platformCodes: ['900371', '900372'] },
  { index: 9,  name: 'Saadetdere Mahallesi',        shortName: 'Saadetdere Mah.',    side: 'EU', isTerminalHub: false, platformCodes: ['900361', '900362'] },
  { index: 10, name: 'Mustafa Kemal Paşa',          shortName: 'Mustafa Kemal Paşa', side: 'EU', isTerminalHub: false, platformCodes: ['900351', '900352'] },
  { index: 11, name: 'Cihangir – Üniversite Mah.',  shortName: 'Cihangir – Üniv.',   side: 'EU', isTerminalHub: false, platformCodes: ['900341', '900342'] },
  { index: 12, name: 'Avcılar Merkez – Üniv. Kampüsü', shortName: 'Avcılar Merkez',  side: 'EU', isTerminalHub: true,  platformCodes: ['900331', '900332'] },
  { index: 13, name: 'Şükrübey',                    shortName: 'Şükrübey',           side: 'EU', isTerminalHub: false, platformCodes: ['900321', '900322'] },
  { index: 14, name: 'İBB Sosyal Tesisleri',        shortName: 'İBB Sosyal Tes.',    side: 'EU', isTerminalHub: false, platformCodes: ['900311', '900312'] },
  { index: 15, name: 'Küçükçekmece',                shortName: 'Küçükçekmece',       side: 'EU', isTerminalHub: false, platformCodes: ['900301', '900302'], transfers: ['B1'] },
  { index: 16, name: 'Cennet Mahallesi',            shortName: 'Cennet Mah.',        side: 'EU', isTerminalHub: false, platformCodes: ['900291', '900292'] },
  { index: 17, name: 'Florya',                      shortName: 'Florya',             side: 'EU', isTerminalHub: false, platformCodes: ['900281', '900282'] },
  { index: 18, name: 'Beşyol',                      shortName: 'Beşyol',             side: 'EU', isTerminalHub: false, platformCodes: ['900271', '900272'] },
  { index: 19, name: 'Sefaköy',                     shortName: 'Sefaköy',            side: 'EU', isTerminalHub: false, platformCodes: ['900261', '900262'] },
  { index: 20, name: 'Yenibosna',                   shortName: 'Yenibosna',          side: 'EU', isTerminalHub: false, platformCodes: ['900251', '900252'], transfers: ['M1A', 'M9'] },
  { index: 21, name: 'Şirinevler',                  shortName: 'Şirinevler',         side: 'EU', isTerminalHub: false, platformCodes: ['900241', '900242'], transfers: ['M1A'] },
  { index: 22, name: 'Bahçelievler',                shortName: 'Bahçelievler',       side: 'EU', isTerminalHub: false, platformCodes: ['900231', '900232'], transfers: ['M1A'] },
  { index: 23, name: 'İncirli – Ömür',              shortName: 'İncirli – Ömür',     side: 'EU', isTerminalHub: false, platformCodes: ['900221', '900222'], transfers: ['M1A', 'M3'] },
  { index: 24, name: 'Zeytinburnu',                 shortName: 'Zeytinburnu',        side: 'EU', isTerminalHub: false, platformCodes: ['900211', '900212'], transfers: ['M1A', 'T1'] },
  { index: 25, name: 'Merter',                      shortName: 'Merter',             side: 'EU', isTerminalHub: false, platformCodes: ['900201', '900202'], transfers: ['M1A'] },
  { index: 26, name: 'Cevizlibağ',                  shortName: 'Cevizlibağ',         side: 'EU', isTerminalHub: true,  platformCodes: ['900191', '900192'], transfers: ['T1'] },
  { index: 27, name: 'Topkapı – Şht. Mustafa Cambaz', shortName: 'Topkapı',          side: 'EU', isTerminalHub: true,  platformCodes: ['900181', '900182'], transfers: ['T1', 'T4'] },
  { index: 28, name: 'Bayrampaşa – Maltepe',        shortName: 'Bayrampaşa–Maltepe', side: 'EU', isTerminalHub: false, platformCodes: ['900171', '900172'] },
  { index: 29, name: 'Edirnekapı',                  shortName: 'Edirnekapı',         side: 'EU', isTerminalHub: false, platformCodes: ['900161', '900162'], transfers: ['T4'] },
  { index: 30, name: 'Ayvansaray – Eyüpsultan',     shortName: 'Ayvansaray',         side: 'EU', isTerminalHub: false, platformCodes: ['900151', '900152'] },
  { index: 31, name: 'Halıcıoğlu',                  shortName: 'Halıcıoğlu',         side: 'EU', isTerminalHub: false, platformCodes: ['900141', '900142'] },
  { index: 32, name: 'Okmeydanı',                   shortName: 'Okmeydanı',          side: 'EU', isTerminalHub: false, platformCodes: ['900131', '900132'] },
  { index: 33, name: 'Darülaceze – PERPA',          shortName: 'Darülaceze–PERPA',   side: 'EU', isTerminalHub: false, platformCodes: ['900121', '900122'] },
  { index: 34, name: 'Okmeydanı Hastane',           shortName: 'Okmeydanı Hast.',    side: 'EU', isTerminalHub: false, platformCodes: ['900111', '900112'] },
  { index: 35, name: 'Çağlayan',                    shortName: 'Çağlayan',           side: 'EU', isTerminalHub: false, platformCodes: ['900101', '900102'] },
  { index: 36, name: 'Mecidiyeköy',                 shortName: 'Mecidiyeköy',        side: 'EU', isTerminalHub: false, platformCodes: ['900091', '900092'], transfers: ['M2', 'M7'] },
  { index: 37, name: 'Zincirlikuyu',                shortName: 'Zincirlikuyu',       side: 'EU', isTerminalHub: true,  platformCodes: ['900081', '900082'], transfers: ['M2', 'M11'] },
  { index: 38, name: '15 Temmuz Şehitler Köprüsü',  shortName: '15 Temmuz Köprüsü',  side: 'AS', isTerminalHub: false, platformCodes: ['900071', '900072'] },
  { index: 39, name: 'Burhaniye',                   shortName: 'Burhaniye',          side: 'AS', isTerminalHub: false, platformCodes: ['900061', '900062'] },
  { index: 40, name: 'Altunizade',                  shortName: 'Altunizade',         side: 'AS', isTerminalHub: false, platformCodes: ['900051', '900052'], transfers: ['M5'] },
  { index: 41, name: 'Acıbadem',                    shortName: 'Acıbadem',           side: 'AS', isTerminalHub: false, platformCodes: ['900041', '900042'] },
  { index: 42, name: 'Uzunçayır',                   shortName: 'Uzunçayır',          side: 'AS', isTerminalHub: true,  platformCodes: ['900031', '900032'], transfers: ['M4'] },
  { index: 43, name: 'Fikirtepe',                   shortName: 'Fikirtepe',          side: 'AS', isTerminalHub: false, platformCodes: ['900021', '900022'] },
  { index: 44, name: 'Söğütlüçeşme',                shortName: 'Söğütlüçeşme',       side: 'AS', isTerminalHub: true,  platformCodes: ['900011', '900012'], transfers: ['B1', 'YHT'] },
]

// Static canonical order: widest / highest-frequency backbone (34G) on the left -> rarest (34T, 34U) on the right
export const METROBUS_LINES: readonly MetrobusLineSpec[] = [
  { code: '34G',  fromIndex: 1,  toIndex: 44, fromName: 'Beylikdüzü',   toName: 'Söğütlüçeşme', color: '#a855f7', isNightCapable: true },
  { code: '34BZ', fromIndex: 1,  toIndex: 37, fromName: 'Beylikdüzü',   toName: 'Zincirlikuyu', color: '#00AFF0' },
  { code: '34AS', fromIndex: 12, toIndex: 44, fromName: 'Avcılar',      toName: 'Söğütlüçeşme', color: '#fbbf24' },
  { code: '34C',  fromIndex: 1,  toIndex: 26, fromName: 'Beylikdüzü',   toName: 'Cevizlibağ',   color: '#10b981' },
  { code: '34Z',  fromIndex: 37, toIndex: 44, fromName: 'Zincirlikuyu', toName: 'Söğütlüçeşme', color: '#ec4899' },
  { code: '34B',  fromIndex: 1,  toIndex: 12, fromName: 'Beylikdüzü',   toName: 'Avcılar',      color: '#3b82f6' },
  { code: '34',   fromIndex: 12, toIndex: 37, fromName: 'Avcılar',      toName: 'Zincirlikuyu', color: '#f97316' },
  { code: '34A',  fromIndex: 26, toIndex: 44, fromName: 'Cevizlibağ',   toName: 'Söğütlüçeşme', color: '#ef4444' },
  { code: '34T',  fromIndex: 12, toIndex: 27, fromName: 'Avcılar',      toName: 'Topkapı',      color: '#14b8a6' },
  { code: '34U',  fromIndex: 37, toIndex: 42, fromName: 'Zincirlikuyu', toName: 'Uzunçayır',    color: '#84cc16' },
]
