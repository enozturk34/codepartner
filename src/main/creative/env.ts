// Aşama 10.8: Yaratıcı skill keşfi için ortam yardımcıları (dosya sistemi; ağ ya da kurulum YAPMAZ).
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { CreativeDependency, CreativeLicense } from '@shared/creative-types'

/** Kullanıcı ana dizini (testler CP_CREATIVE_HOME ile sahte bir ev dizini verebilir) */
export function homeDir(): string {
  return process.env.CP_CREATIVE_HOME || os.homedir()
}

export function firstExisting(cands: Array<string | null | undefined>): string | null {
  for (const c of cands) if (c && existsSync(c)) return c
  return null
}

export function dep(id: string, label: string, ok: boolean, detail: string, required = true, fix?: string): CreativeDependency {
  return { id, label, ok, detail, required, ...(!ok && fix ? { fix } : {}) }
}

export function fileDep(id: string, label: string, abs: string, required = true, fix?: string): CreativeDependency {
  const ok = existsSync(abs)
  return dep(id, label, ok, ok ? abs : `bulunamadı: ${abs}`, required, fix)
}

/** LICENSE dosyasından lisans türü; tanınmazsa 'unknown' (tahmin yürütülmez) */
export function readLicense(dir: string | null, fallbackNote = ''): CreativeLicense {
  if (!dir) return { id: 'bilinmiyor', commercial: 'unknown', note: 'Kütüphane bulunamadı; lisans doğrulanamadı', source: null }
  const file = firstExisting(['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'license'].map((n) => path.join(dir, n)))
  if (!file) return { id: 'bilinmiyor', commercial: 'unknown', note: `LICENSE dosyası yok${fallbackNote ? `; ${fallbackNote}` : ''}`, source: null }
  let head = ''
  try {
    head = readFileSync(file, 'utf8').slice(0, 1500)
  } catch {
    /* okunamadı */
  }
  const holder = /Copyright \(c\) (.+)/i.exec(head)?.[1]?.trim() ?? null
  if (/^\s*MIT License/i.test(head) || /Permission is hereby granted, free of charge/i.test(head)) {
    return { id: 'MIT', commercial: 'allowed', note: `MIT${holder ? ` (${holder})` : ''}: ticari kullanım serbest; telif ve izin metni korunmalı.${fallbackNote ? ` ${fallbackNote}` : ''}`, source: file }
  }
  if (/Apache License/i.test(head) && /Version 2\.0/i.test(head)) {
    return { id: 'Apache-2.0', commercial: 'allowed', note: `Apache-2.0: ticari kullanım serbest; NOTICE ve değişiklik bildirimi gerekir.${fallbackNote ? ` ${fallbackNote}` : ''}`, source: file }
  }
  return { id: 'tanınmadı', commercial: 'unknown', note: `LICENSE metni tanınmadı; elle incelenmeli.${fallbackNote ? ` ${fallbackNote}` : ''}`, source: file }
}

let nodeCache: { exe: string; version: string } | null | undefined
/** Sistem Node.js (kütüphaneler Node 20+ ister). Bulunamazsa null. */
export function findNode(refresh = false): { exe: string; version: string } | null {
  if (nodeCache !== undefined && !refresh) return nodeCache
  const cands = [
    process.env.CP_NODE_EXE,
    process.platform === 'win32' ? path.join(process.env.ProgramFiles || 'C:\\Program Files', 'nodejs', 'node.exe') : '/usr/local/bin/node',
    process.platform === 'win32' ? null : '/usr/bin/node'
  ]
  try {
    const out = execFileSync(process.platform === 'win32' ? 'where' : 'which', ['node'], { encoding: 'utf8', windowsHide: true, timeout: 5000 })
    cands.push(...out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean))
  } catch {
    /* PATH'te yok */
  }
  for (const c of cands) {
    if (!c || !existsSync(c)) continue
    try {
      const v = execFileSync(c, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 8000 }).trim()
      if (/^v\d+/.test(v)) return (nodeCache = { exe: c, version: v })
    } catch {
      /* çalışmadı */
    }
  }
  return (nodeCache = null)
}

export function nodeMajor(v: string): number {
  return Number(/^v(\d+)/.exec(v)?.[1] ?? 0)
}

/** Yüklü Google Chrome (mg-styles oluşturucusu puppeteer-core ile sistem Chrome'unu ister) */
export function findChrome(): string | null {
  const pf = process.env.ProgramFiles || 'C:\\Program Files'
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'
  const local = process.env.LOCALAPPDATA || path.join(homeDir(), 'AppData', 'Local')
  return firstExisting([
    process.env.MG_CHROME,
    path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : null,
    process.platform === 'linux' ? '/usr/bin/google-chrome' : null
  ])
}

/** Playwright'in indirdiği headless Chrome (lemo-opuscar oluşturucusu); PLAYWRIGHT_CHROME ile değiştirilebilir */
export function findPlaywrightShell(): string | null {
  if (process.env.PLAYWRIGHT_CHROME && existsSync(process.env.PLAYWRIGHT_CHROME)) return process.env.PLAYWRIGHT_CHROME
  const base = process.env.PLAYWRIGHT_BROWSERS_PATH || path.join(process.env.LOCALAPPDATA || path.join(homeDir(), 'AppData', 'Local'), 'ms-playwright')
  try {
    const dirs = readdirSync(base).filter((n) => /^chromium_headless_shell-\d+$/.test(n)).sort().reverse()
    for (const d of dirs) {
      const p = firstExisting([
        path.join(base, d, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe'),
        path.join(base, d, 'chrome-win', 'headless_shell.exe'),
        path.join(base, d, 'chrome-linux', 'headless_shell')
      ])
      if (p) return p
    }
  } catch {
    /* klasör yok */
  }
  return null
}

/** Klasör boyutu (bayt), node_modules/.git/out hariç; sınırı aşınca durur */
export function dirSize(dir: string, limit: number): number {
  let total = 0
  const walk = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (total > limit) return
      if (e.isDirectory()) {
        if (['node_modules', '.git', 'out'].includes(e.name)) continue
        walk(path.join(d, e.name))
      } else if (e.isFile()) total += statSync(path.join(d, e.name)).size
    }
  }
  walk(dir)
  return total
}
