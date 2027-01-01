# Changelog

All notable changes to iett-pwa will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.5.3.1] - 2027-01-01

### Added
- Dedicated `About This App` (`/settings/about`) section in Settings outlining the project's design principles, open-source ecosystem, and data status guide across Turkish, English, and Kurdish locales.

### Changed
- Raised the Nginx Home bundle rate limit from `3r/s` (`burst=12`) to `5r/s` (`burst=16`) and refreshed bilingual documentation.

### Fixed
- Improved Settings section heading contrast in Light theme to meet WCAG AA (`5.93:1`) and disabled implicit `:latest` container tag generation on hyphenated prerelease tags.

### Security
- Updated build-time dependency overrides (`minimatch >= 11.0.25` and `glob >= 15.0.14`) and patched minor dependencies to clear open security advisories.

## [0.5.3] - 2026-12-26

### Added
- Branch (`DEPAR`) indicators on stop arrivals linking directly to that branch's stop list while suppressing administrative variants identical to the main route.
- Minimizable vehicle detail card on the Fleet Map and automatic return to the open vehicle sheet after closing the full vehicle overlay.
- Vehicle selector sheet when tapping overlapping bus markers on the Stop map.
- Cozy stop arrival list layout option alongside the existing Standard and Compact views.
- Remotely updatable declarative route rules engine for unifying split ring routes, hiding ghost variants or directions, and customizing route legs without an app rebuild.
- Route cache details and rate-limited Force Refresh in the Route page About panel, active vehicle counts in route variant menus, and a Fleet Map upstream outage banner with optional stale-marker toggle.
- Opt-in Developer Diagnostics Mode under Settings → Advanced for inspecting session startup traces and feed source metadata.

### Changed
- Aligned Stop and Fleet Map vehicle popup cards and adjusted inter-stop stale thresholds for long segments.
- Route headers and arrival destinations now show directional arrows (`>`) when travel direction is known and wrap long terminal names across multiple lines instead of truncating early.
- Replaced legacy blue/amber route-map direction dots with directional vehicle markers, clarified active vs. off-duty vehicle status badges, and tightened wide-screen Metrobüs corridor track spacing.
- Delayed the manual force-refresh button on the vehicle detail overlay by 60 seconds across visits to avoid redundant upstream scraping, and restricted Service Worker API caching strictly to HTTP 200 responses.
- Restructured the in-app Changelog (`/changelog`) around Keep a Changelog 1.1.0 categories (`0.5.x+`) with full Markdown rendering, a top rollback warning banner when running an older build than the latest listed entry, and a direct link to full historical notes on GitHub.

### Fixed
- Fixed license plate lookup resolution in the main Search screen.
- Removed the forced top status-bar blur shield on iPadOS standalone PWAs that overlapped page headers while keeping the iPhone standalone safe-area workaround intact.
- Prevented unintended horizontal page-slide remount animations when query parameters change on the same screen.
- Stopped repeated captcha retry prompts when querying a nonexistent vehicle door number.
- Prevented both direction tabs on a route timetable from collapsing onto the same truncated stop name.
- Distinguished upstream announcement service outages from genuine `"No active announcements"` empty states.
- Fixed raw Turkish duration labels leaking into English arrival chips and preserved the Home ready timer when late nearby GPS stops arrive.

## [0.5.2.3] - 2026-12-21

### Changed & Improved
- **Non-Blocking Runtime Config (`index.html`, `docker-entrypoint.d/40-runtime-config.sh`, `src/hooks/useMapTiles.ts`):** Switched `/runtime-config.js` to `async` with an `iett:runtime-config` reactive event so Home startup no longer blocks on a synchronous `no-store` script round-trip (`-101 ms` on WAN).
- **Critical Startup Bundle Reduction (`vite.config.ts`, `src/utils/mapConstants.ts`, `src/components/AppBar.tsx`, `src/App.tsx`, `src/i18n.ts`):**
  - Fixed Vite 8 / Rolldown chunk splitting (`codeSplitting` with `includeDependenciesRecursively: false`) and moved `leaflet.css` to `mapConstants.ts`, separating `vendor-map` (`307 KB`) and `vendor-motion` (`122 KB`) out of the Home critical path (`889 KB` → `527.5 KB`, **−40.7%**).
  - Replaced `framer-motion` in `AppBar.tsx` with native CSS active press transitions, lazy-loaded `SearchPage` and `PrivacyPolicyPage`, and switched `en`/`ku` locale loading to dynamic imports while keeping `tr` bundled.
- **Inline Early-Fetch & Staged Post-Ready Prefetch (`index.html`, `src/utils/earlyHomeBundle.ts`, `src/hooks/useHomeBundle.ts`, `src/api/client.ts`):**
  - Started `POST /v1/home/bundle/stream` inline in `<head>` in parallel with JS module parse/mount, adopting the in-flight response seamlessly inside `useHomeBundle` with `rAF` frame coalescing and full timeout/abort propagation.
  - Deferred background route-chunk prefetching until after `boot:ready` (`requestIdleCallback`) to prevent main-thread contention during initial Home paint.

## [0.5.2.2] - 2026-12-21

### Fixed & Changed
- **Satellite Default Map Layer (`src/hooks/useMapTiles.ts`):** Made Esri World Imagery satellite view the default map layer whenever no explicit user preference (`map-satellite=0`) is stored.
- **Fixed Blank Normal Map & Purged Poisoned Tile Cache (`index.html`, `vite.config.ts`, `src/hooks/useMapTiles.ts`, all map pages):**
  - Enforced `referrerPolicy="strict-origin-when-cross-origin"` and `crossOrigin="anonymous"` on all `<TileLayer>` instances (plus `<meta name="referrer">`) so CARTO's Referer-restricted API key always receives origin referrer even behind strict document headers.
  - Bumped Workbox tile cache `map-tiles-v2` → `map-tiles-v3` with `statuses: [200]` (removing `0`) so previously cached opaque `403` responses are purged immediately and HTTP error tiles can never poison the 30-day cache again.
  - Added automatic Esri base map fallback (`World_Dark_Gray_Base` / `World_Street_Map`) if CARTO tiles fail 3+ times without loading (e.g. `localhost` dev or DNS blockers).
- **Bilingual GitHub Screenshot Gallery (`docs/SCREENSHOTS.md`, `docs/screenshots/*.webp`, `README.md`):** Added 29 WebP-optimized screenshots across 7 categorized sections with Turkish & English captions.

## [0.5.2.1] - 2026-12-21

### Added
- **Cold-Start Header Status Indicator & Startup Trace Foundation (`src/utils/startupTrace.ts`, `src/components/StartupStatusBar.tsx`):** Added a zero-layout-shift single-line startup status indicator aligned to the top edge inside Home's title bar (below `safe-area-pt`), anchored to `performance.timeOrigin` / `performance.now()` with W3C Navigation Timing capture, User Timing marks (`iett:*`), and a read-only `window.__IETT_STARTUP_TRACE__` report handle for future Startup Trace diagnostics.
  - Displays live cold-boot stream progress (`başlatılıyor...` → `sunucuya bağlanıyor...` → `durak/hat bekleniyor (k/N)` → `iett-pwa hazır (t)` → 3s fade-out) as well as degraded/abnormal states (`çevrimdışı`, `iett yavaş`, `sunucu yoğun`, `hız sınırı`, `akış kesildi`, `kısmi hazır`, `klasik/eski sunucu modu`, `sunucuya erişilemedi`).
  - Runs strictly once on initial Home cold boot (suppressed on SPA back navigation, deep-link boots, and `?kiosk=1`/`?embed=1` embeds). GPS never blocks ready (`iett-pwa hazır (t) · gps gecikti`), and late nearby stops trigger one follow-up `yakın duraklar hazır` notice without altering or reprinting startup duration.

