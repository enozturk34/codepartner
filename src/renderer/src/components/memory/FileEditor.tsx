// Talimat / hafıza dosyası görüntüleyici ve düzenleyici. Kullanıcı bölümleri ile yönetilen bloklar işaretlidir.
import { useEffect, useMemo, useState } from 'react'
import { Eye, Pencil, RefreshCw, Save, X } from 'lucide-react'
import type { PMFileContent } from '@shared/project-memory-types'
import { segmentContent } from '@shared/project-memory-view'
import { useT } from '../../lib/i18n'
import { usePM } from '../../stores/project-memory'
import { Button } from '../ui/button'
import { Badge } from '../ui/primitives'
import { FileDiffs, OwnedContent, TextArea } from './parts'

export function FileEditor({ path, readOnly, onClose }: { path: string; readOnly: boolean; onClose(): void }) {
  const t = useT()
  const readFile = usePM((s) => s.readFile)
  const saveFile = usePM((s) => s.saveFile)
  const [file, setFile] = useState<PMFileContent | null>(null)
  const [draft, setDraft] = useState('')
  const [editing, setEditing] = useState(false)
  const [showDiff, setShowDiff] = useState(false)
  const [saving, setSaving] = useState(false)
  const [stale, setStale] = useState(false)

  const load = async (): Promise<void> => {
    const f = await readFile(path)
    setFile(f)
    setDraft(f?.content ?? '')
    setStale(false)
  }

  useEffect(() => {
    setEditing(false)
    setShowDiff(false)
    void load()
  }, [path]) // eslint-disable-line react-hooks/exhaustive-deps

  const dirty = !!file && draft !== file.content
  const segments = useMemo(() => (editing ? segmentContent(draft) : []), [editing, draft])
  const userLines = segments.filter((s) => s.owner === 'user').reduce((n, s) => n + (s.endLine - s.startLine + 1), 0)

  const save = async (): Promise<void> => {
    if (!file) return
    setSaving(true)
    try {
      const r = await saveFile(file.path, draft, file.hash)
      if (r === 'done') {
        await load()
        setEditing(false)
        setShowDiff(false)
      } else if (r === 'stale') setStale(true)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex min-h-0 flex-col rounded-lg border border-border bg-panel" data-testid="pm-file-editor">
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        <span className="min-w-0 flex-1 truncate font-mono text-[12.5px]">{path}</span>
        {file && !file.exists && <Badge tone="accent">{t('misc.FileEditor.newFile')}</Badge>}
        {file?.role === 'memory' ? <Badge>{t('misc.FileEditor.memoryDoc')}</Badge> : <Badge>{t('misc.FileEditor.instructionFile')}</Badge>}
        {!editing ? (
          <Button size="sm" disabled={readOnly || !file} title={readOnly ? t('misc.FileEditor.readOnlyMode') : undefined} onClick={() => setEditing(true)} data-testid="pm-edit-file">
            <Pencil /> {t('misc.FileEditor.edit')}
          </Button>
        ) : (
          <>
            <Button size="sm" variant="ghost" disabled={!dirty} onClick={() => setShowDiff(!showDiff)}>
              <Eye /> {showDiff ? t('misc.FileEditor.editor') : t('misc.FileEditor.showDiff')}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setDraft(file?.content ?? '')
                setEditing(false)
                setShowDiff(false)
              }}
            >
              {t('misc.FileEditor.cancel')}
            </Button>
            <Button size="sm" variant="primary" disabled={!dirty || saving} onClick={() => void save()} data-testid="pm-save-file">
              <Save /> {t('misc.FileEditor.save')}
            </Button>
          </>
        )}
        <Button size="icon-sm" variant="ghost" onClick={onClose} aria-label={t('misc.FileEditor.close')}>
          <X />
        </Button>
      </div>
      {stale && (
        <div className="flex items-center gap-2 border-b border-warning/30 bg-warning/10 px-3 py-2 text-[12px] text-warning">
          {t('misc.FileEditor.stale')}
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => void load()}>
            <RefreshCw /> {t('misc.FileEditor.reload')}
          </Button>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {!file ? (
          <p className="text-[12px] text-subtle">{t('misc.FileEditor.loading')}</p>
        ) : !editing ? (
          <OwnedContent content={file.content} />
        ) : showDiff ? (
          <FileDiffs files={[{ path: file.path, before: file.exists ? file.content : null, after: draft }]} />
        ) : (
          <>
            <p className="mb-2 text-[11.5px] text-muted">
              {segments.some((s) => s.owner === 'codepartner')
                ? t('misc.FileEditor.sections', { lines: userLines, blocks: segments.filter((s) => s.owner === 'codepartner').length })
                : t('misc.FileEditor.allYours')}
            </p>
            <TextArea value={draft} onChange={(e) => setDraft(e.target.value)} rows={24} spellCheck={false} className="font-mono text-[12px] leading-[1.55]" data-testid="pm-file-textarea" />
          </>
        )}
      </div>
    </div>
  )
}
