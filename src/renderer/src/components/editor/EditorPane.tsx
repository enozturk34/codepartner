import { useState } from 'react'
import Editor, { DiffEditor } from '@monaco-editor/react'
import { FileCode2, FolderOpen, Save, X } from 'lucide-react'
import { languageFor } from '../../lib/monaco'
import { useT } from '../../lib/i18n'
import { useEditor } from '../../stores/editor'
import { useApp } from '../../stores/app'
import { Button } from '../ui/button'
import { Input } from '../ui/primitives'

const OPTIONS = {
  fontFamily: "'Cascadia Code', 'Cascadia Mono', Consolas, monospace",
  fontSize: 13,
  minimap: { enabled: false },
  scrollBeyondLastLine: false,
  automaticLayout: true,
  renderWhitespace: 'selection' as const,
  tabSize: 2
}

export default function EditorPane() {
  const t = useT()
  const { doc, close, save, setContent, openFile } = useEditor()
  const fontSize = useApp((s) => s.settings?.terminal.fontSize ?? 13)
  const [quick, setQuick] = useState('')
  const dirty = doc?.kind === 'file' && doc.content !== doc.original

  return (
    <div className="flex min-w-0 flex-[1.4] flex-col border-l border-border bg-bg" data-testid="editor-pane">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border px-2">
        <FileCode2 className="ml-1 size-4 shrink-0 text-subtle" />
        <span className="min-w-[120px] flex-1 truncate font-mono text-[12px]" title={doc?.path}>
          {doc ? (doc.kind === 'diff' ? doc.title : doc.path) : t('chat2.EditorPane.title')}
          {dirty && <span className="ml-1 text-warning">●</span>}
        </span>
        <form
          className="flex items-center gap-1"
          onSubmit={(e) => {
            e.preventDefault()
            if (quick.trim()) void openFile(quick.trim()).then(() => setQuick(''))
          }}
        >
          <Input value={quick} onChange={(e) => setQuick(e.target.value)} placeholder={t('chat2.EditorPane.openPlaceholder')} className="h-7 w-40 font-mono text-[12px]" />
          <Button type="submit" variant="ghost" size="icon-sm" title={t('chat2.EditorPane.openTitle')}>
            <FolderOpen />
          </Button>
        </form>
        {doc?.kind === 'file' && (
          <Button size="sm" variant={dirty ? 'primary' : 'ghost'} disabled={!dirty} onClick={() => void save()} title={t('chat2.EditorPane.saveTitle')}>
            <Save /> {t('chat2.EditorPane.save')}
          </Button>
        )}
        <Button variant="ghost" size="icon-sm" onClick={close} title={t('chat2.EditorPane.closeTitle')}>
          <X />
        </Button>
      </div>
      <div
        className="relative min-h-0 flex-1"
        onKeyDown={(e) => {
          if (e.ctrlKey && e.key.toLowerCase() === 's') {
            e.preventDefault()
            void save()
          }
        }}
      >
        {!doc && <div className="flex h-full items-center justify-center text-[12px] text-subtle">{t('chat2.EditorPane.noFile')}</div>}
        {doc?.kind === 'file' && (
          <Editor
            key={doc.path}
            path={doc.path}
            theme="codepartner"
            language={languageFor(doc.path)}
            value={doc.content}
            onChange={(v) => setContent(v ?? '')}
            options={{ ...OPTIONS, fontSize }}
          />
        )}
        {doc?.kind === 'diff' && (
          <DiffEditor
            key={doc.title}
            theme="codepartner"
            language={languageFor(doc.path)}
            original={doc.before}
            modified={doc.after}
            options={{ ...OPTIONS, fontSize, readOnly: true, renderSideBySide: true, originalEditable: false }}
          />
        )}
      </div>
    </div>
  )
}
