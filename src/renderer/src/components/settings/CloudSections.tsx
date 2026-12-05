import { useEffect, useState } from 'react'
import { KeyRound, Library, Plus, RefreshCw, ShieldCheck, Trash2, X } from 'lucide-react'
import type { CustomModelSpec, CustomProvider, OpenRouterKeyInfo } from '@shared/types'
import { useApp } from '../../stores/app'
import { useModels } from '../../stores/models'
import { toast } from '../../stores/toast'
import { call, errorMessage } from '../../lib/api'
import { cn } from '../../lib/utils'
import { useT } from '../../lib/i18n'
import { Button } from '../ui/button'
import { Badge, ConfirmDialog, Input, Switch } from '../ui/primitives'
import { Card, Row, Segmented, Title } from './parts'

/** Anahtar alanı: değer yalnızca kaydetme anında main process'e gider; sonra temizlenir ve geri okunamaz. */
function KeyField({ hasKey, onSave, onClear, testId }: { hasKey: boolean; onSave(key: string): Promise<boolean>; onClear(): void; testId?: string }) {
  const t = useT()
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        {hasKey ? (
          <Badge tone="ok">
            <ShieldCheck className="size-3" /> {t('set1.Cloud.keySaved')}
          </Badge>
        ) : (
          <Badge tone="warn">{t('set1.Cloud.noKey')}</Badge>
        )}
        {hasKey && (
          <Button size="sm" variant="ghost" onClick={onClear}>
            <X /> {t('set1.Cloud.remove')}
          </Button>
        )}
      </div>
      <form
        className="flex gap-2"
        onSubmit={async (e) => {
          e.preventDefault()
          if (!key.trim()) return
          setBusy(true)
          const ok = await onSave(key.trim())
          setBusy(false)
          if (ok) setKey('')
        }}
      >
        <Input
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder={hasKey ? t('set1.Cloud.replaceKeyPh') : t('set1.Cloud.apiKeyPh')}
          className="font-mono"
          data-testid={testId}
        />
        <Button type="submit" variant="primary" disabled={!key.trim() || busy}>
          <KeyRound /> {busy ? t('set1.Cloud.verifying') : t('set1.Cloud.saveVerify')}
        </Button>
      </form>
    </div>
  )
}

