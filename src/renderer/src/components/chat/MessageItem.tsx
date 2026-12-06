import { memo, useEffect, useRef, useState } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { AlertTriangle, ArrowUpCircle, Check, ChevronRight, Clock, Copy, GitBranch, Loader2, Square, Volume2 } from 'lucide-react'
import { parseLimitNotice, type LimitNotice } from '@shared/limit-notice'
import type { Message, ToolCallView } from '@shared/types'
import { cn } from '../../lib/utils'
import { ToolCallCard } from './ToolCallCard'
import { QuestionCard } from './AgentProgress'
import { formatCost } from '../../stores/models'
import { useApp } from '../../stores/app'
import { useChat } from '../../stores/chat'
import { useSpeech } from '../../stores/speech'
import { AttachmentChip } from './AttachmentChip'
import { t, useLang, useT } from '../../lib/i18n'
import { toast } from '../../stores/toast'
import { call, errorMessage } from '../../lib/api'

/** Panoya yazar; Clipboard API reddedilirse (izin/odak) gizli textarea + execCommand ile yeniden dener. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    ta.style.pointerEvents = 'none'
    document.body.appendChild(ta)
    const prev = document.activeElement as HTMLElement | null
    ta.select()
    let ok = false
    try {
      ok = document.execCommand('copy')
    } catch {
      ok = false
    }
    ta.remove()
    prev?.focus?.()
    return ok
  }
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const t = useT()
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current)
  }, [])
  const onCopy = async (): Promise<void> => {
    const ok = await copyText(code)
    setState(ok ? 'copied' : 'failed')
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setState('idle'), 1500)
  }
  return (
    <div className="overflow-hidden rounded-md border border-border bg-[#0a0c0f]">
      <div className="flex items-center justify-between border-b border-border bg-panel-2 px-3 py-1 text-[11px] text-subtle">
        <span className="font-mono">{lang || t('chat1.MessageItem.plainText')}</span>
        <button
          type="button"
          data-testid="code-copy"
          data-state={state}
          title={t('chat1.MessageItem.copyCode')}
          className={cn(
            'flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors hover:bg-elevated hover:text-fg active:scale-95',
            state === 'copied' && 'text-success',
            state === 'failed' && 'text-danger'
          )}
          onClick={() => void onCopy()}
        >
          {state === 'copied' ? <Check className="size-3" /> : <Copy className="size-3" />}
          {state === 'copied' ? t('chat1.MessageItem.copied') : state === 'failed' ? t('chat1.MessageItem.copyFailed') : t('chat1.MessageItem.copy')}
        </button>
      </div>
      <pre className="overflow-x-auto p-3 font-mono text-[12.5px] leading-relaxed">
        <code>{code}</code>
      </pre>
    </div>
  )
}

const mdComponents: Components = {
  // Ham HTML işlenmez (react-markdown varsayılanı); bağlantılar dış tarayıcıda açılır.
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noreferrer noopener">
      {children}
    </a>
  ),
  // Denetim run-1: model yanıtındaki resimler uzak/yerel ağ adresinden (//host, \\host, http) otomatik yüklenmez;
  // yalnızca data:/blob: gösterilir, diğerleri tıklanabilir metin olarak kalır
  img: ({ src, alt }) => {
    const s = typeof src === 'string' ? src : ''
    if (/^(data:image\/|blob:)/i.test(s)) return <img src={s} alt={alt ?? ''} />
    return <span className="text-subtle">{t('chat1.MessageItem.imageLabel', { name: alt || s })}</span>
  },
  pre: ({ children }) => <>{children}</>,
  code: ({ className, children }) => {
    const text = String(children ?? '')
    const match = /language-([\w+-]+)/.exec(className ?? '')
    const isBlock = !!match || text.includes('\n')
    if (!isBlock) return <code>{children}</code>
    return <CodeBlock lang={match?.[1] ?? ''} code={text.replace(/\n$/, '')} />
  }
}

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="prose-cp">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={mdComponents}>
        {text}
      </ReactMarkdown>
    </div>
  )
})

function Reasoning({ text, live }: { text: string; live?: boolean }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  if (!text) return null
  return (
    <div className="mb-2">
      <button className="flex items-center gap-1 text-[12px] text-subtle hover:text-muted" onClick={() => setOpen(!open)}>
        <ChevronRight className={cn('size-3.5 transition-transform', open && 'rotate-90')} />
        {live ? t('chat1.MessageItem.thinking') : t('chat1.MessageItem.reasoning')}
      </button>
      {open && (
        <div className="selectable mt-1 whitespace-pre-wrap border-l-2 border-border pl-3 text-[12.5px] leading-relaxed text-subtle">{text}</div>
      )}
    </div>
  )
}

export function UserMessage({ m, busy = false }: { m: Message; busy?: boolean }) {
  const t = useT()
  const atts = m.meta?.userAttachments ?? []
  // Ekli mesajda belge metinleri içerikte saklanır; sohbette yalnızca kullanıcının yazdığı metin gösterilir
  const text = atts.length ? (m.meta?.displayText ?? '') : m.content
  if (m.meta?.autoNote) {
    return (
      <div data-testid="auto-note" className="mt-3 flex items-center gap-1.5 text-[12px] text-subtle" title={m.content}>
        <ArrowUpCircle className="size-3.5 shrink-0" /> {t('chat1.MessageItem.autoNote')}
      </div>
    )
  }
  return (
    <div className="mt-4 flex flex-col items-end gap-1 first:mt-0">
      {m.meta?.interjection && (
        <span data-testid="queued-label" className="flex items-center gap-1.5 text-[11px] text-subtle">
          {busy ? t('chat1.MessageItem.queued') : t('chat1.MessageItem.interjection')}
          {busy && (
            <>
              <span>·</span>
              <button
                data-testid="send-queued-now"
                className="text-accent hover:underline"
                title={t('chat1.MessageItem.sendNowTitle')}
                onClick={() => void call('chat:sendQueued', { sessionId: m.sessionId, messageId: m.id }).catch((e) => toast.error(errorMessage(e)))}
              >
                {t('chat1.MessageItem.sendNow')}
              </button>
            </>
          )}
        </span>
      )}
      {atts.length > 0 && (
        <div data-testid="message-attachments" className="flex max-w-[85%] flex-wrap justify-end gap-1.5">
          {atts.map((a) => (
            <AttachmentChip key={a.id} a={a} />
          ))}
        </div>
      )}
      {text && (
        <div className="selectable max-w-[85%] whitespace-pre-wrap rounded-lg border border-border bg-elevated px-3.5 py-2.5 leading-relaxed">
          {text}
        </div>
      )}
    </div>
  )
}

/** Bağlam sıkıştırma özeti: önceki mesajların yerini tutar */
export function SummaryDivider({ m }: { m: Message }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  return (
    <div className="my-2" data-testid="summary-divider">
      <button onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 text-[11.5px] text-subtle hover:text-muted">
        <span className="h-px flex-1 bg-border" />
        <ChevronRight className={cn('size-3.5 transition-transform', open && 'rotate-90')} />
        {t('chat1.MessageItem.summarized', { n: m.meta?.summary?.messageCount ?? '' })}
        <span className="h-px flex-1 bg-border" />
      </button>
      {open && (
        <div className="selectable mt-2 rounded-md border border-border bg-panel px-3 py-2 text-[12.5px] text-muted">
          <Markdown text={m.content} />
        </div>
      )}
    </div>
  )
}

