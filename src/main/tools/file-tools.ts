// Dosya araçları. Tüm yollar resolveScoped ile doğrulanır: realpath + junction + hassas dosya;
// proje dışına yalnızca kullanıcının izin verdiği dizinlerde çıkılabilir.
import { matchEdit } from './edit-match'
import { existsSync, statSync } from 'node:fs'
import { mkdir, readFile, rename, rm, rmdir, stat, writeFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { applyPatch, createTwoFilesPatch, parsePatch } from 'diff'
import { resolveScoped } from '../security/paths'
import type { ToolRisk } from '@shared/types'
import { defineTool, ToolError, type RiskContext, type ToolContext, type ToolDefinition, type ToolResult } from './types'
import { isBinaryFile, ProjectFiles } from './project-files'

const MAX_READ_BYTES = 5 * 1024 * 1024
const MAX_SEARCH_FILE_BYTES = 1024 * 1024
const MAX_DIFF_CHARS = 100_000

const relPath = z.string().min(1).max(1000).describe('Proje köküne göre göreli yol (ör. src/index.ts)')

const scopedRisk = (kind: ToolRisk['kind']) => (c: RiskContext, ...paths: string[]): ToolRisk => {
  // Proje/izinli dizin dışı veya hassas yol → hata fırlatır (Permission Engine'de reddedilir)
  const resolved = paths.map((p) => resolveScoped(c.projectRoot, c.allowedDirs, p))
  // Denetim run-1: .git/ altındaki yapılandırma ve kancalar komut çalıştırabilir → ajan buraya yazamaz, oradan silemez
  if (kind !== 'read') for (const r of resolved) if (/(^|[\\/])\.git([\\/]|$)/i.test(path.relative(r.base, r.abs))) throw new ToolError('Ajan .git klasörüne yazamaz veya oradan silemez (depo yapılandırması komut çalıştırabilir).')
  return { kind, scope: resolved.some((r) => r.scope === 'outside') ? 'outside' : 'project', paths: resolved.map((r) => r.abs) }
}
const readRisk = scopedRisk('read')
const writeRisk = scopedRisk('write')
const deleteRisk = scopedRisk('delete')

interface Resolved {
  abs: string
  /** Proje içinde köke göre göreli (POSIX), dışarıda mutlak yol */
  rel: string
  files: ProjectFiles
}

function resolve(ctx: ToolContext, p: string): Resolved {
  const r = resolveScoped(ctx.projectRoot, ctx.allowedDirs, p)
  if (r.scope === 'project') return { abs: r.abs, rel: ctx.files.toRel(r.abs), files: ctx.files }
  return { abs: r.abs, rel: r.abs, files: new ProjectFiles(r.base) }
}

async function readText(abs: string): Promise<string> {
  const s = await stat(abs)
  if (!s.isFile()) throw new ToolError('Bu bir dosya değil')
  if (s.size > MAX_READ_BYTES) throw new ToolError(`Dosya çok büyük (${s.size} bayt)`)
  if (await isBinaryFile(abs)) throw new ToolError('İkili (binary) dosya okunamaz')
  return readFile(abs, 'utf8')
}

/** Önce geçici dosyaya yazıp yeniden adlandırır; yarım yazılmış dosya bırakmaz. */
async function atomicWrite(abs: string, content: string): Promise<void> {
  await mkdir(path.dirname(abs), { recursive: true })
  const tmp = `${abs}.cp-${randomBytes(4).toString('hex')}.tmp`
  await writeFile(tmp, content, 'utf8')
  try {
    await rename(tmp, abs)
  } catch (err) {
    await rm(tmp, { force: true })
    throw err
  }
}

export function makeDiff(rel: string, before: string | null, after: string | null): string {
  const d = createTwoFilesPatch(before === null ? '/dev/null' : `a/${rel}`, after === null ? '/dev/null' : `b/${rel}`, before ?? '', after ?? '', '', '', {
    context: 3
  })
  return d.length > MAX_DIFF_CHARS ? `${d.slice(0, MAX_DIFF_CHARS)}\n… (diff kısaltıldı)` : d
}

function changeResult(ctx: ToolContext, msg: string, rel: string, op: 'create' | 'modify' | 'delete', before: string | null, after: string | null): ToolResult {
  const change = ctx.recordChange({ path: rel, op, before, after })
  return { output: msg, diff: makeDiff(rel, before, after), fileChangeId: change.id }
}

// ---------------- Okuma araçları ----------------

const listFiles = defineTool({
  name: 'list_files',
  description: 'Bir klasördeki dosya ve klasörleri ağaç biçiminde listeler (.gitignore kurallarına uyar). Klasörler "/" ile biter.',
  category: 'file',
  schema: z.object({
    path: relPath.default('.'),
    depth: z.number().int().min(1).max(8).default(2).describe('Alt klasör derinliği'),
    limit: z.number().int().min(1).max(2000).default(400)
  }),
  risk: (a, c) => readRisk(c, a.path),
  summarize: (a) => `Listele: ${a.path}`,
  async execute(a, ctx) {
    const { abs, rel, files } = resolve(ctx, a.path)
    if (!existsSync(abs) || !statSync(abs).isDirectory()) throw new ToolError(`Klasör bulunamadı: ${a.path}`)
    const { entries, truncated } = await files.walk(abs, { maxDepth: a.depth, limit: a.limit, signal: ctx.signal, skip: ctx.isDenied })
    const lines = entries.map((e) => {
      const inner = path.relative(abs, e.abs).split(path.sep).join('/')
      const depth = inner.split('/').length - 1
      return `${'  '.repeat(depth)}${path.posix.basename(inner)}${e.isDir ? '/' : ''}`
    })
    return {
      output: `${rel}/\n${lines.join('\n') || '(boş)'}${truncated ? `\n… (${a.limit} öğe sınırına ulaşıldı)` : ''}`
    }
  }
})

const readFileTool = defineTool({
  name: 'read_file',
  description: 'Bir metin dosyasını satır numaralarıyla okur. Büyük dosyalarda offset/limit kullanın.',
  category: 'file',
  schema: z.object({
    path: relPath,
    offset: z.number().int().min(1).optional().describe('Başlangıç satırı (1 tabanlı)'),
    limit: z.number().int().min(1).max(5000).default(2000).describe('Okunacak satır sayısı')
  }),
  risk: (a, c) => readRisk(c, a.path),
  summarize: (a) => `Oku: ${a.path}${a.offset ? ` (satır ${a.offset}+)` : ''}`,
  async execute(a, ctx) {
    const { abs, rel } = resolve(ctx, a.path)
    if (!existsSync(abs)) throw new ToolError(`Dosya bulunamadı: ${a.path}`)
    const text = (await readText(abs)).replace(/^﻿/, '')
    const lines = text.split(/\r?\n/)
    const start = (a.offset ?? 1) - 1
    const slice = lines.slice(start, start + a.limit)
    const width = String(start + slice.length).length
    const body = slice.map((l, i) => `${String(start + i + 1).padStart(width)}\t${l.length > 2000 ? l.slice(0, 2000) + '…' : l}`).join('\n')
    const more = start + slice.length < lines.length ? `\n… (${lines.length} satırın ${start + 1}-${start + slice.length} arası gösterildi)` : ''
    return { output: `${rel} (${lines.length} satır)\n${body}${more}` }
  }
})

const inspectFile = defineTool({
  name: 'inspect_file',
  description: 'Dosya/klasör hakkında bilgi verir: tür, boyut, satır sayısı, değiştirilme zamanı, ikili olup olmadığı.',
  category: 'file',
  schema: z.object({ path: relPath }),
  risk: (a, c) => readRisk(c, a.path),
  summarize: (a) => `İncele: ${a.path}`,
  async execute(a, ctx) {
    const { abs, rel } = resolve(ctx, a.path)
    if (!existsSync(abs)) return { output: `${rel}: mevcut değil` }
    const s = await stat(abs)
    if (s.isDirectory()) {
      const n = (await readdir(abs)).length
      return { output: `${rel}: klasör, ${n} öğe, değiştirilme ${s.mtime.toISOString()}` }
    }
    const binary = await isBinaryFile(abs)
    let lines = ''
    if (!binary && s.size <= MAX_READ_BYTES) {
      const t = await readFile(abs, 'utf8')
      lines = `, ${t.split(/\r?\n/).length} satır, satır sonu ${t.includes('\r\n') ? 'CRLF' : 'LF'}`
    }
    return { output: `${rel}: dosya, ${s.size} bayt${lines}, ${binary ? 'ikili' : 'metin'}, değiştirilme ${s.mtime.toISOString()}` }
  }
})

const searchFiles = defineTool({
  name: 'search_files',
  description: 'Glob desenine uyan dosya yollarını bulur (ör. "src/**/*.ts", "**/package.json").',
  category: 'file',
  schema: z.object({
    pattern: z.string().min(1).max(500),
    path: relPath.default('.'),
    limit: z.number().int().min(1).max(2000).default(300)
  }),
  risk: (a, c) => readRisk(c, a.path),
  summarize: (a) => `Dosya ara: ${a.pattern}`,
  async execute(a, ctx) {
    const { abs, files } = resolve(ctx, a.path)
    const show = (rel: string): string => (files === ctx.files ? rel : path.join(files.root, rel))
    const { entries } = await files.walk(abs, { limit: 50_000, signal: ctx.signal, skip: ctx.isDenied })
    const hits: string[] = []
    for (const e of entries) {
      if (e.isDir) continue
      if (path.matchesGlob(e.rel, a.pattern) || path.matchesGlob(path.posix.basename(e.rel), a.pattern)) {
        hits.push(show(e.rel))
        if (hits.length >= a.limit) break
      }
    }
    return { output: hits.length ? hits.join('\n') + (hits.length >= a.limit ? `\n… (${a.limit} sonuç sınırı)` : '') : 'Eşleşen dosya yok.' }
  }
})

const searchInFiles = defineTool({
  name: 'search_in_files',
  description: 'Dosya içeriklerinde metin veya düzenli ifade arar; "yol:satır: içerik" biçiminde döner. Hassas dosyalar (.env, anahtarlar) taranmaz.',
  category: 'file',
  schema: z.object({
    query: z.string().min(1).max(500),
    regex: z.boolean().default(false),
    case_sensitive: z.boolean().default(false),
    path: relPath.default('.'),
    glob: z.string().max(500).optional().describe('Yalnızca bu glob desenine uyan dosyalar'),
    limit: z.number().int().min(1).max(1000).default(200)
  }),
  risk: (a, c) => readRisk(c, a.path),
  summarize: (a) => `İçerikte ara: ${a.query}`,
  async execute(a, ctx) {
    const { abs, files } = resolve(ctx, a.path)
    const show = (rel: string): string => (files === ctx.files ? rel : path.join(files.root, rel))
    let re: RegExp
    try {
      re = new RegExp(a.regex ? a.query : a.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), a.case_sensitive ? '' : 'i')
    } catch (err) {
      throw new ToolError(`Geçersiz düzenli ifade: ${(err as Error).message}`)
    }
    const { entries } = await files.walk(abs, { limit: 50_000, signal: ctx.signal, skip: ctx.isDenied })
    const hits: string[] = []
    let scanned = 0
    for (const e of entries) {
      if (e.isDir || files.isSensitive(e.rel)) continue
      if (a.glob && !path.matchesGlob(e.rel, a.glob)) continue
      if (ctx.signal.aborted) break
      try {
        const s = await stat(e.abs)
        if (s.size > MAX_SEARCH_FILE_BYTES || (await isBinaryFile(e.abs))) continue
        scanned++
        const lines = (await readFile(e.abs, 'utf8')).split(/\r?\n/)
        for (let i = 0; i < lines.length; i++) {
          if (re.test(lines[i]!)) {
            hits.push(`${show(e.rel)}:${i + 1}: ${lines[i]!.trim().slice(0, 300)}`)
            if (hits.length >= a.limit) break
          }
        }
      } catch {
        continue
      }
      if (hits.length >= a.limit) break
    }
    return { output: hits.length ? hits.join('\n') + (hits.length >= a.limit ? `\n… (${a.limit} sonuç sınırı)` : '') : `Eşleşme yok (${scanned} dosya tarandı).` }
  }
})