### Fixed & Changed
- **Rollback Version Banner Detection (`src/hooks/useVersionBanner.ts`, `src/components/UpdateBanner.tsx`):** Added 3/4-part and numeric prerelease semver comparison (`compareVersions`); version downgrades (`v0.5.2 → v0.5.1.1`) now display a neutral amber rollback notice instead of `"Uygulama güncellendi"`.
- **GHCR Dual Semver Tagging (`.github/workflows/docker.yml`):** Published `:vX.Y.Z(.W)` alongside `:X.Y.Z(.W)` and `:latest` for reliable 4-part patch image pulls.

## [0.5.2] - 2026-12-21

### Breaking & Compatibility
- **Backend Compatibility (`iett-middle >= v0.5.2` recommended, `< v0.5.1` unsupported):** `iett-middle` servers older than `v0.5.1` (`v0.5.0.x` and earlier) are unsupported (missing Home bundle and Metrobüs corridor summary endpoints). `v0.5.1` / `v0.5.1.1` servers remain temporarily usable via automatic `404/405/501` fallback to monolithic `POST /v1/home/bundle`, but `iett-middle >= v0.5.2` is required for progressive NDJSON streaming (`POST /v1/home/bundle/stream`), slim wire projections, and fast stop-detail caching. Upgrade `iett-middle` before `iett-pwa`.

### Changed & Improved
- **Fixed `v0.5.1` Home Loading Speed Regression (Progressive Viewport Streaming):** Replaced monolithic all-at-once Home waiting with viewport-bounded `IntersectionObserver` (`200px` margin) NDJSON streaming (`POST /v1/home/bundle/stream`). Stops and routes now paint row-by-row as soon as İETT responds instead of blocking the entire screen on the slowest cold stop, while newly scrolled rows load incrementally in lightweight delta batches.
- **Eliminated Late-GPS Skeleton Reset & Instant Stop Navigation:** Late GPS resolution now merges nearby stops via `exclude_stop_codes` without clearing already-rendered pinned/favorite rows, invalidating stale nearby results whenever the user moves. `Home → StopPage → Back` restores Home state from `QueryClient` with zero flash, and `StopPage` renders static `StopDetail` (name/map) immediately while keeping arrivals strictly live/fresh.
- **Home Favorites Cap (`20 → 10`) & Prominent Bottom CTA:** Lowered the maximum number of favorites rendered directly on Home from `20` to `10` to keep initial load fast and compact. When more than 10 favorites exist, a large, high-visibility **"Tüm Favorileri Aç / Open All Favorites"** card is shown at the bottom of the list in addition to the top header link.
- **30s Default Refresh & Istanbul Wall-Clock Countdowns:** Aligned default refresh interval from `20s` to `30s` (refreshing visible Home rows only, honoring custom user settings) and computed Home route ticker countdowns in `Europe/Istanbul` (`UTC+3`) wall-clock time.
- **Dedicated Unbuffered Nginx Bundle Budget (`nginx.conf`):** Added exact-match `location = /v1/home/bundle/stream` (`gzip off`, `proxy_buffering off`, `proxy_cache off`, `proxy_read_timeout 25s`) and `/v1/home/bundle` with dedicated CGNAT zones (`iett_bundle_conn 12`, `3r/s burst=12`) while tightening general `/v1/` `limit_conn` from `64` to `32`.

## [0.5.1.1] - 2026-12-21

### Fixed
- Aligned the Settings hub and sub-pages (`.settings-page`, `.settings-group`, `.settings-heading`) with the shared application theme tokens (`--color-bg`, `--color-surface-card`, `--color-border`, `--color-brand`) across Dark, AMOLED, and Light themes, removing the mismatched slate-blue dark override and theme-breaking hover classes.
- Fixed the Stop page vehicle detail sheet open/close background jump by clipping the fixed sheet overlay (`overflow-hidden`) and using `focus({ preventScroll: true })` so focusing the animating sheet no longer scrolls the background map and header off-screen.

## [0.5.1] - 2026-12-21

### Added
- Sarı Hat app icons, a two-step welcome screen with optional installation, GPS-free confirmation and replay under Settings → Advanced.
- A Metrobüs corridor page (`/metrobus`) with station transfers, directional arrivals on expansion, Istanbul-time scheduled frequencies, alerts and direct route links. UK combines the ring in one route view and identifies short trips in the full timetable.
- Categorized settings, compact home rows, stop name recovery, validated backup imports, a scoped factory reset that reports incomplete cleanup, and an in-app Privacy Policy page (`/privacy`).
- [Stop and route embeds](docs/EMBED_KIOSK.md) with display parameters, locked/isolated embed stop views, keyboard map controls and a small-screen stop menu that scrolls.

### Changed
- Home uses a bounded bundle (`POST /v1/home/bundle`) for pinned stops, nearby arrivals, visible favorites, routes, notices and server time. Older servers returning 404, 405 or 501 fall back to individual queries; temporary 429/503 upstream errors do not trigger duplicate per-row fan-out.
- Home displays up to 20 favorites with header and overflow "All Favorites" links to `/favorites`, which lists all favorites with a persistent header back button, independent scrolling, embed-safe links and D-pad back support.
- Wide desktop layouts use shorter transitions. Detail screens share a back control. A map entry button lets D-pad users opt into map navigation and return to page controls.

## [0.5.0.5] - 2026-12-20

### Fixed
- Service worker activation, iOS standalone header protection and satellite mode synchronization.
- Announcement reset and retry behavior, GPS timestamp copy, translation coverage, and vehicle lookup source labels. Updated vulnerable dependencies and hardened request handling.

## [0.5.0.4] - 2026-12-20

### Changed
- **Home/Favorites HTTP/2 Multiplexing Limit Calibration:** Raised general `/v1/` Nginx `limit_conn` from `24` to `64` and `iett_api_limit` from `20r/s burst=120` to `40r/s burst=240` to eliminate false-positive `429`s during multi-favorite Home refreshes while keeping `/v1/routes/*/buses` and `/v1/arac/` tight at `3r/s burst=15` and `limit_conn 24`.

## [0.5.0.3] - 2026-12-20

### Changed
- **CGNAT-Friendly Nginx Rate Limits & Log Hygiene:** Relaxed `iett_api_limit` to `20r/s burst=120`, `iett_live_route_limit` to `3r/s burst=15`, and `limit_conn` to `24` while lowering `limit_req_log_level` / `limit_conn_log_level` to `notice` and rejecting `X-API-Key` requests on the PWA ingress.
- **In-App Announcement & Agent Docs:** Updated `public/announcements.json` (2-day window highlighting restricted anonymous REST API + new public MCP endpoint), synced `README.md`, and added an External AI Agents & API Consumers section to `AGENTS.md`.

## [0.5.0] - 2026-12-06

