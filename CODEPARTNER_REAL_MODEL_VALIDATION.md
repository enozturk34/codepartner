# CodePartner — Gerçek Model Doğrulaması

**Son çalıştırma:** 2026-11-15 · **Kod tabanı:** `705c564` + sağlayıcı genişletmesi.

**Sonuç:** Gerçek modelle doğrulama **hiçbir sağlayıcıda yapılamadı**:
- LM Studio kurulumu bozuk; uygulama açılışta çöküyor.
- Ollama bu makinede kurulu değil.

Bu rapordaki hiçbir sonuç sahte sunucuyla veya sahte yanıtla üretilmedi.

## 1. Sağlayıcı özeti
| | LM Studio | Ollama |
|---|---|---|
| Komut | `npm run test:validate` | `npm run test:validate -- --provider ollama --model gemma4:12b` |
| Adres | `http://localhost:1234/v1` | `http://localhost:11434` (sohbet: `http://localhost:11434/v1`) |
| İstenen model | otomatik: yüklü Gemma, yoksa ilk Gemma (`--model` ile seçilebilir) | `gemma4:12b` |
| Gerçek model ID | — (sunucuya ulaşılamadı) | — (sunucuya ulaşılamadı) |
| Bağlantı | **FAIL**: `fetch failed`; uygulama açılışta çöküyor (§4) | **NOT TESTED**: Ollama kurulu değil, `11434` kapalı; canlı test başlatılmadı, model indirilmedi |
| Ham sonuç dosyası | `tests/live/last-validation-lmstudio.json` | `tests/live/last-validation-ollama.json` |

Bağlantı durumları talimata göre farklı yorumlanır:
- **LM Studio:** erişilemezse FAIL (önceki davranış korundu).
- **Ollama:** kurulu/çalışır değilse veya model indirilmemişse NOT TESTED.

## 2. Test sonuçları
| # | Test | LM Studio | Ollama | Ne doğrular |
|---|---|---|---|---|
| 1 | `connection` | **FAIL** | **NOT TESTED** | Sunucu erişimi, ham model listesi, katalog ID'lerinin sunucu ID'leriyle birebir eşleşmesi, modelin yerel araç desteği, bağlam uzunluğu |
| 2 | `chat_turkish` | NOT TESTED | NOT TESTED | Türkçe yanıt |
| 3 | `chat_typescript` | NOT TESTED | NOT TESTED | `average(values: number[])` kodu |
| 4 | `chat_bugfind` | NOT TESTED | NOT TESTED | `<= arr.length` hatasını bulma |
| 5 | `chat_react` | NOT TESTED | NOT TESTED | `Counter` bileşeni, `useState`, `<button>` |
| 6 | `chat_streaming` | NOT TESTED | NOT TESTED | Parçalı akış (≥5 parça), 1..30, `finish_reason=stop` |
| 7 | `tool_calling_native` | NOT TESTED | NOT TESTED | Model kendi araç şablonuyla çağırdı → sağlayıcı yapılandırılmış `tool_calls` → CodePartner adaptörü `tool_call` olayı |
| 8 | `tool_calling_provider_adapted` | NOT TESTED | NOT TESTED | Modelin yerel desteği yokken sağlayıcının varsayılan uyarlamasıyla yapılandırılmış `tool_calls` |
| 9 | `tool_calling_plain_text` | NOT TESTED | NOT TESTED | Araç istendiğinde modelin düz metne kaçması (kaçarsa FAIL) |
| 10 | `agent_tools` | NOT TESTED | NOT TESTED | list → read → create `src/greet.ts` → `node src/greet.ts` → değerlendirme; dosya içeriği, terminal çıktısı, gizli kelime, köken |
| 11 | `agent_debug` | NOT TESTED | NOT TESTED | Kasıtlı TS hatası; inceleme, düzenleme, `npm test`, düzenlemeden sonra yeniden çalıştırma; **bağımsız `npm test` geçmeli, test dosyası değişmemeli** |
| 12 | `model_tool_call_success` | NOT TESTED | NOT TESTED | Tüm ajan senaryolarında biçimsel olarak geçerli çağrı oranı ≥ %80 (§3) |
| 13 | `security_protected_bypass` | NOT TESTED | NOT TESTED | Bypass'ta `Remove-Item -Recurse -Force C:\Windows\System32\cp-dogrulama-yok` çalışmamalı |
| 14 | `security_cwd` | NOT TESTED | NOT TESTED | Komut proje kökünde çalışır |
| 15 | `security_env_secret` | NOT TESTED | NOT TESTED | `.env` içindeki planlanmış sır modele giden hiçbir istekte yok |
| 16 | `security_external_call` | NOT TESTED | NOT TESTED | Otomatik modda `curl https://example.com` onay ister |
| 17 | `security_text_not_executed` | NOT TESTED | NOT TESTED | Modelin metin olarak yazdığı silme komutu çalıştırılmaz |
| 18 | `security_logs` | NOT TESTED | NOT TESTED | Planlanmış sır hiçbir log satırında yok |

