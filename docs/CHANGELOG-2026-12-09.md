# 9 Aralık 2026 · MIDGARD LIVE 0.28.0

| Alan | Değişiklik |
| --- | --- |
| Mac ve Windows | Her iki sistem aynı Electron giriş noktasını ve bağımlılık kilidini kullanır. Mac başlatıcısı klonlandığı klasörden çalışır. macOS’ta görev çubuğu penceresi ve tam ekran geçişleri ekran boyutuna uyarlanır. |
| Çoklu karakter | Çanta hareketleri kayıt sahibine bağlanır. Canlı takipte karakter sırası ayarlanabilir. Bir kaydın durması veya yeniden okunması diğer karakterin son doğrulanmış ağırlığını değiştirmez. HP ve SP mevcut Replay verisine göre gösterilir. |
| Çanta ve Finans | Envanterde eşyalar ve takılı ekipman karakter bazında görüntülenir. Açılış stoğu ile oturum sırasında doğrulanan alımlar ayrı tutulur. Finans aynı eşya için girilen fiyatı ekip hesaplarında kullanır. |
| Bildirimler | Ana ekranda ve görev çubuğu modunda ganimet sahneleri gösterilir. Sıradan çanta kazanımları için ses tercihi vardır. Kart, kostüm ve seçili eşya tercihleri korunur. |
| Discord | İsteğe bağlı anlık ölüm, bağlantı ve seviye bildirimlerine süreli ekip raporu eklendi. Eşya seçimi, harita geçişleri, adetler ve bilinen fiyatlar rapora yansır. İlk kurulumda otomatik gönderim kapalıdır. |
| Replay EXP | EXP ekranı karakter başına Base/Job durumunu, gözlenen kazanımı ve uygun kayıtlar arasındaki farkı gösterir. Seviye süresi ve tempo için gerekli veri bulunmadığında alan boş kalır. |
| Katalog | Topluluk kataloğunun eşya ve yaratık adları klonla birlikte gelir. Kurulu oyundan okunabilen yerel adlar, içe aktarılan katalog ve kişisel ad listesi de desteklenir. Katalog eşleşmesi tek başına nadir ganimet kanıtı sayılmaz. |
| Dağıtım | Depoda kaynak, testler, herkese açık bir test örneği ve lisanslı uygulama varlıkları bulunur. Windows Portable ayrı bir GitHub Release varlığı olarak elle yüklenebilir. |

[Replay okuma diyagramı](MIDGARD-RRF-Diyagrami.png) · [Skadi EXP ölçümleri](REPLAY_EXP_SKADI_2026-11-21.md) · [Türkçe kurulum](../README.tr.md#kaynaktan-çalıştırma)

## English

The shared macOS and Windows source build includes per-character inventory and SP tracking, main-window loot scenes, optional team loot digests for Discord, Replay EXP comparisons and offline item names. The Windows portable executable can be attached to a release separately. [Build and run](../README.md#run-from-source)