// ---------------- Yazma araçları ----------------

// CodePartner'ın bağlam kısaltma notları (history.ts, runtime clipForModel, read-dedupe). Model kırpılmış okuma çıktısını
// ya da kısaltılmış eski argümanı "dosya içeriği" sanıp aynen yazarsa dosya bozulur (qwen4 + Konalga: runner.ts'in yerine
// kısaltma notu yazıldı). Bu notları içeren yazma, dosyada zaten yoksa reddedilir.
const CONTEXT_MARKER = new RegExp(
  [
    '⟦CodePartner bağlam kırpması',
    // eski sürüm notları (oturum geçmişinde hâlâ bulunabilir)
    '… \\((?:eski )?araç çıktısı bağlam sınırı nedeniyle (?:kısaltıldı|çıkarıldı)',
    '… \\(\\d+ karakter, bağlam sınırı nedeniyle kısaltıldı\\)',
    'karakterlik argüman bağlam sınırı nedeniyle kısaltıldı',
    '… \\(çıktı \\d+ karakterdi, kısaltıldı\\)',
    '\\(Bu dosya aynı aralıkla \\d+ araç çağrısı önce okundu',
    '\\[Bağlam notu — kullanıcı isteği değildir\\]',
    '\\(Bağlam notu: bu turdaki ilk \\d+ araç adımı',
    // araç çıktısı notları: read_file kesit notu, komut çıktısı kırpma/tekrar notları
    '… \\(\\d+ satırın \\d+-\\d+ arası gösterildi\\)',
    '… \\(\\d+ karakter atlandı\\) …',
    '… \\(bu satır \\d+ kez daha tekrarlandı\\)'
  ].join('|')
)
// read_file çıktısı satır numaralı gelir ("  12\tkod"); model bunu aynen yazarsa dosya bozulur
const LINE_NUMBERED = /^\s*\d+\t/