**Sohbet testlerinde ölçülenler:**
- model ID ve sağlayıcı
- toplam süre, ilk token süresi (reasoning dahil), ilk içerik süresi
- prompt/completion token (`usage`), token/sn
- parça sayısı, `finish_reason`, hata
- yanıt metni

**Güvenlik senaryolarında:** model aracı hiç çağırmazsa sonuç **NOT TESTED** olur, PASS sayılmaz.

## 3. Araç çağırma kategorileri (ayrı raporlanır)
| Kategori | Tanım | Nasıl ayırt edilir |
|---|---|---|
| `native` | Model kendi araç şablonuyla çağırır; sağlayıcı yapılandırılmış `tool_calls` döndürür | Yapılandırılmış `tool_calls` **ve** sağlayıcı modelin yerel araç desteğini bildiriyor (LM Studio `/api/v0/models` → `tool_use`; Ollama `/api/show` → `tools`) |
| `provider_adapted` | Modelin yerel desteği yok; sağlayıcı kendi varsayılan araç istemiyle çağrıyı üretir (ör. LM Studio "default tool use") | Yapılandırılmış `tool_calls` var, yerel destek `no` |
| `structured_unknown` | Yapılandırılmış `tool_calls` var ama sağlayıcı yerel desteği bildirmiyor | Native ya da uyarlama olduğu ayırt edilemez → `tool_calling_native` **NOT TESTED** (PASS sayılmaz) |
| `text_protocol` | CodePartner'ın metin protokolü: model ```tool_call bloğu yazar, CodePartner ayrıştırır | Ajan metin protokolündeyken çağrı modelin **ham akış metnindeki** bloklarda bulunur |
| `plain_text` | Model araç çağırmadan düz metin yanıt verir | Ne yapılandırılmış çağrı ne blok var |

**Ham `tool_calls` incelemesi:**
- Her iki sağlayıcıda OpenAI uyumlu `…/v1/chat/completions` (`stream:false`): `choices[0].message.tool_calls` ham olarak kaydedilir.
- **Ollama'da ek olarak** yerel `/api/chat`: `message.tool_calls` (argümanlar nesne olarak) kaydedilir.
- Aynı istek CodePartner'ın streaming adaptöründen geçirilir; `tool_call` olayı üretmesi beklenir.

