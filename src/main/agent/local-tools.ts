// 2.1: Yerel modellere giden araç listesi. 60+ aracın tanımı ~8–10K token tutar; 16K pencereli yerel modelde bu, sohbet
// geçmişine yer bırakmaz ve ekran kartında her istekte boşuna işlenir. Temel araçlar (dosya, terminal, git, ajan) her zaman
// gönderilir; tarayıcı, masaüstü ve yaratıcı/medya araçları yalnızca istek bunları gerektiriyorsa ya da oturumda daha önce
// kullanıldıysa eklenir (ör. "kaldığın yerden devam et" önceki işin araçlarını kaybetmez).

// MCP: kullanıcının bilerek eklediği/onayladığı sunucular — her zaman sunulur
const CORE = ['file', 'terminal', 'git', 'agent', 'mcp']

const BY_INTENT: Array<[RegExp, string[]]> = [
  [/tarayıcı|browser|web ?site|\bsite|sayfa(yı|sına|da)|url|https?:\/\/|google|ara(ştır)?\b|internet/i, ['browser']],
  [/masaüstü|desktop|pencere|uygulama|tıkla|ekran(a|ı|da)|fare|klavye/i, ['desktop']],
  [/görsel|resim|image|fotoğraf|logo|afiş|poster|tasarım|video|klip|seslendir|ses(li)?\b|müzik|tts|marka|reklam|sosyal medya/i, [
    'media',
    'image_generation',
    'design_styling',
    'marketing_creatives',
    'brand_design',
    'creative_analysis'
  ]],
  [/\bmcp\b/i, ['mcp']]
]

/**
 * Yerel model için izin verilen araç kategorileri.
 * @param text   Bu isteğin metni (ve varsa son kullanıcı mesajları)
 * @param used   Oturumda daha önce kullanılan araçların kategorileri
 */
export function localToolCategories(text: string, used: Iterable<string>): Set<string> {
  const out = new Set(CORE)
  for (const [re, cats] of BY_INTENT) if (re.test(text)) for (const c of cats) out.add(c)
  for (const c of used) out.add(c)
  return out
}