### Breaking & Behavioral Changes
- **Fresh-Install Stop UI Defaults (`showTimebar`, `showRouteRibbon`):** On fresh installs (`DEFAULT_PREFS`), both the Stop page last-updated bar (`showTimebar`) and the Stop route filter ribbon (`showRouteRibbon`) default to `false` to maximize list/map space on small screens. Existing `v0.4.x` users upgrading without these keys preserve `true` via `coercePrefs`, and Kiosk mode continues to render both strips unconditionally.
- **`pageTransitions` System Default:** Route/page transition animations initialize from `!prefersReducedMotionFromBrowser()` instead of unconditionally `true`, and can be toggled manually in Settings.
- **Basemap Migration & Runtime `CARTO_API_KEY` Support:** Standard/dark basemaps migrated from Esri Light/Dark Gray Canvas to **CARTO Voyager** (`light`) and **CARTO Dark Matter** (`dark`/`AMOLED`), keeping **Esri World Imagery** for Satellite mode. Production Docker/Nginx deployments support runtime `CARTO_API_KEY` injection via `/runtime-config.js` (`docker-entrypoint.d/40-runtime-config.sh`); local dev uses `VITE_CARTO_API_KEY` (falling back to unkeyed public CARTO endpoints when unset).
- **Removed `/tile-demo` Route & Dead `autoLocate` Setting:** Removed the temporary `/tile-demo` (`TileDemoPage`) prototype route and removed the non-functional *"Otomatik Konum / Auto-Locate"* (`autoLocate`) Settings switch superseded by the *GPS ve Sahte Konum* card.
- **D-Pad Map Navigation Temporarily Disabled for `v0.5.0` (`#168`):** All `.leaflet-container` elements (map canvas, zoom buttons, attribution links, and inner vehicle/stop markers) are excluded from spatial D-pad focus and capture-phase `Arrow*` panning is blocked until the `v0.5.1` map/fake-GPS D-pad rework.

### Added
- **Tiny-Viewport, Keypad & Smartwatch Navigation (`BUG-07`, `#166`, `#168`):**
  - Added `useCompactViewport` detection and `hideBottomBar` preference (with Settings switch and `BackupDataV2` export/import support) to collapse the bottom `AppBar` on tiny viewports with a scroll-fading top Search bar on Home.
  - Expanded geometric `useDpadNavigation` (`Arrow*`, `Enter`, `Escape`, `GoBack`, `Backspace`) across all views with modal focus trapping, `[data-dpad-exiting="true"]` exclusion, and shared borderless `<CompactBackButton />`.
  - Added non-touch D-pad top-edge `ArrowUp` **"Yenile? / Refresh?"** confirmation prompt inside `<PullToRefresh />`, vertical arrow scrolling across long non-clickable prose containers, and vertical `ArrowUp`/`ArrowDown` escape out of closed `<select>` and `<input type="number">` controls in Settings.
- **Stop Page Split-Screen, Compact View, Header Menu & Strips (`BUG-16`–`BUG-20`, `BUG-22`, `#168`, `#170`):**
  - Added Android-style Stop map/list split container with `ResizeObserver` + `rAF` bounds clamping, drag-to-collapse thresholds, *Haritayı Göster / Listeyi Göster* toggle bar, trap-free D-pad `←`/`→`/`Enter` resizing, automatic list-only fallback on tiny screens, and `stopMapSplitMode` setting (`auto` / `always-split` / `list-first`).
  - Added opt-in **Compact** arrival row density (`arrivalListDensity: 'comfortable' | 'compact'`) with tighter padding, compact ETA badges, single-line truncated vehicle details, and a live-rendered `<ArrivalDensityPicker />` preview in Settings.
  - Simplified `StopPage` header (`>= 420px`: Favorite, Pin, and `z-[1200]` `☰` hamburger menu; `< 420px`: Favorite & Pin fold into `☰`) and added independent `showTimebar` and `showRouteRibbon` (`#170`) Settings toggles.
- **Map Basemaps, Contrast Tuning, Satellite Sync & Runtime Key (`BUG-03`, `BUG-21`, `BUG-22`, `#160`, `#167`, `#168`):**
  - Added Settings toggles for **Harita Renk Filtresi / Map Color Filter** (`mapColorFilter`) and **Uydu Haritası Kullan / Use Satellite Map** (`map-satellite`, synced live via `applySatelliteMode` / `setSatelliteMode`).
  - Tuned CSS filter profiles per basemap (`dark_all`: `brightness(1.3) contrast(1.05) saturate(0.5)`, `voyager`: `saturate(1.4)`, `satellite`: `brightness(1.1) contrast(1.1) saturate(1.4)`), plus `/runtime-config.js` Nginx/Workbox `NetworkOnly` runtime CARTO API key support.
- **Separate Normal vs. Force Refresh (`BUG-01b`, `#158`), Active Mission Highlight (`#157`), and Route Transitions (`BUG-20`, `#168`):**
  - Split normal cached refresh from cooldown-guarded `?force=true` in `api.stops.arrivals`, highlighted active mission (`findActiveMissionIndex`) in `AracBusOverlayPage`, switched transitions to GPU-composited keyframes with `pageTransitions` toggle, delayed `useRecentSearches` reordering on exit, and prewarmed lazy routes.

### Changed
- **Unified Desktop Widths (`#165`), Headers (`#168`), & Announcements Cleanup (`#159`, `#164`):** Standardized desktop views on `.page-container` (`max-w-2xl`), pinned fixed `SearchPage` header/search bar outside scroll with symmetric `220ms` crossfade, unified `CompactBackButton` chevrons and `py-3` header spacing, compacted `TimestampInfoModal` flow strip, emptied stale `public/announcements.json`, and removed misleading paginated counts.

### Fixed
- Fixed duplicate clear icons (`× ×`) on `type="search"` (`BUG-10`, `#163`, reported by `@laserbirdx`).
- Locked iOS/iPadOS viewport & `.app-shell` bottom `AppBar` (`BUG-04`, `#161`) and scoped 20px `.ios-top-safe` padding strictly to standalone PWAs (`BUG-14`, `#168`).
- Fixed false portrait lock on `4:3` / square small screens with *"Continue anyway"* bypass (`BUG-13`, `#168`).
- Moved Stop bottom strip outside `splitContainerRef` (`BUG-22`, `#168`) and fixed false Live-GPS icon in `StopTimebar` (`BUG-06`, `#162`).
- Fixed `:focus-visible` inset outline (`-2.5px`), clamped `VariantSelect`, pinned `RoutePage` header, kept `BusDetailSheet` bounded above `AppBar` with `.pb-6-safe` padding, fixed `StopPage` hamburger menu D-pad `+2` double-stepping via `stopImmediatePropagation`, opened Leaflet attribution links in a new tab (`noopener,noreferrer`), and simplified satellite attribution to `Tiles © Esri`.

### Dependencies & Tooling
- Added virtual locale loader Vite plugin (`#167`), updated repo audit docs (`#169`), and updated dependencies (`i18next` `26.7.2` `#151`, `react-router`/`react-router-dom` `7.18.7` `#153`, `cross-spawn` `7.1.2` `#155`, `terser` `5.51.4` `#156`).

