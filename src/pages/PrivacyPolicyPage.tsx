import CompactBackButton from '@/components/CompactBackButton'
import { useTranslation } from 'react-i18next'

const trSections = [
  {
    title: 'Kapsam ve iletişim',
    body: (
      <>
        Bu metin pcislocked tarafından geliştirilen açık kaynaklı İETT PWA ve barındırılan iett-middle hizmetinin hangi verileri işlediğini açıklar. Uygulama resmi İETT uygulaması değildir. Kodu kendi sunucunuzda çalıştırırsanız, kendi kurulumunuzun veri sorumlusu ve yöneticisi siz olursunuz. Sorularınız ve KVKK/GDPR başvurularınız için <a className="text-brand-400 underline" href="mailto:legal@pcislocked.net">legal@pcislocked.net</a> adresine yazabilirsiniz.
      </>
    ),
  },
  {
    title: 'Veri kategorileri ve hukuki dayanak',
    body: 'Tarayıcı tercihleri, favoriler ve geçmiş yerel deneyimi sürdürmek için tarayıcıya yazılır. Yaklaşık konum yalnızca izin verirseniz yakın durakları bulmak için kullanılır. Durak, hat, araç ve tarife sorguları talep ettiğiniz transit yanıtını üretmek için gönderilir. IP adresi, zaman, istek yolu, durum ve istemci bilgileri hizmet güvenliği, hata analizi, DDoS/bot önleme ve hız sınırı için ağ geçidi veya WAF kayıtlarında görülebilir. Bu işlemler talep edilen hizmet, rıza, bilgi güvenliği, meşru menfaat ve gerektiğinde yasal yükümlülük dayanaklarına dayanır.',
  },
  {
    title: 'Uygulamada tutulan veriler',
    body: 'Uygulama hesap olmadan çalışır. Favoriler, sabitlenen duraklar, son aramalar, tema, dil, görünüm tercihleri, yedekler ve sahte konum seçimi tarayıcınızın yerel depolama alanlarında tutulur. Bu kayıtlar bir kullanıcı hesabına bağlanmaz. Yedek dosyası siz başlatmadıkça sunucuya yüklenmez.',
  },
  {
    title: 'Konum',
    body: 'Yakındaki durakları kullanmayı seçerseniz yaklaşık konumunuz iett-middle API’sine gönderilir. Middle önce güncel yerel durak dizinini kullanır, gerekli veri yerel sıcak dizinde yoksa ilgili İETT kaynağına iletebilir. Konum geçmişi veya kullanıcı profili olarak kaydedilmez. Konum iznini reddedip sahte konum ya da harita seçimini kullanabilirsiniz.',
  },
  {
    title: 'İstek kayıtları ve güvenlik',
    body: 'Servis isteklerinde IP adresi, zaman, istenen yol, durum kodu, tarayıcı veya istemci bilgisi ve güvenlik için gerekli sınırlı teknik alanlar görülebilir. Bunlar hizmet sürekliliği, DDoS ve bot saldırılarını önleme ve hız sınırlarını uygulama amacıyla kullanılır. Rutin güvenlik kayıtları aktif log yapılandırmasına göre tutulur ve bu hizmet için hedeflenen rutin üst süre 14 gündür. Yasal yükümlülük veya devam eden güvenlik incelemesi gerekli kılarsa daha uzun tutulabilir.',
  },
  {
    title: 'Harita ve üçüncü taraf hizmetler',
    body: 'Harita karoları tarayıcınız tarafından doğrudan seçilen karo sağlayıcısından alınır. Standart görünümde CARTO/OpenStreetMap tabanlı, uydu görünümünde Esri World Imagery kullanılabilir. Karo sağlayıcısı standart HTTP isteğindeki teknik bilgileri kendi politikasına göre işleyebilir. Uygulama Google Analytics, reklam pikseli veya davranışsal izleme hizmeti yüklemez.',
  },
  {
    title: 'Paylaşım, saklama ve silme',
    body: 'Veriler, canlı transit verisi almak, harita hizmetini sunmak, altyapıyı işletmek ve güvenliği sağlamak için gerekli ölçüde hizmet sağlayıcılarla paylaşılabilir. Bazı sağlayıcılar Türkiye veya AEA dışında çalışabilir ve uygun aktarım güvenceleri değerlendirilir. Tarayıcıdaki yerel kayıtları Ayarlar bölümünden sıfırlayabilir veya tarayıcı ayarlarından silebilirsiniz. Sıfırlama, çevrimdışı uygulama kabuğu dışında uygulama tercihlerini, geçmişi, favorileri, sabitlenenleri, araç oturumlarını ve API ile harita önbelleklerini temizler.',
  },
  {
    title: 'Çocuklar ve hizmet sağlayıcı rolleri',
    body: 'Uygulama çocuklara yönelik hesap veya profil hizmeti değildir ve bilerek çocuklardan veri istemez. İETT, İBB ve harita sağlayıcıları kendi sistemlerindeki işleme bakımından bağımsız olabilir. Barındırma, WAF ve gözlemleme sağlayıcıları yalnızca hizmeti işletmek için gerekli ölçüde işleyen olarak çalışabilir.',
  },
  {
    title: 'KVKK kapsamındaki haklar',
    body: '6698 sayılı KVKK kapsamında işleme hakkında bilgi isteme, düzeltme, silme veya anonimleştirme talep etme, aktarılan üçüncü kişileri öğrenme ve kanuna aykırı işleme nedeniyle doğan zararların giderilmesini isteme haklarınız olabilir. Talebinizi legal@pcislocked.net adresine iletebilirsiniz. Başvurular makul doğrulama adımları uygulanarak mevzuattaki süreler içinde yanıtlanır.',
  },
]

