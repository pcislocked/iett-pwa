# İETT PWA Gizlilik Politikası ve KVKK Aydınlatma Metni

**Son güncelleme:** 20 Aralık 2026  
**Kapsam:** iett.pcislocked.net, iett-pwa web uygulaması, iett-middle barındırma API'si ve bu uygulamaya ait yerel depolama alanları

Bu metin, pcislocked tarafından geliştirilen açık kaynaklı İETT PWA'nın kişisel verileri nasıl işlediğini açıklar. Uygulama resmi İETT uygulaması değildir. Uygulamada üyelik, kullanıcı hesabı, reklam ağı, reklam profili veya davranışsal profil oluşturma sistemi bulunmaz.

Bu metin barındırılan `iett.pcislocked.net` hizmeti içindir. Kodu kendi sunucunuzda çalıştırırsanız, kendi kurulumunuzun veri sorumlusu ve yöneticisi siz olursunuz.

Bu metin, 6698 sayılı Kişisel Verilerin Korunması Kanunu'nun 10. maddesi ve ilgili aydınlatma yükümlülükleri dikkate alınarak hazırlanmıştır. Avrupa Ekonomik Alanı'nda bulunan kişiler bakımından GDPR hükümleri uygulanıyorsa, aşağıdaki GDPR açıklamaları da dikkate alınır. Metin genel bilgilendirmedir ve hukuki danışmanlık veya resmi bir KVKK/GDPR uygunluk sertifikası değildir.

## 1. Veri sorumlusu ve iletişim

Barındırılan hizmet bakımından veri sorumlusu pcislocked'dır. İETT, İBB, harita sağlayıcıları ve tarayıcıya doğrudan yanıt veren diğer upstream kuruluşlar kendi sistemlerindeki işleme faaliyetleri bakımından bağımsız veri sorumlusu olabilir. `legal@pcislocked.net` hukuki ve gizlilik iletişimidir, altyapı yöneticisinin kişisel iletişim adresi değildir.

Bu hizmet kapsamında veri işleme faaliyetlerinden sorumlu kişi pcislocked'dır. KVKK, GDPR veya bu politika hakkında sorularınızı, erişim ve silme taleplerinizi aşağıdaki adrese iletebilirsiniz:

- E-posta: [legal@pcislocked.net](mailto:legal@pcislocked.net)

Başvurunuzda hangi hizmeti kullandığınızı, talebinizi ve güvenli biçimde yanıt verebilmemiz için gerekli asgari bilgiyi belirtin. Kimlik doğrulama, başkasının verilerine erişilmesini önleyecek ölçüde yapılır.

## 2. Kapsam ve hizmetlerin ayrımı

Bu politika İETT PWA'nın tarayıcı deneyimini, iett-middle tarafından PWA için sunulan API isteklerini ve PWA'nın yerel depolama alanlarını kapsar.

