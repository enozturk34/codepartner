// Proje Hafızası paneli: talimat dosyaları, .codepartner kayıtları, öneriler, geçmiş ve uyarılar.
import { useEffect, useState, type ReactNode } from 'react'
import {
  AlertTriangle,
  Archive,
  Check,
  ChevronDown,
  FileText,
  GitCompare,
  History,
  Pencil,
  Plus,
  RefreshCw,
  Settings2,
  Trash2,
  Undo2,
  UserPen,
  X
} from 'lucide-react'
import type { PMChange, PMDocument, PMEntry, PMEntryStatus, PMFileDiff, PMHistoryDetail, PMHistoryItem, PMOverview, PMProposal } from '@shared/project-memory-types'
import { isUserEntry } from '@shared/project-memory-view'
import { selectActiveProject, useApp } from '../../stores/app'
import { t as tg, useT } from '../../lib/i18n'
import { usePM } from '../../stores/project-memory'
import { cn, formatBytes, relativeTime } from '../../lib/utils'
import { Button } from '../ui/button'
import { Badge, Dialog, Input } from '../ui/primitives'
import { FileEditor } from './FileEditor'
import { FileDiffs, PMConfirmDialog, RiskBadge, TextArea } from './parts'

type Tab = 'instructions' | 'records' | 'proposals' | 'history' | 'warnings'

const at = (iso: string): string => {
  const t = Date.parse(iso)
  return Number.isFinite(t) ? relativeTime(t) : iso
}

export function ProjectMemoryView() {
  const t = useT()
  const project = useApp(selectActiveProject)
  const openSettings = useApp((s) => s.openSettings)
  const { overview, loading, error, load } = usePM()
  const [tab, setTab] = useState<Tab>('records')
  const [openPath, setOpenPath] = useState<string | null>(null)

  useEffect(() => {
    setOpenPath(null)
    if (!project) return
    void load(project.id)
    // Ajan arka planda hafızaya yazabilir: görünürken düzenli ve pencereye dönüldüğünde tazelenir
    const refresh = (): void => {
      if (document.visibilityState === 'visible') void load(project.id, { silent: true })
    }
    const timer = window.setInterval(refresh, 20_000)
    window.addEventListener('focus', refresh)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [project?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!project) return <Centered>{t('misc.PM.noProject')}</Centered>
  if (!overview) return <Centered>{error ? t('misc.PM.loadError', { error }) : t('misc.PM.loading')}</Centered>
  if (!overview.enabled) {
    return (
      <Centered>
        <p>{t('misc.PM.disabled')}</p>
        <Button className="mt-3" onClick={() => openSettings('projectMemory')}>
          <Settings2 /> {t('misc.PM.goSettings')}
        </Button>
      </Centered>
    )
  }

  const readOnly = overview.mode === 'read_only'
  const pending = overview.proposals.length
  const warnCount = overview.external.length + overview.conflicts.length + overview.stale.length
  const tabs: Array<{ id: Tab; label: string; count?: number; tone?: 'warn' }> = [
    { id: 'records', label: t('misc.PM.tabRecords'), count: overview.documents.filter((d) => d.exists).length },
    { id: 'instructions', label: t('misc.PM.tabInstructions'), count: overview.instructions.length },
    { id: 'proposals', label: t('misc.PM.tabProposals'), count: pending, ...(pending ? { tone: 'warn' as const } : {}) },
    { id: 'history', label: t('misc.PM.tabHistory'), count: overview.history.length },
    { id: 'warnings', label: t('misc.PM.tabWarnings'), count: warnCount, ...(warnCount ? { tone: 'warn' as const } : {}) }
  ]

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="project-memory-view">
      <div className="flex items-center gap-3 border-b border-border px-6 py-3">
        <div className="min-w-0 flex-1">
          <div className="text-[15px] font-semibold">{t('misc.PM.title')}</div>
          <div className="truncate font-mono text-[11.5px] text-subtle">{overview.root}</div>
        </div>
        <Badge tone={readOnly ? 'warn' : 'accent'} title={t('misc.PM.updateMode')}>
          {t('misc.PM.modeBadge', { mode: t(`misc.PM.mode.${overview.mode}`) })}
        </Badge>
        <Button size="sm" variant="ghost" onClick={() => openSettings('projectMemory')} title={t('misc.PM.updateModeSettings')}>
          <Settings2 /> {t('misc.PM.settings')}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => void load(project.id)} disabled={loading} data-testid="pm-refresh">
          <RefreshCw className={cn(loading && 'animate-spin')} /> {t('misc.PM.refresh')}
        </Button>
      </div>

      {(overview.external.length > 0 || pending > 0) && (
        <div className="flex flex-wrap items-center gap-2 border-b border-border bg-warning/5 px-6 py-2 text-[12px] text-warning" data-testid="pm-banner">
          <AlertTriangle className="size-4" />
          {pending > 0 && (
            <button className="underline-offset-2 hover:underline" onClick={() => setTab('proposals')}>
              {t('misc.PM.pendingBanner', { n: pending })}
            </button>
          )}
          {pending > 0 && overview.external.length > 0 && <span>·</span>}
          {overview.external.length > 0 && (
            <button className="underline-offset-2 hover:underline" onClick={() => setTab('warnings')}>
              {t('misc.PM.externalBanner', { n: overview.external.length })}
            </button>
          )}
        </div>
      )}
      {readOnly && <div className="border-b border-border bg-panel-2 px-6 py-2 text-[12px] text-muted">{t('misc.PM.readOnlyBanner')}</div>}

      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-border px-5">
        {tabs.map((tb) => (
          <button
            key={tb.id}
            data-testid={`pm-tab-${tb.id}`}
            onClick={() => setTab(tb.id)}
            className={cn('rounded-md px-2.5 py-1 text-[12.5px]', tab === tb.id ? 'bg-elevated text-fg' : 'text-muted hover:text-fg')}
          >
            {tb.label}
            {tb.count !== undefined && tb.count > 0 && <span className={cn('ml-1.5', tb.tone === 'warn' ? 'text-warning' : 'text-subtle')}>{tb.count}</span>}
          </button>
        ))}
      </div>

      <div className="flex min-h-0 flex-1 gap-4 overflow-hidden p-4">
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto pr-1">
          {tab === 'instructions' && <InstructionsTab overview={overview} onOpen={setOpenPath} active={openPath} />}
          {tab === 'records' && <RecordsTab overview={overview} readOnly={readOnly} onOpen={setOpenPath} />}
          {tab === 'proposals' && <ProposalsTab overview={overview} readOnly={readOnly} />}
          {tab === 'history' && <HistoryTab items={overview.history} readOnly={readOnly} />}
          {tab === 'warnings' && <WarningsTab overview={overview} readOnly={readOnly} onOpen={setOpenPath} />}
        </div>
        {openPath && (
          <div className="flex min-h-0 w-[48%] shrink-0 flex-col">
            <FileEditor path={openPath} readOnly={readOnly} onClose={() => setOpenPath(null)} />
          </div>
        )}
      </div>
      <PMConfirmDialog />
    </div>
  )
}

