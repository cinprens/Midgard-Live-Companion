# Kill Count · Ölüm kanıtı ve kişisel aidiyet

Kill Count, mevcut Replay çözümleyicisinin doğrulayabildiği canavar ölümü olaylarını kullanır. Hasar paketi, son vuruş tahmini, tek görülen saldırgan veya manuel karakter adı tek başına kişisel kill kanıtı değildir.

## Güncel Skadi sınırı

Desteklenen `0x0080` kaybolma paketinin `kind=1` alanı, türü canavar olarak bilinen varlığın ölümünü gösterir. Paket açık katil kimliği taşımaz. Mevcut profil bu nedenle **kesin kişisel kill üretmez**; görülen ölüm ve aidiyeti doğrulanamayan ölüm ayrı sayılır. Kişisel toplam bilinmiyorsa sıfırmış gibi sunulmaz: `totalKills=null` ve aidiyet açıklaması kullanılır.

`isConfirmedMonsterDeath()` canavar türü, varlık kimliği ve Replay içi yaşam döngüsü kanıtını denetler. `isConfirmedPersonalKill()` ayrıca açık, doğrulanmış katil kimliği ve kayıt sahibinin eşleşmesini gerektirir. Gelecekteki normalleştirilmiş kaynaklar için bu kontrol bulunur; mevcut desteklenen paket ailesi bu kanıtı üretmez.

## Tekrarlar ve birleşik toplam

Kaydın başlangıcı, oyuncu kimliği ve karakter adı varsa aynı Replay'in kopyaları ortak kayıt kimliğiyle eşleştirilir. Olay zaman damgası, hedef varlık ve yaşam döngüsü kararlı kimlik üretir. Aynı varlığın aynı yaşam döngüsündeki yinelenen ölüm bildirimi ikinci kez sayılmaz; yeniden doğmuş varlığın yeni yaşam döngüsü ayrı sayılabilir. Kısmi kuyruk, tekrar okuma ve yeniden açma geçmiş sayaçları artırmaz veya azaltmaz.

İstemciler arasında sunucu ölüm kimliği bulunmadığı için örtüşen bağımsız Replay'lerde kesin benzersiz toplam varsayılmaz. Backend `totalKills=null`, belirsizlik ve olası aralık döndürür. Görülen ölüm sayısı bu durumda **gözlem toplamıdır**, benzersiz yaratık sayısı değildir. Aynı ortak başlık saati ekseninde çakışmayan kayıtların kanıtlı kişisel sonuçları toplanabilir; eksik saat ekseninde bu kesinlik verilmez.

## Süre ve adlar

Süre yalnız Replay zamanının ilerlemesinden hesaplanır. Açık pencere veya ilerleyen duvar saati süreyi kendiliğinden büyütmez. Paralel karakterlerin aralıkları birleşimle hesaplanır; aynı bir saat üç karakter için üç saat yapılmaz. `replay-start`, kayıt başlığı saatini ortak eksen varsayar; başlığın özgün saat dilimi bağımsız doğrulanmamıştır. Başlangıç yoksa `observation-anchor` kullanılır.

Canavar adında izinli yerel katalog önceliklidir. `setLocalMonsterNames()` kullanıcıya ait yerel isim haritasını RAM'de sağlayabilir. Ad bulunamazsa `Canavar #ID` gösterilir. Ad kaynağı kişisel kill aidiyetini değiştirmez.

Genel ve günlük kesim tabloları `TatarRamazan/catalog.json` içinden derlemeye eklenen Monster ID/ad eşlemelerini kullanır. Eksik ID’ler için içe aktarılan yerel paket ve varsa masaüstündeki Ragnarok Calculator kataloğuna bakılır. Eski satırlar da okunurken aynı kuralla adlandırılır. Başlangıç kataloğunun kaynağı [RagnaDex](https://ragnadex.com/en/api/) topluluk verileridir.

Paket alanları, yaşam döngüsü ve gerçek dosya kontrolü: [KILL_VERIFICATION.md](KILL_VERIFICATION.md).

## Kalıcılık ve performans

Yeni SQLite migration 4, yalnız `kill_count_sessions`, `kill_count_events`, `kill_count_totals` ve `kill_count_intervals` tablolarını ekler. Eski finans, otomatik farm ve EXP satırları değiştirilmez. Ham Replay baytları saklanmaz; normalleştirilmiş ölüm kanıtı ve kaynak hash'i tutulur.

Yeni olaylar indeksli kararlı kimlik kontrolünden geçer; sayaçlar aynı transaction içinde özet tablosuna yazılır. Arayüz bütün ölüm geçmişini tekrar toplamadan bu özetleri okur. Snapshot `revision` ile RAM'de önbelleklenir. Kaynak sayısı için 1/3/5 gibi sabit sınır yoktur; mevcut LiveController kuyruğu kaynak kullanımını yönetir.

## Testler

`tests/kill-count.test.ts`; Hode 100 + Sandman 25 = 125 normalleştirilmiş **gelecek kaynak** fixture'ını, hasarın sayılmamasını, atfedilemeyen ölümü, kopya/tekrar/yaşam döngüsünü, kısmi kuyruk/yeniden açmayı, bağımsız istemci belirsizliğini, çakışmayan oturumları, üç paralel saatin birleşimini, saat büyümemesini, dinamik karakterleri, manuel ad eşleştirmesini, ortak kaynak kapanmasını ve v3→v4 veri korumasını sınar.

10.000 olaylık regresyon, aynı snapshot'ın ikinci kez ekleme yapmadığını ve tek yeni olayda yalnız bir `INSERT` olduğunu doğrular. Bu sentetik testler gerçek Skadi katil alanının doğrulandığı anlamına gelmez; mevcut gerçek profil için kişisel aidiyet belirsizliği korunur.
