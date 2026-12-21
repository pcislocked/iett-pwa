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

`iett-pwa`, İETT'nin emektar Mobiett uygulamasını yayından kaldırmasının ardından üçüncü parti bir ajansa yaptırdığı *"Otobüsüm Nerede"* fiyaskosunu protesto amacıyla, tamamen yapay zeka kodlama araçları ve kişisel çaba ile tek başıma geliştirdiğim bağımsız ve açık kaynaklı bir otobüs takip uygulamasıdır.

Uygulama; durak/hat bazlı canlı araç takibi, bütün filoyu haritada görebilme, bir otobüse atanan geçmiş/gelecek seferleri görebilme, depar güzergahlarını inceleyebilme, ana ekrana durak sabitleyip sık kullandığınız durakları ve yakın duraklar ile o duraklara gelecek araçları uygulama açılır açmaz (ışık hızında) anında görme gibi özelliklerin yanı sıra genel olarak **performans ve günlük kullanımda hız odaklı** bir projedir.

Bir otobüs önünüze gelirken durağı açıp *"Buna binmeli miyim, yoksa beklemeli miyim?"* sorusunu birkaç saniye içinde cevaplayabilmek için tasarlandı. Üstelik bu hızı size uygulama mağazalarından yüklediğiniz hantal bir uygulama ile değil, **Progressive Web App (PWA)** teknolojisi ile sunuyoruz. "Uygulama" tamamen bir illüzyon; en başından beri kendini uygulama gibi gösteren bir web sitesi kullanıyorsunuz. PWA adı da oradan geliyor. Düzgün yapıldığı zaman mağaza uygulaması olmadan da hem ışık hızında hem de telefonda neredeyse hiç yer kaplamayan bir deneyim elde edilebiliyor.

