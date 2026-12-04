import { existsSync } from 'node:fs'
import path from 'node:path'
import type { ShellId, ShellInfo } from '@shared/types'

export interface ShellSpec {
  id: ShellId
  label: string
  file: string | null
  args: string[]
}

function findOnPath(exe: string): string | null {
  const dirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)
  for (const d of dirs) {
    const full = path.join(d, exe)
    if (existsSync(full)) return full
  }
  return null
}

function sys32(exe: string): string | null {
  const root = process.env.SystemRoot ?? 'C:\\Windows'
  const p = path.join(root, 'System32', exe)
  return existsSync(p) ? p : null
}

let cache: ShellSpec[] | null = null

export function detectShells(): ShellSpec[] {
  if (cache) return cache
  if (process.platform !== 'win32') {
    const sh = process.env.SHELL ?? '/bin/bash'
    cache = [{ id: 'powershell', label: path.basename(sh), file: sh, args: [] }]
    return cache
  }
  const winPs = sys32(path.join('WindowsPowerShell', 'v1.0', 'powershell.exe')) ?? findOnPath('powershell.exe')
  cache = [
    { id: 'powershell', label: 'Windows PowerShell', file: winPs, args: ['-NoLogo'] },
    { id: 'pwsh', label: 'PowerShell 7', file: findOnPath('pwsh.exe'), args: ['-NoLogo'] },
    { id: 'cmd', label: 'Komut İstemi (CMD)', file: process.env.ComSpec ?? sys32('cmd.exe'), args: [] },
    { id: 'wsl', label: 'WSL (Linux)', file: sys32('wsl.exe'), args: [] }
  ]
  return cache
}

export function listShells(): ShellInfo[] {
  return detectShells().map((s) => ({ id: s.id, label: s.label, available: !!s.file }))
}

export function getShell(id: ShellId): ShellSpec & { file: string } {
  const s = detectShells().find((x) => x.id === id)
  if (!s || !s.file) throw new Error(`Kabuk bulunamadı: ${id}`)
  return s as ShellSpec & { file: string }
}
