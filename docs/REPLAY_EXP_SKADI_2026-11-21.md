# Skadi Replay dosyalarında EXP ölçümü

## Kayıt başlangıcında okunan değerler

RRF v5 dosyasının Session bölümündeki değerler, kayıt açıldığı andaki karaktere aittir. Aynı dosyaya yeni av olayları yazılırken başlangıç değerleri sabit kaldı.

| Bilgi | Base alanı | Job alanı |
|---|---|---|
| Seviye | 1016 | 1019 |
| Bu seviyede birikmiş EXP | 1015 | 1055 |
| Seviyeyi tamamlamak için gereken toplam EXP | 1018 | 1054 |

Base miktarı ve eşiği sekizer bayt, Job miktarı ve eşiği dörder bayt uzunluğundadır. Alanlar küçük uçlu işaretsiz tam sayı olarak okunur. Okuyucu karakter kimliği, tekil alan, beklenen uzunluk, kesin sayı aralığı ve tutarlı bir eşik arar. Birinci mesleğin 50. seviyesindeki beş kayıtta 1054 alanının değeri 2.808.348.671 idi. Bu tavan işaretiyle kalan EXP veya yüzde hesaplanmaz.

21 Kasım taramasında 24 dosyanın tamamında Base eşiği ve meslek tavanına ulaşmamış 19 dosyanın tamamında Job eşiği resmî tablonun bir sonraki seviye satırıyla eşleşti. Önceki kontrollü kayıtta Base miktarı/eşik oranı %46,61 ve oyun ekranındaki başlangıç değeri %46,6 idi. Job miktarının oyun ekranındaki tam sayı karşılaştırması henüz açık. Gravity, Base gereksinimlerinin 12 Kasım güncellemesinde değiştiğini duyurdu. [Karakter seviye tablosu](https://roz.mygnjoy.com/en/intro/guide/21) · [Base EXP güncellemesi](https://roz.mygnjoy.com/en/news/notice/195?newsStatus=ongoing&page=1)

## Tek kayıt içinde kazanım

24 dosyadaki 4.520.910 zamanlı pakette bilinen kişisel EXP ödülü, güncel bakiye veya sonraki seviye eşiği bildirimi bulunmadı. Desteklenen bildirimlerin her biri ayrı bir kontrol kaydında okunabildi. İki etkin dosyada ayrıca karakterin kendi hasarıyla eşleşen 3.428 ölüm çevresinde ve akış genelinde 32 ve 64 bit sayaçlar incelendi. Oyunda bildirilen +403 Base ve +76 Job ile birlikte ilerleyen bir sayaç doğrulanamadı.

Görev çubuğu ilk ölçümü **Kayıt başı** olarak gösterir. Seviye eşiği eksi birikmiş miktar **Başta kalan** değerini verir. Oyun ileride zamanlı akışa kişisel EXP ödülleri yazarsa okuyucu Base ve Job ödüllerini ayrı toplar. Bilinmeyen miktar arayüzde “—” görünür.

## İki kayıtla ölçüm

Aynı karakter ve seviyede iki kayıt başlangıcı arasındaki net değişim, ikinci bakiyeden ilk bakiye çıkarılarak bulunur. Tek seviye atlandıysa ilk eşiğe kalan miktar ile yeni seviyedeki bakiye toplanır. Aralıkta av, görev veya EXP kaybı varsa hepsi sonuca yansır. Oyun tarafından bakiyeye işlenen etkinlik ve kişisel bonuslar zaten ölçüme dahildir.

Tek yaratığın ödülünü sınamak için ilk kaydı açıp bir yaratık kes, başka EXP değişimi olmadan ilk kaydı kapatıp ikinci kaydı başlat. İki başlangıç arasındaki Base ve Job farkları, oyunun gösterdiği ödülle karşılaştırılabilir.

## Tek kayıtta seviye süresi ve EXP temposu

Base ve Job ayrı izlenir. Kayıt sahibine ait zamanlı seviye güncellemesinde, geçişin Replay içindeki zamanı alınır. İlk aralık kayıt başındaki seviyeye ve bakiyeye dayanır. Sonraki tam aralıklar ardışık iki seviye artışını kullanır. Eşik toplamından başlangıç bakiyesi çıkarılınca son geçişe kadar kesinleşen asgari net ilerleme bulunur. Güncel bakiye de okunursa yeni seviyeye devreden miktar hesaba eklenebilir.

Saatlik tempo, aralıkta aşılan eşik miktarından ve Replay süresinden hesaplanır. Kişisel ödül paketleri varsa bildirim sırasına göre aralık içinde ve sonrasında ayrıca toplanır. Bakiye gelmeyen seviyede gösterilen yaklaşık yüzde, son temponun sürdüğünü varsayar. Geçen süre yalnız yeni Replay paketleriyle ilerler. Sınıf sıfırlaması veya atlanmış seviyeler önceki zaman ölçümünü keser.
