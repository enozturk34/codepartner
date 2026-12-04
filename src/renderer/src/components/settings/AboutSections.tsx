import { Code2 } from 'lucide-react'
import { useApp } from '../../stores/app'
import { Badge } from '../ui/primitives'
import { Card, Title } from './parts'

interface PatchNote {
  version: string
  items: string[]
}

/** Yeni sürümde yeni not eklemek için listenin BAŞINA kayıt ekleyin. */
export const PATCH_NOTES: PatchNote[] = [
  {
    version: '1.0.10',
    items: [
      'Sohbette Claude modelleri için efor seçici eklendi (Claude Agent ve OpenRouter üzerindeki Claude modelleri).',
      'Ayarlara "Yama notları" bölümü eklendi; sürümle gelen yenilikler burada listelenir.',
      'Ayarlara "Geliştirici" bölümü eklendi.'
    ]
  }
]

export function PatchNotesSection() {
  const current = useApp((s) => s.info?.version)
  return (
    <>
      <Title desc="Sürümlerle gelen yeni özellikler ve değişiklikler.">Yama notları</Title>
      <div className="space-y-4">
        {PATCH_NOTES.map((n) => (
          <Card key={n.version}>
            <div className="flex items-center gap-2 border-b border-border py-3">
              <span className="text-[14px] font-semibold">Sürüm {n.version}</span>
              {current === n.version && <Badge tone="ok">Kurulu sürüm</Badge>}
            </div>
            <ul className="list-disc space-y-1.5 py-3 pl-5 text-[13px] text-muted">
              {n.items.map((it) => (
                <li key={it}>{it}</li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
    </>
  )
}

export function DeveloperSection() {
  const version = useApp((s) => s.info?.version)
  return (
    <>
      <Title desc="Bu uygulamayı kimin geliştirdiği.">Geliştirici</Title>
      <Card>
        <div className="flex items-center gap-4 py-5">
          <div className="flex size-11 items-center justify-center rounded-lg bg-hover [&_svg]:size-5">
            <Code2 />
          </div>
          <div>
            <div className="text-[14px] font-semibold">
              <a href="https://www.kukumav.net/" target="_blank" rel="noopener noreferrer" className="hover:underline">
                Kukumav.Net
              </a>{' '}
              tarafından geliştirilmiştir
            </div>
            <div className="mt-0.5 text-[12px] text-muted">CodePartner{version ? ` · Sürüm ${version}` : ''}</div>
          </div>
        </div>
      </Card>
    </>
  )
}
