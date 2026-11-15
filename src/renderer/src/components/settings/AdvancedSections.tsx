import { useEffect, useState } from 'react'
import { Brain, Pencil, Plug, Plus, RefreshCw, ShieldAlert, Trash2, X } from 'lucide-react'
import type { McpServerConfig, McpServerStatus, MemoryItem } from '@shared/types'
import { selectActiveProject, useApp } from '../../stores/app'
import { toast } from '../../stores/toast'
import { call, errorMessage } from '../../lib/api'
import { cn, relativeTime } from '../../lib/utils'
import { Button } from '../ui/button'
import { Badge, ConfirmDialog, Input, Switch } from '../ui/primitives'
import { Segmented, Title } from './parts'

// ---------------- MCP ----------------

const STATE: Record<McpServerStatus['state'], { label: string; tone: 'ok' | 'danger' | 'neutral' | 'warn' }> = {
  connected: { label: 'Bağlı', tone: 'ok' },
  error: { label: 'Hata', tone: 'danger' },
  connecting: { label: 'Bağlanıyor', tone: 'warn' },
  disabled: { label: 'Kapalı', tone: 'neutral' }
}

interface SecretRow {
  key: string
  value: string
  existing: boolean
  removed?: boolean
}

function McpForm({ initial, onDone }: { initial?: McpServerConfig; onDone(): void }) {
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
          if (st.state === 'connected') toast.success(`${st.name}: bağlandı, ${st.tools.length} araç.`)
          else toast.error(`${st.name}: ${st.error ?? 'bağlanamadı'}`)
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
          stdio sunucuları bilgisayarınızda <b>komut olarak çalıştırılır</b>. Yalnızca güvendiğiniz sunucuları ekleyin. MCP araçları güvenilmeyen dış araç kabul edilir: "İzinleri atla" dışında her
          çağrı onay ister ve çıktıları modele güvenilmeyen veri olarak verilir.
        </span>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className="text-[12px] text-muted">
          Ad
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="ör. github" className="mt-1" required data-testid="mcp-name" />
        </label>
        <div className="text-[12px] text-muted">
          Bağlantı türü
          <div className="mt-1">
            <Segmented<'stdio' | 'http'>
              value={transport}
              options={[
                { value: 'stdio', label: 'stdio (yerel komut)' },
                { value: 'http', label: 'HTTP (Streamable)' }
              ]}
              onChange={setTransport}
            />
          </div>
        </div>
      </div>
      {transport === 'stdio' ? (
        <div className="grid grid-cols-2 gap-3">
          <label className="text-[12px] text-muted">
            Komut
            <Input value={command} onChange={(e) => setCommand(e.target.value)} placeholder="npx veya node" className="mt-1 font-mono" data-testid="mcp-command" />
          </label>
          <label className="text-[12px] text-muted">
            Argümanlar (her satıra bir tane)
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
        <div className="mb-1 text-[12px] text-muted">{transport === 'stdio' ? 'Ortam değişkenleri' : 'HTTP başlıkları'} — değerler şifreli saklanır ve bir daha gösterilmez</div>
        {rows.map((r, i) => (
          <div key={i} className={cn('mb-1 flex items-center gap-2', r.removed && 'opacity-40')}>
            <Input value={r.key} disabled={r.existing} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)))} placeholder="AD (ör. GITHUB_TOKEN)" className="w-56 font-mono" />
            <Input
              type="password"
              autoComplete="off"
              value={r.value}
              disabled={r.removed}
              onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))}
              placeholder={r.existing ? '•••• kayıtlı (değiştirmek için yazın)' : 'değer'}
              className="font-mono"
            />
            <Button type="button" size="icon-sm" variant="ghost" onClick={() => setRows(r.existing ? rows.map((x, j) => (j === i ? { ...x, removed: !x.removed } : x)) : rows.filter((_, j) => j !== i))}>
              <X />
            </Button>
          </div>
        ))}
        <Button type="button" size="sm" variant="ghost" onClick={() => setRows([...rows, { key: '', value: '', existing: false }])}>
          <Plus /> Değişken ekle
        </Button>
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onDone}>
          Vazgeç
        </Button>
        <Button type="submit" variant="primary" disabled={busy} data-testid="mcp-save">
          {busy ? 'Bağlanıyor…' : 'Kaydet ve bağlan'}
        </Button>
      </div>
    </form>
  )
}

