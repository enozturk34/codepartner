// Proje Hafızası paneli durumu: genel görünüm, kritik değişiklik onayı ve geri alma akışları.
import { create } from 'zustand'
import {
  PM_CONFIRM_REQUIRED,
  PM_STALE_BASE,
  type PMActionResult,
  type PMChange,
  type PMFileContent,
  type PMFileDiff,
  type PMHistoryDetail,
  type PMOverview
} from '@shared/project-memory-types'
import { ApiError, call, errorMessage } from '../lib/api'
import { toast } from './toast'
import { t } from '../lib/i18n'

/** Kritik değişiklik onay diyaloğu isteği */
export interface PMConfirmRequest {
  title: string
  message: string
  reasons: string[]
  diff: PMFileDiff[]
  confirmLabel: string
  danger: boolean
  run(): Promise<void>
}

export type PMOutcome = 'done' | 'confirm' | 'stale' | 'conflict' | 'blocked' | 'error'

interface PMState {
  projectId: string | null
  overview: PMOverview | null
  loading: boolean
  error: string | null
  confirm: PMConfirmRequest | null
  load(projectId: string, opts?: { silent?: boolean }): Promise<void>
  reload(): Promise<void>
  closeConfirm(): void
  readFile(path: string): Promise<PMFileContent | null>
  saveFile(path: string, content: string, baseHash: string | null): Promise<PMOutcome>
  applyChanges(changes: PMChange[], reason?: string): Promise<PMOutcome>
  approve(id: string): Promise<PMOutcome>
  reject(id: string): Promise<PMOutcome>
  editProposal(id: string, changes: PMChange[]): Promise<PMOutcome>
  undo(id: string): Promise<PMOutcome>
  historyDetail(id: string): Promise<PMHistoryDetail | null>
  externalDiff(path: string): Promise<PMFileDiff | null>
  acceptExternal(path: string): Promise<PMOutcome>
}

function reasonsOf(err: ApiError): string[] {
  const m = /:\s*(.*)$/.exec(err.message)
  return (m?.[1] ?? err.message).split('; ').filter(Boolean)
}