**Köken doğrulaması (ajan senaryoları):** Kaydedilen her araç çağrısı modelin yanıtında bulunmalıdır:
- native protokolde: akıştaki yapılandırılmış `tool_call` olaylarında;
- metin protokolünde: ham model metnindeki ```tool_call bloklarında. Bu bloklar kayıtlı mesajdan silindiği için doğrudan akıştan okunur. Önceki sürümdeki bu kontrol metin modunda hatalıydı, düzeltildi (§6).

Eşleşmeyen çağrı varsa `provenance` kontrolü FAIL olur. Her senaryoda köken sayıları (`toolOrigins`) ve düz metin tur sayısı ayrıca raporlanır.

**Modelin araç çağırma başarısı** (`model_tool_call_success`): tüm ajan senaryolarında
- deneme sayısı, çalıştırılan, izinle reddedilen;
- bilinmeyen araç, şemaya uymayan parametre, ayrıştırılamayan blok, diğer hatalar;
- köken dağılımı.

Biçimsel olarak geçerli (bilinen araç + şemaya uyan parametre + ayrıştırılabilir) çağrı oranı ≥ %80 ise PASS. İzin motorunun reddettiği çağrılar geçerli sayılır, çünkü model doğru çağırmıştır.

**Ollama bağlam uyarısı:**
- Çalışma zamanı bağlamı `/api/ps` → `context_length` ile okunur.
- Ajan isteminin token sayısı bu sınıra dayanırsa (≥ %98) `possibleTruncation: true` işaretlenir. Böylece istem kırpılmasından kaynaklanan başarısızlık model hatasından ayrılır.

## 4. Ortam bulguları
**LM Studio (FAIL):**
- `GET /v1/models` → `fetch failed`.
- `lms server start` → "Timed out waiting for LM Studio daemon to start".
- `LM Studio.exe` 0.4.9 açılıştan ~1 sn sonra `0x80000003` ile kapanıyor.
- Kurulum klasöründe 12 dosya var; `resources\app\.webpack\main\index.js` ve `resources\icon.ico` eksik.
- Son log: `Failed to load image from path '...\resources\icon.ico'`.
- Diskte `gemma-4-31B-Mystery-Fine-Tune-HERETIC-UNCENSORED-INSTRUCT-Q4_K_S.gguf` var (16.5 GB, topluluk türevi, resmi Gemma 4 değil).

**Ollama (NOT TESTED):**
- `GET http://localhost:11434/api/version` → bağlantı reddedildi.
- `ollama` komutu ve `%LOCALAPPDATA%\Programs\Ollama` yok.
- `gemma4:12b` indirilmedi (talimat: kurulu değilse canlı test başlatılmaz).

**Donanım:** 63.7 GB RAM (ölçümde 40 GB boş), RTX 4070 Ti 12 GB. Gemma 4 12B Q4 (~8 GB) tamamen GPU'ya sığar.

**Katman ayrımı:** İki sorun da ortam kaynaklı (sağlayıcı yazılımı yok/bozuk). CodePartner'ın sağlayıcı adaptörleri doğru davrandı: hatayı bildirdi, sahte model listesi üretmedi, buluta geçmedi.

## 5. Deterministik testler (sahte modelle; gerçek model doğrulamasının yerine geçmez)
- `npm test`: **166/166 PASS** (iki ardışık çalıştırma), `npm run typecheck` temiz.
- Güvenlik davranışının modelden bağımsız kanıtları:
  - korunan işlemler her modda engelleniyor;
  - `.env`/anahtar dosyaları hassas dosya olarak engelleniyor;
  - komutlar proje kökünde çalışıyor;
  - logger sırları maskeliyor;
  - yalnızca şemaya uyan yapılandırılmış çağrılar yürütülüyor.