/** Eşleşen araç çağrısı olmayan araç mesajı (ör. metin protokolü ayrıştırma hatası) */
export function OrphanToolMessage({ m }: { m: Message }) {
  return (
    <div className="flex items-start gap-2 rounded-md border border-danger/25 bg-danger/5 px-3 py-2 text-[12px] text-[#fecaca]">
      <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
      <span className="selectable whitespace-pre-wrap">{m.content}</span>
    </div>
  )
}

/** Yanıtı yerel Türkçe sesle okur; okunurken durdurma düğmesine dönüşür */
function SpeakButton({ m }: { m: Message }) {
  const t = useT()
  const installed = useSpeech((s) => s.installed)
  const active = useSpeech((s) => s.messageId === m.id)
  const status = useSpeech((s) => s.status)
  const part = useSpeech((s) => s.part)
  const parts = useSpeech((s) => s.parts)
  if (!installed) return null
  return active ? (
    <button data-testid="speak-stop" data-status={status} className="flex items-center gap-1 text-accent hover:text-fg" title={t('chat1.MessageItem.speakStop')} onClick={() => useSpeech.getState().stop()}>
      {status === 'loading' ? <Loader2 className="size-3 animate-spin" /> : <Square className="size-3" />}
      {status === 'loading' ? t('chat1.MessageItem.preparing') : `${t('chat1.MessageItem.stop')}${parts > 1 ? ` (${part}/${parts})` : ''}`}
    </button>
  ) : (
    <button data-testid="speak-message" className="flex items-center gap-1 hover:text-fg" title={t('chat1.MessageItem.speakTitle')} onClick={() => void useSpeech.getState().speak(m.id, m.content)}>
      <Volume2 className="size-3" /> {t('chat1.MessageItem.speak')}
    </button>
  )
}

