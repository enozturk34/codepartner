// Belge modeli: kullanıcı içeriği ↔ yönetilen blok ayrımı ve yapılandırılmış kayıtlar.
//
// Dosya düzeni:
//   <kullanıcı içeriği — CodePartner asla değiştirmez>
//   <!-- codepartner:begin KIND -->
//   <!-- Bu bölüm CodePartner tarafından yönetilir… -->
//   serbest metin (isteğe bağlı)
//   - [doğrulanmış] Kayıt metni
//     _kaynak: src/x.ts · tarih: 2026-12-05 · konu: test · id: e-1a2b3c4d5e_
//   <!-- codepartner:end KIND -->
//   <kullanıcı içeriği>
//
// Çıktı deterministiktir: aynı model → bayt bayt aynı metin (satır sonu ve BOM korunur).
import type { EntryStatus, MemoryEntry, MemoryKind } from './types'
import { detectEol, sha256, type Eol } from './fsutil'

export const KIND_TITLES: Record<MemoryKind, string> = {
  MEMORY: 'Proje Hafızası',
  ARCHITECTURE: 'Mimari',
  DECISIONS: 'Kararlar',
  TASKS: 'Görevler',
  KNOWN_ISSUES: 'Bilinen Sorunlar',
  LESSONS_LEARNED: 'Öğrenilen Dersler',
  HANDOFF: 'Devir Notu'
}

const KIND_DESCRIPTIONS: Record<MemoryKind, string> = {
  MEMORY: 'Proje hakkında kalıcı, doğrulanabilir bilgiler.',
  ARCHITECTURE: 'Modüller, akışlar ve entegrasyon noktaları.',
  DECISIONS: 'Alınan kararlar ve gerekçeleri.',
  TASKS: 'Görev ve aşama ilerlemesi.',
  KNOWN_ISSUES: 'Bilinen hatalar, kısıtlar ve geçici çözümler.',
  LESSONS_LEARNED: 'Deneyimden çıkarılan dersler.',
  HANDOFF: 'Bir sonraki oturum/ajan için devir bilgisi.'
}

export const BLOCK_NOTE =
  '<!-- Bu bölüm CodePartner tarafından yönetilir. Kendi notlarınızı bu bloğun dışına yazın; blok içi elle düzenlemeler korunur, çakışmada onay istenir. -->'

export const beginMarker = (kind: MemoryKind): string => `<!-- codepartner:begin ${kind} -->`
export const endMarker = (kind: MemoryKind): string => `<!-- codepartner:end ${kind} -->`

const STATUS_LABEL: Record<EntryStatus, string> = { verified: 'doğrulanmış', assumption: 'varsayım', deprecated: 'geçersiz' }
const LABEL_STATUS: Record<string, EntryStatus> = {
  doğrulanmış: 'verified',
  verified: 'verified',
  varsayım: 'assumption',
  assumption: 'assumption',
  geçersiz: 'deprecated',
  deprecated: 'deprecated'
}

export interface BlockModel {
  freeText: string
  entries: MemoryEntry[]
}

export interface ParsedDocument {
  eol: Eol
  bom: boolean
  /** Bloktan önceki kullanıcı içeriği (LF normalize) */
  before: string
  /** Bloktan sonraki kullanıcı içeriği (LF normalize) */
  after: string
  /** Blok iç metni; blok yoksa null */
  blockBody: string | null
  model: BlockModel
  /** begin var ama end yok vb. — yazım reddedilir */
  malformed: boolean
}

/** Alan değerlerini tek satıra indirger ve yapı ayraçlarını etkisizleştirir */
export function cleanField(s: string): string {
  return escapeMarkers(s.replace(/\s+/g, ' ').trim()).replace(/·/g, '-').replace(/_$/, '')
}

export function escapeMarkers(s: string): string {
  return s.replace(/codepartner:(begin|end)/gi, 'codepartner-$1')
}

