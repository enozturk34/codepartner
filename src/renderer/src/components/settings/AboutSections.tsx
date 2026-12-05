import { useEffect, useMemo, useState } from 'react'
import { Code2, ExternalLink } from 'lucide-react'
import { useApp } from '../../stores/app'
import { useT } from '../../lib/i18n'
import { call } from '../../lib/api'
import { mergeNotes, parseChangelog, type ReleaseNote } from '@shared/release-notes'
import changelog from '../../../../../CHANGELOG.md?raw'
import { Markdown } from '../chat/MessageItem'
import { Badge } from '../ui/primitives'
import { Card, Title } from './parts'

const RELEASES_URL = 'https://github.com/enozturk34/codepartner-releases/releases'

/** Notlar GitHub sürüm sayfasından gelir; ağ yoksa uygulamaya gömülü CHANGELOG.md gösterilir. */
export function PatchNotesSection() {
  const t = useT()
  const current = useApp((s) => s.info?.version)
  const local = useMemo(() => parseChangelog(changelog), [])
  const [remote, setRemote] = useState<ReleaseNote[] | null>(null)
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    let alive = true
    void call('update:releaseNotes')
      .then((r) => alive && setRemote(r))
      .catch(() => {})
      .finally(() => alive && setLoaded(true))
    return () => {
      alive = false
    }
  }, [])
  const notes = mergeNotes(remote, local).slice(0, 12)
  return (
    <>
      <Title desc={t('set2.AboutSections.titleDesc')}>{t('set2.AboutSections.title')}</Title>
      <Card>
        <div className="flex items-center gap-4 py-5">
          <div className="flex size-11 items-center justify-center rounded-lg bg-hover [&_svg]:size-5">
            <Code2 />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[14px] font-semibold">
              <a href="https://www.kukumav.net/" target="_blank" rel="noopener noreferrer" className="hover:underline">
                Kukumav.Net
              </a>{' '}
              {t('set2.AboutSections.developedBy')}
            </div>
            <div className="mt-0.5 text-[12px] text-muted">CodePartner{current ? ` · ${t('set2.AboutSections.versionLabel', { version: current })}` : ''}</div>
          </div>
          <a href={RELEASES_URL} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-[12px] text-accent hover:underline">
            {t('set2.AboutSections.allReleases')} <ExternalLink className="size-3" />
          </a>
        </div>
      </Card>
      {loaded && remote === null && <p className="mt-3 text-[12px] text-subtle">{t('set2.AboutSections.offline')}</p>}
      <div className="mt-4 space-y-4" data-testid="patch-notes">
        {notes.map((n) => (
          <Card key={n.version}>
            <div className="flex items-center gap-2 border-b border-border py-3">
              <span className="text-[14px] font-semibold">{t('set2.AboutSections.versionLabel', { version: n.version })}</span>
              {n.date && <span className="text-[12px] text-subtle">{n.date}</span>}
              {current === n.version && <Badge tone="ok">{t('set2.AboutSections.installedBadge')}</Badge>}
            </div>
            <div className="py-3 text-[13px]">{n.body ? <Markdown text={n.body} /> : <span className="text-muted">—</span>}</div>
          </Card>
        ))}
      </div>
    </>
  )
}