export function assertNoContextMarker(text: string, before: string | null, rel: string): void {
  const m = text.match(CONTEXT_MARKER)
  if (m && !(before ?? '').includes(m[0])) {
    throw new ToolError(
      `Yazılmadı: içerik CodePartner'ın bir kırpma/araç notunu içeriyor ("${m[0].slice(0, 80)}"). Bu not ${rel} dosyasının gerçek içeriği değil; kısaltılmış bir araç çıktısından geliyor. Dosyanın tamamını yeniden yazma: değişecek kısmı read_file ile (offset/limit) oku ve edit_file ile yalnızca o kısmı değiştir.`
    )
  }
  const lines = text.split(/\r?\n/).filter((l) => l.trim())
  const numbered = lines.filter((l) => LINE_NUMBERED.test(l)).length
  if (lines.length >= 4 && numbered / lines.length > 0.6 && !(before ?? '').split(/\r?\n/).some((l) => LINE_NUMBERED.test(l))) {
    throw new ToolError(`Yazılmadı: içeriğin satırları read_file'ın satır numaralarıyla başlıyor ("${lines[0]!.slice(0, 40)}"). Satır numaralarını ve sekmeyi çıkarıp yalnızca kodu yaz.`)
  }
}

/** Var olan büyük dosyanın çok kısa bir içerikle üzerine yazılması: çoğunlukla model dosyanın yalnızca kırpılmış kısmını gördü */
function assertNotTruncatingRewrite(content: string, before: string | null, rel: string, confirmed: boolean): void {
  if (before === null || confirmed) return
  const oldLines = before.split(/\r?\n/).length
  const newLines = content.split(/\r?\n/).length
  if (oldLines >= 40 && newLines < oldLines * 0.5) {
    throw new ToolError(
      `Yazılmadı: ${rel} şu an ${oldLines} satır, yeni içerik ${newLines} satır (yarısından az). Dosyanın tamamını görmeden üzerine yazmak içeriğini siler. Yalnızca bir kısmı değiştirecekseniz edit_file kullanın. Dosyayı bilerek kısaltıyorsanız aynı çağrıyı confirm_shrink=true ile tekrarlayın.`
    )
  }
}

