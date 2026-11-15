import { useEffect, useState } from 'react'
import { FolderMinus, FolderPlus, Plus, RotateCcw, Trash2 } from 'lucide-react'
import type { PermissionHistoryItem, PermissionMode, PermissionRule } from '@shared/types'
import { selectActiveProject, useApp } from '../../stores/app'
import { toast } from '../../stores/toast'
import { call, errorMessage } from '../../lib/api'
import { MODE_DESC, MODE_LABEL } from '../../lib/permissions'
import { cn, relativeTime } from '../../lib/utils'
import { Button } from '../ui/button'
import { Badge, ConfirmDialog, Input, Switch } from '../ui/primitives'
import { BypassDialog } from '../permissions/ModePicker'
import { Card, Row, Segmented, Title } from './parts'

const TOOL_OPTIONS = [
  '*',
  'run_command',
  'start_terminal_session',
  'send_terminal_input',
  'edit_file',
  'write_file',
  'create_file',
  'apply_patch',
  'delete_file',
  'rename_file',
  'move_file',
  'create_directory',
  'git_add',
  'git_commit',
  'git_checkout',
  'git_branch',
  'git_restore'
]

const EFFECT_LABEL: Record<PermissionRule['effect'], string> = { allow: 'İzin ver', ask: 'Onay iste', deny: 'Reddet' }
const SCOPE_LABEL: Record<PermissionRule['scope'], string> = { global: 'Genel', project: 'Proje', session: 'Oturum' }

function ModeSegment({ value, onChange, allowInherit, inheritLabel }: { value: PermissionMode | null; onChange(m: PermissionMode | null): void; allowInherit?: boolean; inheritLabel?: string }) {
  const [bypass, setBypass] = useState(false)
  const opts: { value: string; label: string }[] = [
    ...(allowInherit ? [{ value: 'inherit', label: inheritLabel ?? 'Genel' }] : []),
    { value: 'ask', label: MODE_LABEL.ask },
    { value: 'auto', label: MODE_LABEL.auto },
    { value: 'bypass', label: MODE_LABEL.bypass }
  ]
  return (
    <>
      <Segmented
        value={value ?? 'inherit'}
        options={opts}
        onChange={(v) => {
          if (v === 'bypass') setBypass(true)
          else onChange(v === 'inherit' ? null : (v as PermissionMode))
        }}
      />
      <BypassDialog open={bypass} onOpenChange={setBypass} scopeText={allowInherit ? 'bu projedeki oturumlar' : 'tüm yeni oturumlar'} onConfirm={() => onChange('bypass')} />
    </>
  )
}

