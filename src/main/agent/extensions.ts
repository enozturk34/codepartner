// Skills ve özel komutlar (Claude Code ile uyumlu dosya düzeni).
// Konumlar (öncelik sırası; aynı ad için ilk bulunan geçerli):
//   proje:      <proje>/.codepartner/{skills,commands}  →  <proje>/.claude/{skills,commands}
//   kullanıcı:  ~/.codepartner/{skills,commands}        →  ~/.claude/{skills,commands}
// Skill  = <klasör>/<ad>/SKILL.md (önbilgi: name, description). Ajan yalnızca ad + açıklamayı görür; içeriği gerektiğinde
//          use_skill ile yükler (bağlam tasarrufu). Ek dosyalar yalnızca skill klasörünün içinden okunur.
// Komut  = <klasör>/<ad>.md (isteğe bağlı önbilgi: description, argument-hint). /ad argümanlar → $ARGUMENTS, $1..$9.
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { isSensitivePath } from '../security/paths'
import os from 'node:os'
import path from 'node:path'

export type ExtScope = 'project' | 'user'

export interface SkillInfo {
  /** Benzersiz anahtar (ayarlarda kapatma için): "project:ad" | "user:ad" */
  key: string
  name: string
  description: string
  scope: ExtScope
  /** .claude klasöründen (Claude Code uyumluluğu) */
  compat: boolean
  dir: string
  file: string
}

export interface CommandInfo {
  name: string
  description: string
  argumentHint: string | null
  scope: ExtScope
  compat: boolean
  file: string
}

const NAME_RE = /^[\p{L}\p{N}][\p{L}\p{N}._-]{0,63}$/u
const MAX_FILE = 200 * 1024

