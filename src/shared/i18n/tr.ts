import { agentsTr } from './parts/agents.tr'
import { chat1Tr } from './parts/chat1.tr'
import { chat2Tr } from './parts/chat2.tr'
import { set1Tr } from './parts/set1.tr'
import { set2Tr } from './parts/set2.tr'
import { shellTr } from './parts/shell.tr'
import { miscTr } from './parts/misc.tr'
import { lblTr } from './parts/lbl.tr'
import { mainmsgTr } from './parts/mainmsg.tr'
import { mm1Tr } from './parts/mm1.tr'
import { mm2Tr } from './parts/mm2.tr'
import { mm3Tr } from './parts/mm3.tr'
import { mm4Tr } from './parts/mm4.tr'
import { mm5Tr } from './parts/mm5.tr'
import { mm6Tr } from './parts/mm6.tr'
// Türkçe sözlük: kaynak ve varsayılan dil. Metinler uygulamadaki özgün Türkçe ifadelerle birebir aynıdır.
// Yeni anahtar eklerken en.ts'ye de eklemek zorunludur (tip denetimi).
export const trBase = {
  // ---- Ortak ----
  'common.save': 'Kaydet',
  'common.refresh': 'Yenile',
  'common.default': 'Varsayılan',
  'common.secondsShort': 'sn',
  'common.auto': 'Otomatik',
  'common.off': 'Kapalı',
  'common.unlimited': 'Sınırsız',
  'common.remove': 'Kaldır',
  'common.newChat': 'Yeni sohbet',
  'common.openProject': 'Proje klasörü aç',
  'common.disabled': 'Devre dışı',

  // ---- Ayarlar: gezinme ----
  'nav.general': 'Genel',
  'nav.appearance': 'Görünüm',
  'nav.providers': 'LLM sağlayıcıları',
  'nav.models': 'Yerel modeller',
  'nav.claude': 'Claude Agent',
  'nav.openrouter': 'OpenRouter',
  'nav.agent': 'Agent ayarları',
  'nav.permissions': 'İzinler',
  'nav.project': 'Proje ayarları',
  'nav.mcp': 'MCP',
  'nav.skills': 'Skills ve komutlar',
  'nav.memory': 'Hafıza',
  'nav.projectMemory': 'Proje hafızası',
  'nav.terminal': 'Terminal',
  'nav.orchestrator': 'Merkezi Orchestrator',
  'nav.routing': 'Uzman model seçimi',
  'nav.router': 'Model yönlendirici',
  'nav.voice': 'Ses (Türkçe)',
  'nav.image': 'Görsel üretimi',
  'nav.video': 'Video üretimi',
  'nav.computer': 'Bilgisayar kontrolü',
  'nav.creative': 'Creative Studio',
  'nav.resources': 'Kaynak yönetimi',
  'nav.caching': 'Önbellek',
  'nav.notifications': 'Bildirimler',
  'nav.shortcuts': 'Kısayollar',
  'nav.setup': 'Kurulum',
  'nav.updates': 'Güncellemeler',
  'settings.backToChat': 'Sohbete dön',
  'settings.nav.phaseTitle': "Bu bölüm Aşama {phase}'te eklenecek",
  'settings.nav.phase': 'Aşama {phase}',

  // ---- Ayarlar: Genel ----
  'settings.general.desc': 'Uygulama bilgileri ve veri konumu.',
  'settings.general.userData': 'Uygulama verisi',
  'settings.general.openFolder': 'Klasörü aç',
  'settings.general.encryption': 'Gizli anahtar şifrelemesi',
  'settings.general.encryptionDesc': 'API anahtarları Windows DPAPI (Electron safeStorage) ile şifrelenir.',
  'settings.general.available': 'Kullanılabilir',
  'settings.general.unavailable': 'Kullanılamıyor',
  'settings.general.version': 'Sürüm',
  'settings.general.developer': 'Geliştirici',
  'settings.language.label': 'Arayüz dili',
  'settings.language.desc': 'Teknik çıktılar (log, hata ayrıntısı) orijinal dilinde gösterilir.',
  'settings.explorer.added': 'Gezgin menüsüne "CodePartner ile aç" eklendi.',
  'settings.explorer.removed': 'Gezgin menüsünden kaldırıldı.',
  'settings.explorer.label': 'Gezgin sağ tık menüsü: "CodePartner ile aç"',
  'settings.explorer.staleDesc': 'Kayıtlı menü başka bir kurulumu gösteriyor (uygulama taşınmış ya da başka sürüm). Yeniden açıp kapatarak bu kuruluma bağlayabilirsiniz.',
  'settings.explorer.desc': 'Bir klasöre ya da klasörün içindeki boş alana sağ tıklayınca o klasörde yeni sohbet başlatır. Yalnızca bu Windows kullanıcısı için eklenir; yönetici izni gerekmez. Windows 11\'de "Daha fazla seçenek göster" altında görünür.',

  // ---- Ayarlar: Bildirimler ----
  'settings.notifications.desc': 'Uzun süren görevlerde CodePartner arka plandayken Windows bildirimiyle haber verir. Bildirime tıklayınca ilgili sohbet açılır.',
  'settings.notifications.enabled': 'Masaüstü bildirimleri',
  'settings.notifications.enabledDesc': 'Tümünü açar veya kapatır.',
  'settings.notifications.completed': 'Tamamlanan görevler',
  'settings.notifications.completedDesc': 'Ajan bir görevi bitirdiğinde ya da görev hata ile sonlandığında.',
  'settings.notifications.approval': 'Onay istekleri',
  'settings.notifications.approvalDesc': 'Ajan bir komut ya da dosya işlemi için onayınızı beklediğinde.',
  'settings.notifications.question': 'Ajanın soruları',
  'settings.notifications.questionDesc': 'Ajan devam etmek için sizden bir seçim istediğinde.',
  'settings.notifications.onlyUnfocused': 'Yalnızca pencere arka plandayken',
  'settings.notifications.onlyUnfocusedDesc': "Kapalıysa CodePartner'a bakarken de bildirim gösterilir.",
  'settings.notifications.test': 'Deneme',
  'settings.notifications.testDesc': 'Windows Odak Yardımı / Rahatsız etmeyin açıksa bildirimler görünmeyebilir.',
  'settings.notifications.testSent': 'Deneme bildirimi gönderildi.',
  'settings.notifications.unsupported': 'Bu sistemde masaüstü bildirimleri kullanılamıyor.',
  'settings.notifications.testButton': 'Deneme bildirimi gönder',

  // ---- Ayarlar: Görünüm ----
  'settings.appearance.desc': 'CodePartner şu anda yalnızca koyu temayı destekler.',
  'settings.appearance.theme': 'Tema',
  'settings.appearance.dark': 'Koyu',
  'settings.appearance.fontSize': 'Arayüz yazı boyutu',

  // ---- Ayarlar: Sağlayıcılar ----
  'settings.providers.desc': 'Yerel model sunucularının adreslerini yapılandırın. Yerel modeller verinizi bilgisayarınızdan dışarı göndermez.',
  'settings.providers.defaultHint': 'Varsayılan: {url}',
  'settings.providers.local': 'Yerel',
  'settings.providers.connected': 'Bağlı',
  'settings.providers.notRunning': 'Çalışmıyor',
  'settings.providers.disconnected': 'Bağlı değil',
  'settings.providers.test': 'Test et',
  'settings.providers.success': 'Bağlantı başarılı — {count} sohbet modeli bulundu.',
  'settings.providers.notRunningHint': '{error} Kullanmıyorsanız sağ üstteki anahtarla kapatabilirsiniz.',

  // ---- Ayarlar: Yerel modeller ----
  'settings.models.cap.yes': 'Var',
  'settings.models.cap.no': 'Yok',
  'settings.models.cap.unverified': 'Doğrulanmadı',
  'settings.models.desc': "Sağlayıcılardan okunan kurulu modeller. Yetenekler sağlayıcı API'sinden alınır; doğrulanamayanlar öyle işaretlenir.",
  'settings.models.count': '{count} model',
  'settings.models.notConnected': 'bağlı değil',
  'settings.models.disabled': 'devre dışı',
  'settings.models.none': 'Kurulu model yok.',
  'settings.models.providerDisabled': 'Sağlayıcı devre dışı.',
  'settings.models.gemmaHint': 'Gemma 4 için yukarıdaki model yöneticisinden örn. {model} indirebilirsiniz.',
  'settings.models.context': '{tokens} bağlam',
  'settings.models.contextUnknown': 'bağlam bilinmiyor',
  'settings.models.capsLine': 'Araç çağırma: {tools} · Görsel: {vision} · Akıl yürütme: {reasoning}',
  'settings.models.makeDefault': 'Varsayılan yap',

  // ---- Ayarlar: Agent ----
  'settings.agent.desc': 'Ajanın araç kullanımı ve çalışma sınırları. İzin modları ve kurallar İzinler bölümünde.',
  'settings.agent.tools': 'Araçları kullan',
  'settings.agent.toolsDesc': 'Kapalıyken model yalnızca sohbet eder; dosya ve terminal araçlarına erişemez.',
  'settings.agent.toolTimeout': 'Araç zaman aşımı',
  'settings.agent.toolTimeoutDesc': 'Tek bir araç çağrısı için üst sınır.',
  'settings.agent.cmdTimeout': 'Komut zaman aşımı',
  'settings.agent.cmdTimeoutDesc': 'run_command için varsayılan süre; aşılırsa süreç ağacı sonlandırılır.',
  'settings.agent.protocol': 'Araç çağırma protokolü',
  'settings.agent.protocolDesc': 'Otomatik: model tool calling destekliyorsa onu, desteklemiyorsa doğrulanmış metin protokolünü kullanır.',
  'settings.agent.protocol.native': 'Tool calling',
  'settings.agent.protocol.text': 'Metin protokolü',
  'settings.agent.subagents': 'Alt ajanlar',
  'settings.agent.subagentsDesc': 'Ana ajan büyük görevleri araştırma, kod, test ve inceleme alt ajanlarına bölebilir. Alt ajanların her araç çağrısı aynı izin kurallarına tabidir.',
  'settings.agent.compact': 'Otomatik bağlam sıkıştırma',
  'settings.agent.compactDesc': 'Konuşma modelin bağlam bütçesinin bu oranını aşınca eski turlar LLM ile özetlenir. Kapalıyken eski araç çıktıları kısaltılır ve en eski turlar çıkarılır.',
  'settings.agent.cloudMax': 'Bulut modeli çıktı sınırı',
  'settings.agent.cloudMaxDesc': 'Bulut (ücretli olabilen) modellerin tek yanıtta üretebileceği en fazla token. Takılıp çok uzun yanıt üreten bir modelin beklenmedik ücret çıkarmasını önler; modelin kendi sınırı daha küçükse o geçerlidir. Yanıt sınırda kesilirse sohbette uyarı görünür. Yerel ve ücretsiz bulut modellerine uygulanmaz; onlarda modelin kendi üst sınırı kullanılır.',
  'settings.agent.temperature': 'Sıcaklık (temperature)',
  'settings.agent.temperatureDesc': 'Düşük değerler daha tutarlı kod üretir.',

  // ---- Ayarlar: Terminal ----
  'settings.terminal.wslCheckFailed': 'WSL denetlenemedi: {error}',
  'settings.terminal.desc': 'Alt paneldeki etkileşimli terminal (node-pty / ConPTY).',
  'settings.terminal.shell': 'Varsayılan kabuk',
  'settings.terminal.shellDesc': 'Yeni terminal sekmeleri bu kabukla açılır.',
  'settings.terminal.fontSize': 'Yazı boyutu',
  'settings.terminal.env': 'Çalışma ortamı',
  'settings.terminal.envDesc': 'Windows: PowerShell/CMD. WSL: hem terminal sekmeleri hem ajanın komutları seçili Linux dağıtımında (bash) çalışır; proje yolu otomatik /mnt/... olarak çevrilir. Açık terminaller etkilenmez, yeni açılanlar yeni ortamı kullanır.',
  'settings.terminal.wslChecking': 'WSL kontrol ediliyor…',
  'settings.terminal.wslReady': 'WSL hazır ({distro})',
  'settings.terminal.wslMissing': 'WSL bulunamadı',
  'settings.terminal.defaultParen': '(varsayılan)',

  // ---- Ayarlar: Kısayollar ----
  'settings.shortcuts.desc': 'Kısayolları özelleştirme sonraki sürümlerde eklenecek.',
  'shortcut.newChat': 'Yeni sohbet',
  'shortcut.openProject': 'Proje klasörü aç',
  'shortcut.terminal': 'Terminal panelini aç/kapat',
  'shortcut.settings': 'Ayarlar',
  'shortcut.emergencyStop': 'Acil durdurma: tüm ajan görevlerini ve bilgisayar kontrolünü durdur (genel kısayol)',
  'shortcut.rightPanel': 'Görev adımları / değişiklikler panelini aç/kapat',
  'shortcut.saveFile': 'Editördeki dosyayı kaydet',
  'shortcut.send': 'Mesaj gönder',
  'shortcut.newLine': 'Yeni satır',
  'shortcut.stop': 'Yanıt üretimini durdur (composer odaktayken)',

  // ---- Proje kaldırma ----
  'removeProject.title': 'Proje listeden kaldırılsın mı?',
  'removeProject.desc': '"{name}" ve bu projeye ait sohbet geçmişi CodePartner\'dan kaldırılır.{note}',
  'removeProject.noteMissing': ' Klasör zaten diskte bulunamıyor.',
  'removeProject.noteKept': ' Diskteki dosyalarınız silinmez.',

  // ---- Hoş geldin ----
  'welcome.title': "CodePartner'a hoş geldiniz",
  'welcome.subtitle': 'Hemen sohbete başlayın ya da üzerinde çalışacağınız proje klasörünü açın.',
  'welcome.version': 'Sürüm {version}',
  'welcome.noFolderNote': 'Klasörsüz sohbette ajanın oluşturduğu dosyalar Belgeler › CodePartner Sohbetleri klasörüne kaydedilir.',
  'welcome.recent': 'Son projeler',
  'welcome.folderMissing': 'Klasör bulunamadı',
  'welcome.removeAria': '{name} projesini listeden kaldır',
  'welcome.removeTitle': 'Listeden kaldır',
  'welcome.providers': 'Yerel model sağlayıcıları',
  'welcome.checking': 'Kontrol ediliyor…',

  // ---- Üst çubuk ----
  'header.cloudGeneric': 'bulut',
  'header.settings': 'Ayarlar',
  'header.agents': 'Ajan Yönetim Merkezi',
  'header.performance': 'Model Performansı',
  'header.resources': 'GPU ve Sistem Kaynakları',
  'header.creative': 'Creative Studio',
  'header.usage': 'Kullanım ve bakiye',
  'header.setup': 'Kurulum',
  'header.memory': 'Proje Hafızası',
  'header.awaitingApproval': 'Onay bekliyor',
  'header.paused': 'Duraklatıldı',
  'header.running': 'Çalışıyor',
  'header.step': 'adım {step}/{max}',
  'header.ready': 'Hazır',
  'header.toolsOffTitle': "Araçlar Ayarlar → Agent ayarları'ndan kapatıldı. Model yalnızca sohbet eder.",
  'header.toolsOff': 'Araçlar kapalı',
  'header.computerStopTitle': "Ajan şu anda tarayıcı veya masaüstü üzerinde işlem yapıyor. Durdurmak için tıklayın ya da Ctrl+Shift+Q'ya basın (CodePartner arka plandayken de çalışır).",
  'header.computerStop': 'Bilgisayar kontrolü çalışıyor · Durdur',
  'header.computerOnTitle': 'Bilgisayar kontrolü açık: ajan izin moduna göre tarayıcı ve masaüstü uygulamalarını kullanabilir. Acil durdurma: Ctrl+Shift+Q',
  'header.computerOn': 'Bilgisayar kontrolü açık',
  'header.computerOnShort': 'Açık',
  'header.computerOffTitle': 'Bilgisayar kontrolü kapalı. Ayarlar → Bilgisayar kontrolü bölümünden etkinleştirilebilir.',
  'header.computerOff': 'Bilgisayar kontrolü kapalı',
  'header.cloudTitle': 'Aktif model bulutta ({name}). Konuşma ve araç çıktıları bu sağlayıcıya gönderilir.',
  'header.cloudNamed': 'Bulut: {name}',
  'header.cloud': 'Bulut',
  'header.terminalTitle': 'Terminal paneli (Ctrl+`)',
  'header.rightPanelTitle': 'Görev adımları, değişiklikler ve araçlar paneli (Ctrl+B)',
  'header.rightPanel': 'Sağ panel',
  'header.ctxUsage': 'Tahmini bağlam kullanımı: ~{used} / {max} token',
  'header.ctxUsageUnknown': 'Tahmini bağlam kullanımı (modelin bağlam penceresi bilinmiyor)',
  'header.ctxClick': 'ayrıntılar, önbellek ve ücret için tıklayın',
  'header.ctx': 'Bağlam',
  'header.costTitle': 'Bu oturumun tahmini toplam maliyeti (sağlayıcının bildirdiği veya katalog fiyatından hesaplanan)',
  'header.compactTitle': 'Konuşmayı özetle: eski turlar LLM ile özetlenir ve bağlam küçülür (son iki tur korunur)',

  // ---- Uygulama / hata sınırı ----
  'error.boundary.title': 'Beklenmeyen bir arayüz hatası oluştu',
  'error.boundary.reload': 'Yeniden yükle',
  'app.editorLoading': 'Editör yükleniyor…',

  // ---- Ana süreç: bildirimler ve diyaloglar ----
  'notify.completed': 'Tamamlandı · {title}',
  'notify.taskDone': 'Görev tamamlandı.',
  'notify.error': 'Hata · {title}',
  'notify.approval': 'Onayınız gerekiyor · {title}',
  'notify.question': 'Ajan bir soru soruyor · {title}',
  'notify.testBody': 'Bildirimler çalışıyor. Görev bitince, onay ya da yanıt gerektiğinde burada haber vereceğim.',
  'dialog.folderOpenFailed.title': 'Klasör açılamadı',
  'dialog.folderOpenFailed.message': 'CodePartner bu klasörü açamadı:\n{path}',
  'dialog.dbRecovered.title': 'Veritabanı kurtarıldı',
  'dialog.dbRecovered.message': 'Veritabanı dosyası bozuk olduğu için yeni bir veritabanı oluşturuldu.',
  'dialog.dbRecovered.detail': 'Eski dosya şuraya taşındı:\n{path}',
  'dialog.startFailed': 'CodePartner başlatılamadı'
}

export const tr = {
  ...trBase,
  ...agentsTr,
  ...chat1Tr,
  ...chat2Tr,
  ...set1Tr,
  ...set2Tr,
  ...shellTr,
  ...miscTr,
  ...lblTr,
  ...mainmsgTr,
  ...mm1Tr,
  ...mm2Tr,
  ...mm3Tr,
  ...mm4Tr,
  ...mm5Tr,
  ...mm6Tr
}

export type MessageKey = keyof typeof tr