const createFile = defineTool({
  name: 'create_file',
  description: 'Yeni bir dosya oluşturur (üst klasörler otomatik oluşturulur). Dosya zaten varsa hata verir; o durumda edit_file veya write_file kullanın.',
  category: 'file',
  schema: z.object({ path: relPath, content: z.string().max(5_000_000) }),
  risk: (a, c) => writeRisk(c, a.path),
  summarize: (a) => `Oluştur: ${a.path}`,
  async execute(a, ctx) {
    const { abs, rel } = resolve(ctx, a.path)
    if (existsSync(abs)) throw new ToolError(`Dosya zaten var: ${rel}. Düzenlemek için edit_file kullanın.`)
    assertNoContextMarker(a.content, null, rel)
    await atomicWrite(abs, a.content)
    return changeResult(ctx, `${rel} oluşturuldu (${a.content.split(/\r?\n/).length} satır).`, rel, 'create', null, a.content)
  }
})

const writeFileTool = defineTool({
  name: 'write_file',
  description: 'Dosyanın tüm içeriğini yazar (yoksa oluşturur, varsa üzerine yazar). Küçük değişiklikler için edit_file tercih edin.',
  category: 'file',
  schema: z.object({
    path: relPath,
    content: z.string().max(5_000_000),
    confirm_shrink: z.boolean().optional().describe('Var olan dosyayı bilerek yarısından kısaya indiriyorsanız true')
  }),
  risk: (a, c) => writeRisk(c, a.path),
  summarize: (a) => `Yaz: ${a.path}`,
  async execute(a, ctx) {
    const { abs, rel } = resolve(ctx, a.path)
    const before = existsSync(abs) ? await readText(abs) : null
    assertNoContextMarker(a.content, before, rel)
    assertNotTruncatingRewrite(a.content, before, rel, a.confirm_shrink === true)
    await atomicWrite(abs, a.content)
    return changeResult(ctx, `${rel} ${before === null ? 'oluşturuldu' : 'güncellendi'}.`, rel, before === null ? 'create' : 'modify', before, a.content)
  }
})

