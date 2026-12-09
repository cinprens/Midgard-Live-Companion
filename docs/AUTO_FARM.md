# Otomatik Finans · Sen fiyatı gir

Finans ekranı yalnızca otomatik çanta girişlerini ve ortak birim fiyatları kullanır. Kullanıcı miktar, oturum, satış, gider veya transfer formu doldurmaz. Eski v0.4 finans defteri veritabanında korunur; bu ekranda gösterilmez ve otomatik ganimet toplamlarına dönüştürülmez.

## v0.12.0 çalışma alanı

Eşyayı adı/ID ile ara ve satırına tıkla: ortak fiyat sağ ayrıntı panelinde düzenlenir. **Fiyat bekleyen** sekmesinde Enter ile kaydet ve sıradaki eksik fiyata geç; **Kaydet ve sonraki** düğmesi de kullanılabilir. `35.000` ve `35.000,50` Türkçe biçimde kabul edilir. Arama kutusunda `/` kısayolu, ayrıntı panelinde Escape kullanılabilir.

Favori yıldızı ve **Listeden gizle**, kayıtları veya toplamları silmez; gizlenenler kendi sekmesinden geri gösterilir. Karakter seçimi üst göstergelerle listeyi birlikte daraltır. Sayfa boyutu 25/50/100, başlangıç 50'dir. Canlı güncelleme yazılan fiyatı ve liste sırasını korur; yeni eşya türlerini **Listeyi yenile**, güncel değer sırasını **Sıralamayı yenile** ile uygula. Favoriler, gizlenenler ve görünüm tercihleri yeniden açılışta korunur.

## Sayılan veri

`isReliableInventoryIncoming()` yalnızca parser tarafından başarılı, bağlamı doğrulanmış **eklenen miktar** olarak normalleştirilen bildirimleri kabul eder. Başlangıç çantası, tam envanter listesi, yerde görülen eşya, başarısız cevap ve istemci yenilemesi yeni farm eşyası değildir. Depo/cart/ticaret gibi kaynağı kanıtlanabilen transferler hariç tutulur. Kaynak bilinmiyorsa olayın adı **Çantaya gelen eşya** olur; yaratık drop'u olarak sunulmaz.

Parser'ın sayısal paket alanını çözmesi, Skadi oyun ekranıyla uçtan uca doğrulama değildir. Arayüz bu sınırı korur. Güvenilir yeni envanter verisi yoksa **Envanter verisi bekleniyor** gösterilir; sahte miktar veya gelir üretilmez. Çantadan çıkarma/tüketim otomatik negatif farm geliri değildir.

ACK'nin arkasından gelen yenileme/transferi görebilmek için parser kısa bir takip penceresi bekleyebilir. Bekleyen olay daha sonra **aynı zaman damgasıyla** doğrulanabilir. Finans, Replay'in son zamanını bir gelir filtresi olarak kullanmaz: uygunluk başlangıcı ve kararlı olay kimliği üzerinden tekrar kontrolü yapar. Böylece gecikerek doğrulanan olay kaçmaz veya tekrar sayılmaz.

Sonraki parser kanıtı önceden sayılan bir ACK'nin transfer ya da yenileme olduğunu gösterirse ham gözlem satırı silinmez; `excluded_reason` ile işaretlenir ve tahmini toplamdan çıkarılır. Bu, eşya tüketimini gider yazmak değildir; önceki sınıflandırmanın düzeltilmesidir.

## Başlangıç, süre ve yeniden açma

Parser, RRF başlangıç çantasını/tam listeyi doğrulayarak kayıt içindeki gerçek ekleme deltasını geçmiş için de kanıtlıyorsa bu olaylar ilk okumada bir kez işlenebilir. Eski çantanın kendisi sayılmaz. Böyle bir bağlam yoksa ilk gözlem sınırı temel alınır; ondan önceki belirsiz ACK'ler gelir sayılmaz.

Süre yalnızca çözümlenen Replay zamanının ilerlemesinden gelir. Uygulamanın açık kalması veya bilgisayar saatinin ilerlemesi tek başına süre artırmaz. Kanıtlı kayıt geçmişi sonradan tamamlanırsa ilgili gerçek Replay aralığı da tamamlanabilir. Duraklama/kayıp kaynak sonrasında bağlamsız geçmiş otomatik varsayılmaz.

