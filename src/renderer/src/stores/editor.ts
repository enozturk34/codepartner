import { create } from 'zustand'
import { call, errorMessage } from '../lib/api'
import { toast } from './toast'
import { useApp } from './app'

export type EditorDoc =
  | { kind: 'file'; path: string; original: string; content: string }
  | { kind: 'diff'; path: string; title: string; before: string; after: string }

interface EditorState {
  open: boolean
  doc: EditorDoc | null
  rightPanel: boolean
  rightTab: 'plan' | 'changes' | 'tools' | 'checkpoints' | 'usage'
  openFile(path: string): Promise<void>
  openChange(changeId: string): Promise<void>
  setContent(content: string): void
  save(): Promise<void>
  close(): void
  toggleRight(open?: boolean): void
  setRightTab(t: EditorState['rightTab']): void
}

export const useEditor = create<EditorState>((set, get) => ({
  open: false,
  doc: null,
  rightPanel: false,
  rightTab: 'plan',

  async openFile(path) {
    const projectId = useApp.getState().activeProjectId
    if (!projectId) return
    try {
      const r = await call('files:read', { projectId, path })
      set({ open: true, doc: { kind: 'file', path: r.path, original: r.content, content: r.content } })
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },

  async openChange(changeId) {
    try {
      const c = await call('files:change', { id: changeId })
      if (c.op === 'rename') {
        toast.info(`${c.path} → ${c.newPath} (yeniden adlandırma; içerik değişmedi)`)
        return
      }
      if (c.before === null && c.after === null) {
        toast.info('Bu değişikliğin içeriği günlüğe kaydedilmemiş (dosya çok büyük veya ikili).')
        return
      }
      const label = { create: 'oluşturuldu', modify: 'değiştirildi', delete: 'silindi' }[c.op]
      set({ open: true, doc: { kind: 'diff', path: c.path, title: `${c.path} — ${label}`, before: c.before ?? '', after: c.after ?? '' } })
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },

  setContent(content) {
    const doc = get().doc
    if (doc?.kind === 'file') set({ doc: { ...doc, content } })
  },

  async save() {
    const doc = get().doc
    const projectId = useApp.getState().activeProjectId
    if (doc?.kind !== 'file' || !projectId || doc.content === doc.original) return
    try {
      await call('files:write', { projectId, path: doc.path, content: doc.content })
      set({ doc: { ...doc, original: doc.content } })
      toast.success(`${doc.path} kaydedildi.`)
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },

  close() {
    const doc = get().doc
    if (doc?.kind === 'file' && doc.content !== doc.original && !window.confirm(`${doc.path} kaydedilmemiş değişiklikler içeriyor. Yine de kapatılsın mı?`)) return
    set({ open: false, doc: null })
  },

  toggleRight(open) {
    set((s) => ({ rightPanel: open ?? !s.rightPanel }))
  },
  setRightTab(t) {
    set({ rightTab: t, rightPanel: true })
  }
}))
