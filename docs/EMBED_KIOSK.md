# Headless / Embedded & Kiosk Mode URL Reference

`iett-pwa` supports headless displays, Home Assistant / MagicMirror iframes, wall-mounted transit boards, and public smart-stop kiosks via dedicated routes and URL query parameters.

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

All boolean parameters accept `1` / `true` / `yes` / `on` and `0` / `false` / `no` / `off`. Numeric parameters are automatically clamped to safe limits.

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

## Examples

### 1. Public Stop Display Board (AMOLED, 15s refresh, compact, top 8 buses)
```text
https://iett.pcislocked.net/embed/stops/218872?theme=amoled&density=compact&refresh=15&max=8
```

### 2. List-Only Dashboard Iframe for Specific Routes (No Map, No Header)
```text
https://iett.pcislocked.net/embed/stops/225652?map=0&header=0&routes=500T,15KB&density=compact&theme=dark
```

### 3. Interactive Wall Tablet Widget (English, 50% Satellite Map)
```text
https://iett.pcislocked.net/embed/stops/218872?lang=en&map=split&mapHeight=50&satellite=1&interactive=1
```

### 4. Minimalist Arrival Ticker (No Announcements, No Timebar, WakeLock Off)
```text
https://iett.pcislocked.net/stops/218872?kiosk=1&map=0&announcements=0&timebar=0&wakelock=0&max=5
```

---

## Cross-Origin Framing (`nginx.conf`)

- Use **`/embed/stops/:dcode`** or **`/embed/routes/:hatKodu`** for cross-origin iframes (Home Assistant Lovelace Webpage Card, MagicMirror, etc.). `nginx.conf` serves `/embed/*` without `X-Frame-Options: SAMEORIGIN` and with `Content-Security-Policy: ... frame-ancestors *;`.
- Standard app routes (`/`, `/stops/:dcode?kiosk=1`, `/settings`, etc.) retain `X-Frame-Options: SAMEORIGIN` and `frame-ancestors 'self'` for clickjacking protection.
- Self-hosted deployments that only embed from specific dashboards can narrow `frame-ancestors *;` inside `location ^~ /embed/` in `nginx.conf` to their trusted origin(s).
