# Headless / Embedded & Kiosk Mode Reference (`iett-pwa`)

`iett-pwa` supports headless displays, Home Assistant / MagicMirror iframes, wall-mounted transit boards, and public smart-stop kiosks via dedicated `/embed/*` routes and session-only URL query parameters.

---

## Routes

| Route | Mode |
|---|---|
| `/embed/stops/:dcode` | Embedded / headless stop board (automatically enables embed mode) |
| `/embed/routes/:hatKodu` | Embedded / headless route view (automatically enables embed mode) |
| `/stops/:dcode?kiosk=1` | Fullscreen kiosk stop board |
| `/stops/:dcode?embed=1` | Embedded stop board (equivalent to `/embed/stops/:dcode`) |

---

## Supported URL Parameters

All boolean parameters accept `1` / `true` / `yes` / `on` and `0` / `false` / `no` / `off`. Numeric parameters are clamped to safe bounds, and all overrides remain session-only without modifying persisted browser preferences.

| Parameter | Type / Values | Default (in Embed/Kiosk) | Description |
|---|---|---|---|
| `kiosk` | boolean (`1` / `0`) | `false` | Enables kiosk mode (hides navigation bars, install prompts, onboarding modals, and locks display). |
| `embed` | boolean (`1` / `0`) | `false` (`true` on `/embed/*`) | Enables embedded widget mode (same headless shell as `kiosk`). |
| `theme` | `dark` \| `amoled` \| `light` | User/default theme | Session-only theme override (`data-theme`) without modifying stored preferences. |
| `lang` | `tr` \| `en` \| `ku` | User/default language | Session-only UI language override. |
| `refresh` | integer (`5`–`300`) | `20` | Live arrivals polling interval in seconds. |
| `map` | `split` (`1`) \| `hidden` (`0`) \| `only` | `split` | Controls whether the stop map is shown above arrivals (`split`), hidden (`0`/`hidden`), or fullscreen (`only`). |
| `mapHeight` | integer (`20`–`70`) | `40` | Split-screen map height percentage when `map=split` (`map_height` alias also supported). |
| `density` | `comfortable` \| `compact` | `comfortable` | Controls arrival row spacing (`compact` fits more buses on smaller screens/iframes). |
| `routes` | comma-separated codes | *(all routes)* | Pre-filters displayed arrivals, map buses, and announcements to only the listed routes (e.g. `routes=500T,15F,14M`). |
| `max` | integer (`1`–`50`) | *(unlimited)* | Limits the maximum number of arrival rows rendered. |
| `announcements` | boolean (`1` / `0`) | `1` (shown) | Toggles the auto-cycling announcement card on/off. |
| `timebar` | boolean (`1` / `0`) | `1` (shown) | Toggles the bottom live clock and last-updated strip. |
| `header` | boolean (`1` / `0`) | `1` (shown) | Toggles the top stop name / code header bar. |
| `satellite` | boolean (`1` / `0`) | `0` (standard map) | Explicitly sets satellite imagery (`1`) or standard CARTO map (`0`), ignoring stored browser `map-satellite` preferences. |
| `wakelock` | boolean (`1` / `0`) | `1` (enabled) | Controls Screen Wake Lock while displaying the kiosk board. |
| `interactive` | boolean (`1` / `0`) | `0` (locked) | Set `interactive=1` to allow scrolling, clicking arrivals, and panning the map inside an embedded widget. |

---

## Cross-Origin Framing (`nginx.conf`)

- `/embed/*` is served without `X-Frame-Options: SAMEORIGIN` and with `Content-Security-Policy: ... frame-ancestors *;`, enabling Home Assistant / MagicMirror iframe cards while preserving `/v1/` same-origin API hardening.
- Standard app routes retain `X-Frame-Options: SAMEORIGIN`.
