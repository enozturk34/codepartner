// 1.0.8: `npm run release:publish` — derlenmiş sürümü herkese açık yayın deposuna (electron-builder.yml → publish) yükler.
// Uygulama içi güncelleyici latest.yml'yi okur, .blockmap ile fark indirmesi yapar. Önce `npm run dist` çalıştırılmalı.
// Yayımlamadan önce: dosyalar var mı, latest.yml sürümü ve SHA-512 kurulum dosyasıyla eşleşiyor mu denetlenir.
// Kimlik: GitHub CLI'ın kendi oturumu (gh auth login); betik belirteç okumaz/yazmaz.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const fail = (m) => {
  console.error(`✗ ${m}`)
  process.exit(1)
}
const { version } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
const cfg = readFileSync(path.join(root, 'electron-builder.yml'), 'utf8')
const owner = cfg.match(/^\s*owner:\s*(\S+)/m)?.[1]
const repo = cfg.match(/^\s*repo:\s*(\S+)/m)?.[1]
if (!owner || !repo) fail('electron-builder.yml içinde publish owner/repo yok')
const target = `${owner}/${repo}`

const rel = path.join(root, 'release')
const exe = path.join(rel, `CodePartner-Setup-${version}.exe`)
const blockmap = `${exe}.blockmap`
const latest = path.join(rel, 'latest.yml')
for (const f of [exe, blockmap, latest]) if (!existsSync(f)) fail(`${path.relative(root, f)} yok — önce "npm run dist" çalıştırın`)

const yml = readFileSync(latest, 'utf8')
const ymlVersion = yml.match(/^version:\s*(\S+)/m)?.[1]
const ymlSha = yml.match(/^sha512:\s*(\S+)/m)?.[1]
const ymlPath = yml.match(/^path:\s*(\S+)/m)?.[1]
if (ymlVersion !== version) fail(`latest.yml sürümü ${ymlVersion}, package.json ${version}`)
if (ymlPath !== path.basename(exe)) fail(`latest.yml dosya adı ${ymlPath}, beklenen ${path.basename(exe)}`)
const sha = createHash('sha512').update(readFileSync(exe)).digest('base64')
if (sha !== ymlSha) fail('latest.yml SHA-512 kurulum dosyasıyla eşleşmiyor (eski derleme?) — "npm run dist" ile yeniden derleyin')
console.log(`✓ ${path.basename(exe)} · latest.yml ${version} · SHA-512 eşleşiyor`)

const gh = (args, opts = {}) => spawnSync('gh', args, { encoding: 'utf8', windowsHide: true, ...opts })
if (gh(['repo', 'view', target, '--json', 'visibility', '-q', '.visibility']).stdout.trim() !== 'PUBLIC') fail(`${target} bulunamadı ya da herkese açık değil (uygulamalar gizli depodan güncelleme indiremez)`)
if (gh(['release', 'view', `v${version}`, '--repo', target]).status === 0) fail(`${target} deposunda v${version} zaten var`)

// Sürüm notu: CHANGELOG'daki bölüm (uygulamadaki "yenilikler" alanında gösterilir)
const cl = readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8')
const start = cl.indexOf(`## ${version}`)
const section = start >= 0 ? cl.slice(start + `## ${version}`.length, cl.indexOf('\n## ', start + 4) > 0 ? cl.indexOf('\n## ', start + 4) : undefined).trim() : `CodePartner ${version}`
const dir = mkdtempSync(path.join(os.tmpdir(), 'cp-release-'))
const notes = path.join(dir, 'notes.md')
writeFileSync(notes, `${section}\n\n### Kurulum\n- Kurulu CodePartner'da: **Ayarlar → Güncellemeler → Güncellemeleri denetle**.\n- İlk kurulum: \`${path.basename(exe)}\` dosyasını indirip çalıştırın (imzasız: SmartScreen'de **Ek bilgi → Yine de çalıştır**).\n`, 'utf8')
const r = gh(['release', 'create', `v${version}`, exe, blockmap, latest, '--repo', target, '--title', `CodePartner ${version}`, '--notes-file', notes], { stdio: 'inherit' })
rmSync(dir, { recursive: true, force: true })
if (r.status !== 0) fail('gh release create başarısız')
console.log(`✓ Yayımlandı: https://github.com/${target}/releases/tag/v${version}`)
