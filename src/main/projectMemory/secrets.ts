// Gizli veri filtresi: hafızaya yazılan ve isteme giren metinlerden API anahtarı, token, şifre,
// özel anahtar ve .env atamalarını ayıklar. Yalnızca değer kısmı maskelenir; bağlam korunur.

export interface SecretFinding {
  type: string
  index: number
}

export interface RedactResult {
  text: string
  findings: SecretFinding[]
}

interface Rule {
  type: string
  re: RegExp
  /** Yalnızca bu yakalama grubu maskelenir (yoksa tüm eşleşme) */
  group?: number
}

// Sıra önemlidir: daha özgül kurallar önce gelir; çakışan aralıklarda ilk bulunan kazanır.
// ReDoS: tüm tekrarlar sınırlıdır (iç içe sınırsız `*`/`+` yok); depodan gelen büyük dosyalar ana süreci kilitleyemez.
const RULES: readonly Rule[] = [
  {
    type: 'private-key',
    re: /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY-----(?:[\s\S]{0,16000}?-----END [A-Z0-9 ]{0,40}PRIVATE KEY-----|[A-Za-z0-9+/=\s]{0,16000})/g
  },
  { type: 'anthropic-key', re: /\bsk-ant-[A-Za-z0-9_-]{20,}/g },
  { type: 'openrouter-key', re: /\bsk-or-v1-[A-Za-z0-9]{20,}/g },
  { type: 'openai-key', re: /\bsk-(?:proj-|live-|test-|svcacct-)?[A-Za-z0-9_-]{20,}/g },
  { type: 'stripe-key', re: /\b[rsp]k_(?:live|test)_[A-Za-z0-9]{16,}/g },
  { type: 'github-token', re: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})/g },
  { type: 'gitlab-token', re: /\bglpat-[A-Za-z0-9_-]{20,}/g },
  { type: 'aws-access-key', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { type: 'google-api-key', re: /\bAIza[0-9A-Za-z_-]{35}/g },
  { type: 'slack-token', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g },
  { type: 'huggingface-token', re: /\bhf_[A-Za-z0-9]{30,}/g },
  { type: 'npm-token', re: /\bnpm_[A-Za-z0-9]{36}\b/g },
  { type: 'jwt', re: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g },
  { type: 'bearer-token', re: /\b(?:Bearer|Basic|Token)\s+([A-Za-z0-9._~+/=-]{16,})/g, group: 1 },
  { type: 'url-credentials', re: /\b[a-z][a-z0-9+.-]{0,30}:\/\/[^\s:/@]{1,256}:([^\s@/]{1,256})@/gi, group: 1 },
  // Satırın herhangi bir yerindeki BÜYÜK_HARF ortam değişkeni ataması (ör. "Prod DB_PASSWORD=…", "API_TOKEN: …", "DB_PASS=…").
  // Satır başına bağlı değildir: cümle içinde geçen atamalar da maskelenir.
  {
    type: 'env-assignment',
    re: /(?<![A-Za-z0-9_])(?:export\s+|set\s+|\$env:)?[A-Z0-9_]{0,40}(?:KEY|SECRET|TOKEN|PASSWORD|PASSWD|PASS|PWD|CREDENTIALS?|AUTH)[A-Z0-9_]{0,40}["']?\s{0,4}[:=]\s{0,4}["']?([^\s"'#,;)]{3,})/gm,
    group: 1
  },
  // Küçük/karışık harfli anahtar adları; önekli biçimler de (db_password, prod-api-key, db_pass; userToken değil) eşleşir
  {
    type: 'assignment',
    re: /(?<![A-Za-z0-9])(?:[A-Za-z0-9]{1,30}[_-]){0,4}(?:api[_-]?key|apikey|secret|client[_-]?secret|password|passwd|passphrase|pass|pwd|token|access[_-]?token|refresh[_-]?token|auth[_-]?token|private[_-]?key)["']?\s{0,4}[:=]\s{0,4}["']?([^\s"',;)]{3,})/giu,
    group: 1
  },
  // Türkçe: "şifresi: X", "root parolası = X", "şifrem X1!y" (ek alabilir). Ayraçsız biçimde yalnızca rakam/simge
  // içeren değerler maskelenir ("şifre sıfırlama ekranı" gibi düz metin bozulmasın).
  {
    type: 'password',
    re: /(?<![\p{L}\p{N}])(?:şifre|sifre|parola|password|passwd|passphrase)[\p{L}]{0,6}\s{0,4}[:=]\s{0,4}["'“]?([^\s"'”,;)]{3,})/giu,
    group: 1
  },
  {
    type: 'password',
    re: /(?<![\p{L}\p{N}])(?:şifre|sifre|parola)[\p{L}]{0,6}\s{1,4}(?:olarak\s{1,4}|ise\s{1,4})?["'“]?((?=[^\s"'”]{0,80}[\d!@#$%^&*?~+])[^\s"'”,;)]{4,})/giu,
    group: 1
  },
  // İngilizce: "password is X", "the pwd was X", "passcode: X"
  {
    type: 'password',
    re: /\b(?:password|passwd|passphrase|passcode|pwd|pin\s?code)\s{1,4}(?:is|was|=|:)\s{1,4}["']?([^\s"',;)]{3,})/gi,
    group: 1
  }
]

const PLACEHOLDER_PREFIX = '[GİZLİ:'
/** Değer gibi görünen ama sır olmayan ifadeler (tip adları, ortam değişkeni referansları vb.) */
// "$" yalnızca tam değişken referansıysa zararsızdır ($DB_PASS, ${X}, $env:X, $(cmd)); "$ecret12" gibi değerler maskelenir.
const ENV_REF = /^\$(?:\{|\(|env:|[A-Z_][A-Z0-9_]*$)/ // büyük/küçük harf duyarlı
const BENIGN_VALUE =
  /^(?:\[GİZLİ:|process\.env|import\.meta|<|\{|%|string\b|number\b|boolean\b|undefined\b|null\b|true\b|false\b|required\b|optional\b|none\b|yok\b|\*+$|x+$|\.{3}$|…$)/i

export function redactSecrets(input: string): RedactResult {
  if (!input) return { text: input, findings: [] }
  const ranges: Array<{ start: number; end: number; type: string }> = []
  for (const rule of RULES) {
    const re = new RegExp(rule.re.source, rule.re.flags.includes('d') ? rule.re.flags : rule.re.flags + 'd')
    for (const m of input.matchAll(re)) {
      const idx = rule.group !== undefined ? m.indices?.[rule.group] : m.indices?.[0]
      if (!idx) continue
      const value = input.slice(idx[0], idx[1])
      if (rule.group !== undefined && (BENIGN_VALUE.test(value) || ENV_REF.test(value))) continue
      const [start, end] = idx
      if (ranges.some((r) => start < r.end && end > r.start)) continue
      ranges.push({ start, end, type: rule.type })
    }
  }
  if (ranges.length === 0) return { text: input, findings: [] }
  ranges.sort((a, b) => a.start - b.start)
  let out = ''
  let pos = 0
  for (const r of ranges) {
    out += input.slice(pos, r.start) + `${PLACEHOLDER_PREFIX}${r.type}]`
    pos = r.end
  }
  out += input.slice(pos)
  return { text: out, findings: ranges.map((r) => ({ type: r.type, index: r.start })) }
}

export function containsSecret(input: string): boolean {
  return redactSecrets(input).findings.length > 0
}
