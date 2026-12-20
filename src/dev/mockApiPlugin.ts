import type { Plugin } from 'vite'
import type { IncomingMessage, ServerResponse } from 'node:http'

function formatTime(totalMin: number): string {
  const m = ((totalMin % 1440) + 1440) % 1440
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

function generateIntervalTimes(startMin: number, endMin: number, stepMin: number): string[] {
  const out: string[] = []
  for (let t = startMin; t <= endMin; t += stepMin) {
    out.push(formatTime(t))
  }
  return out
}

function buildUkMockSchedule() {
  const rows: Array<Record<string, string>> = []
  const pushTimes = (day: string, variant: string, dir: string, times: string[]) => {
    for (const departure_time of times) {
      rows.push({
        route_code: 'UK',
        route_name: 'UK',
        route_variant: variant,
        direction: dir,
        day_type: day,
        service_type: 'Normal',
        departure_time,
      })
    }
  }

  for (const day of ['H', 'C', 'P']) {
    const scale = day === 'H' ? 0 : day === 'C' ? 1 : 2
    // Clear regime shifts for testing frequency grouping:
    // 05:30-07:00 (8 min), 07:00-10:00 (3 min), 10:00-16:00 (5 min), 16:00-19:30 (3 min), 19:30-22:30 (6 min), 22:30-00:00 (10 min)
    const ringTimes = Array.from(
      new Set([
        ...generateIntervalTimes(5 * 60 + 30, 7 * 60, 8 + scale),
        ...generateIntervalTimes(7 * 60, 10 * 60, 3 + scale),
        ...generateIntervalTimes(10 * 60, 16 * 60, 5 + scale),
        ...generateIntervalTimes(16 * 60, 19 * 60 + 30, 3 + scale),
        ...generateIntervalTimes(19 * 60 + 30, 22 * 60 + 30, 6 + scale),
        ...generateIntervalTimes(22 * 60 + 30, 24 * 60, 10 + scale),
      ]),
    )
    pushTimes(day, 'UK_G_D0', 'G', ringTimes)
    pushTimes(day, 'UK_D_D7105', 'D', ['05:10', '05:20', '05:30', '07:15', '08:05', '16:40'])
    pushTimes(day, 'UK_G_D7104', 'G', ['08:10', '08:40', '17:20', '18:10', '23:55', '00:15'])
  }
  return rows
}

const MOCK_STOPS: Record<
  string,
  { dcode: string; name: string; latitude: number; longitude: number; direction: string; district: string }
> = {
  '401031': { dcode: '401031', name: 'KADIKÖY RIHTIM1 PERON', latitude: 40.9915, longitude: 29.0239, direction: 'KADIKÖY', district: 'Kadıköy' },
  '292212': { dcode: '292212', name: 'UZUNÇAYIR METROBÜS', latitude: 40.9986, longitude: 29.0558, direction: 'KADIKÖY', district: 'Kadıköy' },
  '114071': { dcode: '114071', name: 'HACIOSMAN METRO', latitude: 41.1404, longitude: 29.0422, direction: 'HACI OSMAN', district: 'Sarıyer' },
  '223001': { dcode: '223001', name: 'HAREM İSKELE', latitude: 41.0112, longitude: 29.0124, direction: 'HAREM', district: 'Üsküdar' },
  '222911': { dcode: '222911', name: 'ÜSKÜDAR MARMARAY', latitude: 41.0265, longitude: 29.0156, direction: 'KADIKÖY', district: 'Üsküdar' },
  '900031': { dcode: '900031', name: 'UZUNÇAYIR', latitude: 40.9988, longitude: 29.0561, direction: 'AVCILAR', district: 'Kadıköy' },
  '900032': { dcode: '900032', name: 'UZUNÇAYIR', latitude: 40.9989, longitude: 29.0562, direction: 'SÖĞÜTLÜÇEŞME', district: 'Kadıköy' },
  '900011': { dcode: '900011', name: 'SÖĞÜTLÜÇEŞME', latitude: 40.9905, longitude: 29.0376, direction: 'AVCILAR', district: 'Kadıköy' },
  '900012': { dcode: '900012', name: 'SÖĞÜTLÜÇEŞME', latitude: 40.9906, longitude: 29.0377, direction: 'SON DURAK', district: 'Kadıköy' },
}

const UK_LOOP_STOPS = [
  ['414031', 'KADIKÖY', 40.9915, 29.0239],
  ['225541', 'HAMZA YERLİKAYA', 40.9951, 29.0273],
  ['207071', 'AYRILIK ÇEŞMESİ', 41.0002, 29.0298],
  ['225563', 'KOŞUYOLU KÖPRÜSÜ', 41.0031, 29.0355],
  ['225581', 'ACIBADEM LİSESİ', 41.0044, 29.0402],
  ['225591', 'ACIBADEM KÖPRÜSÜ', 41.0039, 29.0448],
  ['225601', 'ACIBADEM METRO', 41.0021, 29.0491],
  ['292212', 'UZUNÇAYIR METROBÜS', 40.9986, 29.0558],
  ['266891', 'UZUNÇAYIR METROBÜS', 40.9983, 29.0554],
  ['225602', 'ACIBADEM METRO', 41.0018, 29.0487],
  ['227851', 'İSFALT', 41.0041, 29.0421],
  ['207031', 'SBÜ ECZACILIK', 41.0025, 29.0342],
  ['225572', 'HAYDARPAŞA NUMUNE', 41.0014, 29.0235],
  ['213701', 'HAYDARPAŞA MTAL', 40.9978, 29.0226],
  ['414031', 'KADIKÖY', 40.9915, 29.0239],
] as const

function mockArrivalsForStop(dcode: string) {
  const nowIso = new Date().toISOString()
  if (dcode === '292212') {
    return [
      { route_code: 'UK', destination: 'UZUNÇAYIR - KADIKÖY', eta_minutes: 2, eta_raw: '2 dk', plate: '34 HO 1412', kapino: 'A-1412', lat: 41.001, lon: 29.051, speed_kmh: 24, last_seen_ts: nowIso, amenities: { ac: true, accessible: true, usb: true, wifi: false } },
      { route_code: 'UK', destination: 'KADIKÖY', eta_minutes: 6, eta_raw: '6 dk', plate: '34 HO 2944', kapino: 'C-0944', lat: 41.002, lon: 29.048, speed_kmh: 19, last_seen_ts: nowIso, amenities: { ac: true, accessible: true, usb: false, wifi: false } },
      { route_code: '14M', destination: 'KADIKÖY', eta_minutes: 9, eta_raw: '9 dk', plate: '34 HO 3560', kapino: 'C-1515', lat: 41.004, lon: 29.046, speed_kmh: 27, last_seen_ts: nowIso, amenities: { ac: true, accessible: true, usb: true, wifi: true } },
    ]
  }
  if (dcode.startsWith('900')) {
    return [
      { route_code: '34AS', destination: 'AVCILAR - SÖĞÜTLÜÇEŞME', eta_minutes: 1, eta_raw: '1 dk', plate: '34 TN 3401', kapino: 'M-3401', lat: 40.999, lon: 29.052, speed_kmh: 48, last_seen_ts: nowIso, amenities: { ac: true, accessible: true, usb: true, wifi: true } },
      { route_code: '34A', destination: 'CEVİZLİBAĞ - SÖĞÜTLÜÇEŞME', eta_minutes: 3, eta_raw: '3 dk', plate: '34 TN 3418', kapino: 'M-3418', lat: 41.004, lon: 29.044, speed_kmh: 51, last_seen_ts: nowIso, amenities: { ac: true, accessible: true, usb: true, wifi: true } },
      { route_code: '34Z', destination: 'ZİNCİRLİKUYU - SÖĞÜTLÜÇEŞME', eta_minutes: 5, eta_raw: '5 dk', plate: '34 TN 3442', kapino: 'M-3442', lat: 41.011, lon: 29.035, speed_kmh: 44, last_seen_ts: nowIso, amenities: { ac: true, accessible: true, usb: false, wifi: true } },
    ]
  }
  return [
    { route_code: '14M', destination: 'KAVACIK YENİ CAMİ - KADIKÖY', eta_minutes: 3, eta_raw: '3 dk', plate: '34 HO 1919', kapino: 'A-1608', lat: 40.995, lon: 29.028, speed_kmh: 22, last_seen_ts: nowIso, amenities: { ac: true, accessible: true, usb: true, wifi: false } },
    { route_code: '19F', destination: 'KADIKÖY - YEDİTEPE ÜNİVERSİTESİ', eta_minutes: 7, eta_raw: '7 dk', plate: '34 HO 2150', kapino: 'C-1516', lat: 40.998, lon: 29.031, speed_kmh: 28, last_seen_ts: nowIso, amenities: { ac: true, accessible: true, usb: false, wifi: false } },
    { route_code: '16D', destination: 'KADIKÖY - KAYNARCA', eta_minutes: 12, eta_raw: '12 dk', plate: '34 HO 0360', kapino: 'D-036', lat: 41.002, lon: 29.036, speed_kmh: 30, last_seen_ts: nowIso, amenities: { ac: true, accessible: true, usb: true, wifi: true } },
  ]
}

function buildMockMetrobusSummary(dayType: 'H' | 'C' | 'P') {
  const now = new Date()
  const nowMin = now.getHours() * 60 + now.getMinutes()
  const serverTime = formatTime(nowMin)
  const isActive = (s: number, e: number) => (e > s ? nowMin >= s && nowMin <= e : nowMin >= s || nowMin <= e)
  const scale = dayType === 'H' ? 0 : dayType === 'C' ? 1 : 2

  const makeLine = (code: string, isNight: boolean) => {
    const bands = isNight
      ? [
          { kind: 'interval', start_time: '00:00', end_time: '05:30', min_interval_min: 10 + scale, max_interval_min: 12 + scale, median_interval_min: 10 + scale, trip_count: 30, times: generateIntervalTimes(0, 5 * 60 + 30, 10 + scale) },
          { kind: 'interval', start_time: '05:30', end_time: '10:00', min_interval_min: 3 + scale, max_interval_min: 4 + scale, median_interval_min: 3 + scale, trip_count: 78, times: generateIntervalTimes(5 * 60 + 30, 10 * 60, 3 + scale) },
          { kind: 'interval', start_time: '10:00', end_time: '16:00', min_interval_min: 5 + scale, max_interval_min: 6 + scale, median_interval_min: 5 + scale, trip_count: 68, times: generateIntervalTimes(10 * 60, 16 * 60, 5 + scale) },
          { kind: 'interval', start_time: '16:00', end_time: '20:00', min_interval_min: 3 + scale, max_interval_min: 4 + scale, median_interval_min: 3 + scale, trip_count: 72, times: generateIntervalTimes(16 * 60, 20 * 60, 3 + scale) },
          { kind: 'interval', start_time: '20:00', end_time: '23:55', min_interval_min: 6 + scale, max_interval_min: 8 + scale, median_interval_min: 7 + scale, trip_count: 35, times: generateIntervalTimes(20 * 60, 23 * 60 + 55, 7 + scale) },
        ]
      : [
          { kind: 'interval', start_time: '05:45', end_time: '07:00', min_interval_min: 4 + scale, max_interval_min: 5 + scale, median_interval_min: 5 + scale, trip_count: 16, times: generateIntervalTimes(5 * 60 + 45, 7 * 60, 5 + scale) },
          { kind: 'interval', start_time: '07:00', end_time: '10:00', min_interval_min: 2 + scale, max_interval_min: 3 + scale, median_interval_min: 2 + scale, trip_count: 75, times: generateIntervalTimes(7 * 60, 10 * 60, 2 + scale) },
          { kind: 'interval', start_time: '10:00', end_time: '16:00', min_interval_min: 5 + scale, max_interval_min: 5 + scale, median_interval_min: 5 + scale, trip_count: 72, times: generateIntervalTimes(10 * 60, 16 * 60, 5 + scale) },
          { kind: 'interval', start_time: '16:00', end_time: '19:30', min_interval_min: 2 + scale, max_interval_min: 3 + scale, median_interval_min: 3 + scale, trip_count: 70, times: generateIntervalTimes(16 * 60, 19 * 60 + 30, 3 + scale) },
          { kind: 'interval', start_time: '19:30', end_time: '23:45', min_interval_min: 5 + scale, max_interval_min: 6 + scale, median_interval_min: 6 + scale, trip_count: 42, times: generateIntervalTimes(19 * 60 + 30, 23 * 60 + 45, 6 + scale) },
        ]
    return {
      route_code: code,
      first_departure: isNight ? '00:00' : '05:45',
      last_departure: isNight ? '23:55' : '23:45',
      total_departures: bands.reduce((sum, b) => sum + b.trip_count, 0),
      active_now: isNight || isActive(5 * 60 + 45, 23 * 60 + 45),
      next_departure: formatTime(nowMin + 2),
      is_night_service: isNight,
      bands,
    }
  }

  return {
    day_type: dayType,
    generated_at: now.toISOString(),
    server_time: serverTime,
    regimes: [
      {
        id: 'night',
        label: 'Gece İşletmesi',
        start_time: '00:00',
        end_time: '05:30',
        active_lines: ['34G'],
        min_interval_min: 10 + scale,
        max_interval_min: 12 + scale,
        is_night: true,
        is_active_now: isActive(0, 5 * 60 + 30),
      },
      {
        id: 'morning-peak',
        label: 'Sabah Yoğun Saat',
        start_time: '06:00',
        end_time: '10:00',
        active_lines: ['34G', '34BZ', '34AS', '34C', '34', '34A', '34T', '34B', '34Z', '34U'],
        min_interval_min: 1 + scale,
        max_interval_min: 2 + scale,
        is_night: false,
        is_active_now: isActive(6 * 60, 10 * 60),
      },
      {
        id: 'daytime',
        label: 'Gündüz Normal',
        start_time: '10:00',
        end_time: '16:00',
        active_lines: ['34G', '34BZ', '34AS', '34C', '34', '34A', '34Z'],
        min_interval_min: 3 + scale,
        max_interval_min: 5 + scale,
        is_night: false,
        is_active_now: isActive(10 * 60, 16 * 60),
      },
      {
        id: 'evening-peak',
        label: 'Akşam Yoğun Saat',
        start_time: '16:00',
        end_time: '20:00',
        active_lines: ['34G', '34BZ', '34AS', '34C', '34', '34A', '34T', '34B', '34Z', '34U'],
        min_interval_min: 1 + scale,
        max_interval_min: 3 + scale,
        is_night: false,
        is_active_now: isActive(16 * 60, 20 * 60),
      },
      {
        id: 'late-evening',
        label: 'Akşam / Geç Saat',
        start_time: '20:00',
        end_time: '00:00',
        active_lines: ['34G', '34BZ', '34AS', '34C', '34A', '34Z'],
        min_interval_min: 4 + scale,
        max_interval_min: 7 + scale,
        is_night: false,
        is_active_now: isActive(20 * 60, 23 * 60 + 59),
      },
    ],
    lines: ['34G', '34BZ', '34AS', '34C', '34', '34A', '34T', '34B', '34Z', '34U'].map((c) =>
      makeLine(c, c === '34G'),
    ),
    announcements: [],
  }
}

function sendJson(res: ServerResponse, data: unknown, status = 200) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('X-IETT-Updated-At', new Date().toISOString())
  res.end(JSON.stringify(data))
}

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>)
      } catch {
        resolve({})
      }
    })
  })
}

