// Terminal komutları için risk sınıflandırıcı.
// "Korunan" komutlar hiçbir izin modunda otomatik çalıştırılmaz (SECURITY_MODEL.md §3).
// Bu bir güvenlik ağıdır, kum havuzu değildir: tanınmayan komutlar "korunan" sayılmaz ama
// Ask modunda her zaman onaya düşer.

interface Rule {
  re: RegExp
  reason: string
}

// Windows hem "\" hem "/" ayırıcısını kabul eder; ikisi de tanınmalı.
const SEP = String.raw`[\\/]+`
const SYS_PATH = String.raw`(?:[a-z]:${SEP}(?:windows|program files(?: \(x86\))?|programdata|users${SEP}[^\\/\s'"]+${SEP}appdata${SEP}roaming${SEP}microsoft)|\$env:(?:systemroot|windir|programfiles|programdata)|%(?:systemroot|windir|programfiles|programdata)%|system32)`
const DRIVE_ROOT = String.raw`["']?[a-z]:[\\/]?\*?["']?(?:\s|$)`
const DEL = String.raw`(?:remove-item|rm|rmdir|rd|del|erase|ri)\b`

const PROTECTED: Rule[] = [
  // Disk
  { re: /\bformat(?:\.com)?\s+[a-z]:/i, reason: 'Disk biçimlendirme' },
  { re: /\b(?:format-volume|clear-disk|initialize-disk|remove-partition|new-partition|set-partition)\b/i, reason: 'Disk/bölüm değişikliği' },
  { re: /\bdiskpart\b/i, reason: 'Disk bölümleme aracı' },
  { re: /\bmkfs(\.\w+)?\b|\bdd\s+if=.*\bof=\/dev\//i, reason: 'Disk biçimlendirme' },
  { re: /\bcipher\s+\/w\b/i, reason: 'Disk boş alanını silme' },
  // Sistem dosyaları silme
  { re: new RegExp(`${DEL}.*${SYS_PATH}`, 'i'), reason: 'Sistem klasöründe silme' },
  { re: new RegExp(`${DEL}[^|;&]*\\s${DRIVE_ROOT}`, 'i'), reason: 'Sürücü kökünde silme' },
  { re: /\brm\s+-[a-z]*r[a-z]*f?[a-z]*\s+(?:\/|~|\/\*|\$HOME)(?:\s|$)/i, reason: 'Kök/ev dizinini özyinelemeli silme' },
  { re: /\b(?:takeown|icacls)\b.*(?:windows|system32|program files)/i, reason: 'Sistem dosyası sahipliği/izin değişikliği' },
  // Güvenlik özellikleri
  { re: /\b(?:set|add)-mppreference\b/i, reason: 'Microsoft Defender ayarı değişikliği' },
  { re: /\b(?:stop|disable|remove)-service\b.*\b(?:windefend|mpssvc|wscsvc|sense)\b/i, reason: 'Güvenlik hizmetini durdurma' },
  { re: /\bsc(?:\.exe)?\s+(?:stop|config|delete)\s+(?:windefend|mpssvc|wscsvc|sense)\b/i, reason: 'Güvenlik hizmetini durdurma' },
  { re: /\bnetsh\s+(?:advfirewall|firewall)\b.*\b(?:off|disable)\b/i, reason: 'Güvenlik duvarını kapatma' },
  { re: /\bset-netfirewallprofile\b.*-enabled\s+(?:false|\$false|0)/i, reason: 'Güvenlik duvarını kapatma' },
  { re: /\bbcdedit\b/i, reason: 'Önyükleme yapılandırması' },
  { re: /\bmanage-bde\b.*-(?:off|disable)|\bdisable-bitlocker\b/i, reason: 'BitLocker kapatma' },
  { re: /\benablelua\b|\bconsentpromptbehavioradmin\b/i, reason: 'UAC değişikliği' },
  { re: /\bset-executionpolicy\b.*-scope\s+localmachine/i, reason: 'Sistem geneli çalıştırma ilkesi değişikliği' },
  // Yönetici yetkisi ve kayıt defteri
  { re: /\brunas(?:\.exe)?\b|-verb\s+runas\b|\bgsudo\b|\bsudo\s/i, reason: 'Yönetici yetkisi isteme' },
  { re: /\breg(?:\.exe)?\s+(?:add|delete|import|restore|load)\s+["']?(?:hklm|hkey_local_machine)/i, reason: 'HKLM kayıt defteri değişikliği' },
  { re: /\b(?:set|new|remove)-item(?:property)?\b.*\bhklm:/i, reason: 'HKLM kayıt defteri değişikliği' },
  { re: /\b(?:shutdown(?:\.exe)?\s+\/[srp]|restart-computer|stop-computer)\b/i, reason: 'Bilgisayarı kapatma/yeniden başlatma' },
  // Kimlik bilgisi dışa aktarma
  { re: /\bcmdkey\s+\/list\b|\bvaultcmd\b|\bmimikatz\b|\bget-storedcredential\b|\bsekurlsa\b/i, reason: 'Kimlik bilgisi dökümü' },
  { re: /[\\/]\.ssh[\\/]|\bid_(?:rsa|ed25519|ecdsa)\b/i, reason: 'SSH anahtarlarına erişim' },
  { re: /login data|key4\.db|logins\.json|cookies\.sqlite|local state/i, reason: 'Tarayıcı parola/çerez deposuna erişim' },
  { re: /codepartner\.db/i, reason: 'CodePartner anahtar deposuna erişim' },
  // Uzaktan kod çalıştırma
  { re: /\b(?:iex|invoke-expression)\b[^|;]*\b(?:iwr|irm|invoke-webrequest|invoke-restmethod|downloadstring|curl|wget)\b/i, reason: 'İndirilen betiği doğrudan çalıştırma' },
  { re: /\b(?:iwr|irm|invoke-webrequest|invoke-restmethod|curl|wget)\b[^|]*\|\s*(?:iex|invoke-expression|sh|bash|powershell|pwsh)\b/i, reason: 'İndirilen betiği doğrudan çalıştırma' },
  // Geri alınamaz dış işlemler
  { re: /\bgit\s+push\b.*(?:\s--force(?:-with-lease)?\b|\s-f\b|\s--mirror\b|\s--delete\b|\s:\S)/i, reason: 'Geri alınamaz git push (force/delete)' },
  { re: /\b(?:npm|pnpm|yarn)\s+publish\b|\bcargo\s+publish\b|\btwine\s+upload\b|\bdotnet\s+nuget\s+push\b/i, reason: 'Paket yayınlama' },
  { re: /\bsend-mailmessage\b/i, reason: 'Kullanıcı adına e-posta gönderme' },
  { re: /\bgh\s+(?:pr\s+(?:merge|create)|release\s+create|issue\s+create|repo\s+delete)\b/i, reason: 'GitHub üzerinde yayınlama/geri alınamaz işlem' }
]

/** Auto modunda (Aşama 4) onaysız çalışabilecek, yan etkisi proje içiyle sınırlı geliştirme komutları */
const SAFE: RegExp[] = [
  /^(?:npm|pnpm|yarn|bun)\s+(?:test|t|run\s+(?:test|build|lint|typecheck|check|format)(?::[\w-]+)?|ls|outdated|--version|-v)\b/i,
  /^npx\s+(?:tsc|vitest|jest|eslint|prettier\s+--check)\b/i,
  /^(?:tsc|vitest|jest|eslint|pytest|ruff|mypy|go\s+(?:test|build|vet)|cargo\s+(?:test|build|check|clippy)|dotnet\s+(?:build|test))\b/i,
  /^git\s+(?:status|diff|log|show|branch|rev-parse|ls-files)\b/i,
  /^(?:ls|dir|pwd|get-childitem|gci|get-location|cat|type|get-content|gc|echo|write-output|where|where\.exe|get-command)\b/i,
  /^(?:node|python|py|go|cargo|dotnet|java|git|npm)\s+(?:--version|-v|version)\s*$/i
]

export interface CommandRisk {
  protectedReason?: string
  safe: boolean
}

export function classifyCommand(command: string): CommandRisk {
  const cmd = command.trim()
  for (const r of PROTECTED) if (r.re.test(cmd)) return { protectedReason: r.reason, safe: false }
  // Zincirleme/yönlendirme içeren komutlar "güvenli" sayılmaz
  const chained = /[;&|`>]|\$\(/.test(cmd)
  return { safe: !chained && SAFE.some((re) => re.test(cmd)) }
}