export const usePM = create<PMState>((set, get) => {
  const pid = (): string => {
    const id = get().projectId
    if (!id) throw new Error(t('misc.PMStore.noProject'))
    return id
  }

  /** Sonucu kullanıcıya bildirir ve listeyi tazeler */
  const report = async (r: PMActionResult, ok: string): Promise<PMOutcome> => {
    if (r.status === 'applied') toast.success(r.warnings.length ? `${ok} (${r.warnings.join('; ')})` : ok)
    else if (r.status === 'noop') toast.info(r.warnings[0] ?? t('misc.PMStore.noop'))
    else if (r.status === 'queued') toast.info(t('misc.PMStore.queued'))
    else if (r.status === 'blocked') toast.error(r.errors.join(' ') || t('misc.PMStore.blocked'))
    else if (r.status === 'conflict') toast.error(r.errors.join(' ') || t('misc.PMStore.conflict'))
    await get().reload()
    return r.status === 'blocked' ? 'blocked' : r.status === 'conflict' ? 'conflict' : 'done'
  }

  /**
   * Kritik değişiklik koruması: main, onaysız kritik değişikliği PM_CONFIRM_REQUIRED ile reddeder.
   * Bu durumda gerekçeler ve diff ile onay diyaloğu açılır; onaylanırsa `confirmed: true` ile yeniden gönderilir.
   */
  const guarded = async (
    attempt: (confirmed: boolean) => Promise<PMActionResult>,
    ok: string,
    dialog: { title: string; confirmLabel: string; diff: () => Promise<PMFileDiff[]> }
  ): Promise<PMOutcome> => {
    try {
      return await report(await attempt(false), ok)
    } catch (err) {
      if (err instanceof ApiError && err.code === PM_CONFIRM_REQUIRED) {
        const diff = await dialog.diff().catch(() => [])
        set({
          confirm: {
            title: dialog.title,
            message: t('misc.PMStore.confirmMsg'),
            reasons: reasonsOf(err),
            diff,
            confirmLabel: dialog.confirmLabel,
            danger: true,
            run: async () => {
              try {
                await report(await attempt(true), ok)
              } catch (e) {
                toast.error(errorMessage(e))
              }
            }
          }
        })
        return 'confirm'
      }
      if (err instanceof ApiError && err.code === PM_STALE_BASE) {
        toast.error(err.message)
        return 'stale'
      }
      toast.error(errorMessage(err))
      return 'error'
    }
  }

  return {
    projectId: null,
    overview: null,
    loading: false,
    error: null,
    confirm: null,

    async load(projectId, opts) {
      if (get().projectId !== projectId) set({ projectId, overview: null })
      if (!opts?.silent) set({ loading: true })
      try {
        const overview = await call('projectMemory:overview', { projectId })
        if (get().projectId === projectId) set({ overview, error: null })
      } catch (err) {
        if (get().projectId === projectId) set({ error: errorMessage(err) })
      } finally {
        if (get().projectId === projectId) set({ loading: false })
      }
    },

    async reload() {
      const id = get().projectId
      if (id) await get().load(id, { silent: true })
    },

    closeConfirm() {
      set({ confirm: null })
    },

    async readFile(path) {
      try {
        return await call('projectMemory:readFile', { projectId: pid(), path })
      } catch (err) {
        toast.error(errorMessage(err))
        return null
      }
    },

    saveFile(path, content, baseHash) {
      return guarded((confirmed) => call('projectMemory:writeFile', { projectId: pid(), path, content, baseHash, ...(confirmed ? { confirmed } : {}) }), t('misc.PMStore.saved', { path }), {
        title: t('misc.PMStore.saveTitle', { path }),
        confirmLabel: t('misc.PMStore.saveAnyway'),
        diff: async () => {
          const p = await call('projectMemory:previewFile', { projectId: pid(), path, content })
          return [{ path: p.path, before: p.before, after: p.after }]
        }
      })
    },

    applyChanges(changes, reason) {
      return guarded((confirmed) => call('projectMemory:applyChanges', { projectId: pid(), changes, ...(reason ? { reason } : {}), ...(confirmed ? { confirmed } : {}) }), t('misc.PMStore.updated'), {
        title: t('misc.PMStore.criticalTitle'),
        confirmLabel: t('misc.PMStore.apply'),
        diff: async () => (await call('projectMemory:previewChanges', { projectId: pid(), changes })).files
      })
    },

    approve(id) {
      const prop = get().overview?.proposals.find((p) => p.id === id)
      const force = prop?.status === 'conflict' && !!prop.mergeSuggestion
      return guarded((confirmed) => call('projectMemory:approve', { projectId: pid(), id, ...(force ? { force } : {}), ...(confirmed ? { confirmed } : {}) }), t('misc.PMStore.approved'), {
        title: force ? t('misc.PMStore.mergedTitle') : t('misc.PMStore.criticalApproveTitle'),
        confirmLabel: t('misc.PMStore.approveApply'),
        diff: async () => (force ? prop?.mergeSuggestion : prop?.preview) ?? []
      })
    },

    async reject(id) {
      try {
        const r = await call('projectMemory:reject', { projectId: pid(), id })
        if (r.ok) toast.info(t('misc.PMStore.rejected'))
        else toast.error(t('misc.PMStore.rejectFailed'))
        await get().reload()
        return r.ok ? 'done' : 'blocked'
      } catch (err) {
        toast.error(errorMessage(err))
        return 'error'
      }
    },

    editProposal(id, changes) {
      return guarded((confirmed) => call('projectMemory:editProposal', { projectId: pid(), id, changes, ...(confirmed ? { confirmed } : {}) }), t('misc.PMStore.editedApplied'), {
        title: t('misc.PMStore.editedCritical'),
        confirmLabel: t('misc.PMStore.apply'),
        diff: async () => (changes.length ? (await call('projectMemory:previewChanges', { projectId: pid(), changes })).files : [])
      })
    },

    async undo(id) {
      // 1) main her geri almayı PM_CONFIRM_REQUIRED ile durdurur → farkı (kaydın kendisinden) gösteren onay diyaloğu
      // 2) onaydan sonra dosya sonradan değişmişse ikinci (zorla) onay
      const diffOf = async (): Promise<PMFileDiff[]> => {
        const detail = await get().historyDetail(id)
        return detail?.files.map((f) => ({ path: f.path, before: f.after, after: f.before })) ?? []
      }
      const run = async (force: boolean): Promise<PMOutcome> => {
        try {
          const r = await call('projectMemory:undo', { projectId: pid(), id, confirmed: true, ...(force ? { force } : {}) })
          if (r.status === 'conflict' && !force) {
            set({
              confirm: {
                title: t('misc.PMStore.changedTitle'),
                message: t('misc.PMStore.changedMsg'),
                reasons: r.errors,
                diff: await diffOf(),
                confirmLabel: t('misc.PMStore.undoAnyway'),
                danger: true,
                run: async () => void (await run(true))
              }
            })
            return 'conflict'
          }
          return report(r, t('misc.PMStore.undone'))
        } catch (err) {
          toast.error(errorMessage(err))
          return 'error'
        }
      }
      try {
        // Onaysız deneme: main kaydı doğrular ve onay ister (kayıt yoksa NOT_FOUND)
        await call('projectMemory:undo', { projectId: pid(), id })
        await get().reload()
        return 'done'
      } catch (err) {
        if (!(err instanceof ApiError && err.code === PM_CONFIRM_REQUIRED)) {
          toast.error(errorMessage(err))
          return 'error'
        }
        set({
          confirm: {
            title: t('misc.PMStore.undoTitle'),
            message: t('misc.PMStore.undoMsg'),
            reasons: reasonsOf(err),
            diff: await diffOf(),
            confirmLabel: t('misc.PMStore.undo'),
            danger: true,
            run: async () => void (await run(false))
          }
        })
        return 'confirm'
      }
    },

    async historyDetail(id) {
      try {
        return await call('projectMemory:historyDetail', { projectId: pid(), id })
      } catch (err) {
        toast.error(errorMessage(err))
        return null
      }
    },

    async externalDiff(path) {
      try {
        return await call('projectMemory:externalDiff', { projectId: pid(), path })
      } catch (err) {
        toast.error(errorMessage(err))
        return null
      }
    },

    async acceptExternal(path) {
      try {
        const r = await call('projectMemory:acceptExternal', { projectId: pid(), path })
        if (r.ok) toast.success(t('misc.PMStore.accepted', { path }))
        await get().reload()
        return r.ok ? 'done' : 'blocked'
      } catch (err) {
        toast.error(errorMessage(err))
        return 'error'
      }
    }
  }
})
