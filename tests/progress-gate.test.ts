// İlerleme kapısı: aynı dosyaları tekrar tekrar okuyup yazmadan dönen ajan (qwen4 uzun turda 150 dk / 166 okuma / 0 yazma)
import { describe, it, expect } from 'vitest'
import { ProgressGate, PROGRESS_NUDGE_AT, PROGRESS_STOP_AT } from '../src/main/agent/progress-gate'

const read = (path: string, offset?: number) => JSON.stringify(offset ? { path, offset, limit: 200 } : { path })
const cmd = (command: string) => JSON.stringify({ command })

describe('ProgressGate', () => {
  it('ilk kez okunan dosyalar ve parça parça okuma tekrar sayılmaz (salt inceleme görevi etkilenmez)', () => {
    const g = new ProgressGate()
    for (let i = 0; i < 200; i++) g.onTool('read_file', read(`src/f${i}.ts`), false)
    for (let o = 1; o < 2000; o += 200) g.onTool('read_file', read('src/big.ts', o), false)
    expect(g.check()).toBeNull()
  })

  it('aynı dosyayı tekrar okumak: eşiklerde not, sonunda durma', () => {
    const g = new ProgressGate()
    const verdicts: string[] = []
    for (let i = 0; i <= PROGRESS_STOP_AT + 1; i++) {
      g.onTool('read_file', read('src/runner.ts'), false)
      const v = g.check()
      if (v) verdicts.push(v.kind === 'nudge' ? `nudge${v.level}@${v.repeats}` : `stop@${v.repeats}`)
      if (v?.kind === 'stop') break
    }
    expect(verdicts).toEqual([...PROGRESS_NUDGE_AT.map((n, i) => `nudge${i + 1}@${n}`), `stop@${PROGRESS_STOP_AT}`])
  })

  it('aynı okuma komutu da tekrar sayılır; hedef listesi en çok tekrarlananı gösterir', () => {
    const g = new ProgressGate()
    for (let i = 0; i < 7; i++) g.onTool('run_command', cmd('cat src/runner.ts'), false)
    const v = g.check()
    expect(v?.kind).toBe('nudge')
    expect(v?.targets[0]).toMatch(/cat src\/runner\.ts \(7 kez\)/)
  })

  it('başarılı yazma sayaçları sıfırlar; başarısız yazma sıfırlamaz', () => {
    const g = new ProgressGate()
    for (let i = 0; i < 6; i++) g.onTool('read_file', read('a.ts'), false)
    g.onTool('write_file', JSON.stringify({ path: 'b.ts', content: 'x' }), true)
    g.onTool('read_file', read('a.ts'), false)
    expect(g.check()?.kind).toBe('nudge')
    g.onTool('edit_file', JSON.stringify({ path: 'a.ts' }), false)
    for (let i = 0; i < 5; i++) g.onTool('read_file', read('a.ts'), false)
    expect(g.check()).toBeNull()
  })

  it('komutla dosyaya yazma ilerlemedir; 2>/dev/null ve 2>&1 yazma sayılmaz', () => {
    const g = new ProgressGate()
    for (let i = 0; i < 6; i++) g.onTool('run_command', cmd('cat a.ts 2>/dev/null'), false)
    g.onTool('run_command', cmd('ls src 2>&1'), false)
    g.onTool('run_command', cmd('ls src 2>&1'), false)
    expect(g.check()?.kind).toBe('nudge')
    g.onTool('run_command', cmd("echo 'x' > src/a.ts"), false)
    for (let i = 0; i < 5; i++) g.onTool('run_command', cmd('cat a.ts'), false)
    expect(g.check()).toBeNull()
  })
})

describe('ProgressGate — denetim bulguları', () => {
  it('tırnak içindeki > ve yol içindeki rm/cp yazma sayılmaz (döngü yakalanır)', () => {
    const g = new ProgressGate()
    for (let i = 0; i < 4; i++) g.onTool('read_file', read('a.ts'), false)
    g.onTool('run_command', cmd('rg "Promise<void>" src'), false)
    g.onTool('run_command', cmd('cat src/rm.ts lib/cp/x.ts'), false)
    for (let i = 0; i < 4; i++) g.onTool('read_file', read('a.ts'), false)
    expect(g.check()?.kind).toBe('nudge')
  })

  it('aynı dosyaya aynı içeriği yeniden yazmak ilerleme sayılmaz', () => {
    const g = new ProgressGate()
    const w = JSON.stringify({ path: 'a.ts', content: 'x' })
    g.onTool('write_file', w, false)
    for (let i = 0; i < 3; i++) {
      g.onTool('read_file', read('a.ts'), false)
      g.onTool('read_file', read('b.ts'), false)
      g.onTool('write_file', w, false)
    }
    expect(g.check()?.kind).toBe('nudge')
  })

  it('başarısız yazmadan sonra aynı dosyanın yeniden okunması tekrar sayılmaz', () => {
    const g = new ProgressGate()
    for (let i = 0; i < 3; i++) g.onTool('read_file', read('a.ts'), false)
    g.onTool('edit_file', JSON.stringify({ path: 'a.ts', old_string: 'x', new_string: 'y' }), true)
    for (let i = 0; i < 10; i++) g.onTool('read_file', read('a.ts'), false)
    expect(g.check()).toBeNull()
  })
})