/**
 * Dev-only mock backend middleware (`VITE_MOCK_API=1`).
 * Never included in production builds (`apply: 'serve'`).
 */
export function mockApiDevPlugin(): Plugin {
  const ukSchedule = buildUkMockSchedule()

  return {
    name: 'iett-pwa-mock-api-dev',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const rawUrl = req.url ?? ''
        if (!rawUrl.startsWith('/v1/')) return next()

        const parsed = new URL(rawUrl, 'http://localhost')
        const pathname = parsed.pathname

        if (pathname === '/v1/time') {
          const now = new Date()
          return sendJson(res, {
            status: 'ok',
            iso: now.toISOString(),
            time: now.toTimeString().slice(0, 8),
            timestamp: Math.floor(now.getTime() / 1000),
            timestamp_ms: now.getTime(),
            timezone: 'Europe/Istanbul',
            source: 'mock',
          })
        }

        if (pathname === '/v1/home/bundle' && req.method === 'POST') {
          const body = await readJsonBody(req)
          const stopCodes = Array.isArray(body.stop_codes) ? (body.stop_codes as string[]) : []
          const routeCodes = Array.isArray(body.route_codes) ? (body.route_codes as string[]) : []
          const stopsMap: Record<string, unknown> = {}
          const nearby = [
            { stop_code: '401031', stop_name: 'KADIKÖY RIHTIM1 PERON', latitude: 40.9915, longitude: 29.0239, district: 'Kadıköy', direction: 'KADIKÖY', distance_m: 180 },
            { stop_code: '292212', stop_name: 'UZUNÇAYIR METROBÜS', latitude: 40.9986, longitude: 29.0558, district: 'Kadıköy', direction: 'KADIKÖY', distance_m: 340 },
            { stop_code: '900031', stop_name: 'UZUNÇAYIR', latitude: 40.9988, longitude: 29.0561, district: 'Kadıköy', direction: 'AVCILAR', distance_m: 365 },
          ]

          const allCodes = new Set<string>([...stopCodes, ...nearby.map((n) => n.stop_code)])
          for (const code of allCodes) {
            const detail = MOCK_STOPS[code] ?? {
              dcode: code,
              name: `DURAK ${code}`,
              latitude: 41.005,
              longitude: 29.02,
              direction: 'KADIKÖY',
              district: 'Kadıköy',
            }
            stopsMap[code] = {
              detail,
              arrivals: mockArrivalsForStop(code),
              arrivals_updated_at: new Date().toISOString(),
            }
          }

          const routesMap: Record<string, unknown> = {}
          for (const rc of routeCodes) {
            routesMap[rc.toUpperCase()] = {
              metadata: [{ hat_kodu: rc.toUpperCase(), direction_name: 'KADIKÖY', full_name: `${rc.toUpperCase()} Mock Hat`, variant_code: `${rc.toUpperCase()}_G_D0`, direction: 0, depar_no: 0 }],
              schedule: ukSchedule.slice(0, 30),
            }
          }

          const now = new Date()
          return sendJson(res, {
            server_time: {
              status: 'ok',
              iso: now.toISOString(),
              time: now.toTimeString().slice(0, 8),
              timestamp: Math.floor(now.getTime() / 1000),
              timestamp_ms: now.getTime(),
              timezone: 'Europe/Istanbul',
              source: 'mock',
            },
            stops: stopsMap,
            nearby,
            routes: routesMap,
            global_notices: [],
            official_announcements: { page: 0, total_items: 0, items: [] },
          })
        }

        if (pathname === '/v1/metrobus/summary') {
          const dt = (parsed.searchParams.get('day_type') ?? 'H').toUpperCase()
          const validDay = dt === 'C' || dt === 'P' ? dt : 'H'
          return sendJson(res, buildMockMetrobusSummary(validDay))
        }

        if (pathname === '/v1/announcements/global') return sendJson(res, [])
        if (pathname === '/v1/announcements/official') return sendJson(res, { page: 0, total_items: 0, items: [] })

        if (pathname === '/v1/stops/nearby') {
          return sendJson(res, [
            { stop_code: '401031', stop_name: 'KADIKÖY RIHTIM1 PERON', latitude: 40.9915, longitude: 29.0239, district: 'Kadıköy', direction: 'KADIKÖY', distance_m: 180 },
            { stop_code: '292212', stop_name: 'UZUNÇAYIR METROBÜS', latitude: 40.9986, longitude: 29.0558, district: 'Kadıköy', direction: 'KADIKÖY', distance_m: 340 },
            { stop_code: '900031', stop_name: 'UZUNÇAYIR', latitude: 40.9988, longitude: 29.0561, district: 'Kadıköy', direction: 'AVCILAR', distance_m: 365 },
          ])
        }

        if (pathname === '/v1/stops/search') {
          const q = (parsed.searchParams.get('q') ?? '').toLowerCase()
          const hits = Object.values(MOCK_STOPS)
            .filter((s) => s.name.toLowerCase().includes(q) || s.dcode.includes(q))
            .map((s) => ({ dcode: s.dcode, name: s.name, path: null, direction: s.direction, district: s.district }))
          return sendJson(res, hits)
        }

        if (pathname === '/v1/routes/search') {
          const q = (parsed.searchParams.get('q') ?? '').toLowerCase()
          const allRoutes = [
            { hat_kodu: 'UK', name: 'UZUNÇAYIR - KADIKÖY (RİNG)' },
            { hat_kodu: '34AS', name: 'AVCILAR - SÖĞÜTLÜÇEŞME' },
            { hat_kodu: '34BZ', name: 'BEYLİKDÜZÜ - ZİNCİRLİKUYU' },
            { hat_kodu: '34G', name: 'BEYLİKDÜZÜ - SÖĞÜTLÜÇEŞME' },
            { hat_kodu: '34', name: 'AVCILAR - ZİNCİRLİKUYU' },
            { hat_kodu: '34A', name: 'CEVİZLİBAĞ - SÖĞÜTLÜÇEŞME' },
            { hat_kodu: '14M', name: 'KAVACIK YENİ CAMİ - KADIKÖY' },
            { hat_kodu: '500T', name: 'TUZLA ŞİFA MAHALLESİ - CEVİZLİBAĞ' },
          ]
          return sendJson(
            res,
            allRoutes.filter((r) => r.hat_kodu.toLowerCase().includes(q) || r.name.toLowerCase().includes(q)),
          )
        }

        const stopMatch = /^\/v1\/stops\/([^/]+)(?:\/([^/]+))?$/.exec(pathname)
        if (stopMatch) {
          const dcode = decodeURIComponent(stopMatch[1])
          const sub = stopMatch[2]
          const base = MOCK_STOPS[dcode] ?? { dcode, name: `DURAK ${dcode}`, latitude: 41.005, longitude: 29.02, direction: 'KADIKÖY', district: 'Kadıköy' }
          if (!sub) return sendJson(res, base)
          if (sub === 'arrivals') return sendJson(res, mockArrivalsForStop(dcode))
          if (sub === 'routes') return sendJson(res, dcode === '292212' ? ['UK', '14M'] : dcode.startsWith('900') ? ['34AS', '34A', '34Z', '34G'] : ['14M', '19F', '16D'])
          if (sub === 'announcements') return sendJson(res, [])
          if (sub === 'info') return sendJson(res, { dcode, ilce: base.district, fiziki_durum: 'Kapalı', akilli_durak: true })
        }

        const routeMatch = /^\/v1\/routes\/([^/]+)(?:\/([^/]+))?$/.exec(pathname)
        if (routeMatch) {
          const code = decodeURIComponent(routeMatch[1]).toUpperCase()
          const sub = routeMatch[2]
          if (!sub) {
            if (code === 'UK') {
              return sendJson(res, [
                { hat_kodu: 'UK', direction_name: 'KADIKÖY > UZUNÇAYIR > KADIKÖY', full_name: 'UZUNÇAYIR - KADIKÖY', variant_code: 'UK_G_D0', direction: 0, depar_no: 0 },
                { hat_kodu: 'UK', direction_name: 'UZUNÇAYIR → KADIKÖY', full_name: 'UZUNÇAYIR - KADIKÖY', variant_code: 'UK_D_D7105', direction: 1, depar_no: 1 },
              ])
            }
            return sendJson(res, [{ hat_kodu: code, direction_name: 'KADIKÖY', full_name: `${code} ÖRNEK HAT`, variant_code: `${code}_G_D0`, direction: 0, depar_no: 0 }])
          }
          if (sub === 'schedule') return sendJson(res, ukSchedule)
          if (sub === 'stops') {
            if (code === 'UK') {
              return sendJson(
                res,
                UK_LOOP_STOPS.map(([stop_code, stop_name, latitude, longitude], idx) => ({
                  route_code: 'UK_G_D0',
                  direction: 'G',
                  sequence: idx + 1,
                  stop_code,
                  stop_name,
                  latitude,
                  longitude,
                  district: 'Kadıköy',
                })),
              )
            }
            return sendJson(res, [])
          }
          if (sub === 'buses') {
            const nowIso = new Date().toISOString()
            return sendJson(res, [
              { kapino: 'A-1412', plate: '34 HO 1412', latitude: 40.999, longitude: 29.048, speed: 26, operator: 'İETT', last_seen: nowIso, route_code: `${code}_G_D0`, route_name: code, direction: 'KADIKÖY', direction_letter: 'G', nearest_stop: 'ACIBADEM METRO', stop_sequence: 7 },
              { kapino: 'C-0944', plate: '34 HO 2944', latitude: 40.996, longitude: 29.029, speed: 21, operator: 'İETT', last_seen: nowIso, route_code: `${code}_D_D7105`, route_name: code, direction: 'UZUNÇAYIR', direction_letter: 'D', nearest_stop: 'AYRILIK ÇEŞMESİ', stop_sequence: 3 },
            ])
          }
          if (sub === 'announcements') return sendJson(res, [])
          if (sub === 'info') return sendJson(res, { hat_kodu: code, trip_duration_min: 35, hat_tipi: 'Ring', tarife: 'Tam' })
        }

        if (pathname === '/v1/fleet') return sendJson(res, [])
        if (pathname === '/v1/fleet/meta') return sendJson(res, { bus_count: 6957, updated_at: new Date().toISOString() })

        return next()
      })
    },
  }
}