### Acknowledgements
- Special thanks to **[@laserbirdx](https://github.com/laserbirdx)** for reporting the search normalization issue (`iett-middle#109`) and duplicate search clear button (`#163`).

---

## [0.4.13.1] - 2026-12-03
### Fixed
- **Older WebView viewport collapse (Qin F22):** `h-svh` (Chrome 108+) replaced by `.app-shell` with `100%` / `100vh` / `100svh` cascade fallbacks so content no longer renders blank above a top-pinned AppBar.
- **Narrow screens:** AppBar spacing adapts below 360px so all four buttons fit on 240px QVGA screens.
- **Route chip tint:** hex alpha fallback for `color-mix()` on Chrome < 111.

### Added
- **D-pad navigation (`useDpadNavigation`):** geometric arrow-key focus movement, modal scoping, text-input/map/slider exclusions, native scroll when no target, and a visible `:focus-visible` ring.

---

## [0.4.13] - 2026-11-26
### Added & Improved
- **Stability, Error Recovery, and Cache Improvements:** Added root and route `ErrorBoundary` components with post-deploy chunk preload recovery, hardened `AbortError`/`AbortController` request cancellation, strengthened `localStorage` validation, and improved offline stop/map stability.

---

## [0.4.12.6] - 2026-11-16
### Changed
- **Version Sync & Stability:** Synchronized frontend version alongside backend stability and fallback improvements.

---

## [0.4.12.5] - 2026-11-03
### Fixed
- **PWA Manifest:** Reverted PWA manifest `name` and `short_name` back to `'iett-pwa'`.

---

## [0.4.12.4] - 2026-11-01
### Fixed
- **Security & Performance:** Applied cumulative security and performance improvements.

---

## [0.4.12.3] - 2026-10-29
### Fixed
- **iOS Standalone PWA Refresh Loop:** Permanently resolved infinite reload cycle on iOS WebKit standalone PWAs by adding a 60-second cooldown lock via `localStorage` in `forceReloadForNewVersion` and adding `Cache-Control: no-cache, no-store, must-revalidate` to SPA fallback paths in `nginx.conf`.
- **Direct Real-Time GitHub Announcement Loading:** Removed bundled local fallback from remote PWA announcements and added URL timestamp cache-busting (`?t=...`) to bypass CDN caching.

---

## [0.4.12.2] - 2026-10-28
### Added
- **AnnouncementCard Component (`AnnouncementCard.tsx`):** Unified card architecture across official scraped İETT notices, NTCAPI service alerts, and remote PWA notices with consistent pill badges, typography, and actions.
- **Collapsible Read More / Read Less:** Added progressive disclosure toggle with theme-adaptive bottom fade gradient for long announcement texts (>180 characters or multi-line).
- **Settings Reset Hidden Announcements Button:** Added button in Settings allowing users to un-hide dismissed announcements and restore update banner state with instant CustomEvent broadcast.
- **Full Backup Export / Import Integration (`BackupDataV2`):** Added active favorites (`iett_favorites`) and dismissed announcement state tracking (`dismissedIds`, `seenSingleIds`, `lastSeenVersion`) to backup export and import, with automatic synthesis fallback for legacy v1 backups.
- **Extended Tailwind Brand Palette:** Added full 200, 300, 400, 700, 800 shades to `tailwind.config.ts`, fixing dark theme accessibility styling.
- **4-Tab Announcement Hub with Bottom Navigation:** Redesigned `/announcements` with 4 categorized tabs (**Tümü**, **Genel**, **Sefer**, **Geliştiriciden**), bottom-anchored control tabs, pull-to-refresh gestures, and developer announcement history including dismissed and expired notices.
- **Embedded Changelog Link:** Linked full version history (`/changelog`) at the bottom of the Developer ("Geliştiriciden") and All ("Tümü") announcement streams.

### Fixed
- **Inconsistent Close Buttons:** Unified `UpdateBanner` and `AnnouncementCard` close buttons with identical touch targets (`w-6 h-6`) and SVG vector geometry (`w-3.5 h-3.5`, `strokeWidth={2.2}`).
- **Light Theme Contrast:** Fixed low-contrast amber text in light theme to WCAG AAA compliant `text-text-primary`.
- **Keyboard Trapping & Overflow Accessibility:** Resolved truncated link tab navigation using `onFocusCapture` expansion and `contentRef.scrollHeight` DOM measurement.
- **Dark Theme Variant Sync:** Synchronized `.dark` html class with `data-theme` attribute for Tailwind dark variant support.
- **Version Reset Transition Preservation:** Preserved actual version upgrade source string in localStorage without regex string manipulation.
- **Duplicate Header Back Button:** Removed redundant top back button in `/announcements` in favor of the persistent bottom application bar (`AppBar`).

---

## [0.4.12.1] - 2026-10-28
### Fixed
- **Map Transition Loop Resolved:** Fixed viewport tracker infinite re-render loop that starved page navigations away from the map screen.

### Added
- **Remote PWA Announcement System:** Added live remote admin announcement banners pulled dynamically from GitHub.
- **Unified İETT Badges:** Standardized official announcement badges on Home screen.
- **Changelog First-Time Discovery:** Enhanced update notification banner discovery for first-time visitors.

---

## [0.4.12] - 2026-10-28
### Added
- **Unified Entity Picker:** Added map cluster selector and stop preview card for dense bus/stop areas.
- **Bottom-Center Area Stop Search:** Repositioned area stop discovery button with 10m movement detection and list transition.
- **iOS Safe Area Shield:** Added top status bar blur shield to prevent Safari header color bleed.
- **Turkish Route Code Character Support:** Full support for route codes with Turkish characters (`15ŞN`, `15KÇ`) and enriched destination labels.
- **72-Hour Official Announcements:** Extended official announcement visibility window on Home.

---

## [0.4.11.1] - 2026-10-26
### Added
- **Kiosk Mode Sliding Cards:** Kiosk mode announcements cycle automatically every 15 seconds.
- **Orientation Lock & Rotation Guard:** Added portrait orientation lock and landscape guard overlay for mobile devices.
- **Changelog Subpage & Banner:** Added dedicated `/changelog` route and single-line update notification bar.

### Fixed
- **Stop Marker 404 & Map Interaction:** Fixed stop icon 404s and erratic map click behavior.

---

## [0.4.11] - 2026-10-25
### Changed & Optimized
- **Stale Vehicle Position Filtering:** Automatically removed bus locations older than 20 minutes from live map tracking.
- **Tile Caching & Live Data Frequency:** Optimized tile caching strategies and dynamic arrival polling intervals.
- **Settings Maintenance Tools:** Added cache cleanup and factory reset controls in Settings.

---

## [0.4.10.4] - 2026-10-23
### Fixed
- **Accurate Sub-Second SNTP Server Clock Synchronization (`timeSync.ts`):** Implemented Simple Network Time Protocol (SNTP) round-trip time (RTT) midpoint algorithm to calculate exact server clock offset. Eliminated millisecond stripping bug (`.setHours(..., 0)`) and network transit lag that caused server clock to artificially drift 1-2 seconds behind client device clock. Added periodic background sync (every 10s while modal is active) and auto-sync on app resume / tab visibility.
- **TÜBİTAK Casing Standardized:** Capitalized all occurrences of TÜBİTAK across Turkish translations (`public/locales/tr.json`), modals (`TimestampInfoModal.tsx`), and tests.

### Changed
- **Version Synchronized:** Bumped version to `0.4.10.4` in sync with `iett-middle`.

---

## [0.4.10.3] - 2026-10-22
### Fixed
- **Location Consent Denied Stuck Bug Resolved:** Fixed state synchronization across multiple `useUserPrefs` hook instances using an in-memory listener registry (`prefsListeners`) and storage event listener. When location permission is denied and the mock location dialog is dismissed, `Home` and `useLocationManager` immediately transition to the mock location and fetch nearby stops without getting permanently stuck on "Konum alınıyor...".

### Changed
- **Version Synchronized:** Bumped version to `0.4.10.3` in sync with `iett-middle` (NTP server time endpoint `/v1/time`, distance-ordered nearby stops truncation fix).
- **Default Theme Changed to AMOLED:** New installations and users without a stored theme preference now default to the pitch-black, battery-saving AMOLED theme across `index.html` inline script, `useTheme.ts`, and backup export defaults.
- **Default Mock Location Updated to Üsküdar (Salacak):** Updated `DEFAULT_MOCK_LOCATION` coordinates from Sultanahmet (`[41.0082, 28.9784]`) to Üsküdar Salacak (`[41.019553, 29.00823]`, Polat Alemdar's bench).

### Added
- **Live TÜBİTAK UME NTP Server Clock in Timestamp Modal:** Added live server clock inside `TimestampInfoModal` right below the device clock in the primary status card. Fetches initial server time from `api.system.time()` (`/v1/time`) without polling every second, ticks locally via `useNowTicker`, re-fetches on force refresh, and displays time synchronization attribution to TÜBİTAK Ulusal Metroloji Enstitüsü (UME) across all locales (`tr`, `en`, `ku`).

---

## [0.4.10.2] - 2026-10-22
### Changed & Synchronized
- **Version Synchronized**: Bumped version to `0.4.10.2` in sync with `iett-middle` (adaptive SOAP proxy pool, opportunistic background health checks, and resilient upstream routing).

---

## [0.4.10.1] - 2026-10-22
### Fixed & Upstream Outage Relay
- **Dedicated Outage Translation Keys**: Added `arac.iettServerDown` (`"İETT kaynaklı hata: \"{{msg}}\""`) and `arac.iettServerDownDefault` across all locales (`tr`, `en`, `ku`) to explicitly relay İETT server outages without hardcoding UI strings.
- **Raw HTML Leak Protection**: Sanitized `ApiHttpError` in `client.ts` to automatically extract JSON `detail` fields and prevent raw HTML landing pages (e.g. Cloudflare 502/504) from ever being dumped into UI error toasts.
- **Relay Upstream Error In Vehicle Overlay**: `AracBusOverlayPage` now clearly identifies upstream 502/503/504 outages as İETT-side issues and prints the parsed server message.

---

## [0.4.10] - 2026-10-22
*Minor version bump consolidating all cumulative patch releases (0.4.9 through 0.4.9.7) into a major stability, resilience, and UI performance release.*

### Complete Changelog Since 0.4.9

#### 1. Dynamic Plate Synchronization & Resilience (0.4.9.7)
- **Version Synchronized**: Bumped version to `0.4.9.7` in sync with `iett-middle` (dynamic NTCAPI plate enrichment and vehicle cache resilience). Approaching buses now reliably show canonical license plates (`34 TN 1904`) alongside door numbers.

#### 2. Fail-Fast Upstream Timeouts & Route Map Rendering (0.4.9.6)
- **Fast Stop & Route Rendering**: In sync with `iett-middle` fail-fast SOAP timeouts (2.5s) and persistent route-stop caching, route maps and stop pages render immediately without hanging on upstream outages.

#### 3. Client Protection & Security Headers (0.4.9.5)
- **Client Suggestion Debounce**: Added 250ms debounce and `AbortController` cancellation to remote vehicle suggestions in `AracQueryPage` to avoid spamming the backend search endpoint during fast typing.
- **Nginx Security Headers**: Added production security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy: camera=(), microphone=(), payment=()`) across server and cached location blocks.

#### 4. Satellite Map Styling & Dynamic Tile Remounting (0.4.9.4)
- **Satellite Map Tile Darkening Fix**: Fixed dark theme tile darkening inadvertently affecting the satellite view; scoped base map tile filters to `.leaflet-tiles-base`, removed container-level pane filter, and applied `contrast(1.05)` strictly to the satellite layer with no brightness reduction.
- **TileLayer Dynamic Re-mounting**: Added `key={currentUrl}` across all map-rendering pages (`StopPage`, `RoutePage`, `AracBusOverlayPage`, `NearbyPage`, `SettingsPage`) to ensure Leaflet properly cleans up and updates tile layer CSS classes on layer switches.

#### 5. CI/CD Hardening, Quality & Test Guardrails (0.4.9.3)
- **CI/CD Build Verification**: Added `npm run build` verification to `.github/workflows/ci.yml` and scoped concurrency with `cancel-in-progress: true`.
- **Docker Multi-Arch Optimization**: Scoped Docker cancellation to `!startsWith(github.ref, 'refs/tags/')` so production tag releases are never aborted in flight; upgraded build caching from `mode=min` to `mode=max` across `amd64` and `arm64`.
- **i18n & Locales Key Parity**: Protected `i18n.init` against duplicate initialization during HMR; added browser runtime safety against undeclared Node `process` globals; achieved 100% key parity between English and Turkish locale catalogs (11 missing keys added).
- **Test Infrastructure & Coverage**: Expanded test suite to 50 test files and 277 passing tests (+30 new tests) with leak-free test suites for `AnnouncementsPage`, `AracQueryPage`, `ShareTargetPage` (100% covered), and `useLocationManager` (95.7% covered).

#### 6. Offline Satellite Caching & Dialog Accessibility (0.4.9.2)
- **Offline Esri Satellite Tile Caching**: Configured Workbox caching in `vite.config.ts` for Esri ArcGIS satellite tiles (`/ArcGIS/rest/services/World_Imagery/MapServer/tile/`) with opaque response caching support (`cacheableResponse: { statuses: [0, 200] }`), enabling offline map viewing.
- **Backup & Settings Satellite Sync**: Synced satellite map preference across localStorage (`map-satellite` and `iett_satellite`) and included it in the `BackupDataV2` export/import schema.
- **Dialog Accessibility (WCAG 2.1 AA)**: Upgraded `RouteInfoModal` and `StopInfoModal` with focus traps, escape key listeners, `aria-modal="true"`, accessible close buttons with localized `aria-label`s, and contrast-compliant borders.
- **Unmounted Lifecycle Safety Guards**: Added `AbortController` and component mount guards across `useLocationManager`, `NearbyPage`, `AracQueryPage`, and `StopPage` to prevent memory leaks and unmounted `setState` warnings.

#### 7. Core Capabilities Introduced in 0.4.9
- **Official IETT Announcements UI**: Added official announcement cards with pagination, badge styling, and fallback handling.
- **Canonical Turkish Plate Formatting**: Enhanced vehicle search and detail overlays with formatted Turkish license plates (`34 HO 1900`).
- **ARAC Freshness & Server Time Indicator**: Displayed live server timestamp and cache freshness badge in vehicle query overlays.

---

## [0.4.9.7] - 2026-10-22
### Version Sync
- **Version Synchronized**: Bumped version to `0.4.9.7` in sync with `iett-middle` (dynamic NTCAPI plate enrichment and vehicle cache resilience).

---

## [0.4.9.6] - 2026-10-22
### Performance & Resilience
- **Version Synchronized**: Bumped version to `0.4.9.6` in sync with `iett-middle` (resilient SOAP fail-fast connection timeouts and route map caching).

---

## [0.4.9.5] - 2026-10-22
### Security & Performance
- **Nginx Security Headers**: Added baseline security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy: camera=(), microphone=(), payment=()`) across server and cached location blocks.
- **Client Suggestion Debounce**: Added 250ms debounce and AbortController request cancellation to remote vehicle suggestions in `AracQueryPage` to avoid spamming the backend search endpoint.
- **Version Synchronized**: Bumped version to `0.4.9.5` in sync with `iett-middle`.

---

## [0.4.9.4] - 2026-10-19
### Fixed
- **Satellite Map Styling**: Fixed dark theme tile darkening inadvertently affecting the satellite view; scoped base map tile filters to `.leaflet-tiles-base`, removed container-level pane filter, and applied `contrast(1.05)` strictly to the satellite layer with no brightness reduction.
- **TileLayer Dynamic Re-mounting**: Added `key={currentUrl}` across all map-rendering pages (`StopPage`, `RoutePage`, `AracBusOverlayPage`, `NearbyPage`, `SettingsPage`) to ensure Leaflet properly cleans up and updates tile layer CSS classes on layer switches.

---

## [0.4.9.3] - 2026-10-18
### CI/CD, Quality & Test Guardrails
- **CI/CD Hardening**: Added `npm run build` verification to `.github/workflows/ci.yml` and scoped concurrency with `cancel-in-progress: true`.
- **Docker Multi-Arch Optimization**: Scoped Docker cancellation to `!startsWith(github.ref, 'refs/tags/')` so production tag releases are never aborted in flight; upgraded build caching from `mode=min` to `mode=max` across `amd64` and `arm64`.
- **i18n & Locales**: Protected `i18n.init` against duplicate initialization during HMR; added browser runtime safety against undeclared Node `process` globals; achieved 100% key parity between English and Turkish locale catalogs (11 missing keys added).
- **Test Infrastructure & Coverage**: Expanded test suite to 50 test files and 277 passing tests (+30 new tests) with leak-free test suites for `AnnouncementsPage`, `AracQueryPage`, `ShareTargetPage` (100% covered), and `useLocationManager` (95.7% covered).

---

## [0.4.9.2] - 2026-10-18
### Fixed & Accessibility Polish
- **Offline Esri Satellite Tile Caching:** Configured Workbox caching in `vite.config.ts` for Esri ArcGIS satellite tiles (`/ArcGIS/rest/services/World_Imagery/MapServer/tile/`) with opaque response caching support (`cacheableResponse: { statuses: [0, 200] }`), enabling offline map viewing.
- **Backup & Settings Satellite Sync:** Synced satellite map preference across localStorage (`map-satellite` and `iett_satellite`) and included it in the `BackupDataV2` export/import schema.
- **Dialog Accessibility (WCAG 2.1 AA):** Upgraded `RouteInfoModal` and `StopInfoModal` with focus traps, escape key listeners, `aria-modal="true"`, accessible close buttons with localized `aria-label`s, and contrast-compliant borders.
- **Unmounted Lifecycle Safety Guards:** Added `AbortController` and component mount guards across `useLocationManager`, `NearbyPage`, `AracQueryPage`, and `StopPage` to prevent memory leaks and unmounted `setState` warnings.

---

## [0.4.9.1] - 2026-10-18
### Added
- **Today's Announcement Banner on Home (`Home.tsx`):** Automatically checks official IETT announcements for today's date using `isTodayAnnouncement` (`dateUtils.ts`, supporting Turkish textual dates like `18 Ekim 2026`, numeric dates, and ISO dates) and presents them directly in the Home page announcement banner with a one-click external link to the full announcement details.
- **Toplu Ulaşım Ücret Tarifesi Menu Tab:** Relocated the Fare Tariff from the small footer link into a full, first-class quick-access tab row positioned directly above Settings in `Home.tsx` and `MenuSheet.tsx`, displaying an external link indicator (`↗`).

### Changed
- **Uniform Cyan/Blue Quick-Access Icons:** Replaced the red/pink megaphone emoji on "Duyurular & Uyarılar" with an SVG speaker/horn icon that inherits the uniform cyan/blue Metro theme accent (`var(--wp-accent)`), restoring visual consistency with all other quick-access rows.
- **Direct External Announcements Navigation:** "Duyurular & Uyarılar" in the quick-access list and global menu now opens `https://iett.istanbul/announcement/Index` directly in a new tab with an external link indicator.

### Fixed & Dependencies
- **CI & Dependabot Compatibility:** Added `@testing-library/dom` (`^10.4.1`) to `devDependencies` and synchronized `vitest`, `@vitest/coverage-v8`, and `@vitest/ui` at `4.1.11` to resolve Dependabot Arborist peer-dependency failures.
- **Test Suite Expansion:** Added comprehensive unit tests for `isTodayAnnouncement` (`src/utils/__tests__/dateUtils.test.ts`), bringing the test suite to 247 passing tests across 41 test files (100% green).

---

## [0.4.9] - 2026-10-18
### Added
- **[BUG-01] 1-Character Route Search & Adaptive Debounce:** Enabled 1-character route searching (e.g., `1`, `2`, `E`, `B`) while preserving `>= 2` characters for stop searches to avoid backend HTTP `422` errors. Added adaptive debounce (`700ms` for 1 char, `300ms` for 2–3 chars, `150ms` for 4+ chars) and instant `Enter`/submit search execution across `SearchPage`, `SearchBar`, and `MapSearchPanel`.
- **[BUG-02] ARAC Live Timebar & Timestamp Info Modal:** Fixed `parseGpsTimestamp` to support `DD-MM-YYYY HH:mm:ss` timestamps returned by `arac.iett.gov.tr`, integrated `<StopTimebar>` into `AracBusOverlayPage`, and extracted a shared `<TimestampInfoModal>` component used across both `StopPage` and `AracBusOverlayPage`.
- **[BUG-03] Ring Route Apex Detection & Naming:** Added `getVariantDisplayName` (`src/utils/variantUtils.ts`) to automatically detect circular/ring routes where start and end stops match and format their display labels as `🔄 FirstStop > ApexStop Ring` across `RoutePage` and `VariantSelect`.
- **[BUG-04] PWA Web Share Target & Smart URL Paste:** Registered OS-level `share_target` (`/share-target`) in `manifest.webmanifest` and `vite.config.ts`, added `ShareTargetPage` with `{ replace: true }` history navigation, and added `parseIettShare` paste-to-navigate support in `SearchPage` and `SearchBar` for `iett.istanbul` route/stop links.
- **[BUG-05] Official IETT Announcements & Fare Tariff Hub (`AnnouncementsPage`):** Added `/announcements` page with tabs for official `iett.istanbul` corporate announcements (with pagination and instant filter) and system-wide service alerts, plus direct links to the official IETT Fare Tariff in `AnnouncementsPage`, `MenuSheet`, and `Home`.
- **[BUG-06] Backup & Restore Schema v2:** Upgraded settings export/import to `BackupDataV2` (`iett-backup-YYYY-MM-DD.json`) capturing preferences, pinned stops, favorites, recent searches, theme/language/satellite UI state, and sanitized settings with full backward compatibility for v1 backup files.
- **[BUG-07] Turkish License Plate Formatting (`plateUtils.ts`):** Added `formatPlate`, `isPlate`, and `cleanPlate` utilities to display standardized spaced Turkish plates (`34 HO 1900`) and enable space/dash-agnostic plate searching across `StopPage`, `MapPage`, `MapBusPicker`, `MapSearchPanel`, `AracBusOverlayPage`, and `AracQueryPage`.
- **[BUG-08] Screen Wake Lock on Stop Page (`useWakeLock.ts`):** Added optional Screen Wake Lock support on `StopPage` with automatic visibility re-acquisition and a strict 30-minute safety timeout to prevent battery drain.
- **[BUG-09] Haptic Feedback (`haptics.ts`):** Added subtle vibration feedback (`triggerHaptic`) on key interactive controls with a user-configurable toggle in `SettingsPage`.

### Security & Dependencies
- Hardened `importAllData` in `useUserPrefs.ts` to validate `apiBase` URL schemes (`http:`/`https:` or same-origin relative path) and clamp `refreshInterval` to `[10, 120]` seconds.
- Validated external announcement URLs in `AnnouncementsPage.tsx` before rendering `href`.
- Bumped `i18next-http-backend` (`4.0.2`), `undici` (`7.30.0`), `source-map-js` (`1.2.2`), `postcss-selector-parser`, and `brace-expansion`.

---

## [0.4.8.1] - 2026-10-11
### Fixed
- **StopTimebar Component & Performance Isolation:** Extracted the 1-second live ticker into an isolated, memoized `<StopTimebar>` component, preventing the entire StopPage, map, and list elements from re-rendering every second.
- **Tab Inactivity Optimization:** Added `document.hidden` visibility change listening to pause the live ticker interval while the browser tab is backgrounded, conserving device battery and CPU cycles.
- **Search Dropdown & Page Localization:** Replaced hardcoded `Durak #` string with localized `t('search.stopNumber')` in `SearchBar` and `SearchPage`, and polished route layout badges to avoid duplicate hat code displays.
- **Input Normalization & Kapino RegEx:** Upper-cased user input strings before whitespace and punctuation stripping in `MapSearchPanel` and `AracQueryPage`, and tightened `isKapinoLike` regex (`^[A-Z]{1,2}-?\\d{3,5}$`) to eliminate false positive matches on road abbreviations like "E5".

### Tests
- Added dedicated test suite for `<StopTimebar>` (`StopTimebar.test.tsx`), reaching 189 passing tests across 36 test files (100% green).

---

## [0.4.8] - 2026-10-11
### Added
- **Recent Searches Click-Promotion & 25-Item Capacity:** Clicking any recent search item promotes it directly to the top (index 0) rather than only promoting on form submission. Expanded local storage history capacity to 25 items, displaying up to 15 items on SearchPage with a touch-friendly clear action.
- **Search Results Ordering & Presentation:** Enforced routes/lines first, followed by stops across both `SearchPage` and `SearchBar` dropdown.
- **Two-Liner Search Results:** Enhanced stop search results with two-liner layout displaying destination direction (`🧭 KADIKÖY`) and district fallback badges.
- **Stop Page Live Ticker & 3 Timebar Display Formats:**
  - Added dynamic 1-second live ticker keeping relative timestamps fresh without frozen lags.
  - Added 3 timebar formats in Settings: Standard / Long (`güncelleme: 4 sn önce`), Compact (`-4s`), and Emoji (`🔄 -4s / 📡 -12s`).
  - Added optional live clock displaying current time in `hh:mm:ss` format on the bottom timebar (default off).

### Fixed
- **Vehicle Autocomplete & Fuzzy Matching:** Fixed the backspace trap in `AracQueryPage` where deleting hyphens was blocked by greedy regex. Added dash- and space-agnostic fuzzy matching across local fleet and plates in `AracQueryPage` and `MapSearchPanel`.
- **Search Request Cancellation:** Added `AbortController` and cleanup in `SearchBar` to cancel in-flight requests on rapid typing and unmount, eliminating race conditions.
- **Accessibility & Touch Target Polish:** Connected `<label htmlFor>` and `<select id>` in Settings, added touch padding to clear button, and added `aria-hidden="true"` to route code badges to avoid screen reader stutter.

### Tests
- Added dedicated unit test suite for `SearchBar` and expanded coverage for `dateUtils` and `useRecentSearches`, reaching 183 passing tests across 35 test files (100% green).

---

## [0.4.6] - 2026-09-12
### Added
- Inserted visual warning boxes for stale GPS and math mismatches into the BusDetailSheet to surface upstream API anomalies clearly.
- Extended relative time thresholds: seconds are shown up to 99s, minutes up to 99m.
- (Dev) Injected 676767 stop and 31AMK route mock data to test edge-cases with GPS anomalies.

### Fixed
- Fixed Math Mismatch threshold being too aggressive for buses coming from highways (ETAs rounded down to 1 minute) and buses stuck in traffic (GPS staleness).
- Restored missing translation keys and long explanations for `tr` and `en` locales, and cleaned up React hardcoded fallback strings.
- Restored the teleportation / Ekrem İmamoğlu helicopter joke in the Math Mismatch Warning translation.
- Repaired corrupted Kurdish (ku.json) mojibake (Ä a / â €) by encoding the invisible Braille blanks as pure ASCII escape sequences (⠀).
- Fixed UI version string not displaying the patch version by updating package.json.
- Fixed raw timestamp rendering bug in InfoModal by applying user-preferred formatting.
- Fixed route info layout to adapt to IETT's new un-parsed HTML string format.

## [0.4.5] - 2026-09-12
### Added
- Completely revamped StopPage architecture and re-implemented Map logic.
- **[BUG-04]** Added Stop and Route metadata modals (`RouteInfoModal`, `StopInfoModal`) and Google Maps directions button.
- **[BUG-05]** Added Timestamp Display Mode settings (Absolute, Relative, Both) via `useUserPrefs`.
- **[BUG-08]** Implemented Drag-to-Reorder functionality for Favorites and Pinned Stops.
- **[BUG-09]** Increased limits and enabled mixed-type ordering for Home page favorites.
- **[BUG-10]** Added 404/Not Found Empty State UI for invalid or non-existent route/stop searches.
- **[BUG-11]** Integrated Stadia Maps and ArcGIS Satellite toggle, synced map theme with app theme, and fixed GPS button icon.
- **[BUG-12]** Added Physical Math Mismatch warnings for impossible ETAs on StopPage.

### Fixed
- **[BUG-01]** Filtered internal/hidden stops from search results globally.
- **[BUG-02]** Replaced CartoDB tiles with Stadia Maps to resolve API key enforcement errors.
- **[BUG-03]** Fixed `InstallBanner` layout overlapping the AppBar and updated misleading offline text.
- **[BUG-06]** Fixed extreme zoom GUI distortion by applying a maximum font-size cap.
- **[BUG-07]** Added relative time sanity checks (capped values like 4920 hours ago).

## [0.4.4] - 2026-09-07

### Security & Dependencies
- **Security Advisory Fixes:**
  - Resolved Dependabot high-severity advisories on `fast-uri` (GHSA-5jgf-p345-68v8 / CVE-2026-75931, GHSA-c48c-v3hp-r2p2 / CVE-2026-75932) by upgrading to `3.1.7`.
  - Resolved `postcss-selector-parser` vulnerability by updating to `6.1.4`.
- **Dependency Maintenance:**
  - Updated `@humanfs/node` to `0.16.8`.
  - Updated `browserslist` to `4.28.9`.
- **Quality & Verification:**
  - Maintained 100% green test suite (171/171 Vitest tests passing).
  - 0 TypeScript errors, 0 ESLint warnings.

## [0.4.3] - 2026-08-27

### Added & Improved
- **Comprehensive Unit Testing Suite:**
  - Expanded unit test coverage using strict API schemas from `client.ts` (`BusPosition`, `Arrival`, `RouteSearchResult`, `StopSearchResult`, `RouteMetadata`, `StopDetail`).
  - Added dedicated test suites for `VariantSelect`, `MapBusPicker`, `MapSearchPanel`, `PinnedStopRow`, `PullToRefresh`, `MapTileToggle`, `InstallBanner`, `useTheme`, `useBottomBar`, `FavoritesPage`, and `PinnedManagePage`.
  - Reached 100% passing test suite (171/171 tests green across 33 test files).
- **Tooling & Dependency Updates:**
  - Updated browserslist database.
  - Resolved Dependabot dependency alerts cleanly.

## [0.4.2] - 2026-08-27

### Added & Improved
- **Route-Based Announcement Filtering on Stop Page:**
  - Synchronized stop announcement lists with active route chip filters, displaying notices for selected routes alongside system-wide notices (`GENEL`).
  - Added dynamic count badge `Duyurular (x/y)` to announcement header when route filtering is active.
  - Added single-button clickable reset banner (`💡 Diğer hatlardan Z duyuru filtreleniyor. [Filtreyi Kaldır]`) to clear active route filters on tap.
- **Vehicle Fleet Detail Overlay Refresh:**
  - Added dedicated Refresh button (`🔄`) with animated spinning state in top header bar of `AracBusOverlayPage`.
  - Enclosed scroll container with `<PullToRefresh>` for pull-down refresh capability.
- **PWA External Link Interceptor:**
  - Added global click interceptor in `App.tsx` guarding PWA standalone mode to force external links (`http://`, `https://`) to launch in native system browser (Safari/Chrome) without replacing PWA webview UI.
- **Dynamic Theme Map Tiles & Attribution:**
  - Replaced hardcoded map tile URLs with dynamic CartoDB `light_all` / `dark_all` theme selection across `StopPage`, `RoutePage`, `NearbyPage`, `SettingsPage`, and `AracBusOverlayPage`.
  - Added complete OpenStreetMap & CARTO attribution credit across all map layers.
  - Scoped touch misclick protection for attribution links to `@media (pointer: coarse)` while keeping desktop mouse links clickable.
- **Header Layout Improvement:**
  - Moved stop code (`#dcode`) badge to line 2 in StopPage header to prevent title squishing on narrow mobile screens.

### Fixed
- **Bus Detail Sheet Gesture Dismissal:**
  - Stopped pointer/touch event propagation on `BusDetailSheet` map wrapper container to prevent pinch-to-zoom or map panning gestures from accidentally triggering modal dismissal.
- **About Description Text:**
  - Removed outdated tramway references from Turkish and English locale descriptions.

---

## [0.4.1] - 2026-07-28

### Added & Improved
- **Stop Page Announcements Bar:**
  - Implemented 4 distinct UI states for the announcements header: Loading (`⌛`), Error (`⚠️`), Empty (`ℹ️`), and Active (`⚠️ Duyurular (X)`).
  - Ensured empty and error states occupy a uniform non-expandable card height.
- **Max GPS Timestamp Calculation (`maxGpsTime`):**
  - Displays the newest valid bus GPS timestamp as the primary İETT timestamp on StopPage.
  - Added stale data warning (`⚠️`) for GPS updates older than 5 minutes.
  - Added explanatory note when no live buses are approaching the stop.
- **Architecture Diagram & InfoModal Animation:**
  - Added Framer Motion backdrop/scale transition animations to InfoModal.
  - Created 3-layer architecture diagram (📱 PWA -> ☁️ Middle -> 🚌 IETT) with reversed data flow arrows.
  - Included "Zorla Yenile" (Force Refresh) button.
- **Route Line/Name Layout Swap:**
  - Reordered route ticker rows on Home page / Recent Searches to display the bold route code (`14M`, `15ŞN`) on top and route description (`KAVACIK YENİ CAMİ - KADIKÖY`) below.

### Fixed
- **Vehicle Mission Notice:** Updated `futureMissionsNotice` text to accurately reflect that future mission details may occasionally be missing or incomplete due to upstream API changes.
- **KVKK & Privacy Policy:** Updated `LocationConsentModal` text and added Privacy Policy link.
- **i18n & Locales:** Synchronized Kurdish (`ku.json`), English (`en.json`), and Turkish (`tr.json`) locale files.

---

## [0.4.0] - 2026-07-26

### Added
- **ARAC Session & Auto-Captcha Integration:**
  - Re-architected `AracBusOverlayPage` to support per-vehicle isolated session storage (`arac-session-${kapino}`).
  - Added auto-submit flow using backend OCR `suggestedAnswer`, with automatic fallback to manual captcha modal.
  - Redesigned vehicle detail overlay with modern `MissionCard` layout and status indicators.
- **Strict Map Boundary Constraints:**
  - Configured `ISTANBUL_BOUNDS` (`[40.70, 28.20]` to `[41.60, 29.90]`), `maxBoundsViscosity={1.0}`, min zoom 9, max zoom 18 across all Leaflet map pages (`MapPage`, `AracBusOverlayPage`, `StopPage`, `RoutePage`, `NearbyPage`, `SettingsPage`).
  - Restricted map navigation strictly to the Istanbul metropolitan region.
- **Multi-Theming Support:** Added AMOLED Black, Dark, and Light themes configured via CSS custom variables. Added theme selection controls to SettingsPage.
- **Variant Routing & Selection:** Introduced `<VariantSelect>` dropdown component to filter live bus lists, stops, and polyline coordinates on RoutePage and live MapPage.
- **Full i18n Translation Coverage & HTML Sync:**
  - Replaced all hardcoded Turkish UI strings across components with dynamic react-i18next keys (`tr.json`/`en.json`).
  - Dynamically synchronized `<html lang="tr">` / `<html lang="en">` attribute to prevent Turkish uppercase CSS rendering bugs (`text-transform: uppercase`).

### Fixed
- **React Portal Modal Z-Index Stacking:** Rendered all modal overlays (`InfoModal`, `MenuSheet`, `LocationConsentModal`, `AracBusOverlayPage`) via `React.createPortal` to prevent z-index backdrop clipping over the app header.
- **AbortController Network Stabilization:** Attached proper AbortSignals to prevent background request accumulation, zombie bus markers, and memory leaks on rapid page navigation.
- **Test Suite & CI Stabilization:** Resolved ESLint (`--max-warnings 0`), TypeScript checking (`tsc --noEmit`), and Vitest unit tests (**136/136 tests passing 100% green**).

### Dependencies
- Merged Dependabot security updates (`fast-uri`, `postcss`, `@babel/core`, `picomatch`).

---

## [0.3.25] - 2026-05-30

### Fixed
- Fixed 'zombie buses' race condition by switching to reference-based in-flight markers in MapPage.
- Added error stack trace preservation using the 'cause' property in API client.
- Improved accessibility focus trapping on modals and dropdown closures.

---

## [0.3.23] - 2026-05-30

### Fixed
- Endpoint swap compatibility release (sync with `iett-middle` which replaced dead IETT SOAP endpoints with official Mobiett JSON endpoints).

---

## [0.3.17] - 2026-04-20

### Fixed
- ARAC overlay now uses manual captcha/session flow only; auto-solve action paths were removed.
- Mission time fields are rendered as localized date-time strings instead of raw Unix millisecond values.
