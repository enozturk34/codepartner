import { Code2 } from 'lucide-react'
import { useApp } from '../../stores/app'
import { useT, type MessageKey } from '../../lib/i18n'
import { Badge } from '../ui/primitives'
import { Card, Title } from './parts'

interface PatchNote {
  version: string
  items: MessageKey[]
}

/** Yeni sürümde yeni not eklemek için listenin BAŞINA kayıt ekleyin (maddeler çeviri anahtarıdır). */
export const PATCH_NOTES: PatchNote[] = [
  {
    version: '1.0.10',
    items: ['set2.AboutSections.note.1', 'set2.AboutSections.note.2', 'set2.AboutSections.note.3', 'set2.AboutSections.note.4']
  }
]

export function PatchNotesSection() {
  const t = useT()
  const current = useApp((s) => s.info?.version)
  return (
    <>
      <Title desc={t('set2.AboutSections.titleDesc')}>{t('set2.AboutSections.title')}</Title>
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
              {t('set2.AboutSections.developedBy')}
            </div>
            <div className="mt-0.5 text-[12px] text-muted">CodePartner{current ? ` · ${t('set2.AboutSections.versionLabel', { version: current })}` : ''}</div>
          </div>
        </div>
      </Card>
      <div className="mt-4 space-y-4">
        {PATCH_NOTES.map((n) => (
          <Card key={n.version}>
            <div className="flex items-center gap-2 border-b border-border py-3">
              <span className="text-[14px] font-semibold">{t('set2.AboutSections.versionLabel', { version: n.version })}</span>
              {current === n.version && <Badge tone="ok">{t('set2.AboutSections.installedBadge')}</Badge>}
            </div>
            <ul className="list-disc space-y-1.5 py-3 pl-5 text-[13px] text-muted">
              {n.items.map((it) => (
                <li key={it}>{t(it)}</li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
    </>
  )
}
