# Silk Reader

**Filtre balonunu aş. İpek gibi bir akışın tadını çıkar.**

[English](README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · [Español](README.es.md) · [العربية](README.ar.md) · [Português](README.pt.md) · [हिन्दी](README.hi.md) · [Bahasa Indonesia](README.id.md) · [Tiếng Việt](README.vi.md) · [ไทย](README.th.md) · [한국어](README.ko.md) · **[Türkçe](README.tr.md)** · [فارسی](README.fa.md) · [Français](README.fr.md) · [Deutsch](README.de.md)

Silk Reader, kendi sunucunuzda çalıştırabileceğiniz bir içerik okuyucusudur. X yazarlarına, YouTube kanallarına ve Xiaoyuzhou podcast’lerine abone olun. Silk yeni içerikleri düzenli olarak kontrol eder.

https://github.com/user-attachments/assets/b0d1e97e-9509-4661-8b03-1f695f581b32

[▶ İngilizce tanıtım videosunu izleyin · 2 dk.](assets/demo.en.mp4)

- **Önce yüksek puanlı içerikleri okuyun.** Son 24 saatin okunmamış gönderilerini seçin, puanı 6–10 ile sınırlayın ve en yüksek puandan başlayın. Akışta ilerledikçe Silk, gönderileri “Okundu” olarak işaretler. Böylece aynı içerikle daha az karşılaşırsınız.
- **Kategoriye göre seçim yapın.** İşe giderken X’teki son gelişmeler için “AI” kategorisini seçin. Spor yaparken YouTube’daki uzun videolar için “Finans”a geçin.
- **Tartışmayı takip edin.** İlk gönderiyi ve yanıtları birlikte okumak için “Alıntılar”a geçin. Yabancı dildeki metni doğrudan gönderide çevirin ve aklınıza takılanları yapay zekâya sorun.
- **Favorilere ekleyin veya sonraya bırakın.** Şimdi izleyemeyeceğiniz videoları “Sonra oku” listesine ekleyin. Favorilerinizdeki yazıları anahtar sözcüklerle bulabilirsiniz.

**Arayüz ve çeviri için 15 dil desteklenir.** İki dili birbirinden bağımsız seçebilirsiniz. İlk kurulumda Silk, destekleniyorsa tarayıcı dilini, aksi hâlde İngilizceyi seçer. Dilleri daha sonra “Ayarlar → Sistem” bölümünden değiştirebilirsiniz.

<details>
<summary>Desteklenen tüm dilleri göster</summary>

Basitleştirilmiş Çince, İngilizce, Japonca, Korece, Fransızca, Almanca, İspanyolca, Portekizce, Arapça, Farsça, Türkçe, Hintçe, Endonezce, Vietnamca ve Tayca.

</details>

![Masaüstü akışında okunma durumu, puan ve tarih filtreleri ile soldaki kategori seçimi](assets/desktop.en.png)

<details>
<summary>Telefondaki akışı göster (her iki ekran görüntüsünde de örnek veriler kullanılmıştır)</summary>

<img src="assets/mobile.en.png" width="340" alt="Telefonda tek sütunlu akış ve kategori filtresi">

</details>

## Mimari

![X, YouTube ve Xiaoyuzhou için ayrı toplayıcılar güncellemeleri Silk Server’a iletir. Tüm içerik tarayıcıda tek akışta görünür. Toplayıcılar ve sunucu tek cihazda veya farklı konumlardaki ayrı cihazlarda çalışabilir.](assets/architecture.svg)

Toplayıcılar platformları yeni içerikler için kontrol eder. Sunucu içerikleri ve okunma durumunu SQLite’a kaydeder. Sınıflandırma, puanlama, çeviri ve soru-cevap için ayrı modeller seçebilirsiniz. Ses veya video oynatırken tarayıcı medya hizmetine bağlanır.

## Kurulum

Önce **sunucuyu (Server)** başlatın. Ardından tarayıcıda bir örnek oluşturup ayar dosyasını indirin. Son olarak **toplayıcıyı (Collector)** bu dosyayla başlatın. Okumaya başlamak için tek bir platform bağlamanız yeterlidir.

![Sunucuyu başlattıktan sonra sihirbazda modeli bağlayın, kategorileri onaylayın ve bir örnek ekleyin. Toplayıcıyı aynı cihazda veya başka bir cihazda başlatın. Çevrimiçi olunca abonelik ekleyip ilk toplamayı başlatın.](assets/install.svg)

Node.js 24 ve POSIX uyumlu bir komut kabuğu gerekir. ChatGPT aboneliğinizi ya da OpenAI veya DeepSeek’in resmî API’sini kullanabilirsiniz. Platformlar ve model sağlayıcıları ücret alabilir. Kurulumdan önce “Veri kullanımı ve gizlilik” bölümünü ve [gizlilik bildirimini](PRIVACY.md) okuyun.

<details>
<summary>Kurulumu kodlama asistanına yaptırmak için bu talimatı kopyalayın</summary>

> Silk Reader’ın resmî sürüm paketini https://github.com/guanyum/silkreader deposunun Releases sayfasından indir ve SHA-256 değerini doğrula. Resmî paket yoksa dur ve bana haber ver. Mevcut verileri koru ve sunucuyu yalnızca yerel makinede başlat. Kurulum adresini bana ver. Modeli doğrulayıp kategorileri onaylamamı, örnek oluşturmamı ve ayar dosyasını indirmemi bekle. Toplayıcıyı seçtiğim cihazda başlat. Ardından örneğin çevrimiçi olduğunu ve ilk toplama sonuçlarını kontrol etmeme yardım et. Anahtarları ve yetkilendirme bilgilerini kendim gireceğim.

</details>

### Önce sunucuyu başlatın

[Silk Reader v0.9.1 · silkreader-0.9.1.tar.gz](https://github.com/guanyum/silkreader/releases/download/v0.9.1/silkreader-0.9.1.tar.gz) paketini indirin. Dosyanın SHA-256 değerini [sürümler sayfasında](https://github.com/guanyum/silkreader/releases) yayımlanan değerle karşılaştırın. Paket, üç toplayıcıyı ve çalışma zamanı bağımlılıklarını içerir.

İndirme dizininde şu komutları çalıştırın.

```sh
tar -xzf silkreader-0.9.1.tar.gz
cd silkreader-0.9.1
./start.sh
```

Terminali açık bırakın. Aynı cihazdaki tarayıcıda terminalin gösterdiği adresi açın. Varsayılan adres `http://127.0.0.1:3000` olur. İlk kurulum sihirbazı oturum açmayı gerektirmediğinden bu adresi doğrudan internete açmayın.

### 1. adım · Yapay zekâ modelini bağlayın

Arayüz dilini ve çeviri dilini ayrı ayrı seçin. ChatGPT aboneliği kullanıyorsanız yönergeleri izleyerek yetki verin ve geri çağırma adresinin tamamını yapıştırın. OpenAI veya DeepSeek’in resmî API’sini kullanıyorsanız ilgili API anahtarını girin. “Bağlantıyı doğrula” düğmesine tıklayın.

<img src="assets/setup.png" width="350" alt="Silk Reader ilk açıldığında görünen dört adımlı kurulum sihirbazı. İlk adımda dilleri ve yapay zekâ modelini seçin.">

### 2. adım · Okuma kategorilerini onaylayın

Önerilen kategorileri kullanabilir, adlarını veya sıralarını değiştirebilir, kategori ekleyip silebilirsiniz. Örneğin “Yatırım” kategorisinin adını “Finans” olarak değiştirin. “Kategorileri onayla” düğmesine tıklayın.

### 3. adım · İlk kaynağa abone olun

**Önce bir örnek oluşturun.** “Örnek ekle” düğmesine tıklayın. Platformu ve kurulum konumunu seçin, ardından toplayıcının erişebileceği sunucu adresini girin.

- **A · Server ile aynı cihaza.** Terminalde gösterilen yerel adresi girin.
- **B · Başka bir cihaza.** Önce yerel ağ veya VPN üzerinden sunucuya erişimi kısıtlı bir HTTPS bağlantısı yapılandırın. Toplayıcının çalışacağı cihazdan erişilebilen HTTPS adresini girin. X toplayıcısı için güvenli WebSocket (WSS) desteği de gerekir.

<img src="assets/instance.png" width="350" alt="YouTube örneği eklerken sunucunun çalıştığı cihazı veya başka bir cihazı seçin ve sunucu adresini girin.">

Önce “Örnek oluştur ve ayarları al”, ardından “Örnek ayar dosyasını indir” düğmesine tıklayın. Her örneğin ayrı bir ayar dosyası vardır. Hizmet adresini ve erişim belirtecini değiştirmeden seçtiğiniz platformun ayarlarını tamamlayın.

| Platform | Başlatmadan önce |
| --- | --- |
| X | İndirdiğiniz ayarları koruyun. Örnek çevrimiçi olduğunda yetki verin. |
| YouTube | `COLLECTOR_YOUTUBE_API_KEY` değerini girin. Hesap aboneliklerini eşitlemek için ayrıca [salt okuma yetkisi](YOUTUBE.md) gerekir. Python 3’ü kurmak Shorts videolarının tanınmasına yardımcı olur. |
| Xiaoyuzhou | Programları elle eklemek için oturum açmanız gerekmez. QR koduyla abonelikleri eşitlemek için `COLLECTOR_XYZ_CHROMIUM_PATH` satırının başındaki `#` işaretini kaldırın ve Chrome veya Chromium çalıştırılabilir dosyasının yolunu girin. |

**Şimdi toplayıcıyı başlatın.** Kurulum konumuna göre A veya B seçeneğini izleyin. Aşağıdaki örnekler YouTube içindir. `silk-youtube-api-4.env` yerine indirdiğiniz dosyanın adını kullanın ve dizini platforma göre seçin.

| Platform | A · Aynı cihazda ayar dosyasının adı | B · Toplayıcı cihazındaki dizin |
| --- | --- | --- |
| X | `x-api.env` | `collector-x-api/` |
| YouTube | `youtube-api.env` | `collector-youtube-api/` |
| Xiaoyuzhou | `xyz.env` | `collector-xyz/` |

#### A · Server ile aynı cihaza

Başlatıcı her platform için bir yerel yapılandırma dosyası okur. İkinci bir terminal açın ve A sütunundaki dosya adını kullanın. Sunucuyu başlatırken `SILK_DATA_DIR` değişkenini ayarladıysanız bu terminalde de aynı mutlak yolu belirtin. `EEXIST` iletisini görürseniz mevcut dosya korunmuştur. Devam etmeden önce dosyanın hangi örneğe ait olduğunu kontrol edin.

```sh
data="${SILK_DATA_DIR:-$HOME/.local/share/silkreader}"
node -e '
  const fs = require("node:fs")
  const [source, target] = process.argv.slice(1)
  const config = fs.readFileSync(source)
  fs.mkdirSync(require("node:path").dirname(target), { recursive: true, mode: 0o700 })
  fs.writeFileSync(target, config, { flag: "wx", mode: 0o600 })
' "$HOME/Downloads/silk-youtube-api-4.env" "$data/youtube-api.env"
```

Sunucunun çalıştığı terminalde Ctrl+C tuşlarına basın ve `./start.sh` komutunu yeniden çalıştırın. Kurulum sihirbazının sayfasını yenileyin. Başlatıcı bir yapılandırma hatası bulursa hatayı bildirir ve yalnızca ilgili toplayıcıyı atlar. Sunucu ve doğru yapılandırılmış diğer toplayıcılar normal şekilde başlar. Yapılandırmayı düzeltip aynı adımlarla yeniden başlatın.

Başlatıcı çalıştığı sürece YouTube veya Xiaoyuzhou toplayıcısı kapandığında otomatik olarak yeniden başlar. Toplayıcı art arda kapanırsa bekleme süresi kademeli olarak en fazla 60 saniyeye çıkar. Başlatıcıyı Ctrl+C ile durdurduğunuzda bekleyen denemeler de iptal edilir.

#### B · Başka bir cihaza

Sunucu ilk cihazda çalışmaya devam etsin. Toplayıcının çalışacağı cihaza Node.js 24 kurun ve aynı sürümün paketini açın. Ayar dosyasını bu cihaza güvenli bir şekilde aktarın. Dosyanın adını değiştirmeden B sütunundaki ilgili dizine yerleştirin. Aynı platformda birden çok örnek çalıştırıyorsanız verileri ayrı tutmak için her örneği farklı bir dizine çıkarın.

Toplayıcı cihazında paketten çıkan Silk Reader dizinine girip şu komutları çalıştırın.

```sh
cd collector-youtube-api
chmod 600 silk-youtube-api-4.env
node --env-file=silk-youtube-api-4.env service.mjs
```

Terminali açık bırakın. Bu cihazda yalnızca seçtiğiniz toplayıcının çalışması yeterlidir. İkinci bir sunucu başlatmanız gerekmez.

#### Örnek çevrimiçi olduğunda abonelik ekleyin

Tarayıcıda 3. adıma dönün ve seçtiğiniz platformun ayarlarını tamamlayın.

- **X** “X uygulamasını yapılandır” düğmesine tıklayın. Kendi X uygulamanızla OAuth 2.0 yetkilendirmesini tamamlayın. Takip ettiğiniz hesapları, bir listeyi veya tek bir yazarı seçin.
- **YouTube** Bir kanal ekleyip kategorisini seçin veya erişim izni verdiğiniz hesabın aboneliklerini kullanın.
- **Xiaoyuzhou** Doğrudan bir program ekleyin veya QR kodunu tarayarak hesap aboneliklerini eşitleyin.

En az bir aboneliği etkinleştirdikten sonra “Kaynakları onayla” düğmesine tıklayın.

### 4. adım · İlk toplamayı başlatın

Modeli, kategorileri ve kaynakları gözden geçirip “İlk toplamayı başlat” düğmesine tıklayın. En az bir abonelik başarıyla kontrol edilince “Silk'e gir” düğmesine tıklayın. Yeni içerik olmasa da kontrol sonuçlarını “Kayıtlar” bölümünde görebilirsiniz.

<details>
<summary>İsteğe bağlı · Cloudflare Tunnel ve Zero Trust ile telefondan uzaktan okuma</summary>

Yalnızca sunucunun çalıştığı cihazdan okuyorsanız bu bölümü atlayabilirsiniz. Uzaktan erişimde **Access kimliğinizi doğrular, Tunnel istekleri iletir**. Tarayıcı herkese açık bir alan adı kullanır. Sunucu yalnızca yerel bağlantıları dinlemeye devam eder. 3000 numaralı bağlantı noktasını internete açmanız gerekmez.

1. **Önce erişimi kısıtlayın.** Cloudflare Zero Trust’ta “Access controls → Applications” bölümünden [kendi sunucunuzda barındırdığınız bir uygulama](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/) oluşturun. Cloudflare’a bağladığınız, yalnızca bu iş için ayırdığınız bir alt alan adı seçin (ör. `silk.example.com`). Tüm siteyi korumak için yol alanını boş bırakın. Yalnızca kendi e-posta adresinize izin veren bir Allow politikası ekleyin. [E-postayla gelen tek kullanımlık kodla](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/one-time-pin/) giriş yapabilirsiniz.
2. **Yerel cihazı bağlayın.** “Networking → Tunnels” bölümünde [bir tünel oluşturun](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/) ve yönergeleri izleyerek sunucu cihazında `cloudflared` çalıştırın. “Routes → Add route → Published application” bölümünde aynı alan adını `http://127.0.0.1:3000` adresine yönlendirin. Bağlantı noktası için başlatıcının gösterdiği değeri kullanın. **Protect with Access** seçeneğini etkinleştirin ve önceki adımda oluşturduğunuz uygulamayı seçin.
3. **Kimlerin erişebildiğini doğrulayın.** Telefonda gizli bir pencerede ana sayfayı ve `/api/version` adresini açın. Oturum açmadıysanız ikisi de kimlik doğrulaması istemeli veya erişimi reddetmelidir. İzin verdiğiniz e-posta adresiyle giriş yapın ve akışı açabildiğinizi kontrol edin. Oturum açmadan içerik görünüyorsa önce bu yönlendirmeyi devre dışı bırakın, ardından Access politikasını kontrol edin.

**Toplayıcıların mevcut bağlantı adreslerini koruyun.** Aynı cihazda yerel adresi, uzak cihazda özel ağdaki HTTPS adresini kullanın. Silk örnek belirteci tarayıcıda oturum açmanın yerini tutmaz. Toplayıcılar [Access hizmet belirteçlerini](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/) yerleşik olarak desteklemez. Bu nedenle tüm `/api/*` yollarını serbest bırakmayın.

</details>

## Veri kullanımı ve gizlilik

- **Cihazda neler saklanır?** Abonelikler, gönderiler, medya bilgileri, okunma durumu, favoriler, çeviriler ve kimlik bilgileri Silk’in çalıştığı cihazlarda saklanır. Tarayıcı filtre ve oynatma tercihlerini kaydeder. Anahtarları, yetkilendirme geri çağırma bağlantılarını veya veritabanını paylaşmayın.
- **Uzaktan erişimi açınca ne olur?** Yukarıdaki yöntemde Cloudflare, oturum açarken kullandığınız kimlik bilgilerini ve tünelden iletilen istekleri işler. Tünel belirtecini güvenli bir yerde saklayın.
- **Hangi kullanımlara izin verilir?** Yalnızca erişim izniniz olan içerikleri açın. Telif haklarına, erişim sınırlarına, [X geliştirici politikasına](https://docs.x.com/developer-terms/policy) ve [Xiaoyuzhou sözleşmesine](https://post.xiaoyuzhoufm.com/podcast-agreement/) uyun. X içeriklerini temel modellerin eğitiminde kullanmayın. Silk, YouTube API hizmetlerini kullanır. İlgili özellikleri kullanarak [YouTube Hizmet Şartları’nı](https://www.youtube.com/t/terms) kabul edersiniz. [Google Gizlilik Politikası’nı](https://policies.google.com/privacy) okuyun.
- **Toplamayı nasıl durdurur, verileri nasıl silerim?** “Ayarlar → Abonelik” bölümünde toplamayı duraklatın. [Google](https://myaccount.google.com/permissions), [X](https://x.com/settings/connected_apps) veya ilgili platformda verdiğiniz yetkiyi kaldırın. Geçmiş veriler siz silene kadar saklanır. Kendi örneğinizi tamamen temizlemek için önce hizmeti durdurun. Ardından örneğin verilerini, kimlik bilgilerini, tarayıcıda saklanan verilerini ve yedeklerini silin. Başkasının barındırdığı bir örnekte verilerinizi sildirmek için işletmeciye özel olarak ulaşın.

[MIT lisansı](LICENSE) yalnızca yazılımı kapsar. Ayrıca [üçüncü taraf lisans bildirimlerine](THIRD_PARTY_NOTICES) bakın.