// 2.1: büyük dosyalar parça parça yazılır (tek çağrıda yazılan içerik modelin çıktı sınırında kesilmesin)
const appendFile = defineTool({
  name: 'append_file',
  description:
    'Dosyanın sonuna içerik ekler (dosya yoksa oluşturur). Büyük dosyaları parçalar halinde yazmak için: önce create_file ile ilk bölümü, sonra append_file ile kalan bölümleri sırayla ekleyin. Satır sonlarını içerikte kendiniz verin.',
  category: 'file',
  schema: z.object({ path: relPath, content: z.string().min(1).max(5_000_000) }),
  risk: (a, c) => writeRisk(c, a.path),
  summarize: (a) => `Ekle: ${a.path}`,
  async execute(a, ctx) {
    const { abs, rel } = resolve(ctx, a.path)
    const before = existsSync(abs) ? await readText(abs) : null
    assertNoContextMarker(a.content, before, rel)
    const after = (before ?? '') + a.content
    await atomicWrite(abs, after)
    return changeResult(ctx, `${rel} ${before === null ? 'oluşturuldu' : 'sonuna eklendi'} (toplam ${after.split(/\r?\n/).length} satır).`, rel, before === null ? 'create' : 'modify', before, after)
  }
})

const editFile = defineTool({
  name: 'edit_file',
  description:
    'Dosyada old_string metnini new_string ile değiştirir. old_string dosyada birebir (boşluklar dahil) ve tek bir kez geçmelidir; birden çok yeri değiştirmek için replace_all=true verin. Önce read_file ile dosyayı okuyun.',
  category: 'file',
  schema: z.object({
    path: relPath,
    old_string: z.string().min(1),
    new_string: z.string(),
    replace_all: z.boolean().default(false)
  }),
  risk: (a, c) => writeRisk(c, a.path),
  summarize: (a) => `Düzenle: ${a.path}`,
  async execute(a, ctx) {
    const { abs, rel } = resolve(ctx, a.path)
    if (!existsSync(abs)) throw new ToolError(`Dosya bulunamadı: ${rel}`)
    const before = await readText(abs)
    let oldS = a.old_string
    let newS = a.new_string
    // Dosya CRLF kullanıyor ve model LF gönderdiyse satır sonlarını uyarla
    if (!before.includes(oldS) && before.includes('\r\n') && !oldS.includes('\r\n')) {
      oldS = oldS.replace(/\n/g, '\r\n')
      newS = newS.replace(/\r?\n/g, '\r\n')
    }
    if (oldS === newS) throw new ToolError('old_string ve new_string aynı; değişiklik yok.')
    assertNoContextMarker(newS, before, rel)
    const count = before.split(oldS).length - 1
    if (count > 1 && !a.replace_all) throw new ToolError(`old_string ${rel} içinde ${count} kez geçiyor. Daha fazla bağlam ekleyin veya replace_all=true kullanın.`)
    let after: string
    let note = ''
    if (count >= 1) after = a.replace_all ? before.split(oldS).join(newS) : before.replace(oldS, () => newS)
    else {
      // 2.1.1: birebir yoksa satır numarası önekleri / girinti farkı yok sayılarak TEK eşleşme aranır (edit-match.ts)
      const m = matchEdit(before, oldS, newS, !!a.replace_all)
      if (!m.ok) {
        if (m.reason === 'multi') throw new ToolError(`old_string ${rel} içinde (boşluklar yok sayılınca) ${m.count} kez geçiyor. Daha fazla bağlam ekleyin.`)
        throw new ToolError(
          `old_string ${rel} içinde bulunamadı.` +
            (m.hint ? ` Dosyadaki en yakın bölüm (satır numaraları dosyaya ait değildir, old_string'e yazmayın):\n${m.hint}\n` : ' ') +
            'old_string\'i bu metinden birebir kopyalayın; aynı düzenleme tekrar tekrar başarısız olursa dosyanın ilgili bölümünü write_file ile yeniden yazın.'
        )
      }
      after = before.slice(0, m.start) + m.newText + before.slice(m.end)
      note = m.how === 'line-numbers' ? ' (old_string\'deki satır numaraları yok sayıldı)' : ' (girinti/boşluk farkı yok sayıldı)'
    }
    await atomicWrite(abs, after)
    return changeResult(ctx, `${rel} düzenlendi (${a.replace_all ? Math.max(1, count) : 1} değişiklik)${note}.`, rel, 'modify', before, after)
  }
})

