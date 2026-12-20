# Headless / Embedded & Kiosk Mode Reference (`iett-pwa`)

## Hızlı başlangıç

Home Assistant veya MagicMirror içinde bir web sayfası kartına aşağıdaki adreslerden birini girin. Durak kodunu ya da hat kodunu kendi seçiminizle değiştirin. Pano için API anahtarı veya HACS kurulumu gerekmez.

| Amaç | Adres |
|---|---|
| Haritasız, altı satırlık durak panosu | `https://iett.pcislocked.net/embed/stops/301341?map=hidden&max=6&timebar=1&density=compact` |
| Yalnızca hat haritası, 30 saniyede bir yenileme | `https://iett.pcislocked.net/embed/routes/34AS?map=only&header=0&interactive=0&refresh=30` |
| Üstte harita, altta etkileşimli UK tarifesi | `https://iett.pcislocked.net/embed/routes/UK?interactive=1&map=split&mapHeight=45` |

Varsayılan pano kilitlidir. Kaydırma, haritayı hareket ettirme ve bağlantıları açma için `interactive=1` ekleyin. Durak panosu varsayılan olarak haritayla listeyi birlikte gösterir. Hat panosu tarifeyle açılır. Hat panosunda haritayı üstte sabitlemek için `map=split` yazın.

## Embed a board

Use the stop code or route code from the regular app URL. For a dashboard that accepts HTML, give the frame a descriptive title and enough height for the desired row count.

```html
<iframe
  title="Arrivals at stop 301341"
  src="https://iett.pcislocked.net/embed/stops/301341?map=hidden&amp;max=6&amp;density=compact&amp;lang=en"
  width="100%" height="480" loading="lazy"
  allow="screen-wake-lock">
</iframe>
```

In a dashboard URL field use plain `&` separators as in the table above. The board runs the PWA and fetches its own data. Keep API keys out of the URL.

---

## Routes

| Route | Mode |
|---|---|
| `/embed/stops/:dcode` | Embedded / headless stop board (automatically enables embed mode) |
| `/embed/routes/:hatKodu` | Embedded / headless route view (automatically enables embed mode) |
| `/stops/:dcode?kiosk=1` or `/routes/:hatKodu?kiosk=1` | Standalone kiosk without app navigation. Use the browser or device to enter fullscreen. |
| `/stops/:dcode?embed=1` or `/routes/:hatKodu?embed=1` | Same headless layout on a normal app path. Cross-origin framing requires the dedicated paths above. |

---

## Supported URL Parameters

All boolean parameters accept `1` / `true` / `yes` / `on` and `0` / `false` / `no` / `off`. Numeric parameters are clamped to safe bounds, and all overrides remain session-only without modifying persisted browser preferences.

| Parameter | Type / Values | Default (in Embed/Kiosk) | Description |
|---|---|---|---|
| `kiosk` | boolean (`1` / `0`) | `false` | Enables kiosk mode (hides navigation bars, install prompts, onboarding modals, and locks display). |
| `embed` | boolean (`1` / `0`) | `false` (`true` on `/embed/*`) | Enables embedded widget mode (same headless shell as `kiosk`). |
| `theme` | `dark` \| `amoled` \| `light` | User/default theme | Session-only theme override (`data-theme`) without modifying stored preferences. |
| `lang` | `tr` \| `en` \| `ku` | User/default language | Session-only UI language override. |
| `refresh` | integer (`5`–`300`) | `20` | Seconds between stop arrival or route vehicle requests. Timetables and notices have separate refresh cycles. |
| `map` | `split` (`1`) \| `hidden` (`0`) \| `only` | Stop split, route timetable | Explicit `split` places the map above the content. `hidden` removes the map. `only` uses the content area for the map and skips route timetable and notice requests. |
| `mapHeight` | integer (`20`–`70`) | `40` | Split-screen map height percentage when `map=split` (`map_height` alias also supported). |
| `density` | `comfortable` \| `compact` | `comfortable` | Stop only. Adjust arrival row spacing. |
| `routes` | comma-separated codes | all | Stop only. Start with a route filter such as `routes=500T,15F`. Accepts up to 30 codes of at most 20 characters each. |
| `max` | integer (`1`–`50`) | all | Stop only. Cap the displayed arrivals after filtering. |
| `announcements` | boolean | `1` | Enable the stop notice card or route alerts tab where available. |
| `timebar` | boolean | `1` | Stop only. Show the clock and last update. |
| `header` | boolean | `1` | Show the stop or route name and code. Interactive route tabs remain accessible unless `map=only`. |
| `satellite` | boolean (`1` / `0`) | `0` (standard map) | Explicitly sets satellite imagery (`1`) or standard CARTO map (`0`), ignoring stored browser `map-satellite` preferences. |
| `wakelock` | boolean | `1` | Request a screen wake lock for up to 30 minutes. Browser support, power settings and the frame's permissions policy apply. |
| `interactive` | boolean (`1` / `0`) | `0` (locked) | Set `interactive=1` to allow scrolling, clicking arrivals, and panning the map inside an embedded widget. |

---

## Cross-Origin Framing (`nginx.conf`)

- `/embed/*` is served without `X-Frame-Options: SAMEORIGIN` and with `Content-Security-Policy: ... frame-ancestors *;`, enabling Home Assistant / MagicMirror iframe cards while preserving `/v1/` same-origin API hardening.
- Standard app routes retain `X-Frame-Options: SAMEORIGIN`.

## Verify and troubleshoot

1. Open the board URL directly, then in the frame. If only the frame is blank, check the `/embed/` prefix, the parent page's frame policy and any extra reverse proxy headers.
2. With the default lock, mouse and keyboard input should leave the board in place. With `interactive=1`, follow a route or stop link and check that the new URL keeps the board options and the `/embed/` prefix.
3. If rows are clipped, increase the height or reduce `max`. Remove `routes` to check whether a filter excludes all arrivals. A live estimate may be absent even when the timetable lists a departure.
4. Compare the time strip across updates. A short polling interval can return the same cached snapshot. Allow the board to retry after an outage and avoid automatic reload loops.
5. To check isolation, open a board with `theme=light&lang=en` and return to the ordinary app. The original theme and language should still apply.
