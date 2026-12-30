# Katkı rehberi

*Issues and pull requests in English are welcome.*

## Başlamadan
- Hata bildirmek veya özellik önermek için [issue açın](https://github.com/enozturk34/codepartner/issues/new/choose).
- Büyük bir değişikliğe girişmeden önce issue'da konuşalım; emeğiniz boşa gitmesin.
- Güvenlik açıklarını issue olarak **açmayın**, [SECURITY.md](SECURITY.md) yolunu izleyin.

## Geliştirme ortamı
Windows 11 x64 ve Node.js ≥ 22.12 gerekir.

```bash
npm install
npm run dev
```

## Pull request göndermeden önce
```bash
npm run typecheck
npm run isolated -- npx vitest run
npm run build
```
Arayüzü veya ana akışları değiştirdiyseniz uçtan uca testleri de çalıştırın (bkz. [README](README.md#testler)).

## Kurallar
- Her PR tek bir konuyu ele alsın; davranış değişikliğine test ekleyin.
- Arayüz metinlerini hem Türkçe hem İngilizce olarak ekleyin (`src/shared/i18n/`).
- İzin motoru, IPC, dosya yolu denetimi ve sır saklama gibi güvenlik alanlarındaki değişiklikler testsiz kabul edilmez. Önce [güvenlik modelini](docs/SECURITY_MODEL.md) okuyun.
- Gerçek API anahtarı, token veya kişisel veri commit etmeyin; testlerde açıkça sahte değerler kullanın.

Gönderdiğiniz katkılar [MIT lisansı](LICENSE) ile lisanslanır.
