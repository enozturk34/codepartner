// Çalışma ortamı seçici (Windows / WSL + dağıtım). Seçim Ayarlar → Terminal ile aynı kalıcı ayara yazılır
// (settings.terminal.environment / wslDistro); terminal, ajan komutları ve klasör seçimi bu ayara göre çalışır.
import { useEffect, useState } from 'react'
import { Terminal } from 'lucide-react'
import { call, errorMessage } from '../../lib/api'
import { useApp } from '../../stores/app'
import { Segmented } from '../settings/parts'
import { useT } from '../../lib/i18n'

interface WslStatus {
  available: boolean
  defaultDistro: string | null
  distros: Array<{ name: string; default?: boolean; state: string }>
}

export function EnvironmentPicker() {
  const t = useT()
  const settings = useApp((s) => s.settings)
  const update = useApp((s) => s.updateSettings)
  const [status, setStatus] = useState<WslStatus | null>(null)
  const [checking, setChecking] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    call('wsl:status', { refresh: true })
      .then((r) => alive && setStatus(r))
      .catch((e) => alive && setError(errorMessage(e)))
      .finally(() => alive && setChecking(false))
    return () => {
      alive = false
    }
  }, [])

  if (!settings) return null
  const env = settings.terminal.environment
  const available = !!status?.available
  // Kaydedilen dağıtım silinmiş/yeniden adlandırılmışsa ana süreç varsayılan dağıtımı kullanır; burada da öyle gösterilir
  const savedMissing = !!settings.terminal.wslDistro && available && !status!.distros.some((d) => d.name === settings.terminal.wslDistro)
  const distro = (savedMissing ? '' : settings.terminal.wslDistro) || status?.defaultDistro || ''

  return (
    <div data-testid="env-picker" className="mt-3 border-t border-border pt-2.5">
      <div className="mb-2 flex items-center gap-1.5 text-[11.5px] font-medium uppercase tracking-wide text-subtle">
        <Terminal className="size-3.5" /> {t('chat1.EnvironmentPicker.title')}
      </div>
      <div className="flex flex-wrap items-center gap-2.5">
        <Segmented<'windows' | 'wsl'>
          value={env}
          options={[
            { value: 'windows', label: 'Windows' },
            { value: 'wsl', label: 'WSL', disabled: checking || !available }
          ]}
          onChange={(v) => void update({ terminal: { environment: v } })}
        />
        {available && status && status.distros.length > 0 && (
          <select
            data-testid="env-distro"
            className="rounded border border-border bg-panel-2 px-2 py-1 text-[12.5px]"
            value={distro}
            disabled={env !== 'wsl'}
            onChange={(e) => void update({ terminal: { wslDistro: e.target.value } })}
          >
            {status.distros.map((d) => (
              <option key={d.name} value={d.name}>
                {d.name}
                {d.name === status.defaultDistro ? t('chat1.EnvironmentPicker.defaultSuffix') : ''}
              </option>
            ))}
          </select>
        )}
      </div>
      <p data-testid="env-help" className="mt-1.5 text-[11.5px] text-muted">
        {checking
          ? t('chat1.EnvironmentPicker.checking')
          : !available
            ? error
              ? t('chat1.EnvironmentPicker.checkFailed', { error })
              : t('chat1.EnvironmentPicker.notFound')
            : env === 'wsl'
              ? t('chat1.EnvironmentPicker.helpWsl', { distro })
              : t('chat1.EnvironmentPicker.helpWindows')}
      </p>
      {savedMissing && env === 'wsl' && (
        <p data-testid="env-distro-missing" className="mt-1 text-[11.5px] text-warning">
          {t('chat1.EnvironmentPicker.distroMissing', { saved: settings.terminal.wslDistro, distro })}
        </p>
      )}
    </div>
  )
}
