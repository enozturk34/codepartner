# Bilinen Sorunlar

Bilinen hatalar, kısıtlar ve geçici çözümler.

<!-- codepartner:begin KNOWN_ISSUES -->
<!-- Bu bölüm CodePartner tarafından yönetilir. Kendi notlarınızı bu bloğun dışına yazın; blok içi elle düzenlemeler korunur, çakışmada onay istenir. -->

- [doğrulanmış] Claude Code yolunda konuşma bağlamı doluluk oranı bilinmediği için bağlam sınırı HANDOFF notu yalnızca yerel/OpenAI uyumlu ajan döngüsünde yazılır
  _kaynak: T3 · tarih: 2026-12-05 · id: e-e8a13c349e_
- [doğrulanmış] git yoksa veya görev başı anlık görüntüsü 5 sn içinde alınamazsa diff kaynağı CodePartner değişiklik kaydıdır; harici editörle yapılan değişiklikler o durumda görünmez
  _kaynak: T3 · tarih: 2026-12-05 · id: e-90172d6464_
- [doğrulanmış] Görevden önce de commit edilmemiş package.json değişikliği varsa bağımlılık farkı onları da içerebilir; bu yüzden "varsayım" olarak yazılır
  _kaynak: T3 · tarih: 2026-12-05 · id: e-848a76ed18_
- [doğrulanmış] Öneri kuyruğu/geçmiş/geri alma için IPC kanalları ve panel henüz yok (T4); öneriler şimdilik yalnızca .codepartner/.state/proposals.json içinde
  _kaynak: T3 · tarih: 2026-12-05 · id: e-7acdefb646_
- [varsayım] İlgililik seçimi kural tabanlıdır (anahtar kelime kök eşleşmesi + dosya yolu); anlamsal benzerlik yoktur, yanlış pozitif/negatif olabilir — T6 gözden geçirmeli
  _kaynak: T3 · tarih: 2026-12-05 · id: e-6906bc4f37_
- [doğrulanmış] Çok küçük pencerede (≈4k, proje bağlamı bütçesi ≈409 token) yönlendirme metni ile devir notu birlikte sığmaz; yalnızca yönlendirme eklenir — 8k ve üstünde HANDOFF bağlama girer (T7 testi)
  _kaynak: T7 · tarih: 2026-12-05 · id: e-6fb5d34b8c_
- [doğrulanmış] smart_auto modunda yeniden açılan test sorunu (geçersiz → geçerli) orta risk olduğundan aynı görevin diğer eklemeleriyle (TASKS kaydı dahil) birlikte onaya düşer
  _kaynak: T7 · tarih: 2026-12-05 · id: e-2615417fcd_
- [varsayım] Gizli veri tespiti kalıp tabanlıdır: bilinen anahtar adı/önek içermeyen sırlar maskelenmeyebilir; KEY/TOKEN içeren zararsız büyük harfli atamalar gereksiz maskelenebilir
  _kaynak: T7 · tarih: 2026-12-05 · id: e-7f08709de1_
- [doğrulanmış] T6 (güvenlik ve mimari inceleme) raporu T7’ye ulaşmadı; T6’ya özgü kritik/yüksek bulgular varsa henüz ele alınmadı
  _kaynak: T7 · tarih: 2026-12-05 · id: e-a131d9fbf4_
- [varsayım] T5 raporu T7’ye kısaltılmış ulaştı (Hata 3–7 açıklamaları eksikti); bu hatalar senaryo tablosundan yola çıkılarak yeniden üretildi ve düzeltildi — T5’in kastettiğiyle birebir aynı olmayabilir
  _kaynak: T7 · tarih: 2026-12-05 · id: e-66b0e39ced_
- [doğrulanmış] Talimat dosyası koruması yalnızca dosya araçlarında (write/delete) geçerlidir; run_command ile çalıştırılan bir komut (ör. echo > AGENTS.md) komut onay kurallarına tabidir, ayrıca talimat dosyası onayı istemez
  _kaynak: T8 · tarih: 2026-12-05 · id: e-8224333732_
- [doğrulanmış] Panel ham düzenleme günlüğü (userData) ve geçmiş anlık görüntüleri dosyanın tam içeriğini maskesiz tutar; kullanıcının dosyadan sildiği bir sır günlükte kalabilir (düşük önem, D4)
  _kaynak: T8 · tarih: 2026-12-05 · id: e-1fd31f5b79_
- [varsayım] Gizli veri tespiti kalıp tabanlıdır: ayraçsız ve rakam/simge içermeyen Türkçe parola ("şifrem elma") maskelenmez; "pass: [GİZLİ:assignment]" gibi zararsız atamalar maskelenebilir
  _kaynak: T8 · tarih: 2026-12-05 · id: e-9237245f09_
<!-- codepartner:end KNOWN_ISSUES -->
