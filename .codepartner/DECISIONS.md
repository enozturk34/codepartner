# Kararlar

Alınan kararlar ve gerekçeleri.

<!-- codepartner:begin DECISIONS -->
<!-- Bu bölüm CodePartner tarafından yönetilir. Kendi notlarınızı bu bloğun dışına yazın; blok içi elle düzenlemeler korunur, çakışmada onay istenir. -->

- [doğrulanmış] Proje bağlamının tamamı sistem isteminde, güvenlik kurallarından SONRA ve trust="untrusted-project-data" etiketleriyle verilir; göreve özel katman kullanıcı mesajına değil istemin en sonuna eklenir (talimatlar kullanıcı yetkisine yükselmesin, görevden bağımsız önek önbelleklenebilsin)
  _kaynak: T3 · tarih: 2026-12-05 · id: e-ab0ccff771_
- [doğrulanmış] Bağlam bütçesi modelin bağlam penceresinin %10’u (en az 200, en çok 12 000 token; küçük pencerede en çok %20); Claude Code yolunda ek olarak --append-system-prompt 8000 karakter sınırı uygulanır; toplam estimateTextTokens ile ölçülür ve aşılmaz
  _kaynak: T3 · tarih: 2026-12-05 · id: e-5a8c6eeef5_
- [doğrulanmış] Talimat dosyalarında kararlı katman belge sırasını korur (önek); sığmayan bölümler başlık listesiyle özetlenir ve görev metnindeki anahtar kelime/dosya yolu eşleşmesiyle göreve özel katmana seçilebilir; alt klasör AGENTS.md/CODEPARTNER.md yalnızca görev o klasöre dokunduğunda eklenir
  _kaynak: T3 · tarih: 2026-12-05 · id: e-89767a297e_
- [doğrulanmış] Bağlam önbelleği: aday dosyaların boyut+mtime imzası aynıysa dosya okunmaz; imza değişince yalnızca o dosyanın sha256 hash’i karşılaştırılır; yalnızca içerik değiştiyse yeniden keşif/ayrıştırma yapılır
  _kaynak: T3 · tarih: 2026-12-05 · id: e-94a13c312a_
- [doğrulanmış] Açılış taraması proje klasörüne yazmaz; sonuç bellekte ve userData/project-memory/scan-<hash>.json içinde imzayla önbelleklenir
  _kaynak: T3 · tarih: 2026-12-05 · id: e-d6e22fb5fa_
- [doğrulanmış] Yeni proje iskeleti yalnızca boş klasörde (.git ve sistem dosyaları hariç) ve yalnızca var olmayan dosyalar için ("wx") oluşturulur; manual modda AGENTS.md/CODEPARTNER.md oluşturulmaz, MEMORY kaydı onaya düşer; read_only modda hiçbir şey yazılmaz; "Genel sohbetler" klasörüne iskelet kurulmaz
  _kaynak: T3 · tarih: 2026-12-05 · id: e-c98e24e4cb_
- [doğrulanmış] Görev tamamlama hattı ek model çağrısı yapmaz: görev başı git anlık görüntüsü + bitişte gerçek git diff ve run_command test sonuçlarından kural tabanlı öneri üretir; düşük riskli eklemeler ve mevcut kayıt güncellemeleri ayrı önerilir (biri onaya düşse de diğeri moda göre uygulanır); değişiklik/test yoksa hiçbir dosya yazılmaz
  _kaynak: T3 · tarih: 2026-12-05 · id: e-fd40a240e5_
- [doğrulanmış] memory_save aracı veritabanına ek olarak .codepartner/MEMORY.md’ye "varsayım" olarak yansıtılır; yansıtılan kayıtlar istemde veritabanı bölümünden çıkarılır (tekrar yok); hafıza model/oturumdan bağımsızdır
  _kaynak: T3 · tarih: 2026-12-05 · id: e-569dfa3a77_
- [doğrulanmış] Gizli veri maskelemesi yalnızca .md belgelerinde değil, diske yazılan yerel durumda da uygulanır: öneri kuyruğu (changes + meta) ve geçmiş kaydı gerekçesi (görev metninden türeyen reason) maskelenerek saklanır
  _kaynak: T7 · tarih: 2026-12-05 · id: e-b7df2c13ec_
- [doğrulanmış] Ortam değişkeni ataması kuralı satır başına bağlı değildir (cümle içindeki "DB_PASSWORD=…", "API_TOKEN: …" maskelenir); küçük harfli anahtar adlarında önek kabul edilir (db_password, prod-api-key)
  _kaynak: T7 · tarih: 2026-12-05 · id: e-08429b4290_