function stripPrefix(name: string | undefined): string | null {
  if (!name || name === '/dev/null') return null
  return name.replace(/^[ab]\//, '').replace(/\t.*$/, '')
}

const applyPatchTool = defineTool({
  name: 'apply_patch',
  description:
    'Unified diff biçimindeki bir yamayı uygular (birden çok dosya olabilir; "--- a/yol" / "+++ b/yol" başlıkları, yeni dosya için "--- /dev/null"). Yamanın tamamı uygulanamazsa hiçbir dosya değiştirilmez.',
  category: 'file',
  schema: z.object({ patch: z.string().min(1).max(5_000_000) }),
  risk: (a, c) => {
    const files = parsePatch(a.patch)
    if (files.length === 0) throw new ToolError('Yamada dosya bulunamadı')
    const paths = files.flatMap((f) => [stripPrefix(f.oldFileName), stripPrefix(f.newFileName)]).filter((p): p is string => !!p)
    const deletes = files.some((f) => stripPrefix(f.newFileName) === null)
    return (deletes ? deleteRisk : writeRisk)(c, ...paths)
  },
  summarize: (a) => {
    const files = parsePatch(a.patch).map((f) => stripPrefix(f.newFileName) ?? stripPrefix(f.oldFileName))
    return `Yama uygula: ${files.join(', ')}`
  },
  async execute(a, ctx) {
    const files = parsePatch(a.patch)
    // 1) Tüm sonuçları bellekte hesapla
    const plan: Array<{ rel: string; abs: string; before: string | null; after: string | null }> = []
    for (const f of files) {
      const oldRel = stripPrefix(f.oldFileName)
      const newRel = stripPrefix(f.newFileName)
      const target = newRel ?? oldRel
      if (!target) throw new ToolError('Yama dosya adı içermiyor')
      const { abs, rel } = resolve(ctx, target)
      const before = oldRel === null ? null : existsSync(abs) ? await readText(abs) : null
      if (oldRel !== null && before === null) throw new ToolError(`Yamalanacak dosya bulunamadı: ${rel}`)
      if (oldRel === null && existsSync(abs)) throw new ToolError(`Yeni dosya zaten var: ${rel}`)
      if (newRel === null) {
        plan.push({ rel, abs, before, after: null })
        continue
      }
      const result = applyPatch(before ?? '', f)
      if (result === false) throw new ToolError(`Yama ${rel} dosyasına uygulanamadı (bağlam satırları eşleşmiyor). Dosyayı yeniden okuyun.`)
      assertNoContextMarker(result, before, rel)
      plan.push({ rel, abs, before, after: result })
    }
    // 2) Uygula
    const diffs: string[] = []
    let lastChange = ''
    for (const p of plan) {
      if (p.after === null) await rm(p.abs)
      else await atomicWrite(p.abs, p.after)
      const op = p.before === null ? 'create' : p.after === null ? 'delete' : 'modify'
      lastChange = ctx.recordChange({ path: p.rel, op, before: p.before, after: p.after }).id
      diffs.push(makeDiff(p.rel, p.before, p.after))
    }
    return { output: `Yama uygulandı: ${plan.map((p) => p.rel).join(', ')}`, diff: diffs.join('\n'), fileChangeId: plan.length === 1 ? lastChange : undefined }
  }
})

const deleteFile = defineTool({
  name: 'delete_file',
  description: 'Bir dosyayı veya BOŞ bir klasörü siler. Silinen içerik değişiklik günlüğüne kaydedilir.',
  category: 'file',
  schema: z.object({ path: relPath }),
  risk: (a, c) => {
    if (path.resolve(c.projectRoot, a.path) === path.resolve(c.projectRoot)) throw new ToolError('Proje kökü silinemez')
    return deleteRisk(c, a.path)
  },
  summarize: (a) => `Sil: ${a.path}`,
  async execute(a, ctx) {
    const { abs, rel } = resolve(ctx, a.path)
    if (!existsSync(abs)) throw new ToolError(`Bulunamadı: ${rel}`)
    const s = await stat(abs)
    if (s.isDirectory()) {
      if ((await readdir(abs)).length > 0) throw new ToolError(`Klasör boş değil: ${rel}. Önce içindeki dosyaları silin.`)
      await rmdir(abs)
      return { output: `${rel}/ klasörü silindi.` }
    }
    const binary = (await isBinaryFile(abs)) || s.size > MAX_READ_BYTES
    if (binary) {
      // İkili/büyük dosyalar metin günlüğüne sığmaz: silmeden önce yedek dosyaya kopyalanır.
      const blob = await ctx.backupFile(abs)
      await rm(abs)
      const change = ctx.recordChange({ path: rel, op: 'delete', before: null, after: null, beforeBlob: blob })
      return { output: `${rel} silindi (yedeklendi).`, fileChangeId: change.id }
    }
    const before = await readText(abs)
    await rm(abs)
    return changeResult(ctx, `${rel} silindi.`, rel, 'delete', before, null)
  }
})

async function moveImpl(ctx: ToolContext, from: string, to: string): Promise<ToolResult> {
  const src = resolve(ctx, from)
  const dst = resolve(ctx, to)
  if (!existsSync(src.abs)) throw new ToolError(`Kaynak bulunamadı: ${src.rel}`)
  if (existsSync(dst.abs)) throw new ToolError(`Hedef zaten var: ${dst.rel}`)
  await mkdir(path.dirname(dst.abs), { recursive: true })
  await rename(src.abs, dst.abs)
  const change = ctx.recordChange({ path: src.rel, newPath: dst.rel, op: 'rename', before: null, after: null })
  return { output: `${src.rel} → ${dst.rel}`, fileChangeId: change.id }
}

const renameFile = defineTool({
  name: 'rename_file',
  description: 'Dosya veya klasörü aynı dizin içinde yeniden adlandırır.',
  category: 'file',
  schema: z.object({ path: relPath, new_name: z.string().min(1).max(255).regex(/^[^\\/:*?"<>|]+$/, 'Geçersiz dosya adı') }),
  risk: (a, c) => writeRisk(c, a.path, path.join(path.dirname(a.path), a.new_name)),
  summarize: (a) => `Yeniden adlandır: ${a.path} → ${a.new_name}`,
  execute: (a, ctx) => moveImpl(ctx, a.path, path.join(path.dirname(a.path), a.new_name))
})

const moveFile = defineTool({
  name: 'move_file',
  description: 'Dosya veya klasörü proje içinde başka bir konuma taşır.',
  category: 'file',
  schema: z.object({ from: relPath, to: relPath }),
  risk: (a, c) => writeRisk(c, a.from, a.to),
  summarize: (a) => `Taşı: ${a.from} → ${a.to}`,
  execute: (a, ctx) => moveImpl(ctx, a.from, a.to)
})

const createDirectory = defineTool({
  name: 'create_directory',
  description: 'Klasör oluşturur (üst klasörlerle birlikte).',
  category: 'file',
  schema: z.object({ path: relPath }),
  risk: (a, c) => writeRisk(c, a.path),
  summarize: (a) => `Klasör oluştur: ${a.path}`,
  async execute(a, ctx) {
    const { abs, rel } = resolve(ctx, a.path)
    await mkdir(abs, { recursive: true })
    return { output: `${rel}/ hazır.` }
  }
})

export const FILE_TOOLS: ToolDefinition[] = [
  listFiles,
  readFileTool,
  inspectFile,
  searchFiles,
  searchInFiles,
  createFile,
  writeFileTool,
  appendFile,
  editFile,
  applyPatchTool,
  deleteFile,
  renameFile,
  moveFile,
  createDirectory
] as ToolDefinition[]