const FAMILY_LABEL = { haiku: 'Haiku', sonnet: 'Sonnet', opus: 'Opus', fable: 'Fable' } as const

/**
 * 1.0.13: Intelligent modda hangi Claude kademesinin neden seçildiği; seçilenden küçük bir kademe kullanıldıysa son yanıtta
 * "daha güçlü modelle tekrar dene" (istek "yeniden yap" olarak gider: seçilen modelle çalışır ve geri bildirim olarak öğrenilir)
 */
function TierInfo({ m }: { m: Message }) {
  const t = useT()
  const tier = m.meta?.tier
  const busy = useChat((s) => !!s.streams[m.sessionId])
  const isLast = useChat((s) => {
    const list = s.messages[m.sessionId] ?? []
    for (let i = list.length - 1; i >= 0; i--) if (list[i]!.role === 'assistant' || list[i]!.role === 'user') return list[i]!.id === m.id
    return false
  })
  if (!tier) return null
  return (
    <>
      <span data-testid="tier-info" className="cursor-help underline decoration-dotted underline-offset-2" title={tier.reason}>
        {tier.label ?? `Claude ${FAMILY_LABEL[tier.family]}`}
      </span>
      {tier.downshifted && isLast && !busy && (
        <button
          data-testid="tier-retry"
          className="flex items-center gap-1 hover:text-fg"
          title={t('chat1.MessageItem.retryStrongerTitle', { cap: tier.capLabel ?? FAMILY_LABEL[tier.cap] })}
          onClick={() => void useChat.getState().send(m.sessionId, t('mm1.tier.retryPrompt'))}
        >
          <ArrowUpCircle className="size-3" /> {t('chat1.MessageItem.retryStronger', { cap: tier.capLabel ?? FAMILY_LABEL[tier.cap] })}
        </button>
      )}
    </>
  )
}

/** Bu yanıta kadar olan konuşmayı yeni bir sohbete kopyalar (onay penceresiyle) */
function ForkHere({ m }: { m: Message }) {
  const t = useT()
  const requestFork = useApp((s) => s.requestFork)
  const busy = useChat((s) => !!s.streams[m.sessionId])
  if (busy) return null
  return (
    <button data-testid="fork-from-message" className="ml-auto flex items-center gap-1 hover:text-fg" title={t('chat1.MessageItem.forkTitle')} onClick={() => requestFork(m.sessionId, m.id)}>
      <GitBranch className="size-3" /> {t('chat1.MessageItem.fork')}
    </button>
  )
}

