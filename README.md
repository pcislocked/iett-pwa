> **ℹ️ Kontrollü Dış API & Genel MCP Erişimi:**
> Kötüye kullanım nedeniyle anonim dış REST API erişimi kapatılmıştır; normal `iett-pwa` kullanımı etkilenmez. Yapay zeka asistanları için hız sınırlı Streamable HTTP MCP uç noktası (`https://iettapi.pcislocked.net/mcp` — rehber: `https://iettapi.pcislocked.net/llms.txt`) açılmıştır. Kendi projeleriniz için [iett-middle](https://github.com/pcislocked/iett-middle)'ı self-host edebilir veya düşük hacimli kişisel/topluluk kullanımı için API anahtarı talep edebilirsiniz.

# iett-pwa

[![CI](https://github.com/pcislocked/iett-pwa/actions/workflows/ci.yml/badge.svg)](https://github.com/pcislocked/iett-pwa/actions/workflows/ci.yml)
[![React](https://img.shields.io/badge/React-18-61DAFB?logo=react)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript)](https://www.typescriptlang.org/)
[![PWA](https://img.shields.io/badge/PWA-installable-5A0FC8?logo=pwa)](https://web.dev/progressive-web-apps/)
[![Version](https://img.shields.io/github/v/release/pcislocked/iett-pwa)](https://github.com/pcislocked/iett-pwa/releases)
[![License](https://img.shields.io/badge/license-CC%20BY%204.0-blue)](https://data.ibb.gov.tr/license)

[🇹🇷 Türkçe (Turkish)](#-türkçe) | [🇬🇧 English](#-english) | [📸 Ekran Görüntüleri / Screenshots](docs/SCREENSHOTS.md)

---

## 🇹🇷 Türkçe

**İstanbul otobüs ve Metrobüs ağı için reklamsız, izleyicisiz, gerçek zamanlı bir ölçüm aracı.** Durağı açarsınız, birkaç saniye içinde *"Buna binmeli miyim, beklemeli miyim?"* sorusunun cevabını alırsınız. Mağaza yok, hesap yok, abonelik yok.

[**Uygulamayı aç →**](https://iett.pcislocked.net/)

### 🎯 Neden Var? & Tasarım İlkeleri

İETT, emektar Mobiett'i kaldırıp yerine üçüncü parti bir ajansa *Otobüsüm Nerede*'yi yaptırdı. O uygulama en düşük çıtayı bile geçemedi. `iett-pwa` buna tepki olarak tek kişilik bir proje olarak başladı; bugün sıcak önbellekle 100 ms altında açılan, ~173 KB (gzip; ~553 KiB ham) kritik paketli, İstanbul otobüs ve Metrobüs için taviz vermeyen bir gerçek zamanlı araçtır.

Pazarlığa kapalı dört ilke:

- **🚫 Sıfır Reklam & İzleyici.** Reklam ağı, analitik izleyici veya cihaz parmak izi yok. Hesap ve kullanıcı veritabanı yok.
- **🔓 Kamu Verisine Abonelik Duvarı Yok.** Belediyenin açık varış verisi herkesindir. Hiçbir özellik "Premium" aboneliğin arkasına kilitlenmez ve kilitlenmeyecek.
- **📡 Sahte "Canlı" Simülasyon Yok.** Canlı GPS verisi yoksa tarifeden türetilmiş hareketli bir araç çizilmez ve "yapay zekâ ile canlı takip" diye pazarlanmaz. Canlı GPS, henüz kalkmamış tarifeli seferler ve yaşı gösterilen eski (son bilinen) konumlar açıkça ayrıştırılır.
- **⚡ Sıfır Şişkinlik.** ~72 ms sıcak önbellek açılışı, ~173 KB (gzip) kritik paket. Masaüstü, iOS, Android ve tuşlu telefonlarda (Qin F22) aynı akıcılık. Uygulama aslında bir web sitesi (**PWA**): telefonda neredeyse hiç yer kaplamaz.

Uygulama içinde **Ayarlar → Hakkında** (`/settings/about`) bu ilkeleri ve **Veri Dürüstlüğü Rehberi**'ni (Canlı GPS, Tarife / Depardan Çıkmadı, Yol Bilgisayarı Uyarısı, Önbellek & Kesinti Bildirimi) gösterir.

Üç depoluk açık ekosistemin ön yüzüdür:
[**iett-pwa**](https://github.com/pcislocked/iett-pwa) (bu depo) ·
[iett-middle](https://github.com/pcislocked/iett-middle) (hibrit API + `/mcp` sunucusu) ·
[iett-hacs](https://github.com/pcislocked/iett-hacs) (Home Assistant entegrasyonu, v2.2.0)

Çalışır durumda bir [**iett-middle**](https://github.com/pcislocked/iett-middle) API sunucusu gerektirir.

### 📸 Ekran Görüntüleri

<table>
  <tr>
    <td align="center" width="33%"><img src="docs/screenshots/01-home-amoled.webp" alt="Ana ekran AMOLED" width="220" /><br /><sub><b>Ana Ekran (AMOLED)</b></sub></td>
    <td align="center" width="33%"><img src="docs/screenshots/10-bus-eta-sheet.webp" alt="Canlı araç detay kartı" width="220" /><br /><sub><b>Canlı Araç Detayı</b></sub></td>
    <td align="center" width="33%"><img src="docs/screenshots/22-fleet-map-citywide.webp" alt="İstanbul canlı filo haritası" width="220" /><br /><sub><b>Canlı Filo (6.959 araç)</b></sub></td>
  </tr>
</table>

👉 **[Tüm ekran görüntüleri galerisini incele (29 görsel, 7 kategori) →](docs/SCREENSHOTS.md)**

---

### 🌟 Özellikler

**Hız ve veri**

- **⚡ Akışlı Ana Sayfa paketi.** Sabitlenen duraklar, favoriler, son aramalar ve duyurular `<head>` içinden başlatılan, ekranda görünen kartları önceliklendiren NDJSON akışıyla (`/v1/home/bundle/stream`) gelir; satırlar hazır oldukça ekrana düşer. Eski sunucularda `/v1/home/bundle` ve tekil sorgulara kontrollü geri dönüş yapılır, 429 veya geçici kesintide satır başına tekrar isteği başlatılmaz.
- **🧭 3 kademeli varış yoğunluğu.** `Ferah` / `Standart` / `Kompakt` düzenleriyle durak panosunu ekranınıza göre ayarlayın.
- **📊 Standart telemetri ızgarası.** Araç kartlarında tutarlı hız, konum zamanı ve mesafe alanları; ayrıca kapasite bilgisi ve klima, Wi-Fi, USB, engelli erişimi ile **bisiklet** olmak üzere 5 donanım çipi.
- **🛰️ Dürüst durum rozetleri.** Tıklanabilir gerçek `DEPAR` rozetleri (yinelenen `_D0` kayıtları bastırılır), henüz kalkmamış tarifeli seferler için açık etiket ve bildirilen durak ilerlemesi durduğunda güzergah bölümüne duyarlı bekleme/süre eşikleriyle **takılı yol bilgisayarı** tespiti.
- **📜 Bildirimsel hat kuralları.** Ring, varyant ve özel hat davranışları `public/route-rules.json` içinde canlı güncellenebilir bildirimsel JSON kuralları olarak tanımlanır; uygulama paketinde yedek varsayılanlar bulunur.

**Gezinme**

- **🔍 `/search` omnibox.** Hat kodu, durak adı, durak numarası, `#durak_kodu`, plaka (`34 HO 1900` biçimi, boşluk/tire bağımsız), kapı numarası veya yapıştırılan `iett.istanbul` bağlantısı tek kutuda.
- **🚇 Metrobüs.** İstasyon bazlı iki yönlü varış tahminleri, sefer sıklığı özeti ve duyurular.
- **🗺️ Canlı filo haritası.** Tüm filo veya seçili hat, görünür alanda durak arama, uydu/harita katmanları.
- **📌 Sabitlenen duraklar & ❤️ favoriler.** Açılır açılmaz canlı kartlar.
- **📱 Tuşlu telefon & D-pad.** Tüm arayüz ok tuşlarıyla gezilebilir; harita kontrolü, konum seçici ve 240 px QVGA ekranlar desteklenir.
- **🖥️ Kiosk ve pano modu.** Kilitli durak/hat panoları ve iframe gömme ([kılavuz](docs/EMBED_KIOSK.md)).

**Uygulama**

- **🎨 Açık / Koyu / AMOLED temaları**, dil seçimi (TR/EN + `ku` Braille easter egg), haptik geri bildirim ve ekranı açık tutma.
- **📝 Kategorili `/changelog`.** Keep a Changelog biçiminde sürüm notları; geri alınmış (rollback) sürümler algılanır.
- **💾 Tam yedekleme.** Tüm yerel veriyi tek JSON dosyasına aktarın/geri yükleyin; içe aktarım doğrulanır. Onaylı sıfırlama çevrimdışı açılış dosyalarını korur.
- **📲 Yüklenebilir PWA & Web Share Target.** İşletim sistemi paylaşım menüsünden gelen `iett.istanbul` bağlantıları doğrudan ilgili sayfada açılır.
- **🔒 Araç detayı (`arac.iett.gov.tr`).** Kapı koduyla araç profili, geçmiş/gelecek görev çizelgesi.

---

### 🛠️ Mimari

- **Core:** React 18 + Vite + TypeScript 5
- **Styling:** Tailwind CSS v3 + semantik tema token'ları (Açık/Koyu/AMOLED)
- **Maps:** Leaflet + react-leaflet 4, CARTO Voyager/Dark Matter ve Esri World Imagery
- **PWA:** `vite-plugin-pwa` (Service Worker, Manifest, Web Share Target, harita karo önbelleği)
- **Veri:** `iett-middle` REST + NDJSON akışı, TanStack Query, `AbortController`
- **Bütçe koruması:** `scripts/verify-home-bundle.mjs` her derlemede Ana Sayfa kritik paketini denetler; ağır ekranlar tembel yüklenir.

---

### 📱 Ekranlar & Rotalar

| Rota | Açıklama |
|---|---|
| `/` | **Ana Sayfa** — Sabitlenen duraklar, favoriler, yakın duraklar, son aramalar (NDJSON akışı) |
| `/search` | **Arama** — Hat, durak, `#durak_kodu`, plaka, kapı no ve `iett.istanbul` bağlantıları |
| `/stops/:dcode` | **Durak Panosu** — Canlı varışlar, hat filtresi, yoğunluk seçimi, ekranı açık tutma |
| `/routes/:hatKodu` | **Hat Sayfası** — Canlı araç haritası, ring/varyant seçimi, tarife, duyurular, sıralı duraklar |
| `/metrobus` | Duraklar, sefer sıklığı, duyurular ve hatlar. `?station=1` ilk istasyonu açar. |
| `/routes/UK` | UK ringi ve kısa seferler. Eski `/uzuncayir` bağlantısı buraya yönlenir. |
| `/map` | **Filo Haritası** — Hat/plaka filtreli canlı takip ve bölgesel durak arama |
| `/nearby` | **Yakın Duraklar** — Mesafe rozetleri ve tek seferlik konum seçici |
| `/favorites`, `/pinned` | **Favoriler** ve **Sabitlenen Duraklar** |
| `/arac-sorgu`, `/arac/bus/:kapino` | **Araç Sorgulama** ve **Araç Detayı** |
| `/announcements` | **Duyurular** — Resmi duyurular, sefer uyarıları, ücret tarifesi |
| `/changelog` | **Sürüm Notları** — Kategorili, iki dilli, rollback algılamalı |
| `/settings` | **Ayarlar** merkezi |
| `/settings/:section` | `appearance` \| `stop` \| `map` \| `advanced` \| `language` \| `about` \| `diagnostics` (Geliştirici Modu) |
| `/embed/stops/:dcode`, `/embed/routes/:hatKodu` | Durak ve hat panoları. Etkileşim için `?interactive=1`. |
| `/share-target` | **Web Share Target** — Paylaşılan bağlantıları ilgili sayfaya yönlendirir |
| `/privacy` | **Gizlilik Politikası** |
| `?kiosk=1` | **Kiosk Modu** — Durak sayfasını dokunulmaz bilgi ekranına çevirir |

---

### 🚀 Geliştirme

```bash
cp .env.example .env
npm install
npm run dev
```

Çalışan bir `iett-middle` sunucusu gerektirir (varsayılan: `http://localhost:8000`). Vite geliştirme sunucusu `/v1/*` isteklerini iett-middle'a yönlendirir.

```bash
npm run typecheck    # TypeScript tip kontrolü
npm run lint         # ESLint (--max-warnings 0)
npm test             # Vitest birim ve bileşen testleri
npm run build        # Derleme + Ana Sayfa paket bütçesi denetimi
```

### 📦 Docker

Çok aşamalı Dockerfile statik dosyaları derler ve Nginx ile sunar:

```bash
docker build -t iett-pwa:latest .
docker run --rm -p 8080:80 iett-pwa:latest
```

---

### ⚖️ Lisans & Gizlilik (KVKK)

- **Veri Kaynağı Atfı:** Bu proje İstanbul Büyükşehir Belediyesi (İBB) açık verilerini kullanmaktadır.  
  [İBB Açık Veri Lisansı](https://data.ibb.gov.tr/license) uyarınca:  
  > **Atıf 4.0 Uluslararası (CC BY 4.0) kapsamında lisanslanan kamu sektörü bilgilerini içerir.**
- **Gizlilik Politikası & KVKK:** Üyelik ve kullanıcı veritabanı yoktur. Ayrıntılar:  
  [Uygulama içi gizlilik politikası](https://iett.pcislocked.net/privacy) · [GitHub dokümanı](docs/PRIVACY_POLICY.md)

---

## 🇬🇧 English

**An ad-free, tracker-free, real-time instrument for Istanbul's bus and Metrobüs network.** Open a stop and answer *"Should I board this one or wait?"* in seconds. No app store, no account, no subscription.

[**Open the app →**](https://iett.pcislocked.net/)

### 🎯 Why This Exists & Design Principles

IETT retired its battle-tested Mobiett app and replaced it with *Otobüsüm Nerede*, built by a third-party agency. It couldn't clear the lowest bar. `iett-pwa` started as a solo response; today it is an uncompromising real-time instrument with sub-100 ms warm-cache boots and a ~173 KB gzipped (~553 KiB raw) critical bundle for Istanbul buses and Metrobüs.

Four non-negotiable principles:

- **🚫 Zero Ads & Trackers.** No ad networks, no analytics trackers, no device fingerprinting. No accounts, no user database.
- **🔓 No Paywalls on Public Data.** Public municipal arrival feeds belong to everyone. Nothing is, or will be, locked behind a "Premium" subscription.
- **📡 Zero Fake "Live" Simulations.** Without a live GPS feed, no timetable-interpolated vehicle is animated or marketed as "AI live tracking". Live GPS, scheduled pre-departure trips and stale last-known positions (with their age shown) are explicitly distinguished.
- **⚡ Zero Bloat.** ~72 ms warm-cache boot, ~173 KB gzipped critical bundle. Equally smooth on desktop, iOS, Android and keypad phones (Qin F22). The "app" is a website (**PWA**) that takes up virtually no storage.

In the app, **Settings → About** (`/settings/about`) presents these principles and a **Data Honesty Guide** (Live GPS, Scheduled / Not Yet Departed, Onboard Computer Warning, Cache & Outage Transparency).

Frontend of a three-repository open ecosystem:
[**iett-pwa**](https://github.com/pcislocked/iett-pwa) (this repo) ·
[iett-middle](https://github.com/pcislocked/iett-middle) (hybrid API + `/mcp` server) ·
[iett-hacs](https://github.com/pcislocked/iett-hacs) (Home Assistant integration, v2.2.0)

Requires a running [**iett-middle**](https://github.com/pcislocked/iett-middle) API backend.

### 📸 Screenshots

👉 **[Browse the full Screenshot Gallery (29 images across 7 categories) →](docs/SCREENSHOTS.md)**

---

### 🌟 Features

**Speed and data**

- **⚡ Streaming Home bundle.** Pinned stops, favorites, recent searches and notices arrive over a viewport-prioritized NDJSON stream (`/v1/home/bundle/stream`) kicked off from `<head>`; rows render as they land. Older servers fall back to `/v1/home/bundle` and individual requests in a controlled way, and a 429 or temporary outage never triggers per-row retries.
- **🧭 3-tier arrival density.** `Cozy` / `Standard` / `Compact` layouts fit the stop board to your screen.
- **📊 Standardized telemetry grid.** Consistent speed, GPS time and distance fields on vehicle cards, capacity info, and 5 amenity chips: AC, Wi-Fi, USB, accessibility and **bicycle**.
- **🛰️ Honest state badges.** Clickable true `DEPAR` badges (duplicate `_D0` entries suppressed), explicit labels for scheduled trips that haven't departed, and **stuck onboard computer** detection using segment-aware dwell/age thresholds when reported stop progress stalls.
- **📜 Declarative route rules.** Ring, variant and special-route behavior is defined as live-updatable declarative JSON rules in `public/route-rules.json`, with bundled fallback defaults.

**Navigation**

- **🔍 `/search` omnibox.** Route codes, stop names, stop numbers, `#stop_code`, plates (`34 HO 1900` style, space/dash agnostic), door numbers or pasted `iett.istanbul` URLs in one box.
- **🚇 Metrobüs.** Per-station arrivals in both directions, frequency summaries and alerts.
- **🗺️ Live fleet map.** Whole fleet or a single route, viewport stop search, satellite/map layers.
- **📌 Pinned stops & ❤️ favorites.** Live cards the moment the app opens.
- **📱 Keypad & D-pad.** The entire UI is arrow-key navigable, including map control, location pickers and 240 px QVGA screens.
- **🖥️ Kiosk and display mode.** Locked stop/route boards and iframe embedding ([guide](docs/EMBED_KIOSK.md)).

**App**

- **🎨 Light / Dark / AMOLED themes**, language selection (TR/EN + `ku` Braille easter egg), haptics and screen wake lock.
- **📝 Categorized `/changelog`.** Keep a Changelog release notes with rollback detection.
- **💾 Full backup.** Export/import all local data as one validated JSON file. A confirmed reset preserves the offline app shell.
- **📲 Installable PWA & Web Share Target.** `iett.istanbul` links shared from the OS open straight in the right page.
- **🔒 Vehicle detail (`arac.iett.gov.tr`).** Door-code vehicle profile and past/upcoming mission timeline.

---

### 🛠️ Architecture

- **Core:** React 18 + Vite + TypeScript 5
- **Styling:** Tailwind CSS v3 + semantic theme tokens (Light/Dark/AMOLED)
- **Maps:** Leaflet + react-leaflet 4, CARTO Voyager/Dark Matter and Esri World Imagery
- **PWA:** `vite-plugin-pwa` (Service Worker, Manifest, Web Share Target, map tile cache)
- **Data:** `iett-middle` REST + NDJSON streaming, TanStack Query, `AbortController`
- **Budget guard:** `scripts/verify-home-bundle.mjs` checks the Home critical bundle on every build; heavy screens are lazy-loaded.

---

### 📱 Screens & Routes

| Route | Description |
|---|---|
| `/` | **Home** — Pinned stops, favorites, nearby stops, recent searches (NDJSON stream) |
| `/search` | **Search** — Routes, stops, `#stop_code`, plates, door numbers and `iett.istanbul` URLs |
| `/stops/:dcode` | **Stop Board** — Live arrivals, route filter, density picker, wake lock |
| `/routes/:hatKodu` | **Route Page** — Live bus map, ring/variant selector, timetable, notices, ordered stops |
| `/metrobus` | Stations, frequency, alerts and routes. `?station=1` opens the first station. |
| `/routes/UK` | Loop service and short trips. Legacy `/uzuncayir` links redirect here. |
| `/map` | **Fleet Map** — Route/plate-filtered live tracking with regional stop search |
| `/nearby` | **Nearby Stops** — Distance badges and one-time location picker |
| `/favorites`, `/pinned` | **Favorites** and **Pinned Stops** |
| `/arac-sorgu`, `/arac/bus/:kapino` | **Vehicle Lookup** and **Vehicle Detail** |
| `/announcements` | **Announcements** — Official notices, service alerts, fare table |
| `/changelog` | **Release Notes** — Categorized, bilingual, rollback-aware |
| `/settings` | **Settings** hub |
| `/settings/:section` | `appearance` \| `stop` \| `map` \| `advanced` \| `language` \| `about` \| `diagnostics` (Dev Mode) |
| `/embed/stops/:dcode`, `/embed/routes/:hatKodu` | Stop and route displays. Add `?interactive=1` for controls. |
| `/share-target` | **Web Share Target** — Routes shared links to the matching page |
| `/privacy` | **Privacy Policy** |
| `?kiosk=1` | **Kiosk Mode** — Turns a stop page into a non-interactive display |

---

### 🚀 Development & Build

```bash
cp .env.example .env
npm install
npm run dev
```

Requires a running `iett-middle` backend (default: `http://localhost:8000`).

```bash
npm run typecheck    # TypeScript type checks
npm run lint         # ESLint (--max-warnings 0)
npm test             # Vitest unit and component tests
npm run build        # Build + Home bundle budget check
```

### 📦 Docker

```bash
docker build -t iett-pwa:latest .
docker run --rm -p 8080:80 iett-pwa:latest
```

---

### ⚖️ License & Legal

- **Data Source Attribution:** Sourced from Istanbul Metropolitan Municipality (IBB) Open Data.  
  Under the [IBB Open Data License](https://data.ibb.gov.tr/license):  
  > **Contains public sector information licensed under CC BY 4.0.**
- **Privacy Policy & KVKK:** Zero accounts, zero user database. Full policy:  
  [In-app privacy policy](https://iett.pcislocked.net/privacy) · [GitHub document](docs/PRIVACY_POLICY.en.md)