Çalışır durumda bir [**iett-middle**](https://github.com/pcislocked/iett-middle) API sunucusu gerektirir.

Üç depoluk projenin ön yüz bileşenidir:
[**iett-pwa**](https://github.com/pcislocked/iett-pwa) (bu depo) ·
[iett-middle](https://github.com/pcislocked/iett-middle) (API proxy) ·
[iett-hacs](https://github.com/pcislocked/iett-hacs) (Home Assistant entegrasyonu)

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

### 🌟 Öne Çıkan Tüm Özellikler

**İlk açılış.** [Uygulamayı açın](https://iett.pcislocked.net/). İlk karttaki **Öyle yapalım o zaman** düğmesi tarayıcının yükleme penceresini veya tarayıcınıza uygun yönergeyi gösterir. İkinci adımda konumunuzu kullanabilir ya da **GPS Olmadan Devam Et → Anladım** ile haritadan seçeceğiniz bir konumu kullanabilirsiniz. Karşılama ekranını **Ayarlar → Gelişmiş** bölümünden tekrar açabilirsiniz.

**Metrobüs.** [Duraklar](https://iett.pcislocked.net/metrobus) ekranında hat adlarına dokunarak aynı duraktan geçen hatları karşılaştırın. İstasyonu açtığınızda iki yönün tahmini varışları yüklenir. [Sefer sıklığı](https://iett.pcislocked.net/metrobus?tab=frequency) tarifedeki kalkış aralıklarını özetler. Bir zaman dilimini açarak hatları, bir hattı açarak tüm kalkışları görebilirsiniz.

**UK ringi.** [UK](https://iett.pcislocked.net/routes/UK) sayfasında Kadıköy → Uzunçayır → Kadıköy tek döngüdür. Sıklık özeti kısa seferleri de kapsar. Tüm saatlerdeki yön etiketleri, yalnızca yolun bir bölümünü giden seferleri ayırt eder.

**Tuşlu cihazlar.** Yön tuşlarıyla **Haritaya gir** düğmesine gelin. OK ile haritayı etkinleştirin, oklarla kaydırın. Tekrar OK ile yakınlaştırma, uzaklaştırma ve görünür noktalar arasında gezinme seçeneklerini açın. Konum seçicide **Merkezi seç** seçeneği bulunur. Geri tuşu harita kontrolünden çıkar.

**Panolar.** [Kiosk ve iframe kılavuzu](docs/EMBED_KIOSK.md) örnek URL’ler, desteklenen seçenekler ve sorun giderme adımlarını içerir.

**Verilerinizi koruma.** Sıfırlamadan önce Ayarlar’dan JSON yedeğinizi dışa aktarın. Yedekte kayıtlı konum ve durak tercihleriniz bulunabilir. İçe aktarımda dosya doğrulanır. Onaylı sıfırlama, uygulama tercihlerini, geçmişi, favorileri, sabitlenenleri, araç oturumlarını ve API ile harita önbelleklerini temizler. Çevrimdışı açılış dosyaları korunur.

**Yenileme.** Ana sayfa, sabitlenen durakları, favorileri, son aramaları ve duyuruları tek pakette ister. Paket sınırını aşan görünür satırlar ayrı yüklenebilir. Eski bir sunucu 404 veya 405 döndürürse uygulama tekil sorgulara döner. 429 veya geçici bir kesinti durumunda her satır için tekrar istek başlatmaz.

- **📱 Yüklenebilir PWA & Web Share Target:** Sıfır mağaza yükü, anında açılma, 30 günlük harita karo önbelleklemesi, mobil/masaüstü ana ekrana eklenebilirlik ve işletim sistemi paylaşım menüsünden (`iett.istanbul` linklerini) doğrudan uygulama içinde açabilme (`/share-target`).
- **🚌 Araç Kapasite & Donanım İkonları:** Araç detayında ve geliş listelerinde klima (❄️), yolcu kapasitesi (👥) ve engelli erişilebilirliği (♿) donanımlarını anlık görme.
- **📌 Sabitlenmiş Duraklar:** Sık kullandığınız durakları ana sayfaya sabitleme (📌) ve tek dokunuşla canlı geliş sürelerini inceleme.
- **❤️ Favori Durak ve Hatlar:** Favori durak ve hatlarınızı favorilere ekleme (❤️) ve hızlı erişim panosu.
- **🔍 Tek Karakter Hat Arama & Akıllı Debounce:** 1 karakterli hat kodlarını (`1`, `2`, `E`) dahil tüm hatları, durak adlarını, 4+ haneli durak numaralarını veya yapıştırılan `iett.istanbul` bağlantılarını adaptif gecikme (`700ms`/`300ms`/`150ms`) ve anında `Enter` desteğiyle arama.
- **🔄 Ring Hat & Varyant Algılama:** Başlangıç ve bitiş durağı aynı olan dairesel (ring) hatları otomatik tespit ederek tepe durağıyla birlikte `🔄 Başlangıç > Tepe Noktası Ring` formatında anlaşılır gösterme.
- **📢 Resmi İETT Duyuruları & Ücret Tarifesi:** İETT'nin kurumsal duyurularını, hat bazlı sefer uyarılarını ve güncel toplu ulaşım ücret tarifesini uygulama içinden (`/announcements`) inceleme.
- **🗺️ Canlı Filo Haritası & Standart Plaka Arama:** Tüm İstanbul otobüs filosunu veya belirli bir hattın araçlarını harita katmanlarında canlı izleme; kapı kodu veya standart TR plaka (`34 HO 1900`) formatıyla boşluk/tire bağımsız araç bulma.
- **📍 Haritada Bölgesel Durak Arama:** Harita ekranında (`/map`) yakınlaşınca beliren yüzen butonla ekrandaki tüm durakları tek tıkla arayıp kırmızı pinlerle haritada gösterme.
- **🎯 Tek Seferlik Mock Konum Seçici:** Yakın Duraklar ekranında (`/nearby`) GPS izni beklenmeden haritaya dokunarak tek seferlik özel konum seçebilme ve tek tıkla GPS'e sıfırlayabilme.
- **Kiosk modu.** Durak ve hat panoları varsayılan olarak kilitlidir. Tarayıcı izin verirse ekranı 30 dakikaya kadar açık tutmayı dener.
- **🖱️ Masaüstü Fareyle Tut-Sürükle & Tekerlek Kaydırması:** PC tarayıcılarında hat filtreleme şeritlerini ve zaman çubuklarını fareyle tut-sürükle ile kaydırabilme ve dikey tekerlek hareketini yatay kaydırmaya çevirme.
- **⚙️ Özelleştirilebilir Ayarlar & Tam Yedekleme (Schema v2):** Tema (AMOLED/Koyu/Açık), dil (TR/EN + `ku` Braille easter egg), ekranı açık tutma (Screen Wake Lock - 30 dk güvenlik zaman aşımı), dokunsal geri bildirim (Haptik) ve tüm uygulama verilerini (`BackupDataV2`) tek dosyada dışa/içe aktarma.
- **📱 Tuşlu Telefon (Qin F22) & D-Pad Gezinme Desteği:** Donanım ok tuşlarıyla (`useDpadNavigation`) tam odak gezinmesi, 240px QVGA ekranlar için daralan alt çubuk ve eski Android WebView'lar için `.app-shell` yükseklik koruması.
- **⏱️ Durak & ARAÇ Canlı Zaman Çubuğu (`StopTimebar`):** 20s otomatik yenilemeli canlı geliş panosu, hem durak hem de ARAÇ detay sayfasında (`DD-MM-YYYY` destekli) canlı saniye sayacı ve 3 kademeli zaman damgası bilgi penceresi (`TimestampInfoModal`).
- **🔒 Araç Detay & Oturum Altyapısı (`arac.iett.gov.tr`):** Kapı kodu ile araca özel oturum oluşturma, otomatik OCR captcha çözümü / manuel captcha modalı, araç teknik profili (marka, model yılı, kapasite, garaj kodu, yazılım sürümü), geçmiş ve gelecek görev/sefer zaman çizelgesi.

---

### 🛠️ Teknoloji Yığını (Stack)

- **Core:** React 18 + Vite + TypeScript
- **Styling:** Vanilla CSS + Tailwind CSS (özel tema token'ları)
- **Maps:** Leaflet + react-leaflet + CARTO Voyager/Dark Matter basemaps and Esri World Imagery satellite tiles
- **PWA:** `vite-plugin-pwa` (Service Worker, Web App Manifest, Web Share Target, Workbox Tile Cache)
- **Animations:** Framer Motion (Modal & Backdrop transition)
- **API Client:** `iett-middle` REST API (Fetch + AbortController stabilization)

---

### 📱 Ekranlar & Sayfalar

| Rota | Açıklama |
|---|---|
| `/` | **Ana Sayfa** — Hızlı arama, sabitlenmiş duraklar, yakın duraklar, hızlı erişim ve son aramalar |
| `/search` | **Arama** — Hat kodu, durak adı, 4+ haneli durak numarası ve paylaşılan bağlantı araması |
| `/stops/:dcode` | **Durak Panosu** — Canlı tahmini gelişler, alt hat filtre ribbon'ı, Screen Wake Lock, max GPS zaman damgası ve duyuru barı |
| `/routes/:hatKodu` | **Hat Sayfası** — Canlı otobüs konumu haritası, ring/varyant seçimi, sefer saatleri, aksama duyuruları ve sıralı duraklar |
| `/metrobus` | Duraklar, sefer sıklığı, duyurular ve hatlar. `?station=1` ilk istasyonu açar. |
| `/routes/UK` | UK ringi ve kısa seferler. Eski `/uzuncayir` bağlantısı bu sayfaya yönlenir. |
| `/embed/stops/:dcode`, `/embed/routes/:hatKodu` | Durak ve hat panoları. Etkileşim için `?interactive=1` ekleyin. |
| `/settings/:section` | `appearance`, `stop`, `map`, `advanced` veya `language` |
| `/nearby` | **Yakın Duraklar** — Koordinata en yakın durakları harita ve mesafe rozetleriyle listeleme, tek seferlik konum seçici |
| `/favorites` | **Favoriler** — Hızlı erişim için kaydedilmiş favori durak ve hat listesi |
| `/pinned` | **Sabitlenmiş Duraklar** — Ana ekranda canlı kart olarak gösterilecek durakları yönetme |
| `/arac-sorgu` | **Araç Sorgulama** — Kapı kodu veya plaka ile araç arama ve filo filtreleme |
| `/arac/bus/:kapino` | **Araç Detay Paneli** — Otobüsün teknik donanımları, güncel canlı konumu ve geçmiş/gelecek sefer çizelgesi |
| `/announcements` | **Duyurular & Uyarılar** — Resmi `iett.istanbul` duyuruları, genel sefer uyarıları ve güncel ücret tarifesi |
| `/share-target` | **Web Share Target** — Paylaşılan İETT bağlantılarını otomatik olarak ilgili hat veya durak sayfasına yönlendirir |
| `/map` | **Filo Haritası** — Hat/plaka filtreli tam ekran canlı otobüs takibi ve bölgesel durak arama kapsülü |
| `/changelog` | **Sürüm Geçmişi** — İki dilli sürüm notları ve güncelleme geçmişi |
| `/settings` | **Ayarlar** — Tema, dil, zaman barı formatı, ekranı açık tutma, haptik geri bildirim, GPS/sahte konum ve v2 tam yedekleme |
| `?kiosk=1` | **Akıllı Durak Kiosk Modu** — Herhangi bir durak sayfasını tam ekran, dokunulmaz bilgilendirme ekranına dönüştürür |

---

### 🚀 Geliştirme (Development)

```bash
cp .env.example .env
npm install
npm run dev
```

Çalışan bir `iett-middle` sunucusu gerektirir (varsayılan: `http://localhost:8000`).  
Vite geliştirme sunucusu, `/v1/*` isteklerini otomatik olarak iett-middle URL'sine yönlendirir.

```bash
npm run typecheck    # TypeScript tip kontrolü
npm run lint         # ESLint kontrolü (--max-warnings 0)
npm test             # Vitest birim ve bileşen testleri
```

---

### 📦 Derleme & Docker Deployment

#### Statik Derleme (Build):
```bash
npm run build
npm run preview
```

#### Docker:
Statik dosyaları derlemek ve Nginx ile sunmak için çok aşamalı (multi-stage) Dockerfile kullanır:

```bash
docker build -t iett-pwa:latest .
docker run --rm -p 8080:80 iett-pwa:latest
```

---

### ⚖️ Lisans & Gizlilik (KVKK)

- **Veri Kaynağı Atfı:** Bu proje İstanbul Büyükşehir Belediyesi (İBB) açık verilerini kullanmaktadır.  
  [İBB Açık Veri Lisansı](https://data.ibb.gov.tr/license) uyarınca:  
  > **Atıf 4.0 Uluslararası (CC BY 4.0) kapsamında lisanslanan kamu sektörü bilgilerini içerir.**
- **Gizlilik Politikası & KVKK:** Üyelik ve veritabanı bulunmamaktadır. Detaylı KVKK ve veri işleme politikası için:  
  [Uygulama içi gizlilik politikası](/privacy) · [GitHub dokümanı](docs/PRIVACY_POLICY.md)

---

## 🇬🇧 English

`iett-pwa` is an open-source, lightning-fast bus tracking web application built out of pure frustration when Istanbul's municipal transit authority (IETT) shut down its battle-tested legacy app (*Mobiett*) and replaced it with a third-party agency bloatware disaster called *"Otobüsüm Nerede"*. Built entirely solo using modern AI coding tools and sheer willpower, it is designed for maximum performance, minimal footprint, and zero store bloat.

The app features stop & route live bus tracking, full fleet map view, past/upcoming bus mission timelines, depar route inspects, pinned stops on the home screen, and instant arrival ETAs the split second you open the app.

It is engineered to answer one critical real-world question in a few seconds as a bus approaches your stop: **"Should I hop on this bus right now, or wait for the next one?"**

Instead of forcing users to download heavy, bloated native apps from app stores, `iett-pwa` delivers this speed using **Progressive Web App (PWA)** technology. The "app" is actually a clever illusion — you've been using a website disguised as a native app all along! That's where the name PWA comes from. When built properly, it delivers a blazingly fast experience while taking up virtually **zero storage space** on your phone.

Requires a running [**iett-middle**](https://github.com/pcislocked/iett-middle) API backend server.

Frontend component of a three-repository stack:
[**iett-pwa**](https://github.com/pcislocked/iett-pwa) (this repo) ·
[iett-middle](https://github.com/pcislocked/iett-middle) (API proxy) ·
[iett-hacs](https://github.com/pcislocked/iett-hacs) (Home Assistant integration)

### 📸 Screenshots

👉 **[Browse the full Screenshot Gallery (29 images across 7 categories) →](docs/SCREENSHOTS.md)**

---

### 🌟 Full Feature List

**First visit.** Open [the app](https://iett.pcislocked.net/). The first card offers installation or browser-specific instructions. Choose GPS or confirm the default location in step two. You can pick a different point in Settings and replay the welcome screen under Advanced. On a development server over plain HTTP, installation may be unavailable.

**Choosing a service.** Compare coverage at [Metrobüs stations](https://iett.pcislocked.net/metrobus), then expand a station for arrival estimates in both directions. [Frequency](https://iett.pcislocked.net/metrobus?tab=frequency) summarizes scheduled departures. Choose a period and then a line for its full timetable. The [UK route](https://iett.pcislocked.net/routes/UK) follows one loop through Uzunçayır. Its full timetable marks trips that cover only part of the loop.

**Keyboard and D-pad.** Focus **Enter map**, press OK, and pan with the arrows. Press OK again to choose zoom, visible stops and buses, or the center point in a location picker. Use the arrows to cycle, OK to select and Back to leave map controls. The [display guide](docs/EMBED_KIOSK.md) covers locked and interactive boards.

**Backups and reset.** Export a JSON backup from Settings before resetting. Keep it private because it may contain saved locations and stop preferences. Imports are validated before writing. A confirmed reset clears app preferences, history, favorites, pins, vehicle sessions and runtime API and map caches. The offline app shell is preserved.

**Home refresh.** Home requests saved rows, nearby stops and notices together. Visible rows beyond the bundle limits can load separately. Older servers returning 404 or 405 trigger individual requests. A 429 or temporary outage does not trigger a retry for each row.

- **📱 Installable PWA Experience & Web Share Target:** Mobile/desktop home-screen installation, 30-day offline map tile caching, zero store overhead, and OS-level link sharing support (`/share-target`).
- **🚌 Vehicle Amenities & Capacity:** Live indicators for AC (❄️), passenger capacity (👥), and disability accessibility (♿) on vehicle detail sheets and arrival lists.
- **📌 Pinned Stops:** Pin your daily stops for one-tap live arrival access right on the home page.
- **❤️ Favorites:** Pin & manage your favorite routes and stops for fast access.
- **🔍 Recent Searches & Smart Search:** Search by route code (e.g. `14M`), stop name, or 4+ digit stop code; automatically stores recent searches.
- **🔄 Ring Route & Variant Detection:** Automatically identifies circular routes and formats them intuitively as `🔄 Start > Peak Turnaround Ring`.
- **📢 Official Announcements & Fare Table:** Access municipal announcements, line disruptions, and official transit fares inside the app (`/announcements`).
- **🗺️ Live Fleet Map & Regional Stop Search:** Track the fleet live or search stops in the current viewport with a floating pill button (`/map`).
- **🎯 One-Time Location Picker:** Select custom coordinates on the map in Nearby Stops (`/nearby`) without waiting for GPS permissions.
- **Kiosk mode.** Stop and route boards are locked by default. Supported browsers can keep the screen awake for up to 30 minutes.
- **🖱️ Desktop Mouse Drag & Wheel Horizontal Scroll:** Fluid click-and-drag and vertical wheel translation for ribbons and timebars on desktop browsers.
- **⚙️ Fully Customizable Settings & Schema v2 Backup:** Easily adjust themes (AMOLED/Dark/Light), languages (TR/EN + `ku` Braille easter egg), refresh intervals, wake lock, haptics, and export/import all local settings via `BackupDataV2`.
- **📱 Keypad Phone (Qin F22) & D-Pad Navigation:** Full arrow-key focus movement (`useDpadNavigation`), narrow <360px AppBar compaction, and `.app-shell` viewport fallbacks for legacy Android WebViews.
- **⏱️ Arrivals Board & Max GPS Timestamp:** Live arrivals with max valid GPS timestamp detection (`maxGpsTime`), stale data warnings (>5 min), and 4 dynamic announcement banner states.
- **🔒 Vehicle Profile & Captcha Engine (`arac.iett.gov.tr`):** Per-vehicle session creation, automated OCR captcha solving / manual captcha fallback, vehicle specs, and past/upcoming mission timelines.
- **📍 Location Privacy & Mock Location:** Optional GPS integration with built-in fallback to mock location or manual map pin placement if location access is denied.

---

### 🛠️ Tech Stack

- **Core:** React 18 + Vite + TypeScript
- **Styling:** Vanilla CSS + Tailwind CSS (custom theme tokens)
- **Maps:** Leaflet + react-leaflet + CARTO Voyager/Dark Matter basemaps and Esri World Imagery satellite tiles
- **PWA:** `vite-plugin-pwa` (Service Worker, Web App Manifest, Web Share Target, Workbox Tile Cache)
- **Animations:** Framer Motion
- **API Client:** `iett-middle` REST API (Fetch + `AbortController` stabilization)

---

### 📱 Screens & Pages

| Route | Description |
|---|---|
| `/` | **Home** — Quick search, pinned stops, nearby stops, quick access, and recent searches |
| `/search` | **Search** — Search by route code, stop name, 4+ digit stop ID, or pasted IETT URL |
| `/stops/:dcode` | **Stop Board** — Live arrival ETAs, bottom route filter ribbon, Wake Lock, max GPS timestamp, and announcements |
| `/routes/:hatKodu` | **Route Page** — Live bus map, ring/variant selector, departure schedule, disruption notices, and ordered stops |
| `/nearby` | **Nearby Stops** — Closest stops with map, distance badges, and one-time location picker |
| `/favorites` | **Favorites** — Saved favorite stops and routes for quick access |
| `/pinned` | **Pinned Stops** — Manage stops pinned as live cards on the Home page |
| `/arac-sorgu` | **Vehicle Lookup** — Search fleet by door code or TR plate |
| `/arac/bus/:kapino` | **Vehicle Detail Panel** — Specs, live location, and past/upcoming mission timeline |
| `/announcements` | **Announcements & Fares** — Official `iett.istanbul` notices, service alerts, and fare table |
| `/share-target` | **Web Share Target** — Automatically routes shared IETT links to the corresponding stop or route |
| `/map` | **Fleet Map** — Fullscreen fleet tracker filtered by route/plate with regional stop search |
| `/metrobus` | Stations, frequency, alerts and links to individual routes. `?station=1` opens the first station. |
| `/routes/UK` | Loop service and short trips. Legacy `/uzuncayir` links redirect here. |
| `/embed/stops/:dcode`, `/embed/routes/:hatKodu` | Stop and route displays. Add `?interactive=1` to enable controls. |
| `/settings/:section` | `appearance`, `stop`, `map`, `advanced` or `language` |
| `/changelog` | **Changelog** — Bilingual release notes and version history |
| `/settings` | **Settings** — Theme, language, timebar format, wake lock, haptics, mock GPS, and v2 full backup |
| `?kiosk=1` | **Smart Display Kiosk Mode** — Turns any stop page into a non-interactive public display board |

---

### 🚀 Development & Build

```bash
cp .env.example .env
npm install
npm run dev
```

Requires a running `iett-middle` backend instance (default: `http://localhost:8000`).

```bash
npm run typecheck    # TypeScript type checks
npm run lint         # ESLint checks (--max-warnings 0)
npm test             # Vitest unit and component tests
```

#### Static Build:
```bash
npm run build
npm run preview
```

### 📦 Docker Deployment

```bash
docker build -t iett-pwa:latest .
docker run --rm -p 8080:80 iett-pwa:latest
```

---

### ⚖️ License & Legal

- **Data Source Attribution:** Sourced from Istanbul Metropolitan Municipality (IBB) Open Data.  
  Under the [IBB Open Data License](https://data.ibb.gov.tr/license):  
  > **Contains public sector information licensed under CC BY 4.0.**
- **Privacy Policy & KVKK:** Zero accounts, zero user database. Full data & privacy policy:  
  [In-app privacy policy](/privacy) · [GitHub document](docs/PRIVACY_POLICY.en.md)

