# Mağaza listesi (Türkçe)

## Ad
Doruva SEO Inspector

## Kısa açıklama (Chrome özeti, en fazla 132 karakter)
Her sayfanın meta etiketleri, başlıkları, şeması, sosyal etiketleri, bağlantıları, görselleri ve dizinlenebilirliği tek tıkla.

(126 karakter. `_locales/tr/messages.json` içindeki `extDescription` ile aynı metin.)

## Kategori
- Chrome Web Store: Geliştirici Araçları (Developer Tools)
- Firefox Eklentileri: Web Geliştirme (ikincil: Arama Araçları)

## Dil
İngilizce (varsayılan) ve Türkçe

## Uzun açıklama

Doruva SEO Inspector, herhangi bir web sayfasının SEO temellerini tek tıkla gösterir: Sayfa dizinlenebilir mi, arama sonucunda nasıl görünecek, yapılandırılmış verisi geçerli mi, paylaşıldığında nasıl görünecek?

Araç çubuğundaki düğmeye tıklayın, yedi sekme açılsın:

GENEL
• Nedenleriyle birlikte dizinlenebilirlik kararı (noindex, X-Robots-Tag, robots.txt, HTTP durum kodu, kanonik)
• Karakter sayısı ve tahmini piksel genişliğiyle başlık ve meta açıklama; arama sonuçlarında kesilecekse uyarı
• Kanonik, meta robots, dil, viewport, karakter seti, kelime sayısı ve H1 sayısı
• Hata, uyarı ve başarılı kontrol sayılarıyla hızlı bir puan

BAŞLIKLAR
• H1–H6 ana hattı, atlanan seviyeler, boş başlıklar, eksik ya da birden fazla H1

ŞEMA
• Tüm JSON-LD blokları ayrıştırılmış olarak, @graph desteği ve okunaklı JSON görünümüyle
• Satır ve sütun bilgisiyle ayrıştırma hataları
• Microdata ve RDFa sayıları
• Article/BlogPosting, Product, Organization, LocalBusiness, BreadcrumbList ve FAQPage kontrolleri
• Google Zengin Sonuç Testi ve Schema.org doğrulayıcıyı tek tıkla açan düğmeler

SOSYAL
• Open Graph ve X (Twitter) kart etiketleri, paylaşım önizlemeleri ve eksik etiket uyarıları

LİNKLER
• İç, dış, nofollow, sponsored ve ugc sayıları, metinsiz bağlantılar, javascript: bağlantıları ve süzülebilir liste

GÖRSELLER
• Eksik ve boş alt metinleri, eksik width/height, geç yükleme (lazy), küçük resimler ve gerçek boyutlar

DİZİNLEME
• meta robots, meta googlebot ve X-Robots-Tag başlığı
• Tüm tarayıcılar ve Googlebot için mevcut URL’ye göre robots.txt denetimi; doğru en uzun eşleşme kuralı, * ve $ joker karakterleri
• Yapay zekâ görünürlüğü: yapay zekâ arama ve eğitim botlarının erişimi, llms.txt ve varlık profilleri (sameAs)
• hreflang alternatifleri ve kanonik analizi

Ayrıca: özeti kopyalama, raporun tamamını JSON olarak dışa aktarma, koyu ve açık tema, Türkçe ve İngilizce arayüz.

GİZLİLİK ÖNCELİKLİ
Eklenti yalnızca siz tıkladığınızda ve yalnızca o sekmede çalışır. Sadece iki izin kullanır (activeTab ve scripting); arka plan betiği, analitik ya da uzaktan kod yoktur. Tek ağ istekleri, incelediğiniz siteye yapılan üç aynı kaynaklı istektir (robots.txt, llms.txt ve HTTP durum kodu ile başlıkları okumak için sayfanın kendisi). Doruva’ya ya da başka birine hiçbir veri gönderilmez.

ÜCRETSİZ VE AÇIK KAYNAK
WordPress için ücretsiz Doruva SEO eklentisinin ekibi Doruva tarafından geliştirildi. GPL-2.0-or-later lisansıyla dağıtılır.

## Tek amaç (Chrome inceleme formu)
Kullanıcı araç çubuğu düğmesine tıkladığında, geçerli sekmedeki sayfa için bir SEO raporu (meta etiketleri, başlıklar, yapılandırılmış veri, sosyal etiketler, bağlantılar, görseller ve dizinlenebilirlik) göstermek.

## İzin gerekçeleri (Chrome inceleme formu)

**activeTab**
Eklentiye yalnızca kullanıcı araç çubuğu düğmesine tıkladıktan sonra, yalnızca geçerli sekme için geçici erişim verir; böylece SEO raporu için o sayfanın HTML’i okunabilir. Başka hiçbir sekmeye erişilmez ve tıklama olmadan hiçbir şey çalışmaz.

**scripting**
activeTab ile birlikte, her tıklamada inceleme fonksiyonunu (src/collector.js) geçerli sekmede bir kez çalıştırmak için kullanılır. Fonksiyon DOM’u okur ve açılır pencereye düz JSON döndürür. Ayrıca tarama kurallarını, yapay zekâ görünürlüğünü, HTTP durum kodunu ve X-Robots-Tag başlığını göstermek için sitenin kendi robots.txt ve llms.txt dosyalarını ve sayfa URL’sini (aynı kaynak) ister.

**Ana makine izinleri**
İstenmiyor.

**Uzaktan kod**
Hayır. Tüm JavaScript paketin içindedir. eval yok, uzak betik yok, varsayılan Manifest V3 CSP.

## Veri kullanımı beyanları (Chrome)
- Listelenen veri türlerinin hiçbirini toplamaz.
- Kullanıcı verisini üçüncü taraflara satmaz ya da aktarmaz.
- Veriyi tek amacı dışında kullanmaz ya da aktarmaz.
- Veriyi kredi değerliliği ya da borç verme amacıyla kullanmaz.

Gizlilik politikası URL’si: herkese açık depodaki PRIVACY.md bağlantısı.

## Görseller
- Simge: icons/icon-128.png
- Ekran görüntüleri (1280x800): store/screenshots/tr-*.png
- Küçük tanıtım kutusu (440x280): store/promo-small-440x280.png