/** Basit YAML önbilgisi (anahtar: değer; tırnaklar ve tek satır) */
export function parseFrontmatter(text: string): { meta: Record<string, string>; body: string } {
  const t = text.replace(/^﻿/, '')
  const m = t.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/)
  if (!m) return { meta: {}, body: t }
  const meta: Record<string, string> = {}
  const lines = m[1]!.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const kv = lines[i]!.match(/^([A-Za-z][\w-]*)\s*:\s*(.*)$/)
    if (!kv) continue
    const key = kv[1]!.toLowerCase()
    const raw = kv[2]!.trim()
    // Girintili devam satırları (çok satırlı değer)
    const cont: string[] = []
    while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1]!)) cont.push(lines[++i]!.trim())
    // YAML blok değerleri: ">" (satırlar boşlukla birleşir) ve "|" (satır sonları korunur), -/+ işaretleriyle
    const block = raw.match(/^([>|])[-+]?$/)
    if (block) meta[key] = block[1] === '|' ? cont.join('\n') : cont.join(' ')
    else meta[key] = [raw, ...cont].filter(Boolean).join(' ').replace(/^(["'])([\s\S]*)\1$/, '$2')
  }
  return { meta, body: t.slice(m[0].length) }
}

function roots(kind: 'skills' | 'commands', projectRoot: string | null, home: string): Array<{ dir: string; scope: ExtScope; compat: boolean }> {
  const out: Array<{ dir: string; scope: ExtScope; compat: boolean }> = []
  if (projectRoot) {
    out.push({ dir: path.join(projectRoot, '.codepartner', kind), scope: 'project', compat: false })
    out.push({ dir: path.join(projectRoot, '.claude', kind), scope: 'project', compat: true })
  }
  out.push({ dir: path.join(home, '.codepartner', kind), scope: 'user', compat: false })
  out.push({ dir: path.join(home, '.claude', kind), scope: 'user', compat: true })
  return out
}

function readSmall(file: string): string | null {
  try {
    const st = statSync(file)
    if (!st.isFile() || st.size > MAX_FILE) return null
    return readFileSync(file, 'utf8')
  } catch {
    return null
  }
}

export function listSkills(projectRoot: string | null, home: string = os.homedir()): SkillInfo[] {
  const out: SkillInfo[] = []
  const seen = new Set<string>()
  for (const r of roots('skills', projectRoot, home)) {
    if (!existsSync(r.dir)) continue
    let entries: string[]
    try {
      entries = readdirSync(r.dir)
    } catch {
      continue
    }
    for (const e of entries.sort()) {
      const dir = path.join(r.dir, e)
      const file = path.join(dir, 'SKILL.md')
      const text = existsSync(file) ? readSmall(file) : null
      if (!text) continue
      const { meta } = parseFrontmatter(text)
      const name = meta.name || e
      if (!NAME_RE.test(name) || seen.has(name.toLowerCase())) continue
      seen.add(name.toLowerCase())
      out.push({ key: `${r.scope}:${name}`, name, description: (meta.description || '').slice(0, 1024), scope: r.scope, compat: r.compat, dir, file })
    }
  }
  return out
}

export function listCommands(projectRoot: string | null, home: string = os.homedir()): CommandInfo[] {
  const out: CommandInfo[] = []
  const seen = new Set<string>()
  for (const r of roots('commands', projectRoot, home)) {
    if (!existsSync(r.dir)) continue
    let entries: string[]
    try {
      entries = readdirSync(r.dir)
    } catch {
      continue
    }
    for (const e of entries.sort()) {
      if (!e.toLowerCase().endsWith('.md')) continue
      const name = e.slice(0, -3)
      if (!NAME_RE.test(name) || seen.has(name.toLowerCase())) continue
      const file = path.join(r.dir, e)
      const text = readSmall(file)
      if (text === null) continue
      seen.add(name.toLowerCase())
      const { meta, body } = parseFrontmatter(text)
      const first = body.split(/\r?\n/).find((l) => l.trim())?.replace(/^#+\s*/, '') ?? ''
      out.push({ name, description: (meta.description || first).slice(0, 200), argumentHint: meta['argument-hint'] || null, scope: r.scope, compat: r.compat, file })
    }
  }
  return out
}

/** $ARGUMENTS (tümü) ve $1..$9 (boşlukla ayrılmış, tırnaklı parça tek argüman) */
export function expandCommand(body: string, args: string): string {
  const parts = (args.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((p) => p.replace(/^(["'])([\s\S]*)\1$/, '$2'))
  let out = body.replace(/\$ARGUMENTS/g, args.trim()).replace(/\$([1-9])/g, (_m, n: string) => parts[Number(n) - 1] ?? '')
  // Şablon argüman kullanmıyorsa ve argüman verildiyse sona eklenir (kullanıcının yazdığı kaybolmaz)
  if (args.trim() && !/\$ARGUMENTS|\$[1-9]/.test(body)) out = `${out.trimEnd()}\n\n${args.trim()}`
  return out.trim()
}

export function commandText(cmd: CommandInfo, args: string): string {
  const text = readSmall(cmd.file)
  if (text === null) throw new Error(`Komut dosyası okunamadı: ${cmd.file}`)
  return expandCommand(parseFrontmatter(text).body, args)
}

/** Skill içeriği ya da klasöründeki bir dosya (yalnızca klasör içinden; sembolik bağla dışarı çıkılamaz) */
export function readSkillFile(skill: SkillInfo, rel?: string): { content: string; files: string[] } {
  const base = realpathSync.native(skill.dir)
  const target = rel ? path.resolve(base, rel) : skill.file
  const real = existsSync(target) ? realpathSync.native(target) : target
  const inside = path.relative(base, real)
  if (inside.startsWith('..') || path.isAbsolute(inside)) throw new Error('Yalnızca skill klasörü içindeki dosyalar okunabilir')
  // Denetim run-1: read_file ile aynı hassas dosya politikası (.env, anahtarlar, kimlik bilgileri)
  if (rel && isSensitivePath(inside)) throw new Error('Hassas dosya skill üzerinden okunamaz')
  const content = readSmall(real)
  if (content === null) throw new Error(`Dosya okunamadı ya da çok büyük (en fazla ${MAX_FILE / 1024} KB): ${rel ?? 'SKILL.md'}`)
  const files: string[] = []
  const walk = (d: string, depth: number): void => {
    if (depth > 2 || files.length >= 60) return
    for (const e of readdirSync(d)) {
      const p = path.join(d, e)
      try {
        if (statSync(p).isDirectory()) walk(p, depth + 1)
        else if (!isSensitivePath(path.relative(base, p))) files.push(path.relative(base, p).replace(/\\/g, '/'))
      } catch {
        /* atla */
      }
    }
  }
  walk(base, 0)
  return { content: rel ? content : parseFrontmatter(content).body.trim(), files }
}