const enSections = [
  {
    title: 'Scope and contact',
    body: <>This notice explains how the open-source IETT PWA and hosted iett-middle service developed by pcislocked process data. It is not an official IETT application. If you self-host the source, your installation operator controls its own processing. For questions or data-subject requests, contact <a className="text-brand-400 underline" href="mailto:legal@pcislocked.net">legal@pcislocked.net</a>.</>,
  },
  {
    title: 'Data categories and legal bases',
    body: 'Browser preferences, favorites and history are stored to provide the requested local experience. Approximate location is used only after permission for nearby-stop lookup. Stop, route, vehicle and timetable queries are sent to return the transit response you request. IP address, time, path, status and client information may appear in gateway or WAF records for security, error analysis, DDoS/bot prevention and rate limiting. Depending on the applicable law, the bases are requested service, consent, information security, legitimate interests and legal obligations.',
  },
  {
    title: 'Data stored in the app',
    body: 'The app works without an account. Favorites, pinned stops, recent searches, theme, language, display preferences, backups and mock-location choices stay in your browser storage. They are not linked to a user account. A backup is not uploaded unless you choose to send it.',
  },
  {
    title: 'Location',
    body: 'If you choose nearby stops, your approximate location is sent to iett-middle. Middle uses its current local stop index first and may forward the lookup to the relevant IETT source only when required data is not available locally. It is not kept as a location history or user profile. You can deny location access and use mock location or map selection instead.',
  },
  {
    title: 'Request logs and security',
    body: 'Service requests may expose your IP address, time, requested path, status code, browser or client information and limited technical fields needed for security. We use these for availability, DDoS and bot prevention and rate-limit enforcement. Routine security logs follow the active log configuration, with a documented routine target of no more than 14 days. Legal obligations or an active security investigation may require longer retention.',
  },
  {
    title: 'Maps and third parties',
    body: 'Your browser requests map tiles directly from the selected tile provider. Standard views may use CARTO/OpenStreetMap-based tiles and satellite views may use Esri World Imagery. That provider may process the technical details of the HTTP request under its own policy. The app does not load Google Analytics, advertising pixels or behavioral tracking services.',
  },
  {
    title: 'Sharing, retention and deletion',
    body: 'Data may be shared with service providers only as needed to provide transit data, maps, infrastructure and security. Some providers may operate outside Türkiye or the EEA, with applicable transfer safeguards assessed. You can clear browser data from Settings or browser controls. Factory reset clears app preferences, history, favorites, pins, vehicle sessions and API or map caches while preserving the offline app shell.',
  },
  {
    title: 'Children and provider roles',
    body: 'The application is not an account or profiling service directed at children, and we do not knowingly request children’s data. IETT, IBB and map providers may be independent controllers for their own systems. Hosting, WAF and observability providers may process limited data as service processors.',
  },
  {
    title: 'KVKK and GDPR rights where applicable',
    body: 'Depending on your location and the applicable law, you may have rights to access, correct, erase or restrict processing, object to processing, receive a copy where portability applies, withdraw consent and complain to a supervisory authority. Contact legal@pcislocked.net. We use reasonable verification and respond within applicable legal time limits.',
  },
  {
    title: 'Important note',
    body: 'This is general information, not legal advice or a claim of formal KVKK or GDPR certification. We update the policy when the service or applicable law changes.',
  },
]

export default function PrivacyPolicyPage() {
  const { i18n } = useTranslation()
  const english = i18n.language.startsWith('en')
  const sections = english ? enSections : trSections
  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-[var(--color-bg)]">
      <header className="page-container px-4 py-3 flex items-center gap-2 border-b border-surface-muted ios-top-safe">
        <CompactBackButton alwaysShow testId="privacy-back-btn" />
        <h1 className="text-lg font-bold text-text-primary">{english ? 'Privacy Policy' : 'Gizlilik Politikası'}</h1>
      </header>
      <main className="page-container max-w-2xl px-4 py-6 pb-12 text-sm text-text-secondary leading-relaxed">
        <p className="text-xs text-text-muted mb-5">{english ? 'Last updated: 20 December 2026' : 'Son güncelleme: 20 Aralık 2026'}</p>
        <p className="mb-6">
          {english
            ? 'This policy explains how the IETT PWA operates without accounts, advertising or behavioral profiling.'
            : 'Bu politika, İETT PWA’nın hesap, reklam ve davranışsal profil oluşturma sistemi olmadan nasıl çalıştığını açıklar.'}
          {' '}
          {english ? 'The full version is available in the ' : 'Ayrıntılı sürüm '}
          <a className="text-brand-400 underline" href={`https://github.com/pcislocked/iett-pwa/blob/master/docs/${english ? 'PRIVACY_POLICY.en.md' : 'PRIVACY_POLICY.md'}`}>
            {english ? 'GitHub document' : 'GitHub dokümanında'}
          </a>
          .
        </p>
        <div className="flex flex-col gap-6">
          {sections.map((section) => (
            <section key={section.title}>
              <h2 className="text-base font-semibold text-text-primary mb-1.5">{section.title}</h2>
              <p>{section.body}</p>
            </section>
          ))}
        </div>
      </main>
    </div>
  )
}