function Centered({ children }: { children: ReactNode }) {
  return <div className="flex flex-1 flex-col items-center justify-center p-8 text-center text-[13px] text-muted">{children}</div>
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-[12.5px] text-subtle">{children}</p>
}

function SectionCard({ title, right, children, testId }: { title: ReactNode; right?: ReactNode; children: ReactNode; testId?: string }) {
  return (
    <div className="mb-3 rounded-lg border border-border bg-panel" data-testid={testId}>
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-2 text-[13px] font-medium">{title}</div>
        {right}
      </div>
      <div className="p-3">{children}</div>
    </div>
  )
}

// ---------------------------------------------------------------- talimat dosyaları

function InstructionsTab({ overview, onOpen, active }: { overview: PMOverview; onOpen(p: string): void; active: string | null }) {
  const t = useT()
  const list = [...overview.instructions].sort((a, b) => b.priority - a.priority)
  return (
    <>
      <p className="mb-3 text-[12px] text-muted">
        {t('misc.PM.instrIntro', { n: overview.duplicates })}
      </p>
      {!list.length ? (
        <Empty>{t('misc.PM.emptyInstr')}</Empty>
      ) : (
        <div className="overflow-hidden rounded-lg border border-border" data-testid="pm-instructions">
          {list.map((s, i) => (
            <button
              key={s.path}
              onClick={() => onOpen(s.path)}
              data-testid="pm-instruction-row"
              className={cn('flex w-full items-center gap-3 bg-panel px-3 py-2 text-left hover:bg-hover', i > 0 && 'border-t border-border', active === s.path && 'bg-hover')}
            >
              <FileText className="size-4 shrink-0 text-subtle" />
              <span className="min-w-0 flex-1 truncate font-mono text-[12.5px]">{s.path}</span>
              {s.aliasOf && <Badge title={t('misc.PM.aliasTitle', { path: s.aliasOf })}>{t('misc.PM.alias', { path: s.aliasOf })}</Badge>}
              {s.injections.length > 0 && (
                <Badge tone="danger" title={s.injections.map((f) => t('misc.PM.lineExcerpt', { line: f.line, excerpt: f.excerpt })).join('\n')}>
                  {t('misc.PM.injections', { n: s.injections.length })}
                </Badge>
              )}
              {s.secretsRedacted > 0 && <Badge tone="warn">{t('misc.PM.secrets', { n: s.secretsRedacted })}</Badge>}
              {s.truncated && <Badge tone="warn">{t('misc.PM.truncated')}</Badge>}
              <Badge tone={s.role === 'context' ? 'neutral' : 'accent'}>{t(`misc.PM.role.${s.role}`)}</Badge>
              <span className="w-20 shrink-0 text-right font-mono text-[11px] text-subtle" title={t('misc.PM.priorityTitle')}>
                {t('misc.PM.priority', { n: s.priority })}
              </span>
              <span className="w-16 shrink-0 text-right text-[11px] text-subtle">{formatBytes(s.size)}</span>
            </button>
          ))}
        </div>
      )}
      {overview.instructionWarnings.length > 0 && (
        <ul className="mt-3 list-disc pl-5 text-[12px] text-warning">
          {overview.instructionWarnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
    </>
  )
}

// ---------------------------------------------------------------- kayıtlar

function RecordsTab({ overview, readOnly, onOpen }: { overview: PMOverview; readOnly: boolean; onOpen(p: string): void }) {
  const t = useT()
  const [showMissing, setShowMissing] = useState(false)
  const existing = overview.documents.filter((d) => d.exists)
  const missing = overview.documents.filter((d) => !d.exists)
  return (
    <>
      <p className="mb-3 flex items-center gap-1.5 text-[12px] text-muted">
        <UserPen className="size-3.5 text-accent" /> {t('misc.PM.recordsHint')}
      </p>
      {!existing.length && <Empty>{t('misc.PM.emptyRecords')}</Empty>}
      {existing.map((d) => (
        <DocumentCard key={d.kind} doc={d} readOnly={readOnly} onOpen={onOpen} />
      ))}
      {missing.length > 0 && (
        <div className="mt-2">
          <button className="flex items-center gap-1 text-[12px] text-subtle hover:text-muted" onClick={() => setShowMissing(!showMissing)}>
            <ChevronDown className={cn('size-3.5 transition-transform', !showMissing && '-rotate-90')} /> {t('misc.PM.missingDocs', { n: missing.length })}
          </button>
          {showMissing && missing.map((d) => <DocumentCard key={d.kind} doc={d} readOnly={readOnly} onOpen={onOpen} />)}
        </div>
      )}
    </>
  )
}

function DocumentCard({ doc, readOnly, onOpen }: { doc: PMDocument; readOnly: boolean; onOpen(p: string): void }) {
  const t = useT()
  const apply = usePM((s) => s.applyChanges)
  const [adding, setAdding] = useState(false)
  const [text, setText] = useState('')
  const [status, setStatus] = useState<PMEntryStatus>('verified')
  const add = async (): Promise<void> => {
    if (!text.trim()) return
    const r = await apply([{ type: 'add', kind: doc.kind, entry: { text: text.trim(), status, source: 'kullanıcı' } }], t('misc.PM.entryAdded', { kind: t(`misc.PM.kind.${doc.kind}`) }))
    if (r === 'done' || r === 'confirm') {
      setText('')
      setAdding(false)
    }
  }
  return (
    <SectionCard
      testId={`pm-doc-${doc.kind}`}
      title={
        <>
          <span>{t(`misc.PM.kind.${doc.kind}`)}</span>
          <span className="truncate font-mono text-[11.5px] font-normal text-subtle">{doc.path}</span>
          {doc.mapped && <Badge title={t('misc.PM.mappedTitle')}>{t('misc.PM.mapped')}</Badge>}
          {doc.malformed && <Badge tone="danger">{t('misc.PM.malformed')}</Badge>}
          {doc.externalChange !== 'none' && <Badge tone="warn">{doc.externalChange === 'block' ? t('misc.PM.extBlock') : doc.externalChange === 'deleted' ? t('misc.PM.extDeleted') : t('misc.PM.extOutside')}</Badge>}
        </>
      }
      right={
        <>
          {doc.exists && (
            <Button size="sm" variant="ghost" onClick={() => onOpen(doc.path)}>
              <FileText /> {t('misc.PM.file')}
            </Button>
          )}
          <Button size="sm" variant="ghost" disabled={readOnly} onClick={() => setAdding(!adding)} data-testid={`pm-add-${doc.kind}`}>
            <Plus /> {t('misc.PM.addEntry')}
          </Button>
        </>
      }
    >
      {doc.freeText && <pre className="selectable mb-2 whitespace-pre-wrap rounded-md bg-panel-2 px-2.5 py-1.5 text-[12px] text-muted">{doc.freeText}</pre>}
      {!doc.entries.length && !adding && <p className="text-[12px] text-subtle">{t('misc.PM.noEntries')}</p>}
      <div className="flex flex-col gap-1.5">
        {doc.entries.map((e) => (
          <EntryRow key={e.id} kind={doc.kind} entry={e} readOnly={readOnly} />
        ))}
      </div>
      {adding && (
        <div className="mt-2 flex flex-col gap-2 rounded-md border border-accent/40 bg-accent/5 p-2">
          <TextArea value={text} onChange={(e) => setText(e.target.value)} rows={2} placeholder={t('misc.PM.entryPlaceholder')} data-testid="pm-new-entry" autoFocus />
          <div className="flex items-center gap-2">
            <StatusSelect value={status} onChange={setStatus} />
            <span className="text-[11px] text-subtle">{t('misc.PM.sourceUser')}</span>
            <div className="flex-1" />
            <Button size="sm" variant="ghost" onClick={() => setAdding(false)}>
              {t('misc.PM.cancel')}
            </Button>
            <Button size="sm" variant="primary" disabled={!text.trim()} onClick={() => void add()} data-testid="pm-new-entry-save">
              {t('misc.PM.add')}
            </Button>
          </div>
        </div>
      )}
    </SectionCard>
  )
}

function StatusSelect({ value, onChange }: { value: PMEntryStatus; onChange(v: PMEntryStatus): void }) {
  const t = useT()
  return (
    <select value={value} onChange={(e) => onChange(e.target.value as PMEntryStatus)} className="h-7 rounded border border-border bg-panel-2 px-1.5 text-[12px]">
      {(['verified', 'assumption', 'deprecated'] as const).map((s) => (
        <option key={s} value={s}>
          {t(`misc.PM.status.${s}`)}
        </option>
      ))}
    </select>
  )
}

function EntryRow({ kind, entry, readOnly }: { kind: PMDocument['kind']; entry: PMEntry; readOnly: boolean }) {
  const t = useT()
  const kindLabel = t(`misc.PM.kind.${kind}`)
  const apply = usePM((s) => s.applyChanges)
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(entry.text)
  const [status, setStatus] = useState<PMEntryStatus>(entry.status)
  const mine = isUserEntry(entry)
  useEffect(() => {
    setText(entry.text)
    setStatus(entry.status)
  }, [entry.text, entry.status])
  const save = async (): Promise<void> => {
    const patch: { text?: string; status?: PMEntryStatus } = {}
    if (text.trim() !== entry.text) patch.text = text.trim()
    if (status !== entry.status) patch.status = status
    if (!Object.keys(patch).length) return setEditing(false)
    const r = await apply([{ type: 'update', kind, id: entry.id, patch }], t('misc.PM.entryEdited', { kind: kindLabel }))
    if (r === 'done' || r === 'confirm') setEditing(false)
  }
  const tone = entry.status === 'verified' ? 'ok' : entry.status === 'deprecated' ? 'neutral' : 'warn'
  return (
    <div
      data-testid="pm-entry"
      data-user={mine ? 'true' : 'false'}
      className={cn('group rounded-md border px-2.5 py-1.5', mine ? 'border-accent/40 bg-accent/5' : 'border-border', entry.status === 'deprecated' && 'opacity-60')}
    >
      {editing ? (
        <div className="flex flex-col gap-2">
          <TextArea value={text} onChange={(e) => setText(e.target.value)} rows={2} data-testid="pm-entry-edit" />
          <div className="flex items-center gap-2">
            <StatusSelect value={status} onChange={setStatus} />
            {entry.status === 'verified' && <span className="text-[11px] text-warning">{t('misc.PM.verifiedWarn')}</span>}
            <div className="flex-1" />
            <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
              {t('misc.PM.cancel')}
            </Button>
            <Button size="sm" variant="primary" onClick={() => void save()} data-testid="pm-entry-save">
              {t('misc.PM.save')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex items-start gap-2">
          <Badge tone={tone}>{t(`misc.PM.status.${entry.status}`)}</Badge>
          {mine && (
            <Badge tone="accent" title={t('misc.PM.addedByYou')}>
              <UserPen className="size-3" /> {t('misc.PM.user')}
            </Badge>
          )}
          <div className="min-w-0 flex-1">
            <div className={cn('selectable text-[12.5px]', entry.status === 'deprecated' && 'line-through')}>{entry.text}</div>
            <div className="mt-0.5 text-[11px] text-subtle">
              {t('misc.PM.entryMeta', { source: entry.source || '—', date: entry.date || t('misc.PM.noDate') })}
              {entry.topic && ` · ${t('misc.PM.topic', { topic: entry.topic })}`}
            </div>
          </div>
          {!readOnly && (
            <div className="flex shrink-0 gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
              <Button size="icon-sm" variant="ghost" title={t('misc.PM.edit')} aria-label={t('misc.PM.edit')} onClick={() => setEditing(true)}>
                <Pencil />
              </Button>
              {entry.status !== 'deprecated' && (
                <Button size="icon-sm" variant="ghost" title={t('misc.PM.markDeprecatedTitle')} aria-label={t('misc.PM.markDeprecated')} onClick={() => void apply([{ type: 'update', kind, id: entry.id, patch: { status: 'deprecated' } }], t('misc.PM.entryDeprecated', { kind: kindLabel }))}>
                  <Archive />
                </Button>
              )}
              <Button size="icon-sm" variant="ghost" title={t('misc.PM.removeTitle')} aria-label={t('misc.PM.remove')} data-testid="pm-entry-remove" onClick={() => void apply([{ type: 'remove', kind, id: entry.id }], t('misc.PM.entryRemoved', { kind: kindLabel }))}>
                <Trash2 />
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- öneriler

function describeChange(c: PMChange): string {
  const kind = tg(`misc.PM.kind.${c.kind}`)
  switch (c.type) {
    case 'add':
      return tg('misc.PM.changeAdd', { kind, text: c.entry.text })
    case 'update':
      return `${tg('misc.PM.changeUpdate', { kind, id: c.id })}${c.patch.text ? ` — ${c.patch.text}` : ''}${c.patch.status ? ` [${tg(`misc.PM.status.${c.patch.status}`)}]` : ''}`
    case 'remove':
      return tg('misc.PM.changeRemove', { kind, id: c.id })
    case 'replaceBlock':
      return tg('misc.PM.changeReplace', { kind })
  }
}

function ProposalsTab({ overview, readOnly }: { overview: PMOverview; readOnly: boolean }) {
  const t = useT()
  if (!overview.proposals.length) {
    return <Empty>{t('misc.PM.noProposals')} {overview.mode === 'auto' || overview.mode === 'smart_auto' ? t('misc.PM.noProposalsHint') : ''}</Empty>
  }
  return (
    <>
      {overview.proposals.map((p) => (
        <ProposalCard key={p.id} proposal={p} readOnly={readOnly} />
      ))}
    </>
  )
}

function ProposalCard({ proposal: p, readOnly }: { proposal: PMProposal; readOnly: boolean }) {
  const t = useT()
  const { approve, reject } = usePM()
  const [editing, setEditing] = useState(false)
  const [showDiff, setShowDiff] = useState(true)
  const busyDisabled = readOnly
  const diff = p.status === 'conflict' && p.mergeSuggestion ? p.mergeSuggestion : p.preview
  return (
    <SectionCard
      testId="pm-proposal"
      title={
        <>
          <RiskBadge risk={p.risk} />
          {p.status === 'conflict' && <Badge tone="danger">{t('misc.PM.conflict')}</Badge>}
          <span className="truncate">{p.reason || t('misc.PM.defaultReason')}</span>
          <span className="shrink-0 text-[11px] font-normal text-subtle">
            {p.actor === 'agent' ? t('misc.PM.agent') : p.actor} · {at(p.createdAt)}
          </span>
        </>
      }
      right={
        <>
          <Button size="sm" variant="ghost" disabled={busyDisabled} onClick={() => setEditing(true)} data-testid="pm-proposal-edit">
            <Pencil /> {t('misc.PM.edit')}
          </Button>
          <Button size="sm" variant="ghost" disabled={busyDisabled} onClick={() => void reject(p.id)} data-testid="pm-proposal-reject">
            <X /> {t('misc.PM.reject')}
          </Button>
          <Button size="sm" variant="primary" disabled={busyDisabled} onClick={() => void approve(p.id)} data-testid="pm-proposal-approve">
            <Check /> {p.status === 'conflict' && p.mergeSuggestion ? t('misc.PM.approveMerge') : t('misc.PM.approve')}
          </Button>
        </>
      }
    >
      {p.risk.reasons.length > 0 && (
        <ul className="mb-2 list-disc pl-5 text-[12px] text-warning">
          {p.risk.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}
      {p.errors.length > 0 && <p className="mb-2 text-[12px] text-danger">{p.errors.join(' ')}</p>}
      {p.warnings.length > 0 && <p className="mb-2 text-[12px] text-muted">{p.warnings.join(' · ')}</p>}
      <ul className="mb-2 flex flex-col gap-0.5 text-[12px]">
        {p.changes.map((c, i) => (
          <li key={i} className="truncate" title={describeChange(c)}>
            • {describeChange(c)}
          </li>
        ))}
      </ul>
      <button className="mb-1 flex items-center gap-1 text-[11.5px] text-subtle hover:text-muted" onClick={() => setShowDiff(!showDiff)}>
        <ChevronDown className={cn('size-3.5 transition-transform', !showDiff && '-rotate-90')} />
        {p.status === 'conflict' && p.mergeSuggestion ? t('misc.PM.mergeSuggestion') : t('misc.PM.diff')}
      </button>
      {showDiff && <FileDiffs files={diff} />}
      {editing && <EditProposalDialog proposal={p} onClose={() => setEditing(false)} />}
    </SectionCard>
  )
}

/** Öneriyi düzenle: metin/durum alanları değiştirilebilir, değişiklikler çıkarılabilir */
function EditProposalDialog({ proposal, onClose }: { proposal: PMProposal; onClose(): void }) {
  const t = useT()
  const editProposal = usePM((s) => s.editProposal)
  const [items, setItems] = useState(() => proposal.changes.map((c) => ({ change: structuredClone(c), keep: true })))
  const update = (i: number, c: PMChange): void => setItems((xs) => xs.map((x, j) => (j === i ? { ...x, change: c } : x)))
  const submit = async (): Promise<void> => {
    const r = await editProposal(proposal.id, items.filter((x) => x.keep).map((x) => x.change))
    if (r !== 'error' && r !== 'stale') onClose()
  }
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()} title={t('misc.PM.editProposal')} description={t('misc.PM.editProposalDesc')} wide
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('misc.PM.cancel')}
          </Button>
          <Button variant="primary" onClick={() => void submit()} data-testid="pm-proposal-edit-save">
            {t('misc.PM.applyEdited')}
          </Button>
        </>
      }
    >
      <div className="flex max-h-[60vh] w-[680px] max-w-full flex-col gap-2 overflow-y-auto">
        {items.map(({ change: c, keep }, i) => (
          <div key={i} className={cn('rounded-md border border-border p-2', !keep && 'opacity-50')}>
            <label className="mb-1 flex items-center gap-2 text-[12px] text-muted">
              <input type="checkbox" checked={keep} onChange={(e) => setItems((xs) => xs.map((x, j) => (j === i ? { ...x, keep: e.target.checked } : x)))} />
              {t(`misc.PM.kind.${c.kind}`)} · {c.type === 'add' ? t('misc.PM.typeAdd') : c.type === 'update' ? t('misc.PM.typeUpdate') : c.type === 'remove' ? t('misc.PM.typeRemove') : t('misc.PM.typeFree')}
            </label>
            {c.type === 'add' && (
              <div className="flex flex-col gap-1.5">
                <TextArea rows={2} value={c.entry.text} disabled={!keep} onChange={(e) => update(i, { ...c, entry: { ...c.entry, text: e.target.value } })} data-testid="pm-proposal-edit-text" />
                <div className="flex items-center gap-2">
                  <StatusSelect value={c.entry.status ?? 'assumption'} onChange={(s) => update(i, { ...c, entry: { ...c.entry, status: s } })} />
                  <Input value={c.entry.source} disabled={!keep} onChange={(e) => update(i, { ...c, entry: { ...c.entry, source: e.target.value } })} className="h-7 text-[12px]" placeholder={t('misc.PM.sourcePh')} />
                </div>
              </div>
            )}
            {c.type === 'update' && (
              <div className="flex flex-col gap-1.5">
                <TextArea rows={2} value={c.patch.text ?? ''} placeholder={t('misc.PM.textUnchanged')} disabled={!keep} onChange={(e) => {
                    const { text: _old, ...rest } = c.patch
                    void _old
                    update(i, { ...c, patch: { ...rest, ...(e.target.value ? { text: e.target.value } : {}) } })
                  }} />
                {c.patch.status && <StatusSelect value={c.patch.status} onChange={(s) => update(i, { ...c, patch: { ...c.patch, status: s } })} />}
              </div>
            )}
            {c.type === 'remove' && <p className="text-[12px] text-danger">{t('misc.PM.removeNotice', { id: c.id })}</p>}
            {c.type === 'replaceBlock' && <TextArea rows={5} value={c.content} disabled={!keep} onChange={(e) => update(i, { ...c, content: e.target.value })} className="font-mono text-[12px]" />}
          </div>
        ))}
      </div>
    </Dialog>
  )
}

// ---------------------------------------------------------------- geçmiş

function HistoryTab({ items, readOnly }: { items: PMHistoryItem[]; readOnly: boolean }) {
  const t = useT()
  if (!items.length) return <Empty>{t('misc.PM.emptyHistory')}</Empty>
  return (
    <div className="flex flex-col gap-1" data-testid="pm-history">
      {items.map((h) => (
        <HistoryRow key={h.id} item={h} readOnly={readOnly} />
      ))}
    </div>
  )
}

function HistoryRow({ item: h, readOnly }: { item: PMHistoryItem; readOnly: boolean }) {
  const t = useT()
  const { historyDetail, undo } = usePM()
  const [detail, setDetail] = useState<PMHistoryDetail | null>(null)
  const [open, setOpen] = useState(false)
  const toggle = async (): Promise<void> => {
    if (!open && !detail) setDetail(await historyDetail(h.id))
    setOpen(!open)
  }
  const undone = !!h.undoneBy
  return (
    <div className={cn('rounded-md border border-border bg-panel', undone && 'opacity-60')} data-testid="pm-history-row">
      <div className="flex items-center gap-2 px-3 py-2">
        <button className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => void toggle()}>
          <ChevronDown className={cn('size-3.5 shrink-0 text-subtle transition-transform', !open && '-rotate-90')} />
          {h.actor === 'user' ? (
            <Badge tone="accent">
              <UserPen className="size-3" /> {t('misc.PM.user')}
            </Badge>
          ) : (
            <Badge>{t('misc.PM.agentBadge')}</Badge>
          )}
          {h.origin === 'editor' && <Badge title={t('misc.PM.rawEditTitle')}>{t('misc.PM.fileEdit')}</Badge>}
          {h.undoOf && <Badge tone="warn">{t('misc.PM.undoBadge')}</Badge>}
          <span className={cn('min-w-0 truncate text-[12.5px]', undone && 'line-through')}>{h.reason || h.id}</span>
          <span className="min-w-0 truncate font-mono text-[11px] text-subtle">{h.paths.join(', ')}</span>
        </button>
        {undone ? (
          <span className="shrink-0 text-[11px] text-subtle">{t('misc.PM.undone')}</span>
        ) : (
          <Button size="sm" variant="ghost" disabled={readOnly} onClick={() => void undo(h.id)} data-testid="pm-undo" title={t('misc.PM.undoTitle')}>
            <Undo2 /> {t('misc.PM.undo')}
          </Button>
        )}
        <span className="w-16 shrink-0 text-right text-[11px] text-subtle">{at(h.at)}</span>
      </div>
      {open && <div className="border-t border-border p-3">{detail ? <FileDiffs files={detail.files} /> : <p className="text-[12px] text-subtle">{t('misc.PM.loading')}</p>}</div>}
    </div>
  )
}

// ---------------------------------------------------------------- uyarılar

function WarningsTab({ overview, readOnly, onOpen }: { overview: PMOverview; readOnly: boolean; onOpen(p: string): void }) {
  const t = useT()
  const { externalDiff, acceptExternal, applyChanges } = usePM()
  const [diff, setDiff] = useState<PMFileDiff | null>(null)
  const none = !overview.external.length && !overview.conflicts.length && !overview.stale.length
  return (
    <>
      {none && <Empty>{t('misc.PM.emptyWarnings')}</Empty>}
      {overview.external.length > 0 && (
        <SectionCard testId="pm-external" title={<><GitCompare className="size-4 text-warning" /> {t('misc.PM.externalTitle')}</>}>
          <p className="mb-2 text-[12px] text-muted">
            {t('misc.PM.externalIntro')}
          </p>
          {overview.external.map((x) => (
            <div key={x.path} className="flex items-center gap-2 border-t border-border py-1.5 first:border-t-0">
              <span className="min-w-0 flex-1 truncate font-mono text-[12px]">{x.path}</span>
              <Badge tone={x.change === 'outside-block' ? 'neutral' : 'warn'}>{x.change === 'block' ? t('misc.PM.chBlock') : x.change === 'deleted' ? t('misc.PM.chDeleted') : t('misc.PM.chOutside')}</Badge>
              <Button size="sm" variant="ghost" onClick={async () => setDiff(await externalDiff(x.path))}>
                <GitCompare /> {t('misc.PM.showDiff')}
              </Button>
              {x.change !== 'deleted' && (
                <Button size="sm" variant="ghost" onClick={() => onOpen(x.path)}>
                  <FileText /> {t('misc.PM.open')}
                </Button>
              )}
              <Button size="sm" variant="ghost" disabled={readOnly} onClick={() => void acceptExternal(x.path)} data-testid="pm-accept-external">
                <Check /> {t('misc.PM.accept')}
              </Button>
            </div>
          ))}
        </SectionCard>
      )}
      {overview.conflicts.length > 0 && (
        <SectionCard testId="pm-conflicts" title={<><AlertTriangle className="size-4 text-danger" /> {t('misc.PM.conflictsTitle')}</>}>
          {overview.conflicts.map((c, i) => (
            <div key={i} className="border-t border-border py-2 first:border-t-0 first:pt-0">
              <div className="text-[12.5px] font-medium">{c.message}</div>
              <ul className="mt-1 flex flex-col gap-0.5 text-[12px]">
                {c.sides.map((s, j) => (
                  <li key={j} className={cn('text-muted', c.winner && c.winner.source === s.source && c.winner.value === s.value && 'text-ok')}>
                    <span className="font-mono text-[11px]">{s.source}</span>: {s.text.length > 160 ? `${s.text.slice(0, 157)}…` : s.text}
                    {c.winner && c.winner.source === s.source && c.winner.value === s.value && t('misc.PM.winner')}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </SectionCard>
      )}
      {overview.stale.length > 0 && (
        <SectionCard testId="pm-stale" title={<><History className="size-4 text-warning" /> {t('misc.PM.staleTitle')}</>}>
          {overview.stale.map((s, i) => (
            <div key={i} className="flex items-start gap-2 border-t border-border py-1.5 first:border-t-0">
              <div className="min-w-0 flex-1">
                <div className="text-[12.5px]">{s.detail}</div>
                <div className="truncate text-[11px] text-subtle">
                  <span className="font-mono">{s.source}</span>: {s.text}
                </div>
              </div>
              {s.id && s.kind && (
                <Button size="sm" variant="ghost" disabled={readOnly} onClick={() => void applyChanges([{ type: 'update', kind: s.kind!, id: s.id!, patch: { status: 'deprecated' } }], t('misc.PM.staleDeprecated'))}>
                  <Archive /> {t('misc.PM.markDeprecated')}
                </Button>
              )}
            </div>
          ))}
        </SectionCard>
      )}
      <Dialog open={!!diff} onOpenChange={(v) => !v && setDiff(null)} title={t('misc.PM.extChange')} description={t('misc.PM.extDiffDesc')} wide>
        <div className="max-h-[60vh] w-[720px] max-w-full overflow-y-auto">{diff && <FileDiffs files={[diff]} />}</div>
      </Dialog>
    </>
  )
}