Kayıt başlangıcı çözümlenebiliyorsa başlık saati + Replay süresi ortak bir zaman ekseni olarak kullanılır (`replay-start`). RRF başlığı saat dilimi taşımaz; parser'ın ürettiği ISO metnindeki `Z`, özgün kaydın UTC olduğunun bağımsız doğrulaması değildir. Aynı Windows bilgisayarındaki kayıtların ortak istemci saatini kullandığı varsayılır. Başlangıç okunamazsa UTC gözlem anına çıpalanır (`observation-anchor`); karışık köken `mixed` olarak etiketlenir. Farklı karakterlerin aralıkları birleştirilir: aynı zaman aralığında üç karakterin birer saati, birleşik paydada üç saat yapılmaz. Sıfır süre için saatlik değer bilinmiyor kalır.

Onaylı otomatik oturumlar ve ortak fiyatlar yeniden açmada korunur. Kararlı olay anahtarları; kayıt kimliği, paket zamanı, Item ID, miktar, slot ve eşzamanlı tekrar sırasından oluşur. Paket ofsetleri ve sonradan değişebilen kaynak sınıflandırması kimliğe katılmaz. Aynı Replay'in tekrar okunması veya güvenilir kimlikle eşleşen kopyası ikinci kez eklenmez. Güvenilir kayıt kimliği yoksa farklı kaynaklar arasında tam eşleştirme garantisi verilmez.

## Tek ortak fiyat

Item ID başına tek ortak fiyat bütün karakterlerde uygulanır. Boş fiyat `null` anlamına gelir; sıfır gerçek bir fiyat olarak kabul edilir. Fiyat değişikliği korunmuş bütün otomatik miktarları yeniden değerler:

`125 adet × 500 Zeny = 62.500 Zeny`

Bu örnek aritmetiktir; gerçek oyun kaydı kazancı olarak sunulmaz. Bilinmeyen fiyatlar sıfır varsayılmaz: fiyatlandırılmış bölüm ve fiyat bekleyen tür/miktar ayrılır. Sonuç **tahmini ganimet değeridir**, gerçekleşmiş satış kârı değildir.

## Eşya adları

Ganimet, günlük finans ve bildirimlerde görünen adlar Item ID üzerinden çözülür. Derleme, `TatarRamazan/catalog.json` içindeki eşya adlarını ve yalnızca bu dosyada eksik olan ID’ler için `TatarRamazan/iteminfo_enUS.lub` adlarını pakete ekler. Diğer ID’ler için içe aktarılan yerel katalog ve varsa seçilmiş Replay’in yanındaki oyun kurulumu kullanılır. Kullanıcı fiyatları ve miktarları kendi kayıtlarında saklanır.

Bu yerel ad kaynağı tüm sunucu oyun verilerinin doğrulandığı anlamına gelmez. Ad bulunamıyorsa `Eşya #ID` kullanılır ve kullanıcıdan isim/miktar istenmez.

## Kalıcılık ve performans

`midgard-live.sqlite` migration 2; otomatik oturum, aralık, receipt, ortak fiyat, cursor ve miktar toplam tablolarını ekler. Migration 3; geciken ACK uygunluk sınırı, kalıcı zaman çıpası ve sonradan kanıtlanan hariç tutma gerekçesini ekler. Eski miktarlar veya sınıflandırılmamış v0.4 kayıtları topluca gelir yapılmaz; yalnızca eski **ortak** fiyatlar taşınır. Karaktere özel eski fiyatlar ortak fiyat diye varsayılmaz.

Miktarlar, gerçekten yeni bir kararlı receipt eklendiğinde aynı SQLite transaction'ı içinde artırılır. Arayüz her yenilemede bütün receipt geçmişini tekrar toplamaz; Item ID bazlı özet tablosu kullanılır. Katalog Item ID sorguları indekslidir. Finans durumunun `revision` değeri değişmediyse aynı veri canlı EXP tick'inde tekrar taşınmaz. Bildirimlere en fazla 2.048 yakın receipt gönderilir; eski defter kayıtları yeni bildirimleri tetiklemez.

## Test kapsamı

`tests/auto-farm.test.ts`; başlangıç çantası ayrımı, kanıtlı kayıt geçmişi, 125×500 fiyat hesabı, ortak fiyat değişikliği, üç paralel saatin birleşimi, kopya/tekrar/aynı zaman damgası, eksik kuyruk, duraklama, yeniden açma, geciken ACK promosyonu, sonradan transfer olarak dışlama, bilinmeyen fiyat, sıfır fiyat, sıfır süre, yerel ad ve v1 migration korumasını sınar.

Bu sentetik regresyonlar gerçek Skadi ekran karşılaştırmasının yerine geçmez. Gerçek örneklerde paket çözümünün, canlı dosya büyümesinin ve oyun ekranındaki miktarın doğrulanması ayrı kanıtlardır.