- PWA, aynı kaynak üzerinden iett-middle API'sinden canlı durak, hat, araç, duyuru ve tarife verisi ister.
- iett-middle, İETT ve İBB veri kaynaklarından gelen verileri önbellekleyip PWA'ya aktarır.
- iett-hacs Home Assistant entegrasyonu, PWA'dan ayrı çalışır ve resmi İETT, İBB veya Mobiett uçlarına Home Assistant makinesinden doğrudan bağlanabilir. Bu entegrasyonun ek açıklaması [iett-hacs gizlilik politikasında](https://github.com/pcislocked/iett-hacs/blob/master/docs/PRIVACY_POLICY.md) yer alır.
- Harici REST API ve MCP erişimi, PWA'nın aynı kaynak API'sinden ayrıdır. X-API-Key kullanan geliştiriciler için [public usage policy](https://github.com/pcislocked/iett-middle/blob/master/PUBLIC_USAGE_POLICY.txt) ayrıca uygulanır.
- pcislocked.net üzerindeki başka siteler, fiziksel güvenlik sistemleri, ücretli hizmetler veya ayrı topluluk hizmetleri bu metnin kapsamında değildir. Bu hizmetlerde ayrıca sunulan bilgilendirme metni geçerlidir.

## 3. Hesap ve doğrudan kullanıcı kayıtları

PWA'da kullanıcı hesabı, giriş sistemi veya kullanıcı profili yoktur. Sırf uygulamayı açmanız nedeniyle adınız, soyadınız, telefonunuz veya e-posta adresiniz uygulama veritabanına kaydedilmez.

Destek veya KVKK talebi için bize e-posta gönderirseniz e-posta adresiniz, mesajınız ve yanıtlamak için gerekli iletişim geçmişi işlenebilir. Bu bilgiler yalnızca talebi yanıtlamak, güvenliği sağlamak ve yasal yükümlülükleri yerine getirmek için kullanılır.

## 4. İşlenen veri kategorileri, kaynaklar, amaçlar ve hukuki dayanaklar

| Veri kategorisi | Toplama yöntemi ve kaynak | Amaç | KVKK/GDPR dayanağı |
|---|---|---|---|
| Tarayıcı ayarları, favoriler, sabitlenen duraklar, son aramalar, dil, tema ve görünüm tercihleri | Kullanıcının tarayıcı depolama API'sine yazılır | Uygulamayı kullanıcının seçtiği ayarlarla çalıştırmak | Talep edilen hizmetin sunulması ve meşru menfaat |
| Yaklaşık konum | Kullanıcının cihazındaki konum istemi, yalnızca kullanıcı izin verirse | Yakındaki durakları bulmak ve yakın durak görünümünü oluşturmak | KVKK bakımından kullanıcı rızası veya talep edilen hizmetin sunulması. GDPR bakımından rıza ve gerektiğinde hizmetin sunulması |
| Durak, hat, araç, yön ve tarife sorguları | Kullanıcının tıkladığı veya yazdığı uygulama isteği üzerinden otomatik HTTPS isteği | Canlı transit yanıtı vermek | Talep edilen hizmetin sunulması ve meşru menfaat |
| IP adresi, zaman, istek yolu, HTTP durumu, istemci/tarayıcı bilgisi ve sınırlı teknik kayıtlar | Ağ geçidi, WAF ve sunucu erişim logları tarafından otomatik oluşturulur | Hizmet sürekliliği, hata analizi, DDoS/bot önleme ve hız sınırı uygulama | Meşru menfaat, bilgi güvenliği ve yasal yükümlülük |
| E-posta ve başvuru içeriği | Kullanıcının bize gönderdiği iletişim | Destek, KVKK/GDPR başvurusu ve uyuşmazlık yönetimi | Talebin yerine getirilmesi, yasal yükümlülük ve meşru menfaat |

Hassas kişisel veri toplamak istemiyoruz. Kullanıcıların yedek, destek veya e-posta yoluyla gereksiz kimlik, sağlık, finans veya başka hassas veri göndermemesi gerekir.

## 5. Tarayıcı depolaması, çerezler ve çevrimdışı önbellek

Uygulama hesabı olmadan çalışabilmek için aşağıdaki tarayıcı alanlarını kullanabilir:

- localStorage ve benzeri alanlarda tema, dil, favoriler, sabitlenen duraklar, son aramalar, yedekleme ayarları ve kullanıcı tercihleri
- sessionStorage alanında geçici araç sorgusu oturumları ve sayfa oturumu
- Cache Storage ve service worker alanında uygulama kabuğu, API yanıtları ve harita karoları

Bu alanların çoğu zorunlu olmayan kullanıcı tercihidir. Uygulama ayrıca temel işlev ve güvenlik için teknik depolama kullanabilir. Uygulama Google Analytics, reklam çerezi, reklam pikseli veya kullanıcı davranışı izleme hizmeti yüklemez.

Tarayıcı ayarlarından yerel depolamayı silebilir, konum iznini geri çekebilir veya site verilerini temizleyebilirsiniz. Ayarlar içindeki fabrika sıfırlama akışı da uygulama tercihlerini, geçmişi, favorileri, sabitlenenleri, araç oturumlarını ve API/harita önbelleklerini temizler. Çevrimdışı uygulama kabuğu, uygulamanın tekrar açılabilmesi için korunabilir.

## 6. Konum verisi

Yakındaki durakları açtığınızda, tarayıcının sağladığı yaklaşık enlem ve boylam iett-middle API'sine gönderilir. Middle önce kendi güncel durak dizininde yakınlık hesabı yapar. Gerekli durak verisi yerel sıcak dizinde yoksa veya yenilenmesi gerekiyorsa sorgu, sonucu üretmek için ilgili İETT kaynağına iletilebilir. Konum geçmişi, rota geçmişi veya kullanıcı profili oluşturulmaz.

Konum istemek zorunlu değildir. İzni reddedebilir, sahte konum seçebilir veya haritadan bir nokta seçebilirsiniz. Konum verisi gönderilen istekler, aşağıdaki standart güvenlik ve erişim kayıtlarının teknik parçası olabilir.

## 7. Sunucu erişim kayıtları ve güvenlik

iett.pcislocked.net ve iettapi.pcislocked.net üzerindeki hizmetlerde aşağıdaki teknik alanlar görülebilir:

- IP adresi veya ağ geçidi tarafından sağlanan istemci adresi
- istek zamanı, istenen URL yolu, HTTP metodu ve durum kodu
- tarayıcı, istemci ve protokol bilgisi
- hız sınırı, hata, istek kimliği ve güvenlik incelemesi için gerekli sınırlı alanlar

Bu kayıtlar hizmetin çalıştırılması, kötüye kullanımın ve DDoS/bot saldırılarının önlenmesi, upstream İETT/İBB kaynaklarının korunması, hız sınırlarının uygulanması, hata analizi ve olay incelemesi için işlenir. Kayıtlar reklam, kişi bazlı davranış profili veya kullanıcıyı uygulamadaki tercihleriyle tanımlamak için kullanılmaz.

Barındırma veya WAF katmanı çalıştığı sürece, güvenlik amacıyla zorunlu teknik çerezler ya da benzeri kenar güvenlik belirteçleri kullanılabilir. Bunlar reklam veya izleme amacı taşımaz. Tarayıcı doğrudan harita karo sağlayıcısına bağlandığı için o sağlayıcının kendi çerez politikası ayrıca geçerli olabilir.

Rutin güvenlik kayıtları aktif barındırma ve gözlemleme yapılandırmasına göre tutulur. Bu hizmet için hedeflenen rutin süre en fazla 14 gündür. Yasal yükümlülük, devam eden güvenlik incelemesi, kötüye kullanım olayı veya uyuşmazlığın ispatı için gerekli kayıtlar daha uzun tutulabilir. Amaç ortadan kalktığında kayıtlar silinir veya anonimleştirilir. Sunucu loglarının gözlemleme hizmetine aktarılması halinde bu hizmet yalnızca işletim ve güvenlik amacıyla kullanılır.

## 8. İETT, İBB ve diğer veri sağlayıcıları

PWA canlı transit verisini iett-middle üzerinden İETT ve İBB'nin resmi veya ilgili veri kaynaklarından ister. İett-middle, kaynakları korumak ve aynı veriye yönelik tekrarlı istekleri azaltmak için sınırlı süreli önbellek kullanır. Önbellek, kullanıcı hesabı veya kişisel profil değildir. İETT ve İBB, kendi sistemlerindeki erişim kayıtları bakımından bağımsız veri sorumlusu olabilir.

İETT veya İBB'nin kendi sunucuları, istekleri kendi erişim ve gizlilik politikalarına göre görebilir. PWA, bu kaynaklara reklam kimliği veya kullanıcı hesabı aktarmaz. Veri kaynağının kendi saklama ve güvenlik uygulamaları bu politikanın dışında kalır.

## 9. Harita karoları ve üçüncü taraf hizmetler

Harita kullanıldığında tarayıcınız seçilen harita karo sağlayıcısına doğrudan HTTP isteği gönderebilir. Standart görünümde CARTO/OpenStreetMap tabanlı karolar, uydu görünümünde Esri World Imagery karoları kullanılabilir. Sağlayıcı, IP adresi, istenen karo, zaman ve standart istemci bilgilerini kendi politikasına göre işleyebilir. Uygulama bu sağlayıcılara üyelik bilgisi, favoriler veya kullanıcı kimliği göndermeyi amaçlamaz.

Uygulamada gömülü veya bağlantı verilen üçüncü taraf içerikler, kendi sağlayıcısının gizlilik politikasına tabidir. Bu sağlayıcıların veri işleme faaliyetlerinden sorumlu değiliz.

## 10. Paylaşım, hizmet sağlayıcılar ve yurt dışı aktarımı

Veriler yalnızca aşağıdaki amaçlarla ve gerekli ölçüde paylaşılabilir:

- İETT/İBB transit verisini almak ve PWA'ya sunmak
- barındırma, ağ geçidi, güvenlik, hata gözlemleme ve log yönetimi hizmetlerini yürütmek
- yasal mercilerin usulüne uygun taleplerini yerine getirmek
- güvenlik olayını araştırmak, kötüye kullanımı engellemek veya haklarımızı korumak

Hizmet sağlayıcıları Türkiye dışında bulunabilir. Bu durumda yürürlükteki mevzuatın yurt dışına aktarım şartları, sözleşmesel güvenceler veya diğer uygun koruma mekanizmaları değerlendirilir. Veriler satılmaz, reklam amaçlı kiralanmaz ve gereksiz üçüncü taraflarla paylaşılmaz.

## 11. Dış API anahtarları

Düşük hacimli dış REST erişiminde kullanılan X-API-Key, başvuru yapan geliştiricinin uygulaması, izin verilen yolları ve kotasıyla ilişkilendirilebilir. Anahtarın amacı açık veriyi kapatmak değildir. Amaç, kontrolsüz tarama ve tekrar döngülerinin İETT/İBB kaynaklarını veya PWA yolcularının erişimini bozmasını önlemek ve topluluk erişimini sürdürülebilir tutmaktır.

API anahtarınızı tarayıcı istemcisine, herkese açık depoya veya URL'ye koymayın. Dış API'nin veri işleme ayrıntıları [public usage policy](https://github.com/pcislocked/iett-middle/blob/master/PUBLIC_USAGE_POLICY.txt) içinde açıklanır.

## 12. Saklama süreleri ve silme

| Veri | Saklama yaklaşımı |
|---|---|
| PWA yerel tercihleri ve geçmişi | Kullanıcı veya tarayıcı silene kadar. Ayarlar sıfırlamasıyla silinebilir |
| API ve harita Cache Storage | Önbellek politikasındaki sınırlı süre boyunca veya kullanıcı sıfırlayana kadar |
| Canlı transit önbelleği | Güncelliği ve upstream korumasını sağlamak için endpoint'e göre sınırlı TTL |
| Rutin güvenlik erişim logları | Aktif yapılandırmaya göre, hedeflenen rutin üst süre 14 gün |
| KVKK/GDPR başvuru ve destek yazışmaları | Talebi, güvenliği ve yasal yükümlülüğü karşılamak için gereken süre |

Silme veya anonimleştirme talebi için legal@pcislocked.net adresine yazabilirsiniz. Tarayıcıda duran verileri bizim sunucudan silmemizi beklemeden, site verilerini kendi tarayıcı ayarlarınızdan temizleyebilirsiniz.

## 13. Çocukların verileri

Uygulama çocuklara yönelik hesap veya profil hizmeti değildir. Bilerek çocuklardan kişisel veri istemiyoruz. Bir çocuğa ait verinin yanlışlıkla bize gönderildiğini düşünüyorsanız legal@pcislocked.net adresinden bildirin; gerekli incelemeyi yaparız.

## 14. Otomatik karar verme ve güvenlik

Uygulama kullanıcılar hakkında hukuki veya benzer önemli sonuç doğuran otomatik karar vermez. Hız sınırı, bot koruması ve güvenlik kontrolleri erişim güvenliği için uygulanabilir. Hassas verilerinizi yedek veya destek mesajı olarak göndermeyin.

## 15. KVKK ve GDPR hakları

KVKK kapsamında kişisel verilerinizin işlenip işlenmediğini öğrenme, bilgi isteme, işleme amacını öğrenme, aktarılan kişileri öğrenme, eksik veya yanlış veriyi düzeltme, şartları varsa silme/yok etme/anonimleştirme, bu işlemlerin aktarılanlara bildirilmesini isteme, münhasıran otomatik analiz sonucuna itiraz etme ve kanuna aykırı işleme nedeniyle zararın giderilmesini talep etme haklarına sahip olabilirsiniz.

GDPR'nin uygulandığı durumlarda erişim, düzeltme, silme, işlemeyi kısıtlama, itiraz, uygulanabildiği ölçüde veri taşınabilirliği, rızayı geri çekme ve yetkili denetim makamına şikâyet hakları da uygulanabilir. Rızanın geri çekilmesi, geri çekilmeden önceki işlemenin hukuka uygunluğunu etkilemez.

Başvurular legal@pcislocked.net adresine yapılabilir. Başvurunun güvenli biçimde sonuçlandırılması için makul kimlik doğrulama adımları uygulanır ve başvuru yürürlükteki yasal sürelerde yanıtlanır.

## 16. Politika değişiklikleri

Hizmetin teknik yapısı, veri sağlayıcıları veya mevzuat değiştiğinde bu metni güncelleyebiliriz. Güncel sürüm bu dosyada ve uygulama içindeki /privacy sayfasında yayımlanır. Üstteki güncelleme tarihi, önemli değişikliklerin anlaşılabilmesi için yenilenir.
