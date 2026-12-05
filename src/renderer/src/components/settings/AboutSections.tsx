import { useEffect, useMemo, useState } from 'react'
import { ChevronDown, Code2, ExternalLink } from 'lucide-react'
import { useApp } from '../../stores/app'
import { useT } from '../../lib/i18n'
import { call } from '../../lib/api'
import { compareVersions, mergeNotes, parseChangelog, type ReleaseNote } from '@shared/release-notes'
import changelog from '../../../../../CHANGELOG.md?raw'
import { Markdown } from '../chat/MessageItem'
import { Badge } from '../ui/primitives'
import { cn } from '../../lib/utils'
import { Card } from './parts'

const RELEASES_URL = 'https://github.com/enozturk34/codepartner-releases/releases'

function NoteCard({ n, installed }: { n: ReleaseNote; installed: boolean }) {
  const t = useT()
  return (
    <Card>
      <div className="flex items-center gap-2 border-b border-border py-3">
        <span className="text-[14px] font-semibold">{t('set2.AboutSections.versionLabel', { version: n.version })}</span>
        {n.date && <span className="text-[12px] text-subtle">{n.date}</span>}
        {installed && <Badge tone="ok">{t('set2.AboutSections.installedBadge')}</Badge>}
      </div>
      <div className="py-3 text-[13px]">{n.body ? <Markdown text={n.body} /> : <span className="text-muted">—</span>}</div>
    </Card>
  )
}

/**
 * Ayarlar → Güncellemeler içindeki yama notları: kurulu sürümün notu açık, önceki sürümler katlanır.
 * Notlar GitHub sürüm sayfasından gelir; ağ yoksa uygulamaya gömülü CHANGELOG.md gösterilir.
 */
export function PatchNotes() {
  const t = useT()
  const current = useApp((s) => s.info?.version)
  const local = useMemo(() => parseChangelog(changelog), [])
  const [remote, setRemote] = useState<ReleaseNote[] | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [showOlder, setShowOlder] = useState(false)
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
  // Kurulu sürümden yeni notlar "Yenilikler" kısmında zaten gösterilir; burada kurulu ve önceki sürümler listelenir
  const notes = mergeNotes(remote, local).filter((n) => !current || compareVersions(n.version, current) <= 0)
  const [first, ...older] = notes
  return (
    <div className="mt-6" data-testid="patch-notes">
      <div className="mb-2 flex items-center gap-2">
        <h3 className="text-[13px] font-semibold">{t('set2.AboutSections.title')}</h3>
        <a href={RELEASES_URL} target="_blank" rel="noopener noreferrer" className="ml-auto flex items-center gap-1 text-[12px] text-accent hover:underline">
          {t('set2.AboutSections.allReleases')} <ExternalLink className="size-3" />
        </a>
      </div>
      {loaded && remote === null && <p className="mb-2 text-[12px] text-subtle">{t('set2.AboutSections.offline')}</p>}
      {first && <NoteCard n={first} installed={first.version === current} />}
      {older.length > 0 && (
        <>
          <button data-testid="patch-notes-older" onClick={() => setShowOlder(!showOlder)} className="mt-3 flex items-center gap-1 text-[12.5px] text-muted hover:text-fg">
            <ChevronDown className={cn('size-3.5 transition-transform', showOlder && 'rotate-180')} />
            {t('set2.AboutSections.older', { n: Math.min(older.length, 10) })}
          </button>
          {showOlder && (
            <div className="mt-3 space-y-4">
              {older.slice(0, 10).map((n) => (
                <NoteCard key={n.version} n={n} installed={false} />
              ))}
            </div>
          )}
        </>
      )}
      <div className="mt-6 flex items-center gap-3 text-[12px] text-subtle">
        <Code2 className="size-4" />
        <span>
          <a href="https://www.kukumav.net/" target="_blank" rel="noopener noreferrer" className="hover:underline">
            Kukumav.Net
          </a>{' '}
          {t('set2.AboutSections.developedBy')}
        </span>
      </div>
    </div>
  )
}
