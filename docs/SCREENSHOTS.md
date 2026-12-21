# 📸 iett-pwa Ekran Görüntüleri Galerisi / Screenshot Gallery

[🇹🇷 Türkçe](#türkçe-içindekiler) · [🇬🇧 English](#english-contents) · [← README](../README.md)

---

### <a id="türkçe-içindekiler"></a>🇹🇷 İçindekiler
1. [Ana Ekran & Temalar (AMOLED · Koyu · Açık)](#1-ana-ekran--temalar--home--themes)
2. [Durak Ekranı, Canlı Varışlar & Filtreleme](#2-durak-ekranı-canlı-varışlar--filtreleme--stop-view-live-arrivals--filtering)
3. [Canlı Araç Detayı, Filo & Veri Tazeliği](#3-canlı-araç-detayı-filo--veri-tazeliği--live-vehicle-detail-fleet--data-freshness)
4. [Metrobüs Koridoru](#4-metrobüs-koridoru--metrobüs-corridor)
5. [Hat Detay, Tarife & Güzergah Varyantları](#5-hat-detay-tarife--güzergah-varyantları--route-details-timetables--variants)
6. [Canlı Filo Haritası & Yakın Duraklar](#6-canlı-filo-haritası--yakın-duraklar--live-fleet-map--nearby-stops)
7. [Arama, Favoriler, Sabitlenenler, Duyurular & Ayarlar](#7-arama-favoriler-sabitlenenler-duyurular--ayarlar--search-favorites-pinned-announcements--settings)

### <a id="english-contents"></a>🇬🇧 Contents
1. [Home & Themes (AMOLED · Dark · Light)](#1-ana-ekran--temalar--home--themes)
2. [Stop View, Live Arrivals & Filtering](#2-durak-ekranı-canlı-varışlar--filtreleme--stop-view-live-arrivals--filtering)
3. [Live Vehicle Detail, Fleet & Data Freshness](#3-canlı-araç-detayı-filo--veri-tazeliği--live-vehicle-detail-fleet--data-freshness)
4. [Metrobüs Corridor](#4-metrobüs-koridoru--metrobüs-corridor)
5. [Route Details, Timetables & Variants](#5-hat-detay-tarife--güzergah-varyantları--route-details-timetables--variants)
6. [Live Fleet Map & Nearby Stops](#6-canlı-filo-haritası--yakın-duraklar--live-fleet-map--nearby-stops)
7. [Search, Favorites, Pinned Stops, Announcements & Settings](#7-arama-favoriler-sabitlenenler-duyurular--ayarlar--search-favorites-pinned-announcements--settings)

---

## 1. Ana Ekran & Temalar / Home & Themes

> Sabitlenmiş duraklar, yakındaki duraklar ve canlı varış özetleri ilk açılışta (~0.3–0.4 sn) üst durum göstergesiyle birlikte üç tema seçeneğinde anında yüklenir.  
> *Pinned stops, nearby stops, and live arrival summaries stream in immediately on cold start (~0.3–0.4s) across all three built-in themes.*

<table>
  <tr>
    <td align="center" valign="top" width="33%">
      <img src="screenshots/01-home-amoled.webp" alt="Ana ekran AMOLED tema" width="260" /><br />
      <b>AMOLED Tema</b><br />
      <sub>Gerçek <code>#000000</code> siyah arka plan üzerinde sabitlenen ve yakın durakların canlı süreleri.</sub><br />
      <sub><i>True-black AMOLED theme with pinned and nearby live stop ETAs.</i></sub>
    </td>
    <td align="center" valign="top" width="33%">
      <img src="screenshots/02-home-dark.webp" alt="Ana ekran Koyu tema" width="260" /><br />
      <b>Koyu Tema</b><br />
      <sub>Koyu gri yüzeyler, renk kodlu varış dakikaları ve açılış süresi göstergesi (<code>0.306s</code>).</sub><br />
      <sub><i>Dark theme with color-coded arrival minutes and cold-start indicator (<code>0.306s</code>).</i></sub>
    </td>
    <td align="center" valign="top" width="33%">
      <img src="screenshots/03-home-light.webp" alt="Ana ekran Açık tema" width="260" /><br />
      <b>Açık Tema</b><br />
      <sub>Gün ışığında yüksek okunabilirlik sunan açık tema görünümü (<code>0.327s</code>).</sub><br />
      <sub><i>High-contrast Light theme for daytime visibility (<code>0.327s</code>).</i></sub>
    </td>
  </tr>
</table>

---

## 2. Durak Ekranı, Canlı Varışlar & Filtreleme / Stop View, Live Arrivals & Filtering

> Uydu haritası, yaklaşan araçlar, hat bazlı anlık filtreleme, daraltılabilir harita/liste görünümü ve durak duyuruları tek ekranda.  
> *Satellite map, live arrivals, single-route filtering across map & alerts, collapsible map/list views, and stop metadata in one screen.*

<table>
  <tr>
    <td align="center" valign="top" width="33%">
      <img src="screenshots/04-stop-live-arrivals.webp" alt="Durak ekranı canlı varışlar" width="260" /><br />
      <b>Durak Ekranı (Bölünmüş Görünüm)</b><br />
      <sub>Uydu haritası, canlı araç listesi, kompakt zaman çubuğu ve alt kısımda hat filtreleri.</sub><br />
      <sub><i>Split stop view with satellite map, live arrivals, compact telemetry bar, and line filter chips.</i></sub>
    </td>
    <td align="center" valign="top" width="33%">
      <img src="screenshots/05-stop-route-filter.webp" alt="Tek hat filtresi" width="260" /><br />
      <b>Tek Hat Filtresi</b><br />
      <sub>Seçili hat için haritadaki araçlar, durak duyuruları ve yaklaşan seferler eşzamanlı filtrelenir.</sub><br />
      <sub><i>Single-line filter synchronizing map markers, announcements, and arrivals.</i></sub>
    </td>
    <td align="center" valign="top" width="33%">
      <img src="screenshots/06-stop-list-mode.webp" alt="Harita gizlenmiş tam liste" width="260" /><br />
      <b>Tam Liste Kipi</b><br />
      <sub>Harita tek dokunuşla daraltılarak aynı ekranda çok daha fazla yaklaşan sefer görüntülenir.</sub><br />
      <sub><i>Collapsed-map list mode fitting more upcoming departures on screen.</i></sub>
    </td>
  </tr>
  <tr>
    <td align="center" valign="top" width="33%">
      <img src="screenshots/07-stop-map-expanded.webp" alt="Genişletilmiş uydu haritası" width="260" /><br />
      <b>Genişletilmiş Uydu Haritası</b><br />
      <sub>Yaklaşan araçları geniş haritada izlerken canlı yenileme çubuğu ve hat filtreleri erişilebilir kalır.</sub><br />
      <sub><i>Expanded satellite map view keeping the live refresh bar and line filters accessible.</i></sub>
    </td>
    <td align="center" valign="top" width="33%">
      <img src="screenshots/08-stop-announcements.webp" alt="Durak hat duyuruları" width="260" /><br />
      <b>Durak Bazlı Hat Duyuruları</b><br />
      <sub>Duraktan geçen hatlara ait trafik, güzergah ve günlük sefer duyuruları doğrudan listede açılır.</sub><br />
      <sub><i>Expanded line-specific traffic and detour announcements right inside the stop screen.</i></sub>
    </td>
    <td align="center" valign="top" width="33%">
      <img src="screenshots/09-stop-info-modal.webp" alt="Durak bilgi penceresi" width="260" /><br />
      <b>Durak Bilgi Penceresi</b><br />
      <sub>Durak kodu, ilçe, kapalı/açık fiziki durum ve akıllı durak bilgileri.</sub><br />
      <sub><i>Stop metadata modal showing district, shelter type, and smart-stop status.</i></sub>
    </td>
  </tr>
</table>

---

## 3. Canlı Araç Detayı, Filo & Veri Tazeliği / Live Vehicle Detail, Fleet & Data Freshness

> Durağa yaklaşan otobüsün gerçek zamanlı konumu, mesafesi, hızı, donanım özellikleri, günlük sefer geçmişi ve uçtan uca zaman damgası şeffaflığı.  
> *Real-time vehicle telemetry, distance vector mini-map, onboard amenities, daily mission log, and end-to-end data freshness transparency.*

<table>
  <tr>
    <td align="center" valign="top" width="50%">
      <img src="screenshots/10-bus-eta-sheet.webp" alt="Canlı araç detay kartı" width="280" /><br />
      <b>Canlı Araç Detay Kartı</b><br />
      <sub>Mini uydu harita üzerinde durağa mesafe vektörü, tahmini varış, mesafe, hız, GPS yaşı ve donanım rozetleri (USB, Wi-Fi, Klima, Engelli).</sub><br />
      <sub><i>Live bus preview sheet with satellite mini-map, distance vector, ETA, speed, GPS age, and onboard amenity badges.</i></sub>
    </td>
    <td align="center" valign="top" width="50%">
      <img src="screenshots/13-data-freshness-modal.webp" alt="Zaman damgaları ve veri tazeliği" width="280" /><br />
      <b>Zaman Damgaları &amp; Veri Tazeliği</b><br />
      <sub><code>iett.istanbul</code> → <code>iett-middle</code> → <code>iett-pwa</code> hattı boyunca cihaz saati, TÜBİTAK NTP sunucu saati, önbellek ve canlı GPS yaşı + tek tıkla zorla yenileme.</sub><br />
      <sub><i>Multi-hop data freshness modal displaying device clock, NTP server time, cache age, live GPS age, and force-refresh.</i></sub>
    </td>
  </tr>
  <tr>
    <td align="center" valign="top" width="50%">
      <img src="screenshots/11-vehicle-fleet-detail.webp" alt="Araç filo detayı" width="280" /><br />
      <b>Araç Filo Detayı</b><br />
      <sub>Kapı kodu ve plaka üzerinden aracın canlı konumu, donanım kartları ve gün içindeki sefer kayıtları.</sub><br />
      <sub><i>Vehicle fleet detail view showing live map position, amenity cards, and daily trip history.</i></sub>
    </td>
    <td align="center" valign="top" width="50%">
      <img src="screenshots/12-vehicle-missions.webp" alt="Araç görev listesi" width="280" /><br />
      <b>Günlük Görev &amp; Sefer Durumları</b><br />
      <sub>Araca atanan <b>Tamamlandı</b>, <b>Aktif</b> ve <b>Bekliyor</b> durumundaki geçmiş/gelecek seferler.</sub><br />
      <sub><i>Vehicle mission schedule distinguishing completed, active, and upcoming assigned trips.</i></sub>
    </td>
  </tr>
</table>

---

## 4. Metrobüs Koridoru / Metrobüs Corridor

> Beylikdüzü Sondurak ↔ Söğütlüçeşme arasındaki 44 durak ve 10 Metrobüs hattı için özel koridor matrisi, saatlik sefer sıklığı özeti ve sefer duyuruları.  
> *Dedicated corridor matrix for all 44 stops and 10 Metrobüs lines, live time-band headway breakdown, and trip-level service alerts.*

<table>
  <tr>
    <td align="center" valign="top" width="33%">
      <img src="screenshots/14-metrobus-stops-matrix.webp" alt="Metrobüs durak matrisi" width="260" /><br />
      <b>Metrobüs Durak Matrisi</b><br />
      <sub>10 hattın (<code>34G</code>–<code>34U</code>) başlangıç/bitiş noktalarını renkli hat çizgileriyle gösteren etkileşimli diyagram.</sub><br />
      <sub><i>Interactive multi-line matrix showing stop coverage and endpoints across all 10 Metrobüs lines.</i></sub>
    </td>
    <td align="center" valign="top" width="33%">
      <img src="screenshots/15-metrobus-frequency.webp" alt="Metrobüs sefer sıklığı" width="260" /><br />
      <b>Aktif Saat Dilimi &amp; Sefer Sıklığı</b><br />
      <sub>İstanbul saatine göre aktif zaman aralığı (<code>ŞU AN</code>) ve her hat kodu için dakika bazında sefer aralığı.</sub><br />
      <sub><i>Active Istanbul time-band (<code>ŞU AN</code>) expanded with per-route headway intervals.</i></sub>
    </td>
    <td align="center" valign="top" width="33%">
      <img src="screenshots/16-metrobus-announcements.webp" alt="Metrobüs duyuruları" width="260" /><br />
      <b>Metrobüs Sefer Duyuruları</b><br />
      <sub>Hat kodu etiketli güncel iptal ve sefer değişikliği bildirimleri.</sub><br />
      <sub><i>Route-tagged Metrobüs trip cancellations and service notices.</i></sub>
    </td>
  </tr>
</table>

---

## 5. Hat Detay, Tarife & Güzergah Varyantları / Route Details, Timetables & Variants

> Canlı hat haritası, gün bazlı kalkış tarifesi, numaralı yan sefer notları, durak sırası ve gidiş/dönüş güzergah varyantı seçimi.  
> *Live route map, day-type timetables, numbered branch-trip notes, ordered stop list with live buses, and sub-route variant picker.*

<table>
  <tr>
    <td align="center" valign="top" width="33%">
      <img src="screenshots/17-route-map.webp" alt="Hat canlı haritası" width="260" /><br />
      <b>Hat Haritası</b><br />
      <sub>Uydu haritada gidiş/dönüş güzergah çizgisi, duraklar ve canlı araç konumları.</sub><br />
      <sub><i>Satellite route map with outbound/return paths, stops, and live vehicle markers.</i></sub>
    </td>
    <td align="center" valign="top" width="33%">
      <img src="screenshots/18-route-schedule.webp" alt="Hat tarifesi" width="260" /><br />
      <b>Kalkış Tarifesi</b><br />
      <sub>Aktif araç sayısı, hafta içi/cumartesi/pazar seçimi ve saatlik kalkış dakikaları.</sub><br />
      <sub><i>Timetable grid showing active vehicle count, day-type switcher, and hourly departure chips.</i></sub>
    </td>
    <td align="center" valign="top" width="33%">
      <img src="screenshots/19-route-branch-notes.webp" alt="Yan sefer notları" width="260" /><br />
      <b>Yan Sefer Notları</b><br />
      <sub>Farklı alt güzergahlar için numaralı kalkış rozetleri ve <code>NOTLAR (YAN SEFERLER)</code> açıklamaları.</sub><br />
      <sub><i>Branch-trip schedule pairing numbered departure badges with sub-route explanations.</i></sub>
    </td>
  </tr>
</table>

<table>
  <tr>
    <td align="center" valign="top" width="50%">
      <img src="screenshots/20-route-stops.webp" alt="Hat durak listesi" width="280" /><br />
      <b>Sıralı Durak Listesi</b><br />
      <sub>Durak numaraları, kodları ve aktif otobüs bulunan duraklardaki canlı işaretçiler.</sub><br />
      <sub><i>Ordered stop list with stop codes and live bus presence markers.</i></sub>
    </td>
    <td align="center" valign="top" width="50%">
      <img src="screenshots/21-route-variants.webp" alt="Güzergah varyantı seçici" width="280" /><br />
      <b>Güzergah Varyantı Seçici</b><br />
      <sub>Gidiş ve dönüş yönleri altında depar ve alt güzergah kodlarını seçebilme.</sub><br />
      <sub><i>Sub-route variant selector grouped by outbound and return directions.</i></sub>
    </td>
  </tr>
</table>

---

## 6. Canlı Filo Haritası & Yakın Duraklar / Live Fleet Map & Nearby Stops

> İstanbul'daki tüm aktif İETT filosunu tek haritada izleme, yakınlaşınca bölgesel durakları arama ve GPS olmadan sahte konum seçimi.  
> *City-wide live Istanbul bus fleet map, zoomed regional stop discovery, and nearby stops with GPS-free custom location support.*

<table>
  <tr>
    <td align="center" valign="top" width="33%">
      <img src="screenshots/22-fleet-map-citywide.webp" alt="İstanbul canlı filo haritası" width="260" /><br />
      <b>İstanbul Canlı Filo (<code>6.959 araç</code>)</b><br />
      <sub>Avrupa ve Anadolu yakasındaki tüm aktif araçların uydu haritasında anlık dağılımı.</sub><br />
      <sub><i>City-wide satellite map rendering 6,959 live vehicles across Istanbul.</i></sub>
    </td>
    <td align="center" valign="top" width="33%">
      <img src="screenshots/23-fleet-map-zoomed.webp" alt="Bölgesel durak ve araç haritası" width="260" /><br />
      <b>Bölgesel Durak &amp; Araç Görünümü</b><br />
      <sub>Yakınlaşıldığında kırmızı durak pinleri, mavi canlı araçlar ve <code>Liste Olarak Göster</code> geçişi.</sub><br />
      <sub><i>Zoomed map combining stop pins, live vehicles, and one-tap list view toggle.</i></sub>
    </td>
    <td align="center" valign="top" width="33%">
      <img src="screenshots/24-nearby-stops.webp" alt="Yakın duraklar ekranı" width="260" /><br />
      <b>Yakın Duraklar &amp; Konum Seçici</b><br />
      <sub>Mesafeye göre sıralı duraklar, hat rozetleri ve GPS izni olmadan manuel konum seçebilme.</sub><br />
      <sub><i>Distance-sorted nearby stops with route badges and GPS-free manual location fallback.</i></sub>
    </td>
  </tr>
</table>

---

## 7. Arama, Favoriler, Sabitlenenler, Duyurular & Ayarlar / Search, Favorites, Pinned, Announcements & Settings

> Hızlı arama, sürükle-bırak favori sıralama, sabitlenmiş durak yönetimi, resmi İETT duyuruları merkezi ve kategorize ayarlar.  
> *Fast search, reorderable favorites, pinned stop management, official IETT announcements feed, and categorized settings.*

<table>
  <tr>
    <td align="center" valign="top" width="33%">
      <img src="screenshots/25-search.webp" alt="Arama ekranı" width="260" /><br />
      <b>Hızlı Arama</b><br />
      <sub>Hat kodu, durak adı, durak numarası araması; son aramalar ve favori durak kısayolları.</sub><br />
      <sub><i>Unified search with recent history and quick favorite stop shortcuts.</i></sub>
    </td>
    <td align="center" valign="top" width="33%">
      <img src="screenshots/26-favorites.webp" alt="Favorilerim ekranı" width="260" /><br />
      <b>Favorilerim Yönetimi</b><br />
      <sub>Kayıtlı durak ve hatları sürükle-bırak ile sıralama, tek tıkla açma veya kaldırma.</sub><br />
      <sub><i>Reorderable favorites manager for saved stops and routes.</i></sub>
    </td>
    <td align="center" valign="top" width="33%">
      <img src="screenshots/27-pinned-stops.webp" alt="Sabitlenmiş duraklar" width="260" /><br />
      <b>Sabitlenmiş Duraklar</b><br />
      <sub>Ana ekrana sabitlenen durakların canlı dakika özetleri ve hızlı yönetim ekranı.</sub><br />
      <sub><i>Pinned stops overview with live inline arrival countdowns.</i></sub>
    </td>
  </tr>
</table>

<table>
  <tr>
    <td align="center" valign="top" width="50%">
      <img src="screenshots/28-announcements-hub.webp" alt="İETT Duyuruları ve Uyarılar" width="280" /><br />
      <b>İETT Duyuruları &amp; Uyarılar</b><br />
      <sub>Genel duyurular, hat sefer uyarıları ve geliştirici bildirimleri tek merkezde.</sub><br />
      <sub><i>Official IETT announcements, service alerts, and developer notices in one hub.</i></sub>
    </td>
    <td align="center" valign="top" width="50%">
      <img src="screenshots/29-settings.webp" alt="Ayarlar ekranı" width="280" /><br />
      <b>Ayarlar &amp; Hakkında</b><br />
      <sub>Görünüm, durak ekranı, harita/GPS, yedekleme/sıfırlama, dil, sürüm geçmişi ve gizlilik politikası.</sub><br />
      <sub><i>Categorized settings covering themes, stop UI, map/GPS, backup/reset, language, changelog, and privacy policy.</i></sub>
    </td>
  </tr>
</table>
