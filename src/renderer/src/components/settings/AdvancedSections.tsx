import { useEffect, useState } from 'react'
import { Brain, LogIn, Pencil, Plug, Plus, RefreshCw, ShieldAlert, Trash2, X } from 'lucide-react'
import type { McpServerConfig, McpServerStatus, MemoryItem } from '@shared/types'
import { selectActiveProject, useApp } from '../../stores/app'
import { toast } from '../../stores/toast'
import { call, errorMessage } from '../../lib/api'
import { cn, relativeTime } from '../../lib/utils'
import { useT, type MessageKey } from '../../lib/i18n'
import { Button } from '../ui/button'
import { Badge, ConfirmDialog, Input, Switch } from '../ui/primitives'
import { Segmented, Title } from './parts'

// ---------------- MCP ----------------

const STATE: Record<McpServerStatus['state'], { label: MessageKey; tone: 'ok' | 'danger' | 'neutral' | 'warn' }> = {
  connected: { label: 'set1.Mcp.state.connected', tone: 'ok' },
  error: { label: 'set1.Mcp.state.error', tone: 'danger' },
  connecting: { label: 'set1.Mcp.state.connecting', tone: 'warn' },
  disabled: { label: 'set1.Mcp.state.disabled', tone: 'neutral' },
  'needs-auth': { label: 'set1.Mcp.state.needs-auth', tone: 'warn' }
}

interface SecretRow {
  key: string
  value: string
  existing: boolean
  removed?: boolean
}

function McpForm({ initial, onDone }: { initial?: McpServerConfig; onDone(): void }) {
  const t = useT()
  const [name, setName] = useState(initial?.name ?? '')
  const [transport, setTransport] = useState<'stdio' | 'http'>(initial?.transport ?? 'stdio')
  const [command, setCommand] = useState(initial?.command ?? '')
  const [args, setArgs] = useState((initial?.args ?? []).join('\n'))
  const [url, setUrl] = useState(initial?.url ?? '')
  const [rows, setRows] = useState<SecretRow[]>((initial?.secretKeys ?? []).map((k) => ({ key: k, value: '', existing: true })))
  const [busy, setBusy] = useState(false)
  return (
    <form
      className="mt-3 space-y-3 rounded-lg border border-border bg-panel p-4"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        const secrets: Record<string, string | null> = {}
        for (const r of rows) {
          if (!r.key.trim()) continue
          if (r.removed) secrets[r.key.trim()] = null
          else if (r.value) secrets[r.key.trim()] = r.value
        }
        try {
          const st = await call('mcp:save', {
            id: initial?.id,
            name: name.trim(),
            transport,
            command: transport === 'stdio' ? command.trim() : null,
            args: transport === 'stdio' ? args.split('\n').map((a) => a.trim()).filter(Boolean) : [],
            url: transport === 'http' ? url.trim() : null,
            enabled: initial?.enabled ?? true,
            secrets
          })
          if (st.state === 'connected') toast.success(t('set1.Mcp.connected', { name: st.name, count: st.tools.length }))
          else toast.error(t('set1.Mcp.failed', { name: st.name, error: st.error ?? t('set1.Mcp.couldNotConnect') }))
          onDone()
        } catch (err) {
          toast.error(errorMessage(err))
        } finally {
          setBusy(false)
        }
      }}
    >
      <div className="flex items-start gap-2 rounded-md border border-warning/30 bg-warning/5 p-2.5 text-[12px] text-muted">
        <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warning" />
        <span>
          {t('set1.Mcp.security1')}
          <b>{t('set1.Mcp.security2')}</b>
          {t('set1.Mcp.security3')}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className="text-[12px] text-muted">
          {t('set1.Mcp.name')}
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('set1.Mcp.namePh')} className="mt-1" required data-testid="mcp-name" />
        </label>
        <div className="text-[12px] text-muted">
          {t('set1.Mcp.transport')}
          <div className="mt-1">
            <Segmented<'stdio' | 'http'>
              value={transport}
              options={[
                { value: 'stdio', label: t('set1.Mcp.transportStdio') },
                { value: 'http', label: t('set1.Mcp.transportHttp') }
              ]}
              onChange={setTransport}
            />
          </div>
        </div>
      </div>
      {transport === 'stdio' ? (
        <div className="grid grid-cols-2 gap-3">
          <label className="text-[12px] text-muted">
            {t('set1.Mcp.command')}
            <Input value={command} onChange={(e) => setCommand(e.target.value)} placeholder={t('set1.Mcp.commandPh')} className="mt-1 font-mono" data-testid="mcp-command" />
          </label>
          <label className="text-[12px] text-muted">
            {t('set1.Mcp.args')}
            <textarea
              value={args}
              onChange={(e) => setArgs(e.target.value)}
              rows={3}
              placeholder={'-y\n@modelcontextprotocol/server-everything'}
              className="mt-1 w-full resize-y rounded-md border border-border bg-panel-2 px-2.5 py-1.5 font-mono text-[12px] text-fg focus:outline-none"
              data-testid="mcp-args"
            />
          </label>
        </div>
      ) : (
        <label className="block text-[12px] text-muted">
          URL
          <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://mcp.example.com/mcp" className="mt-1 font-mono" />
        </label>
      )}
      <div>
        <div className="mb-1 text-[12px] text-muted">{t('set1.Mcp.secretsNote', { label: transport === 'stdio' ? t('set1.Mcp.envVars') : t('set1.Mcp.httpHeaders') })}</div>
        {rows.map((r, i) => (
          <div key={i} className={cn('mb-1 flex items-center gap-2', r.removed && 'opacity-40')}>
            <Input value={r.key} disabled={r.existing} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)))} placeholder={t('set1.Mcp.keyPh')} className="w-56 font-mono" />
            <Input
              type="password"
              autoComplete="off"
              value={r.value}
              disabled={r.removed}
              onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))}
              placeholder={r.existing ? t('set1.Mcp.savedPh') : t('set1.Mcp.valuePh')}
              className="font-mono"
            />
            <Button type="button" size="icon-sm" variant="ghost" onClick={() => setRows(r.existing ? rows.map((x, j) => (j === i ? { ...x, removed: !x.removed } : x)) : rows.filter((_, j) => j !== i))}>
              <X />
            </Button>
          </div>
        ))}
        <Button type="button" size="sm" variant="ghost" onClick={() => setRows([...rows, { key: '', value: '', existing: false }])}>
          <Plus /> {t('set1.Mcp.addVar')}
        </Button>
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onDone}>
          {t('set1.Common.cancel')}
        </Button>
        <Button type="submit" variant="primary" disabled={busy} data-testid="mcp-save">
          {busy ? t('set1.Mcp.connecting') : t('set1.Mcp.saveConnect')}
        </Button>
      </div>
    </form>
  )
}