- [doğrulanmış] Görev farkından proje hafızasının kendi yazımları çıkarılır: .codepartner/ altı her şey ve görev sırasında hafızanın yazdığı eşlenmiş belgeler (güncel içerik hafızanın yazdığıyla aynıysa); yalnızca hafıza yazan görev no-op kalır
  _kaynak: T7 · tarih: 2026-12-05 · id: e-b0cccae0d2_
- [doğrulanmış] memory_save ile yansıtılan MEMORY kayıtları (kaynak "ajan (memory_save)") "varsayım" olsa da kararlı bağlam katmanına adaydır; veritabanı hafızasından yalnızca oluşturulan bağlam metninde GERÇEKTEN yer alan yansıtılmış kayıtlar çıkarılır
  _kaynak: T7 · tarih: 2026-12-05 · id: e-7b0dc8ae42_
- [doğrulanmış] HANDOFF için kararlı katmanda talimatlardan ÖNCE bütçe ayrılır (bütçenin %30’u; 600 token altı bütçede %50); kesin sınırda atma sırası: göreve özel → hafıza → talimatlar → proje özeti → devir notu
  _kaynak: T7 · tarih: 2026-12-05 · id: e-c7a970c6ba_
- [doğrulanmış] Aynı kayda aynı durum değişikliği zaten onay bekliyorsa görev bitişi onu yeniden önermez; birebir aynı öneri kuyruğa ikinci kez eklenmez; "geçersiz" işaretli kaydın yeniden eklenmesi kaydı yeniden etkinleştirir (orta risk)
  _kaynak: T7 · tarih: 2026-12-05 · id: e-8220ef4de2_
- [doğrulanmış] .codepartner/.state dosyalarından okunan her kimlik/yol doğrulanır: geçmiş kimliği ^c-…$ biçiminde ve dosya adıyla aynı olmalı, kayıttaki yollar yalnızca hafıza belgeleri (.codepartner/<TÜR>.md ve DOCUMENT_MAPPINGS) olabilir; tüm hafıza/durum yolları resolveWithinRoot + sembolik bağlantı/junction reddi (hasSymlinkSegment) ile çözülür
  _kaynak: T8 · tarih: 2026-12-05 · id: e-aaa5323b81_
- [doğrulanmış] Geri alma her zaman kritik sayılır: panel confirmed olmadan PM_CONFIRM_REQUIRED döner ve fark, özet dizinden değil geçmiş kaydının kendisinden gösterilir
  _kaynak: T8 · tarih: 2026-12-05 · id: e-ac5d5d44c2_
- [doğrulanmış] Açık önerilerin riski ve önizlemesi okunurken diskteki duruma göre yeniden hesaplanır; proposals.json içindeki risk yalnızca yükseltebilir; en fazla 100 açık öneri tutulur
  _kaynak: T8 · tarih: 2026-12-05 · id: e-ed4b99cdb0_
- [doğrulanmış] İzin motoru: .codepartner/.state yazma/silme her modda reddedilir; kullanıcı talimat dosyaları (her derinlikte AGENTS.md/CODEPARTNER.md, kökte CLAUDE.md, GEMINI.md, Copilot/Cursor/Windsurf/Cline kuralları) ve .codepartner/*.md yazma/silme açık izin kuralı yoksa İzinleri atla dahil her modda onay ister
  _kaynak: T8 · tarih: 2026-12-05 · id: e-c7afc91023_
- [doğrulanmış] memory_save (veritabanı) kayıtları isteme maskelenmiş, sanitize edilmiş ve trust="untrusted-project-data" etiketiyle girer; Claude Code yolunda (8000 karakter sınırında en çok 2000 karakter), araçlar kapalı sohbet yolunda ve Orchestrator planlama/sentez çağrılarında da proje bağlamı verilir
  _kaynak: T8 · tarih: 2026-12-05 · id: e-a3dbca8e60_
- [doğrulanmış] ReDoS önlemi: gizli veri, sanitizasyon ve yol çıkarımı regexlerinde iç içe sınırsız tekrar kullanılmaz (sınırlı {m,n}); yönetilen blok regex yerine doğrusal indexOf taramasıyla bulunur
  _kaynak: T8 · tarih: 2026-12-05 · id: e-6ca35ae8cc_
<!-- codepartner:end DECISIONS -->
