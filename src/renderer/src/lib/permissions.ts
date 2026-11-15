import type { AppSettings, PermissionMode, Project, Session } from '@shared/types'

export const MODE_LABEL: Record<PermissionMode, string> = { ask: 'Onay iste', auto: 'Otomatik', bypass: 'İzinleri atla' }

export const MODE_DESC: Record<PermissionMode, string> = {
  ask: 'Okuma otomatik; dosya yazma, silme ve her komut için onay istenir.',
  auto: 'Proje içi dosya değişiklikleri ve güvenli geliştirme komutları (test, build, lint, git status…) otomatik; silme ve diğer komutlar onaylı.',
  bypass: 'Proje içindeki tüm normal dosya işlemleri ve komutlar onaysız. Korunan işlemler yine engellenir.'
}

export function effectiveMode(session: Session | null, project: Project | null, settings: AppSettings | null): { mode: PermissionMode; source: string } {
  if (session?.permissionMode) return { mode: session.permissionMode, source: 'oturum' }
  if (project?.settings.defaultMode) return { mode: project.settings.defaultMode, source: 'proje' }
  return { mode: settings?.permissions.defaultMode ?? 'ask', source: 'genel' }
}

export const BYPASS_GRANTS = [
  'Proje klasörü içinde dosya oluşturma, düzenleme, taşıma ve silme (her değişiklik geri alınabilir şekilde günlüğe yazılır)',
  'Proje klasöründe normal terminal komutları (paket kurulumu, derleme, test, betikler)',
  'Birden fazla dosyada art arda değişiklik ve hata alınca tekrar deneme',
  'Git: dal oluşturma, commit, değişiklikleri geri alma (öncesinde otomatik checkpoint alınır)'
]

export const ALWAYS_BLOCKED = [
  'Proje dışındaki sistem dosyalarını silme (Windows, Program Files, sürücü kökleri)',
  'Disk biçimlendirme veya bölümleme',
  'Defender, güvenlik duvarı, UAC, BitLocker gibi güvenlik özelliklerini kapatma',
  'Yönetici yetkisi isteyen değişiklikler (RunAs, HKLM kayıt defteri)',
  'Kimlik bilgisi / SSH anahtarı / tarayıcı parola deposuna erişim, .env gibi hassas dosyalar',
  'Paket yayınlama, git push --force, kullanıcı adına e-posta/GitHub yayını gibi geri alınamaz dış işlemler',
  'Proje dışına yazma (izinli dizinler dahil) her zaman onay ister; yasaklı dizinlere hiç erişilmez'
]