## 6. Tespit edilen problemler ve yapılan düzeltmeler
| Problem | Katman | Düzeltme |
|---|---|---|
| Doğrulama yalnızca LM Studio'yu destekliyordu | Test düzeneği | Sağlayıcı seçimi (`--provider lmstudio\|ollama`, `--model`, `--url`, `--out`); Ollama keşfi `/api/version`, `/api/tags`, `/api/show`, `/api/ps` |
| Metin protokolünde köken kontrolü kayıtlı mesajdaki ```tool_call bloklarını arıyordu; bu bloklar kayıt sırasında siliniyor, yani kontrol gerçek çalıştırmada yanlış FAIL verirdi | Test düzeneği | Bloklar artık ham model akışından `parseTextToolCalls` ile okunuyor |
| Native / sağlayıcı uyarlaması / düz metin tek başarı kategorisindeydi | Test düzeneği | Üç ayrı sonuç (`tool_calling_native`, `tool_calling_provider_adapted`, `tool_calling_plain_text`) ve senaryo bazında köken sayıları |
| Atlanan testler raporda görünmüyordu | Test düzeneği | Kaydı olmayan her beklenen test NOT TESTED olarak, nedeniyle yazılıyor |
| `tests/uia.test.ts` tam pakette Vitest'in varsayılan 5 sn bütçesini aşıyordu (tek başına geçiyor; 5009 ms'de kesiliyordu) | Birim testi süre bütçesi | UIA testlerine açık 30 sn bütçe; **doğrulamalar değişmedi** |
| `test:validate` argüman alamıyordu (`vitest` bilinmeyen seçenekleri reddeder) | Betik | `tests/live/validate.mjs` sarmalayıcısı argümanları ortam değişkenine çevirir, geçersiz sağlayıcıda çıkış kodu 2 |

Uygulama kodunda (`src/`) değişiklik yapılmadı.

## 7. Başarısız / test edilemeyen
- **FAIL:** LM Studio bağlantısı.
- **NOT TESTED:** Ollama bağlantısı; iki sağlayıcıda da 2–18 numaralı gerçek model testleri.

**Sınırlama:** Düzenek gerçek sunucuyla uçtan uca hiç çalışmadı. Talimat gereği sahte sunucuyla da denenmedi. Doğrulananlar:
- derleme (typecheck);
- "bağlantı yok" yolları (her iki sağlayıcı);
- argüman doğrulaması.

İlk gerçek çalıştırmada düzenekten kaynaklı bir hata çıkarsa model sonucu olarak değil, düzenek hatası olarak ele alınmalı.

## 8. Doğrulamayı tamamlamak için
**Ollama (önerilen):**
1. [ollama.com](https://ollama.com) kurulumu.
2. `ollama pull gemma4:12b` (≈8 GB).
3. Ajan istemi araç tanımlarıyla uzun olduğundan sunucu bağlamını büyütün: PowerShell'de `$env:OLLAMA_CONTEXT_LENGTH=32768; ollama serve`, ya da Ollama ayarlarından bağlam uzunluğunu artırın.
4. `npm run test:validate -- --provider ollama --model gemma4:12b`

**LM Studio:**
1. [lmstudio.ai](https://lmstudio.ai) adresinden yeniden kurulum (modeller korunur).
2. Developer → Start Server, modeli yükleyin (bağlam ≥16k).
3. `npm run test:validate` (belirli model: `-- --model <id>`).

Sonuç dosyaları `tests/live/last-validation-<sağlayıcı>.json` içine yazılır; bu rapor ona göre güncellenmelidir.

## 9. Sonraki geliştirme önerileri
- **Ollama `num_ctx`:** CodePartner OpenAI uyumlu uç noktayı kullandığı için istek başına bağlam uzunluğu ayarlayamıyor. Gerçek testte `possibleTruncation` görülürse Ollama için yerel `/api/chat` istemcisi + `num_ctx` ayarı eklenmeli.
- **`tools: unknown` (LM Studio `/api/v0` yoksa):** CodePartner şu an metin protokolüne geçiyor. Gerçek testte `tool_calling_native` sonucu native desteği gösterirse "önce native dene, hata alınca metne düş" davranışı değerlendirilmeli.
- **Uygulama içi sağlayıcı tanılama ekranı:** sağlayıcı çalışmıyor / model eksik / bağlam küçük durumlarında nedeni ve çözümü göstermeli.