// ---------------- OpenRouter ----------------
export function OpenRouterSection() {
  const t = useT()
  const settings = useApp((s) => s.settings)
  const update = useApp((s) => s.updateSettings)
  const info = useApp((s) => s.info)
  const { statuses, refresh, orCatalog, loadCatalog, orLoading, setBrowserOpen } = useModels()
  const st = statuses.find((s) => s.providerId === 'openrouter')
  const [keyInfo, setKeyInfo] = useState<OpenRouterKeyInfo | null>(null)
  const [url, setUrl] = useState(settings?.providers.openrouter.baseUrl ?? '')
  useEffect(() => setUrl(settings?.providers.openrouter.baseUrl ?? ''), [settings?.providers.openrouter.baseUrl])
  useEffect(() => {
    if (!orCatalog) void loadCatalog(false)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  if (!settings) return null
  const conf = settings.providers.openrouter
  const free = orCatalog?.filter((m) => m.free).length ?? 0

  return (
    <>
      <Title desc={t('set1.Cloud.orDesc')}>OpenRouter</Title>
      <Card>
        <Row label={t('set1.Cloud.orUse')}>
          <Switch
            checked={conf.enabled}
            onCheckedChange={async (v) => {
              if (await update({ providers: { openrouter: { enabled: v } } })) void refresh(true)
            }}
          />
        </Row>
        <div className="border-b border-border py-3.5">
          <div className="mb-2 text-[13px] font-medium">{t('set1.Cloud.apiKey')}</div>
          {!info?.encryptionAvailable && <div className="mb-2 text-[12px] text-danger">{t('set1.Cloud.noEncryption')}</div>}
          <KeyField
            testId="openrouter-key"
            hasKey={!!st?.hasKey}
            onSave={async (key) => {
              try {
                const r = await call('providers:setKey', { providerId: 'openrouter', key })
                setKeyInfo(r.keyInfo ?? null)
                if (r.warning) toast.error(r.warning)
                else toast.success(t('set1.Cloud.orKeyVerified'))
                await refresh(true)
                return true
              } catch (err) {
                toast.error(errorMessage(err))
                return false
              }
            }}
            onClear={async () => {
              await call('providers:clearKey', { providerId: 'openrouter' }).catch((e) => toast.error(errorMessage(e)))
              setKeyInfo(null)
              void refresh(true)
            }}
          />
          {keyInfo && (
            <div className="mt-2 text-[12px] text-muted" data-testid="key-info">
              {keyInfo.label && <>{t('set1.Cloud.keyInfoLabel', { label: keyInfo.label })}</>}
              {t('set1.Cloud.keyInfoUsage', { usage: (keyInfo.usage ?? 0).toFixed(4) })}
              {keyInfo.limit != null ? t('set1.Cloud.keyInfoLimit', { limit: keyInfo.limit }) : t('set1.Cloud.keyInfoUnlimited')}
              {keyInfo.isFreeTier ? t('set1.Cloud.keyInfoFree') : ''}
            </div>
          )}
          <div className="mt-2 text-[11.5px] text-subtle">{t('set1.Cloud.keyNote')}</div>
        </div>
        <Row label={t('set1.Cloud.catalog')} desc={orCatalog ? t('set1.Cloud.catalogDesc', { count: orCatalog.length, free }) : t('set1.Cloud.catalogNotLoaded')}>
          <div className="flex gap-2">
            <Button size="sm" onClick={() => void loadCatalog(true)} disabled={orLoading}>
              <RefreshCw className={cn(orLoading && 'animate-spin')} /> {t('set1.Cloud.refresh')}
            </Button>
            <Button size="sm" variant="primary" onClick={() => setBrowserOpen(true)} disabled={!st?.hasKey} title={st?.hasKey ? undefined : t('set1.Cloud.addKeyFirst')}>
              <Library /> {t('set1.Cloud.openCatalog')}
            </Button>
          </div>
        </Row>
        <div className="py-3.5">
          <div className="text-[13px] font-medium">{t('set1.Cloud.apiUrl')}</div>
          <div className="mt-2 flex gap-2">
            <Input value={url} onChange={(e) => setUrl(e.target.value)} className="font-mono" data-testid="openrouter-url" />
            <Button
              data-testid="openrouter-url-save"
              variant="primary"
              disabled={url.trim().replace(/\/+$/, '') === conf.baseUrl}
              onClick={async () => {
                if (await update({ providers: { openrouter: { baseUrl: url.trim() } } })) {
                  void loadCatalog(true)
                  void refresh(true)
                }
              }}
            >
              {t('set1.Common.save')}
            </Button>
          </div>
          <div className="mt-1 text-[11px] text-subtle">{t('set1.Cloud.defaultUrl')}</div>
        </div>
      </Card>
    </>
  )
}

// ---------------- Özel sağlayıcılar ----------------
const emptyModel = (): CustomModelSpec => ({ id: '', tools: false, vision: false, streaming: true })

function CustomProviderForm({ initial, onDone }: { initial?: CustomProvider; onDone(): void }) {
  const t = useT()
  const [name, setName] = useState(initial?.name ?? '')
  const [baseUrl, setBaseUrl] = useState(initial?.baseUrl ?? '')
  const [locality, setLocality] = useState<'local' | 'cloud'>(initial?.locality ?? 'cloud')
  const [apiKey, setApiKey] = useState('')
  const [models, setModels] = useState<CustomModelSpec[]>(initial?.models.length ? initial.models : [emptyModel()])
  const [busy, setBusy] = useState(false)
  const setM = (i: number, p: Partial<CustomModelSpec>): void => setModels(models.map((m, j) => (j === i ? { ...m, ...p } : m)))

  return (
    <form
      className="mt-3 space-y-3 rounded-lg border border-border bg-panel p-4"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        try {
          await call('customProviders:save', {
            id: initial?.id,
            name,
            baseUrl,
            locality,
            enabled: initial?.enabled ?? true,
            models: models.filter((m) => m.id.trim()).map((m) => ({ ...m, id: m.id.trim() })),
            ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {})
          })
          toast.success(t('set1.Cloud.providerSaved'))
          onDone()
        } catch (err) {
          toast.error(errorMessage(err))
        } finally {
          setBusy(false)
        }
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <label className="text-[12px] text-muted">
          {t('set1.Cloud.providerName')}
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('set1.Cloud.providerNamePh')} className="mt-1" required />
        </label>
        <label className="text-[12px] text-muted">
          API Base URL
          <Input
            value={baseUrl}
            onChange={(e) => {
              setBaseUrl(e.target.value)
              if (!initial) setLocality(/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])/i.test(e.target.value) ? 'local' : 'cloud')
            }}
            placeholder="https://api.example.com/v1"
            className="mt-1 font-mono"
            required
          />
        </label>
        <label className="text-[12px] text-muted">
          {t('set1.Cloud.apiKey')} {initial?.hasKey && <span className="text-ok">{t('set1.Cloud.keptIfEmpty')}</span>}
          <Input type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={t('set1.Cloud.optionalPh')} className="mt-1 font-mono" />
        </label>
        <div className="text-[12px] text-muted">
          {t('set1.Cloud.location')}
          <div className="mt-1">
            <Segmented<'local' | 'cloud'>
              value={locality}
              options={[
                { value: 'local', label: t('set1.Cloud.localityLocal') },
                { value: 'cloud', label: t('set1.Cloud.cloud') }
              ]}
              onChange={setLocality}
            />
          </div>
        </div>
      </div>
      <div>
        <div className="mb-1 text-[12px] text-muted">{t('set1.Cloud.modelsHint')}</div>
        <div className="space-y-1.5">
          {models.map((m, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <Input value={m.id} onChange={(e) => setM(i, { id: e.target.value })} placeholder={t('set1.Cloud.modelIdPh')} className="w-64 font-mono" />
              <Input
                type="number"
                value={m.contextWindow ?? ''}
                onChange={(e) => setM(i, { contextWindow: e.target.value ? Number(e.target.value) : undefined })}
                placeholder={t('set1.Cloud.contextPh')}
                className="w-32"
              />
              {(['tools', 'vision', 'streaming'] as const).map((k) => (
                <label key={k} className="flex items-center gap-1 text-[12px] text-muted">
                  <input type="checkbox" checked={m[k]} onChange={(e) => setM(i, { [k]: e.target.checked })} />
                  {k === 'tools' ? 'Tool calling' : k === 'vision' ? t('set1.Cloud.vision') : 'Streaming'}
                </label>
              ))}
              {models.length > 1 && (
                <Button type="button" size="icon-sm" variant="ghost" onClick={() => setModels(models.filter((_, j) => j !== i))}>
                  <X />
                </Button>
              )}
            </div>
          ))}
        </div>
        <Button type="button" size="sm" variant="ghost" className="mt-1" onClick={() => setModels([...models, emptyModel()])}>
          <Plus /> {t('set1.Cloud.addModel')}
        </Button>
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onDone}>
          {t('set1.Common.cancel')}
        </Button>
        <Button type="submit" variant="primary" disabled={busy}>
          {t('set1.Common.save')}
        </Button>
      </div>
    </form>
  )
}

