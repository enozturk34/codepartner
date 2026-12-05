// Akıllı model yönlendirici ve uzman model seçimi (Aşama 10.5): rol sabitlemeleri ve kalite/gecikme tercihi.
// Ağırlıklar ve yetenek kaydı arka uçta çalışır (seçim motoru); arayüzde gösterilmez.
import { useEffect, useMemo, useState } from 'react'
import { PINNABLE_ROLES, ROLE_PROFILE_LABEL, type ModelRef, type PinnableRole, type RegistryEntry } from '@shared/types'
import { CLAUDE_FAMILIES, TIER_CATEGORIES, type ClaudeFamily, type TierCategory } from '@shared/routing-types'
import type { MessageKey } from '@shared/i18n'
import { call, errorMessage } from '../../lib/api'
import { useT } from '../../lib/i18n'
import { useApp } from '../../stores/app'
import { toast } from '../../stores/toast'
import { Switch } from '../ui/primitives'
import { Card, Row, Segmented, Title } from './parts'

const key = (r: ModelRef | null | undefined): string => (r ? `${r.providerId}|${r.modelId}` : '')
const parseKey = (k: string): ModelRef => ({ providerId: k.slice(0, k.indexOf('|')), modelId: k.slice(k.indexOf('|') + 1) })

export function RoutingSection() {
  const t = useT()
  const r = useApp((s) => s.settings?.routing)
  const update = useApp((s) => s.updateSettings)
  const setSettings = (next: Awaited<ReturnType<typeof call<'routing:setPin'>>>): void => useApp.setState({ settings: next })
  const [reg, setReg] = useState<RegistryEntry[] | null>(null)
  const load = async (refresh = false): Promise<void> => {
    try {
      setReg(await call('routing:registry', { refresh }))
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }
  useEffect(() => {
    void load(false)
  }, [])
  const llms = useMemo(() => (reg ?? []).filter((e) => e.kind === 'llm' && e.available && e.ref.providerId !== 'claude-agent'), [reg])
  if (!r) return null
  const setPin = async (role: PinnableRole, k: string): Promise<void> => {
    try {
      setSettings(await call('routing:setPin', { role, model: k ? parseKey(k) : null }))
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }
  return (
    <>
      <Title desc={t('set2.RoutingSection.titleDesc')}>{t('set2.RoutingSection.title')}</Title>
      <Card>
        <Row label={t('set2.RoutingSection.smart')} desc={t('set2.RoutingSection.smartDesc')}>
          <Switch id="routing-enabled" checked={r.enabled} onCheckedChange={(v) => void update({ routing: { enabled: v } })} />
        </Row>
        <Row label={t('set2.RoutingSection.quality')} desc={t('set2.RoutingSection.qualityDesc')}>
          <Segmented
            value={r.quality}
            options={[
              { value: 'economy', label: t('set2.RoutingSection.economy') },
              { value: 'balanced', label: t('set2.RoutingSection.balanced') },
              { value: 'max', label: t('set2.RoutingSection.best') }
            ]}
            onChange={(v) => void update({ routing: { quality: v } })}
          />
        </Row>
        <Row label={t('set2.RoutingSection.latency')}>
          <Segmented
            value={r.latency}
            options={[
              { value: 'fast', label: t('set2.RoutingSection.fast') },
              { value: 'balanced', label: t('set2.RoutingSection.balanced') },
              { value: 'quality', label: t('set2.RoutingSection.qualityOpt') }
            ]}
            onChange={(v) => void update({ routing: { latency: v } })}
          />
        </Row>
      </Card>

      <h3 className="mb-2 mt-6 text-[13px] font-semibold">{t('set2.RoutingSection.pinsTitle')}</h3>
      <p className="mb-2 text-[12px] text-muted">{t('set2.RoutingSection.pinsDesc')}</p>
      <Card>
        {PINNABLE_ROLES.map((role) => (
          <Row key={role} label={ROLE_PROFILE_LABEL[role]}>
            <select data-testid={`routing-pin-${role}`} className="h-8 max-w-[280px] rounded border border-border bg-panel-2 px-1 text-[12.5px]" value={key(r.pins[role])} onChange={(e) => void setPin(role, e.target.value)}>
              <option value="">{t('set2.RoutingSection.auto')}</option>
              {r.pins[role] && !llms.some((m) => key(m.ref) === key(r.pins[role])) && <option value={key(r.pins[role])}>{t('set2.RoutingSection.unavailable', { model: r.pins[role]!.modelId })}</option>}
              {llms.map((m) => (
                <option key={key(m.ref)} value={key(m.ref)}>
                  {m.displayName} ({m.providerName})
                </option>
              ))}
            </select>
          </Row>
        ))}
      </Card>

      <ClaudeTiers />
    </>
  )
}

// Claude dışı modellerde aynı seviye kullanılır: Haiku = hafif, Sonnet = standart, Opus = güçlü, Fable = en üst
const FAMILY_LABEL: Record<ClaudeFamily, string> = { haiku: 'Haiku / hafif', sonnet: 'Sonnet / standart', opus: 'Opus / güçlü', fable: 'Fable / en üst' }

/** 1.0.13: Intelligent modda Claude kademe seçimi — iş türü başına alt sınır, sınıflandırıcı, geri bildirimden öğrenme */
function ClaudeTiers() {
  const t = useT()
  const ct = useApp((s) => s.settings?.routing.claudeTiers)
  const projects = useApp((s) => s.projects)
  const update = useApp((s) => s.updateSettings)
  // Öğrenilenler arka planda (görev sırasında) yazılır: sayfa açılınca güncel ayarlar okunur
  useEffect(() => {
    void call('settings:get')
      .then((s) => useApp.setState({ settings: s }))
      .catch(() => {})
  }, [])
  if (!ct) return null
  const cat =(c: TierCategory): string => t(`mm1.tier.cat.${c}` as MessageKey)
  const reset = async (key?: string): Promise<void> => {
    try {
      useApp.setState({ settings: await call('routing:resetLearned', key ? { key } : {}) })
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }
  const learned = Object.entries(ct.learned)
  return (
    <>
      <h3 className="mb-2 mt-6 text-[13px] font-semibold">{t('set2.tiers.title')}</h3>
      <p className="mb-2 text-[12px] text-muted">{t('set2.tiers.desc')}</p>
      <Card>
        <Row label={t('set2.tiers.classifier')} desc={t('set2.tiers.classifierDesc')}>
          <Switch id="tiers-classifier" checked={ct.classifier} onCheckedChange={(v) => void update({ routing: { claudeTiers: { classifier: v } } })} />
        </Row>
        <Row label={t('set2.tiers.learn')} desc={t('set2.tiers.learnDesc')}>
          <Switch id="tiers-learn" checked={ct.learn} onCheckedChange={(v) => void update({ routing: { claudeTiers: { learn: v } } })} />
        </Row>
      </Card>

      <h3 className="mb-2 mt-6 text-[13px] font-semibold">{t('set2.tiers.minTitle')}</h3>
      <p className="mb-2 text-[12px] text-muted">{t('set2.tiers.minDesc')}</p>
      <Card>
        {TIER_CATEGORIES.map((c) => (
          <Row key={c} label={cat(c)}>
            <select
              data-testid={`tier-min-${c}`}
              className="h-8 rounded border border-border bg-panel-2 px-1 text-[12.5px]"
              value={ct.minTier[c]}
              onChange={(e) => void update({ routing: { claudeTiers: { minTier: { [c]: e.target.value as ClaudeFamily | 'auto' } } } })}
            >
              <option value="auto">{t('set2.RoutingSection.auto')}</option>
              {CLAUDE_FAMILIES.map((f) => (
                <option key={f} value={f}>
                  {t('set2.tiers.atLeast', { family: FAMILY_LABEL[f] })}
                </option>
              ))}
            </select>
          </Row>
        ))}
      </Card>

      <h3 className="mb-2 mt-6 text-[13px] font-semibold">{t('set2.tiers.learnedTitle')}</h3>
      <Card>
        {learned.length === 0 ? (
          <p className="px-4 py-3 text-[12px] text-muted">{t('set2.tiers.learnedEmpty')}</p>
        ) : (
          <>
            {learned.map(([k, f]) => {
              const i = k.lastIndexOf(':')
              const pid = k.slice(0, i)
              const c = k.slice(i + 1) as TierCategory
              const name = projects.find((p) => p.id === pid)?.name ?? t('set2.tiers.unknownProject')
              return (
                <Row key={k} label={`${name} · ${cat(c)}`} desc={t('set2.tiers.atLeast', { family: FAMILY_LABEL[f] })}>
                  <button className="h-7 rounded border border-border px-2 text-[12px] hover:bg-panel-2" onClick={() => void reset(k)}>
                    {t('set2.tiers.forget')}
                  </button>
                </Row>
              )
            })}
            <Row label="">
              <button data-testid="tiers-reset-all" className="h-7 rounded border border-border px-2 text-[12px] hover:bg-panel-2" onClick={() => void reset()}>
                {t('set2.tiers.forgetAll')}
              </button>
            </Row>
          </>
        )}
      </Card>
    </>
  )
}