// ---------------- İzinler ----------------
export function PermissionsSection() {
  const settings = useApp((s) => s.settings)
  const setSettings = useApp((s) => s.setSettings)
  const setDefaultMode = useApp((s) => s.setDefaultMode)
  const project = useApp(selectActiveProject)
  const projects = useApp((s) => s.projects)
  const [rules, setRules] = useState<PermissionRule[]>([])
  const [history, setHistory] = useState<PermissionHistoryItem[]>([])
  const [reset, setReset] = useState(false)

  const reload = async (): Promise<void> => {
    try {
      const [r, h] = await Promise.all([call('permissions:rules'), call('permissions:history', { limit: 50 })])
      setRules(r)
      setHistory(h)
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }
  useEffect(() => {
    void reload()
  }, [])

  if (!settings) return null
  const p = settings.permissions
  const dirs = async (fn: () => Promise<NonNullable<typeof settings>>): Promise<void> => {
    try {
      setSettings(await fn())
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }
  const scopeName = (r: PermissionRule): string =>
    r.scope === 'project' ? `Proje: ${projects.find((x) => x.id === r.scopeId)?.name ?? '?'}` : r.scope === 'session' ? 'Oturum' : 'Genel'

  return (
    <>
      <Title desc="İzin kararları her araç çalıştırılmadan önce uygulamanın arka planında verilir. Korunan işlemler hiçbir mod veya kuralla açılamaz.">İzinler</Title>

      <Card>
        <Row label="Varsayılan izin modu" desc={MODE_DESC[p.defaultMode]}>
          <ModeSegment value={p.defaultMode} onChange={(m) => m && void setDefaultMode(m, m === 'bypass')} />
        </Row>
        <div className="pb-3 text-[11.5px] text-subtle">Öncelik: oturum modu → proje modu (Proje ayarları) → bu varsayılan. Oturum modu üst çubuktan değiştirilir.</div>
      </Card>

      <h3 className="mb-2 mt-6 text-[13px] font-semibold">Kurallar</h3>
      <p className="mb-2 text-[12px] text-muted">
        Komut araçlarında desen bir komut önekidir (ör. <code className="font-mono">npm test</code>); izin kuralları zincirlenmiş komutlara (<code className="font-mono">a; b</code>) uygulanmaz. Dosya
        araçlarında desen proje köküne göre glob'dur (ör. <code className="font-mono">src/**</code>). Öncelik: Reddet → Onay iste → İzin ver.
      </p>
      <div className="overflow-hidden rounded-lg border border-border">
        {rules.length === 0 && <div className="bg-panel px-4 py-3 text-[12px] text-subtle">Kural yok.</div>}
        {rules.map((r, i) => (
          <div key={r.id} className={cn('flex items-center gap-2 bg-panel px-3 py-2 text-[12.5px]', i > 0 && 'border-t border-border')} data-testid="rule-row">
            <Badge tone={r.effect === 'allow' ? 'ok' : r.effect === 'deny' ? 'danger' : 'warn'}>{EFFECT_LABEL[r.effect]}</Badge>
            <span className="font-mono">{r.tool === '*' ? 'tüm araçlar' : r.tool}</span>
            {r.pattern && <span className="truncate font-mono text-muted">"{r.pattern}"</span>}
            <span className="ml-auto shrink-0 text-[11px] text-subtle">{scopeName(r)}</span>
            <Button
              variant="ghost"
              size="icon-sm"
              title="Kuralı sil"
              onClick={async () => {
                await call('permissions:removeRule', { id: r.id }).catch((e) => toast.error(errorMessage(e)))
                void reload()
              }}
            >
              <Trash2 />
            </Button>
          </div>
        ))}
      </div>
      <AddRuleForm projectId={project?.id ?? null} projectName={project?.name ?? null} onAdded={() => void reload()} />

      <h3 className="mb-2 mt-6 text-[13px] font-semibold">Dizinler</h3>
      <Card>
        <DirList
          title="İzinli dizinler"
          desc="Proje dışında ajanın okuyabileceği klasörler. Yazma her modda onay ister."
          items={p.allowedDirs}
          onAdd={() => void dirs(() => call('permissions:pickDir', { list: 'allowed' }))}
          onRemove={(d) => void dirs(() => call('permissions:removeDir', { list: 'allowed', path: d }))}
        />
        <DirList
          title="Yasaklı dizinler"
          desc="Ajanın hiçbir modda erişemeyeceği klasörler (proje içinde de geçerli)."
          items={p.deniedDirs}
          onAdd={() => void dirs(() => call('permissions:pickDir', { list: 'denied' }))}
          onRemove={(d) => void dirs(() => call('permissions:removeDir', { list: 'denied', path: d }))}
        />
      </Card>

      <h3 className="mb-2 mt-6 text-[13px] font-semibold">İşlem geçmişi</h3>
      <div className="max-h-72 overflow-y-auto rounded-lg border border-border">
        {history.length === 0 && <div className="bg-panel px-4 py-3 text-[12px] text-subtle">Henüz izin kararı yok.</div>}
        {history.map((h, i) => (
          <div key={h.id} className={cn('flex items-center gap-2 bg-panel px-3 py-1.5 text-[12px]', i > 0 && 'border-t border-border')}>
            <Badge tone={h.status === 'denied' ? 'danger' : h.decision?.startsWith('auto') ? 'neutral' : 'ok'}>
              {h.status === 'denied' ? 'Reddedildi' : h.decision?.startsWith('auto') ? 'Otomatik' : h.decision === 'allow' ? 'Onaylandı' : (h.decision ?? h.status)}
            </Badge>
            <span className="font-mono">{h.tool}</span>
            <span className="min-w-0 flex-1 truncate font-mono text-subtle" title={h.args}>
              {h.args}
            </span>
            <span className="shrink-0 text-[11px] text-subtle" title={`${h.projectName} / ${h.sessionTitle}`}>
              {relativeTime(h.createdAt)}
            </span>
          </div>
        ))}
      </div>

      <div className="mt-6 flex items-center justify-between rounded-lg border border-danger/30 bg-danger/5 px-4 py-3">
        <div>
          <div className="text-[13px] font-medium">İzin ayarlarını sıfırla</div>
          <div className="text-[12px] text-muted">Tüm kurallar silinir, varsayılan mod "Onay iste" olur, izinli/yasaklı dizinler ve proje modları temizlenir.</div>
        </div>
        <Button variant="danger" onClick={() => setReset(true)}>
          <RotateCcw /> Sıfırla
        </Button>
      </div>
      <ConfirmDialog
        open={reset}
        onOpenChange={setReset}
        title="İzin ayarları sıfırlansın mı?"
        description="Bu işlem tüm izin kurallarını siler ve modları varsayılana döndürür. Oturumlara tek tek atanmış modlar korunur."
        confirmLabel="Sıfırla"
        danger
        onConfirm={async () => {
          try {
            setSettings(await call('permissions:reset'))
            await useApp.getState().init()
            toast.success('İzin ayarları sıfırlandı.')
            void reload()
          } catch (err) {
            toast.error(errorMessage(err))
          }
        }}
      />
    </>
  )
}

function DirList({ title, desc, items, onAdd, onRemove }: { title: string; desc: string; items: string[]; onAdd(): void; onRemove(d: string): void }) {
  return (
    <div className="border-b border-border py-3.5 last:border-b-0">
      <div className="flex items-center justify-between gap-4">
        <div>
          <div className="text-[13px] font-medium">{title}</div>
          <div className="mt-0.5 text-[12px] text-muted">{desc}</div>
        </div>
        <Button size="sm" onClick={onAdd}>
          <FolderPlus /> Ekle
        </Button>
      </div>
      {items.length > 0 && (
        <div className="mt-2 flex flex-col gap-1">
          {items.map((d) => (
            <div key={d} className="flex items-center gap-2 rounded bg-panel-2 px-2 py-1 font-mono text-[12px]">
              <span className="min-w-0 flex-1 truncate">{d}</span>
              <button className="text-subtle hover:text-danger" onClick={() => onRemove(d)} title="Kaldır">
                <FolderMinus className="size-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function AddRuleForm({ projectId, projectName, onAdded }: { projectId: string | null; projectName: string | null; onAdded(): void }) {
  const [scope, setScope] = useState<'global' | 'project'>(projectId ? 'project' : 'global')
  const [tool, setTool] = useState('run_command')
  const [pattern, setPattern] = useState('')
  const [effect, setEffect] = useState<PermissionRule['effect']>('allow')
  const sel = 'h-8 rounded-md border border-border bg-panel-2 px-2 text-[12.5px] text-fg focus:outline-none'
  return (
    <form
      className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-border px-3 py-2.5"
      onSubmit={async (e) => {
        e.preventDefault()
        try {
          await call('permissions:addRule', {
            scope,
            scopeId: scope === 'project' ? projectId : null,
            tool,
            pattern: pattern.trim() || null,
            effect
          })
          setPattern('')
          onAdded()
        } catch (err) {
          toast.error(errorMessage(err))
        }
      }}
    >
      <select className={sel} value={effect} onChange={(e) => setEffect(e.target.value as PermissionRule['effect'])} aria-label="Etki">
        {(['allow', 'ask', 'deny'] as const).map((x) => (
          <option key={x} value={x}>
            {EFFECT_LABEL[x]}
          </option>
        ))}
      </select>
      <select className={sel} value={tool} onChange={(e) => setTool(e.target.value)} aria-label="Araç">
        {TOOL_OPTIONS.map((t) => (
          <option key={t} value={t}>
            {t === '*' ? 'tüm araçlar' : t}
          </option>
        ))}
      </select>
      <Input value={pattern} onChange={(e) => setPattern(e.target.value)} placeholder={tool.includes('command') || tool.includes('terminal') ? 'komut öneki (ör. npm test)' : 'glob (ör. src/**) — boş: hepsi'} className="w-56 font-mono" />
      <select className={sel} value={scope} onChange={(e) => setScope(e.target.value as 'global' | 'project')} aria-label="Kapsam">
        <option value="global">{SCOPE_LABEL.global}</option>
        {projectId && <option value="project">Proje: {projectName}</option>}
      </select>
      <Button type="submit" size="sm" variant="primary">
        <Plus /> Kural ekle
      </Button>
    </form>
  )
}

// ---------------- Proje ayarları ----------------
export function ProjectSection() {
  const project = useApp(selectActiveProject)
  const settings = useApp((s) => s.settings)
  const update = useApp((s) => s.updateProjectSettings)
  const [paths, setPaths] = useState('')
  useEffect(() => setPaths(project?.settings.deniedPaths.join('\n') ?? ''), [project?.id, project?.settings.deniedPaths])
  if (!project) return <Title desc="Proje ayarları için önce bir proje açın.">Proje ayarları</Title>
  const s = project.settings
  const dirty = paths.split('\n').map((x) => x.trim()).filter(Boolean).join('\n') !== s.deniedPaths.join('\n')
  return (
    <>
      <Title desc={`${project.name} — ${project.path}`}>Proje ayarları</Title>
      <Card>
        <Row label="Proje izin modu" desc={s.defaultMode ? MODE_DESC[s.defaultMode] : `Genel varsayılan kullanılır (${MODE_LABEL[settings?.permissions.defaultMode ?? 'ask']}).`}>
          <ModeSegment value={s.defaultMode} allowInherit inheritLabel="Genel" onChange={(m) => void update({ defaultMode: m }, m === 'bypass')} />
        </Row>
        <Row label="Otomatik Git checkpoint" desc="Ajan bir görevde ilk dosya değişikliği veya komuttan önce çalışma ağacının anlık görüntüsünü alır (proje Git deposuysa).">
          <Switch checked={s.autoCheckpoint} onCheckedChange={(v) => void update({ autoCheckpoint: v })} />
        </Row>
        <div className="py-3.5">
          <div className="text-[13px] font-medium">Yasaklı yollar</div>
          <div className="mt-0.5 text-[12px] text-muted">Ajanın bu projede erişemeyeceği yollar; her satıra bir glob (ör. <code className="font-mono">config/prod/**</code>, <code className="font-mono">*.sqlite</code>).</div>
          <textarea
            value={paths}
            onChange={(e) => setPaths(e.target.value)}
            rows={4}
            className="mt-2 w-full resize-y rounded-md border border-border bg-panel-2 px-2.5 py-2 font-mono text-[12px] text-fg focus:border-accent/60 focus:outline-none"
            placeholder="secrets/**"
          />
          <div className="mt-2 flex justify-end">
            <Button size="sm" variant="primary" disabled={!dirty} onClick={() => void update({ deniedPaths: paths.split('\n').map((x) => x.trim()).filter(Boolean) })}>
              Kaydet
            </Button>
          </div>
        </div>
      </Card>
    </>
  )
}