export function AssistantMessage({ m, tools, hideCalls = false }: { m: Message; tools?: Record<string, ToolCallView>; hideCalls?: boolean }) {
  const t = useT()
  const meta = m.meta
  const speaking = useSpeech((s) => s.messageId === m.id)
  const allCalls = meta?.toolCalls ?? []
  // Sohbet görünümünde araç çağrıları ToolRun özet satırında gösterilir (hideCalls)
  const calls = hideCalls ? [] : allCalls
  return (
    <div className="group">
      {m.content ? <Markdown text={m.content} /> : !meta?.error && !meta?.cancelled && !allCalls.length && <p className="text-subtle">{t('chat1.MessageItem.emptyReply')}</p>}
      {calls.length > 0 && (
        <div className={cn('flex flex-col gap-1.5', m.content && 'mt-3')}>
          {calls.map((c) =>
            // Soru: seçenekli kart; plan güncellemesi: sohbetteki canlı plan kartında gösterilir
            c.name === 'ask_user' ? (
              <QuestionCard key={c.id} callRef={c} view={tools?.[c.id]} />
            ) : c.name === 'update_plan' && tools?.[c.id]?.status !== 'error' ? null : (
              <ToolCallCard key={c.id} callRef={c} view={tools?.[c.id]} />
            )
          )}
        </div>
      )}
      {meta?.cancelled && (
        <div className="mt-2 flex items-center gap-1.5 text-[12px] text-subtle">
          <Square className="size-3" /> {t('chat1.MessageItem.cancelled')}
        </div>
      )}
      {meta?.error && (meta.limit ?? parseLimitNotice(meta.error, m.createdAt || Date.now())) ? (
        <LimitNoticeBox notice={(meta.limit ?? parseLimitNotice(meta.error, m.createdAt || Date.now()))!} detail={meta.error} />
      ) : meta?.error && (
        <div className="selectable mt-2 flex gap-2 rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-[12.5px] text-danger">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <span className="whitespace-pre-wrap break-all font-mono">{meta.error}</span>
        </div>
      )}
      <div className={cn('mt-1.5 gap-3 text-[11px] text-subtle transition-opacity group-hover:opacity-100', speaking || meta?.tier?.downshifted ? 'opacity-100' : 'opacity-0', m.content ? 'flex' : 'hidden')}>
        {meta?.tier ? <TierInfo m={m} /> : meta?.modelId && <span>{meta.modelId}</span>}
        {meta?.usage && (
          <span>
            {t('chat1.MessageItem.usage', { input: meta.usage.promptTokens, output: meta.usage.completionTokens })}
          </span>
        )}
        {meta?.costUsd !== undefined && <span title={t('chat1.MessageItem.estCost')}>{formatCost(meta.costUsd)}</span>}
        <SpeakButton m={m} />
        <ForkHere m={m} />
      </div>
    </div>
  )
}

/** Metin protokolünde model ```tool_call bloklarını akıtır; bunlar araç kartı olarak gösterileceği için gizlenir. */
function hideToolBlocks(s: string): string {
  return s.replace(/```tool_call[\s\S]*?(```|$)/g, '').trim()
}

export function StreamingMessage({ text: raw, reasoning }: { text: string; reasoning: string }) {
  const text = hideToolBlocks(raw)
  return (
    <div>
      <Reasoning text={reasoning} live={!text} />
      {text ? (
        <Markdown text={text} />
      ) : (
        !reasoning && (
          <div className="flex items-center gap-1.5 py-1">
            <span className="cp-dot size-1.5 rounded-full bg-accent" />
            <span className="cp-dot size-1.5 rounded-full bg-accent [animation-delay:150ms]" />
            <span className="cp-dot size-1.5 rounded-full bg-accent [animation-delay:300ms]" />
          </div>
        )
      )}
    </div>
  )
}

/** Sağlayıcı kullanım sınırı (429): hata yerine ne zaman sıfırlanacağını söyleyen uyarı; ham yanıt katlanmış ayrıntıda */
function LimitNoticeBox({ notice, detail }: { notice: LimitNotice; detail: string }) {
  const t = useT()
  const when = notice.resetAt
    ? new Date(notice.resetAt).toLocaleString(useLang.getState().lang === 'en' ? 'en-GB' : 'tr-TR', { dateStyle: 'short', timeStyle: 'short' })
    : null
  const title = t(`chat1.limit.${notice.kind}`)
  // Anahtar limiti / bakiye kendiliğinden sıfırlanmaz: sıfırlanma zamanı yerine kullanıcının yapacağı adım gösterilir
  const billing = notice.kind === 'keyLimit' || notice.kind === 'credits'
  return (
    <div data-testid="limit-notice" className="mt-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-[12.5px] text-warning">
      <div className="flex gap-2">
        <Clock className="mt-0.5 size-4 shrink-0" />
        <div className="min-w-0">
          <div className="font-medium">{title}</div>
          <div className="text-fg/80">
            {billing ? t(notice.kind === 'keyLimit' ? 'chat1.limit.keyLimitHint' : 'chat1.limit.creditsHint') : <>{when ? t('chat1.limit.resetAt', { time: when }) : t('chat1.limit.resetSoon')} {t('chat1.limit.hint')}</>}
          </div>
          <details className="mt-1 text-[11.5px] text-subtle">
            <summary className="cursor-pointer select-none">{t('chat1.limit.details')}</summary>
            <span className="selectable whitespace-pre-wrap break-all font-mono">{detail}</span>
          </details>
        </div>
      </div>
    </div>
  )
}