export function McpSection() {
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
    const t = setInterval(() => void load(), 4000)
    return () => clearInterval(t)
  }, [])
  return (
    <>
      <Title desc="Model Context Protocol sunucularının araçları ajana eklenir. Tüm çağrılar merkezi izin motorundan geçer.">MCP sunucuları</Title>
      <div className="mb-3 flex justify-end">
        {editing === null && (
          <Button size="sm" onClick={() => setEditing('new')} data-testid="mcp-add">
            <Plus /> Sunucu ekle
          </Button>
        )}
      </div>
      {editing && <McpForm initial={editing === 'new' ? undefined : editing} onDone={() => (setEditing(null), void load())} />}
      {!servers.length && !editing && <div className="rounded-lg border border-border bg-panel px-4 py-3 text-[12.5px] text-subtle">Henüz MCP sunucusu eklenmedi.</div>}
      <div className="mt-3 flex flex-col gap-3">
        {servers.map((s) => {
          const st = status.find((x) => x.id === s.id)
          const state = st ? STATE[st.state] : STATE.connecting
          return (
            <div key={s.id} className="rounded-lg border border-border bg-panel p-4" data-testid="mcp-server">
              <div className="flex items-center gap-2">
                <Plug className="size-4 text-muted" />
                <span className="text-[14px] font-semibold">{s.name}</span>
                <Badge tone={state.tone}>{state.label}</Badge>
                {st?.serverVersion && <span className="text-[11px] text-subtle">v{st.serverVersion}</span>}
                <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-subtle">{s.transport === 'stdio' ? `${s.command} ${s.args.join(' ')}` : s.url}</span>
                <Switch
                  checked={s.enabled}
                  onCheckedChange={async (v) => {
                    await call('mcp:save', { id: s.id, name: s.name, transport: s.transport, command: s.command, args: s.args, url: s.url, enabled: v }).catch((e) => toast.error(errorMessage(e)))
                    void load()
                  }}
                />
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
                  <RefreshCw className={cn(busy === s.id && 'animate-spin')} /> Yeniden bağlan
                </Button>
                <Button size="icon-sm" variant="ghost" onClick={() => setEditing(s)} title="Düzenle">
                  <Pencil />
                </Button>
                <Button size="icon-sm" variant="ghost" onClick={() => setRemoving(s)} title="Sil">
                  <Trash2 />
                </Button>
              </div>
              {st?.error && <div className="mt-2 rounded bg-danger/10 px-2.5 py-1.5 text-[12px] text-danger">{st.error}</div>}
              {!!st?.tools.length && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {st.tools.map((t) => (
                    <span key={t.qualifiedName} title={t.description} className="rounded border border-border bg-panel-2 px-1.5 py-0.5 font-mono text-[11px] text-muted" data-testid="mcp-tool">
                      {t.name}
                    </span>
                  ))}
                </div>
              )}
              {s.secretKeys.length > 0 && <div className="mt-2 text-[11px] text-subtle">Şifreli değişkenler: {s.secretKeys.join(', ')}</div>}
            </div>
          )
        })}
      </div>
      <ConfirmDialog
        open={!!removing}
        onOpenChange={(v) => !v && setRemoving(null)}
        title="MCP sunucusu silinsin mi?"
        description={`"${removing?.name ?? ''}" bağlantısı kesilir, ayarları ve şifreli değişkenleri silinir.`}
        confirmLabel="Sil"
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
  if (!project) return <Title desc="Hafıza proje bazlıdır; önce bir proje açın.">Hafıza</Title>
  const facts = items.filter((m) => m.kind !== 'summary')
  const summaries = items.filter((m) => m.kind === 'summary')
  return (
    <>
      <Title desc={`${project.name} projesinin hafızası. Bilgiler ve talimatlar bu projedeki her yeni görevde ajana verilir; oturum özetleri yalnızca ait oldukları oturumda kullanılır.`}>Hafıza</Title>
      <h3 className="mb-2 text-[13px] font-semibold">Proje hafızası</h3>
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
            { value: 'fact', label: 'Bilgi' },
            { value: 'instruction', label: 'Talimat' }
          ]}
          onChange={setKind}
        />
        <Input value={text} onChange={(e) => setText(e.target.value)} placeholder={kind === 'fact' ? 'ör. Testler "npm test" ile çalışır' : 'ör. Kullanıcıya görünen metinler Türkçe olmalı'} data-testid="memory-input" />
        <Button type="submit" variant="primary" disabled={!text.trim()}>
          <Plus /> Ekle
        </Button>
      </form>
      <div className="overflow-hidden rounded-lg border border-border">
        {!facts.length && <div className="bg-panel px-4 py-3 text-[12px] text-subtle">Henüz kayıt yok. Ajan da memory_save aracıyla kalıcı bilgi kaydedebilir (izin moduna tabi).</div>}
        {facts.map((m, i) => (
          <div key={m.id} className={cn('flex items-start gap-2 bg-panel px-3 py-2 text-[12.5px]', i > 0 && 'border-t border-border')} data-testid="memory-row">
            <Badge tone={m.kind === 'instruction' ? 'accent' : 'neutral'}>{m.kind === 'instruction' ? 'Talimat' : 'Bilgi'}</Badge>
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
                  Kaydet
                </Button>
              </form>
            ) : (
              <span className="selectable flex-1 whitespace-pre-wrap">{m.content}</span>
            )}
            <span className="shrink-0 text-[10.5px] text-subtle">{m.source === 'agent' ? 'ajan' : 'siz'} · {relativeTime(m.updatedAt)}</span>
            <Button size="icon-sm" variant="ghost" onClick={() => setEdit({ id: m.id, content: m.content })} title="Düzenle">
              <Pencil />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              title="Sil"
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
        <Brain className="size-4 text-subtle" /> Oturum özetleri
      </h3>
      <div className="flex flex-col gap-2">
        {!summaries.length && <div className="rounded-lg border border-border bg-panel px-4 py-3 text-[12px] text-subtle">Uzun konuşmalar sıkıştırıldığında özetleri burada görünür.</div>}
        {summaries.map((m) => (
          <details key={m.id} className="rounded-lg border border-border bg-panel px-3 py-2 text-[12.5px]">
            <summary className="cursor-pointer text-muted">
              {sessions.find((s) => s.id === m.sessionId)?.title ?? 'Oturum'} · {relativeTime(m.createdAt)}
            </summary>
            <div className="selectable mt-2 whitespace-pre-wrap text-muted">{m.content}</div>
          </details>
        ))}
      </div>
    </>
  )
}