export function McpSection() {
  const t = useT()
  const [servers, setServers] = useState<McpServerConfig[]>([])
  const [status, setStatus] = useState<McpServerStatus[]>([])
  const [editing, setEditing] = useState<McpServerConfig | 'new' | null>(null)
  const [removing, setRemoving] = useState<McpServerConfig | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const load = async (): Promise<void> => {
    try {
      const r = await call('mcp:list')
      setServers(r.servers)
      setStatus(r.status)
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }
  useEffect(() => {
    void load()
    const timer = setInterval(() => void load(), 4000)
    return () => clearInterval(timer)
  }, [])
  return (
    <>
      <Title desc={t('set1.Mcp.desc')}>{t('set1.Mcp.title')}</Title>
      <div className="mb-3 flex justify-end">
        {editing === null && (
          <Button size="sm" onClick={() => setEditing('new')} data-testid="mcp-add">
            <Plus /> {t('set1.Mcp.addServer')}
          </Button>
        )}
      </div>
      {editing && <McpForm initial={editing === 'new' ? undefined : editing} onDone={() => (setEditing(null), void load())} />}
      {!servers.length && !editing && <div className="rounded-lg border border-border bg-panel px-4 py-3 text-[12.5px] text-subtle">{t('set1.Mcp.empty')}</div>}
      <div className="mt-3 flex flex-col gap-3">
        {servers.map((s) => {
          const st = status.find((x) => x.id === s.id)
          const state = st ? STATE[st.state] : STATE.connecting
          return (
            <div key={s.id} className="rounded-lg border border-border bg-panel p-4" data-testid="mcp-server">
              <div className="flex items-center gap-2">
                <Plug className="size-4 text-muted" />
                <span className="text-[14px] font-semibold">{s.name}</span>
                <Badge tone={state.tone}>{t(state.label)}</Badge>
                {st?.serverVersion && <span className="text-[11px] text-subtle">v{st.serverVersion}</span>}
                <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-subtle">{s.transport === 'stdio' ? `${s.command} ${s.args.join(' ')}` : s.url}</span>
                <Switch
                  checked={s.enabled}
                  onCheckedChange={async (v) => {
                    await call('mcp:save', { id: s.id, name: s.name, transport: s.transport, command: s.command, args: s.args, url: s.url, enabled: v }).catch((e) => toast.error(errorMessage(e)))
                    void load()
                  }}
                />
                {st?.state === 'needs-auth' && (
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={busy === s.id}
                    onClick={async () => {
                      setBusy(s.id)
                      toast.info(t('chat1.McpDialog.authBrowser'))
                      await call('mcp:authorize', { id: s.id }).catch((e) => toast.error(errorMessage(e)))
                      setBusy(null)
                      void load()
                    }}
                    data-testid="mcp-authorize"
                  >
                    <LogIn /> {t('set1.Mcp.authorize')}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy === s.id}
                  onClick={async () => {
                    setBusy(s.id)
                    await call('mcp:reconnect', { id: s.id }).catch((e) => toast.error(errorMessage(e)))
                    setBusy(null)
                    void load()
                  }}
                >
                  <RefreshCw className={cn(busy === s.id && 'animate-spin')} /> {t('set1.Mcp.reconnect')}
                </Button>
                <Button size="icon-sm" variant="ghost" onClick={() => setEditing(s)} title={t('set1.Common.edit')}>
                  <Pencil />
                </Button>
                <Button size="icon-sm" variant="ghost" onClick={() => setRemoving(s)} title={t('set1.Common.delete')}>
                  <Trash2 />
                </Button>
              </div>
              {st?.error && <div className="mt-2 rounded bg-danger/10 px-2.5 py-1.5 text-[12px] text-danger">{st.error}</div>}
              {!!st?.tools.length && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {st.tools.map((tool) => (
                    <span key={tool.qualifiedName} title={tool.description} className="rounded border border-border bg-panel-2 px-1.5 py-0.5 font-mono text-[11px] text-muted" data-testid="mcp-tool">
                      {tool.name}
                    </span>
                  ))}
                </div>
              )}
              {s.secretKeys.length > 0 && <div className="mt-2 text-[11px] text-subtle">{t('set1.Mcp.secretVars', { keys: s.secretKeys.join(', ') })}</div>}
            </div>
          )
        })}
      </div>
      <ConfirmDialog
        open={!!removing}
        onOpenChange={(v) => !v && setRemoving(null)}
        title={t('set1.Mcp.removeTitle')}
        description={t('set1.Mcp.removeDesc', { name: removing?.name ?? '' })}
        confirmLabel={t('set1.Common.delete')}
        danger
        onConfirm={async () => {
          if (removing) await call('mcp:remove', { id: removing.id }).catch((e) => toast.error(errorMessage(e)))
          void load()
        }}
      />
    </>
  )
}

// ---------------- Hafıza ----------------

export function MemorySection() {
  const t = useT()
  const project = useApp(selectActiveProject)
  const sessions = useApp((s) => s.sessions)
  const [items, setItems] = useState<MemoryItem[]>([])
  const [text, setText] = useState('')
  const [kind, setKind] = useState<'fact' | 'instruction'>('fact')
  const [edit, setEdit] = useState<{ id: string; content: string } | null>(null)
  const load = async (): Promise<void> => {
    if (!project) return
    try {
      setItems(await call('memory:list', { projectId: project.id }))
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }
  useEffect(() => {
    void load()
  }, [project?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!project) return <Title desc={t('set1.Memory.needProject')}>{t('set1.Memory.title')}</Title>
  const facts = items.filter((m) => m.kind !== 'summary')
  const summaries = items.filter((m) => m.kind === 'summary')
  return (
    <>
      <Title desc={t('set1.Memory.desc', { project: project.name })}>{t('set1.Memory.title')}</Title>
      <h3 className="mb-2 text-[13px] font-semibold">{t('set1.Memory.heading')}</h3>
      <form
        className="mb-3 flex gap-2"
        onSubmit={async (e) => {
          e.preventDefault()
          if (!text.trim()) return
          try {
            await call('memory:add', { projectId: project.id, kind, content: text.trim() })
            setText('')
            void load()
          } catch (err) {
            toast.error(errorMessage(err))
          }
        }}
      >
        <Segmented<'fact' | 'instruction'>
          value={kind}
          options={[
            { value: 'fact', label: t('set1.Memory.fact') },
            { value: 'instruction', label: t('set1.Memory.instruction') }
          ]}
          onChange={setKind}
        />
        <Input value={text} onChange={(e) => setText(e.target.value)} placeholder={kind === 'fact' ? t('set1.Memory.phFact') : t('set1.Memory.phInstruction')} data-testid="memory-input" />
        <Button type="submit" variant="primary" disabled={!text.trim()}>
          <Plus /> {t('set1.Memory.add')}
        </Button>
      </form>
      <div className="overflow-hidden rounded-lg border border-border">
        {!facts.length && <div className="bg-panel px-4 py-3 text-[12px] text-subtle">{t('set1.Memory.empty')}</div>}
        {facts.map((m, i) => (
          <div key={m.id} className={cn('flex items-start gap-2 bg-panel px-3 py-2 text-[12.5px]', i > 0 && 'border-t border-border')} data-testid="memory-row">
            <Badge tone={m.kind === 'instruction' ? 'accent' : 'neutral'}>{m.kind === 'instruction' ? t('set1.Memory.instruction') : t('set1.Memory.fact')}</Badge>
            {edit?.id === m.id ? (
              <form
                className="flex flex-1 gap-2"
                onSubmit={async (e) => {
                  e.preventDefault()
                  await call('memory:update', { id: m.id, content: edit.content }).catch((er) => toast.error(errorMessage(er)))
                  setEdit(null)
                  void load()
                }}
              >
                <Input autoFocus value={edit.content} onChange={(e) => setEdit({ id: m.id, content: e.target.value })} />
                <Button type="submit" size="sm" variant="primary">
                  {t('set1.Common.save')}
                </Button>
              </form>
            ) : (
              <span className="selectable flex-1 whitespace-pre-wrap">{m.content}</span>
            )}
            <span className="shrink-0 text-[10.5px] text-subtle">{m.source === 'agent' ? t('set1.Memory.sourceAgent') : t('set1.Memory.sourceYou')} · {relativeTime(m.updatedAt)}</span>
            <Button size="icon-sm" variant="ghost" onClick={() => setEdit({ id: m.id, content: m.content })} title={t('set1.Common.edit')}>
              <Pencil />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              title={t('set1.Common.delete')}
              onClick={async () => {
                await call('memory:remove', { id: m.id }).catch((e) => toast.error(errorMessage(e)))
                void load()
              }}
            >
              <Trash2 />
            </Button>
          </div>
        ))}
      </div>
      <h3 className="mb-2 mt-6 flex items-center gap-2 text-[13px] font-semibold">
        <Brain className="size-4 text-subtle" /> {t('set1.Memory.summaries')}
      </h3>
      <div className="flex flex-col gap-2">
        {!summaries.length && <div className="rounded-lg border border-border bg-panel px-4 py-3 text-[12px] text-subtle">{t('set1.Memory.summariesEmpty')}</div>}
        {summaries.map((m) => (
          <details key={m.id} className="rounded-lg border border-border bg-panel px-3 py-2 text-[12.5px]">
            <summary className="cursor-pointer text-muted">
              {sessions.find((s) => s.id === m.sessionId)?.title ?? t('set1.Memory.sessionFallback')} · {relativeTime(m.createdAt)}
            </summary>
            <div className="selectable mt-2 whitespace-pre-wrap text-muted">{m.content}</div>
          </details>
        ))}
      </div>
    </>
  )
}