export function normalizeText(s: string): string {
  return s
    .toLocaleLowerCase('tr')
    .replace(/[`*_>#~"'.,;:!?()[\]{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function entryId(kind: MemoryKind, text: string): string {
  return 'e-' + sha256(`${kind}\n${normalizeText(text)}`).slice(0, 10)
}

export function parseBlockBody(body: string): BlockModel {
  const lines = body.split('\n')
  const free: string[] = []
  const entries: MemoryEntry[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? ''
    const m = /^- \[([^\]]+)\] (.*)$/.exec(line)
    const status = m ? LABEL_STATUS[m[1]!.trim().toLocaleLowerCase('tr')] : undefined
    if (m && status) {
      const meta = /^\s{2,}_(.*)_\s*$/.exec(lines[i + 1] ?? '')
      const fields: Record<string, string> = {}
      if (meta) {
        i++
        for (const part of meta[1]!.split(' · ')) {
          const kv = /^([^:]+):\s*(.*)$/.exec(part.trim())
          if (kv) fields[kv[1]!.trim()] = kv[2]!.trim()
        }
      }
      const text = m[2]!.trim()
      entries.push({
        id: fields.id || 'e-' + sha256(text).slice(0, 10),
        text,
        status,
        source: fields.kaynak ?? fields.source ?? '',
        date: fields.tarih ?? fields.date ?? '',
        ...(fields.konu || fields.topic ? { topic: fields.konu ?? fields.topic } : {})
      })
      continue
    }
    if (line.trim() === BLOCK_NOTE) continue
    free.push(line)
  }
  return { freeText: free.join('\n').trim(), entries }
}

export function renderEntry(e: MemoryEntry): string {
  const meta = [`kaynak: ${cleanField(e.source) || '-'}`, `tarih: ${cleanField(e.date) || '-'}`]
  if (e.topic) meta.push(`konu: ${cleanField(e.topic)}`)
  meta.push(`id: ${e.id}`)
  return `- [${STATUS_LABEL[e.status]}] ${cleanField(e.text)}\n  _${meta.join(' · ')}_`
}

export function renderBlockBody(model: BlockModel): string {
  const parts = [BLOCK_NOTE]
  const free = escapeMarkers(model.freeText.replace(/\r\n?/g, '\n')).trim()
  if (free) parts.push('', free)
  if (model.entries.length) parts.push('', model.entries.map(renderEntry).join('\n'))
  return parts.join('\n')
}

/**
 * Yönetilen bloğu doğrusal zamanda bulur. Eşdeğer regex
 * `(^|\n)BEGIN[ \t]*\n([\s\S]*?)\n?END[ \t]*(?=\n|$)` çok sayıda begin işareti içeren dosyada karesel
 * geri izleme yaptığı için (ReDoS) elle taranır; anlamı aynıdır: satır başındaki ilk begin, ondan sonraki ilk
 * geçerli end (ardından yalnızca boşluk ve satır sonu/dosya sonu).
 */
function findBlock(text: string, b: string, e: string): { start: number; end: number; body: string } | null {
  let from = 0
  let start = -1
  let bodyStart = -1
  for (;;) {
    const i = text.indexOf(b, from)
    if (i < 0) return null
    if (i === 0 || text[i - 1] === '\n') {
      let j = i + b.length
      while (text[j] === ' ' || text[j] === '\t') j++
      if (text[j] === '\n') {
        start = i
        bodyStart = j + 1
        break
      }
    }
    from = i + 1
  }
  from = bodyStart
  for (;;) {
    const k = text.indexOf(e, from)
    if (k < 0) return null
    let j = k + e.length
    while (text[j] === ' ' || text[j] === '\t') j++
    if (j === text.length || text[j] === '\n') {
      const bodyEnd = k > bodyStart && text[k - 1] === '\n' ? k - 1 : k
      return { start, end: j, body: text.slice(bodyStart, bodyEnd) }
    }
    from = k + 1
  }
}

export function parseDocument(kind: MemoryKind, raw: string | null): ParsedDocument {
  const text0 = raw ?? ''
  const bom = text0.startsWith('﻿')
  const eol = raw ? detectEol(text0) : '\n'
  const text = (bom ? text0.slice(1) : text0).replace(/\r\n/g, '\n')
  const b = beginMarker(kind)
  const e = endMarker(kind)
  const m = findBlock(text, b, e)
  if (!m) {
    const malformed = text.includes(b) || text.includes(e)
    return { eol, bom, before: text, after: '', blockBody: null, model: { freeText: '', entries: [] }, malformed }
  }
  const { start, end } = m
  const blockBody = m.body
  const rest = text.slice(end)
  return {
    eol,
    bom,
    before: text.slice(0, start),
    after: rest,
    blockBody,
    model: parseBlockBody(blockBody),
    malformed: rest.includes(b)
  }
}

export function newDocumentPrefix(kind: MemoryKind): string {
  return `# ${KIND_TITLES[kind]}\n\n${KIND_DESCRIPTIONS[kind]}\n\n`
}

/** Modeli belgeye yazar: kullanıcı içeriği (before/after) aynen korunur. */
export function renderDocument(kind: MemoryKind, doc: ParsedDocument, model: BlockModel, isNew: boolean): string {
  const block = `${beginMarker(kind)}\n${renderBlockBody(model)}\n${endMarker(kind)}`
  let text: string
  if (doc.blockBody !== null) {
    text = doc.before + block + doc.after
  } else if (isNew) {
    text = newDocumentPrefix(kind) + block + '\n'
  } else {
    // Mevcut kullanıcı belgesine ilk kez blok ekleniyor: içeriğin sonuna, bir boş satırla
    const base = doc.before.replace(/\s+$/, '')
    text = (base ? base + '\n\n' : '') + block + '\n'
  }
  if (doc.eol === '\r\n') text = text.replace(/\n/g, '\r\n')
  return (doc.bom ? '﻿' : '') + text
}

export function blockHash(doc: ParsedDocument): string | null {
  return doc.blockBody === null ? null : sha256(doc.blockBody.replace(/\s+$/, ''))
}

export function modelsEqual(a: BlockModel, b: BlockModel): boolean {
  return renderBlockBody(a) === renderBlockBody(b)
}
