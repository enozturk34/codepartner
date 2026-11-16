// Aşama 10.8: Keşfedilen ama ENTEGRE EDİLMEYEN yaratıcı skill'ler. Kayıtta ve arayüzde "entegre değil" olarak,
// nedeniyle birlikte durur; hiçbir görev bunlara yönlendirilmez. Neden kodda sabittir ve keşifte doğrulanır.
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import type { CreativeCapability, CreativeCategory, CreativeCost, CreativeExecMode, CreativeTask } from '@shared/creative-types'
import { dep, homeDir, readLicense } from './env'

interface DiscoveredDef {
  id: string
  name: string
  description: string
  category: CreativeCategory
  categories: CreativeCategory[]
  tasks: CreativeTask[]
  models: string[]
  execMode: CreativeExecMode
  cost: CreativeCost
  internet: boolean
  dir: () => string
  /** Keşif sonrası entegre edilememe nedeni (dosyalar incelenerek) */
  reason: (dir: string) => string
  licenseNote: string
}

const DEFS: DiscoveredDef[] = [
  {
    id: 'kukumavnet-video',
    name: 'Kukumav.Net Video Stüdyosu',
    description: 'Kukumav.Net markalı, Türkçe seslendirmeli 20–40 sn hizmet/referans/blog videoları (Lemo-Opuscar motoru üzerine).',
    category: 'brand_design',
    categories: ['brand_design', 'marketing_creatives'],
    tasks: ['brand_design', 'ad_creative', 'motion_design'],
    models: ['google/gemini-3.8-flash-lite-tts (OpenRouter, ücretli bulut TTS)', 'faster-whisper (yerel)', 'Lemo-Opuscar oluşturucusu'],
    execMode: 'hybrid',
    cost: 'paid',
    internet: true,
    dir: () => path.join(homeDir(), '.claude', 'skills', 'kukumavnet-video'),
    reason: (dir) => {
      let tts = ''
      try {
        tts = readFileSync(path.join(dir, 'engine', 'tts.py'), 'utf8')
      } catch {
        /* yok */
      }
      const paid = /openrouter\.ai\/api\/v1\/audio\/speech/.test(tts)
      const ext = /kuvik.*\.env|KUVIK_ENV/.test(tts)
      return [
        paid ? 'Seslendirme ücretli bulut TTS (OpenRouter /audio/speech) ile yapılıyor; Free Mode\'da çalışamaz ve fiyatı CodePartner tarafından doğrulanamıyor.' : 'TTS betiği incelenemedi.',
        ext ? 'API anahtarını CodePartner\'ın şifreli deposu yerine ortam değişkeninden ya da başka bir projenin .env dosyasından (WSL yolu) okuyor; güvenlik kuralına aykırı.' : '',
        'Tek bir markaya (Kukumav.Net) özel iş akışı ve kural seti; genel yaratıcı yetenek olarak sunulmadı. Claude Code skill\'i olarak kullanılmaya devam eder; CodePartner\'da use_skill ile okunabilir.'
      ]
        .filter(Boolean)
        .join(' ')
    },
    licenseNote: 'Kaynak: kukumav-internal (özel); LICENSE dosyası yok — ticari kullanım yalnızca sahibinin iç kullanımı için.'
  },
  {
    id: 'apple-design',
    name: 'Apple Design (rehber)',
    description: 'Apple tarzı arayüz ve hareket tasarımı ilkeleri (web için): yay animasyonları, malzemeler, tipografi.',
    category: 'design_styling',
    categories: ['design_styling'],
    tasks: ['design_styling'],
    models: [],
    execMode: 'local',
    cost: 'free',
    internet: false,
    dir: () => path.join(homeDir(), '.claude', 'skills', 'apple-design'),
    reason: () => 'Yalnızca yazılı tasarım rehberi; çalıştırılabilir üretim aracı ya da modeli yok. Sohbette Skills (use_skill) üzerinden kullanılabilir.',
    licenseNote: 'LICENSE dosyası yok; içerik WWDC konuşmalarından derlenmiş rehber metni. Kod üretiminde ilham olarak kullanılabilir; metnin kendisi yeniden dağıtılmamalı.'
  },
  {
    id: 'li-carousel',
    name: 'LinkedIn Carousel (li-carousel)',
    description: 'LinkedIn doküman gönderisi: slayt metinleri, kapak ve yüklenecek PDF.',
    category: 'marketing_creatives',
    categories: ['marketing_creatives'],
    tasks: ['ad_creative', 'social_visual'],
    models: [],
    execMode: 'local',
    cost: 'free',
    internet: false,
    dir: () => path.join(homeDir(), '.claude', 'skills', 'li-carousel'),
    reason: () => 'Metin yazım rehberi; PDF\'i ajanın kendi yazdığı HTML\'den tarayıcıyla basmayı önerir, kendi oluşturucusu yok. Sohbette use_skill ile kullanılabilir.',
    licenseNote: 'LICENSE dosyası yok; lisans doğrulanamadı.'
  }
]

export function discoveredCapabilities(): CreativeCapability[] {
  const out: CreativeCapability[] = []
  for (const d of DEFS) {
    const dir = d.dir()
    if (!existsSync(path.join(dir, 'SKILL.md'))) continue
    const lic = readLicense(dir)
    out.push({
      id: d.id,
      name: d.name,
      description: d.description,
      category: d.category,
      categories: d.categories,
      tasks: d.tasks,
      quality: {},
      integration: 'discovered',
      models: d.models,
      dependencies: [dep('skill', 'SKILL.md', true, path.join(dir, 'SKILL.md'))],
      execMode: d.execMode,
      cost: d.cost,
      internet: d.internet,
      license: lic.source ? lic : { id: 'belirtilmemiş', commercial: 'unknown', note: d.licenseNote, source: null },
      resources: { gpu: false, vramMB: 0, basis: '—', typicalSec: 0 },
      location: dir,
      enabled: false,
      availability: 'not_integrated',
      reason: d.reason(dir),
      health: null,
      stats: { activeJobs: 0, runs: 0, failures: 0, lastRunAt: null, lastDurationMs: null, lastError: null, lastErrorAt: null },
      styles: null
    })
  }
  return out
}

/** Bu sürümde hiçbir yeteneğin karşılamadığı görevler ve nedenleri (yönlendirici "desteklenmiyor" der) */
export const TASK_GAPS: Partial<Record<CreativeTask, string>> = {
  image_editing: 'Kurulu görsel düzenleme iş akışı yok: ComfyUI kurulumunda yalnızca metinden görsel (Z-Image Turbo, denoise 1) iş akışı var; img2img/inpaint iş akışı ve modeli kurulu değil.',
  style_transfer: 'Görselden görsele stil dönüştürme modeli/iş akışı kurulu değil. (mg-styles/Lemo-Opuscar stilleri yeni tasarım üretir; var olan bir görselin stilini dönüştürmez.)'
}