export function CustomProvidersPanel() {
  const t = useT()
  const { customs, loadCustoms, refresh, statuses } = useModels()
  const [editing, setEditing] = useState<CustomProvider | 'new' | null>(null)
  const [removing, setRemoving] = useState<CustomProvider | null>(null)
  const [testing, setTesting] = useState<string | null>(null)
  useEffect(() => {
    void loadCustoms()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const done = (): void => {
    setEditing(null)
    void loadCustoms()
    void refresh(true)
  }
  return (
    <div className="rounded-lg border border-border bg-panel p-4">
      <div className="flex items-center justify-between">
        <div>
          <div className="text-[14px] font-semibold">{t('set1.Cloud.customTitle')}</div>
          <div className="text-[12px] text-muted">{t('set1.Cloud.customDesc')}</div>
        </div>
        {editing === null && (
          <Button size="sm" onClick={() => setEditing('new')}>
            <Plus /> {t('set1.Cloud.addProvider')}
          </Button>
        )}
      </div>
      {customs.map((c) => {
        const st = statuses.find((s) => s.providerId === c.id)
        return (
          <div key={c.id} className="mt-3 flex items-center gap-2 rounded-md bg-panel-2 px-3 py-2 text-[12.5px]">
            <span className={cn('size-2 rounded-full', st?.connected ? 'bg-ok' : 'bg-subtle')} />
            <span className="font-medium">{c.name}</span>
            <Badge tone={c.locality === 'cloud' ? 'warn' : 'accent'}>{c.locality === 'cloud' ? t('set1.Cloud.cloud') : t('set1.Cloud.local')}</Badge>
            {c.hasKey && <Badge tone="ok">{t('set1.Cloud.keyBadge')}</Badge>}
            <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-subtle">
              {c.baseUrl} · {c.models.map((m) => m.id).join(', ')}
            </span>
            <Switch
              checked={c.enabled}
              onCheckedChange={async (v) => {
                await call('customProviders:save', { id: c.id, name: c.name, baseUrl: c.baseUrl, locality: c.locality, enabled: v, models: c.models }).catch((e) => toast.error(errorMessage(e)))
                done()
              }}
            />
            <Button
              size="sm"
              variant="ghost"
              disabled={testing === c.id}
              onClick={async () => {
                setTesting(c.id)
                try {
                  const r = await call('providers:test', { providerId: c.id })
                  if (r.connected) toast.success(t('set1.Cloud.testOk', { name: c.name }))
                  else toast.error(t('set1.Cloud.testFail', { name: c.name, error: r.error ?? t('set1.Cloud.couldNotConnect') }))
                  void refresh(false)
                } catch (err) {
                  toast.error(errorMessage(err))
                } finally {
                  setTesting(null)
                }
              }}
            >
              <RefreshCw className={cn(testing === c.id && 'animate-spin')} /> {t('set1.Cloud.test')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setEditing(c)}>
              {t('set1.Common.edit')}
            </Button>
            <Button size="icon-sm" variant="ghost" onClick={() => setRemoving(c)} title={t('set1.Common.delete')}>
              <Trash2 />
            </Button>
          </div>
        )
      })}
      {editing && <CustomProviderForm initial={editing === 'new' ? undefined : editing} onDone={done} />}
      <ConfirmDialog
        open={!!removing}
        onOpenChange={(v) => !v && setRemoving(null)}
        title={t('set1.Cloud.removeTitle')}
        description={t('set1.Cloud.removeDesc', { name: removing?.name ?? '' })}
        confirmLabel={t('set1.Common.delete')}
        danger
        onConfirm={async () => {
          if (removing) await call('customProviders:remove', { id: removing.id }).catch((e) => toast.error(errorMessage(e)))
          done()
        }}
      />
    </div>
  )
}
