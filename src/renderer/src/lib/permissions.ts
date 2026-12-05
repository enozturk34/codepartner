import type { AppSettings, PermissionMode, Project, Session } from '@shared/types'
import { t } from './i18n'

/** Değerler erişim anında çevrilir (dil değişince güncel kalır). */
export const MODE_LABEL: Record<PermissionMode, string> = {
  get ask() {
    return t('set2.permissions.mode.ask')
  },
  get auto() {
    return t('set2.permissions.mode.auto')
  },
  get bypass() {
    return t('set2.permissions.mode.bypass')
  }
}

export const MODE_DESC: Record<PermissionMode, string> = {
  get ask() {
    return t('set2.permissions.desc.ask')
  },
  get auto() {
    return t('set2.permissions.desc.auto')
  },
  get bypass() {
    return t('set2.permissions.desc.bypass')
  }
}

export type ModeSource = 'session' | 'project' | 'global'

export function effectiveMode(session: Session | null, project: Project | null, settings: AppSettings | null): { mode: PermissionMode; source: ModeSource } {
  if (session?.permissionMode) return { mode: session.permissionMode, source: 'session' }
  if (project?.settings.defaultMode) return { mode: project.settings.defaultMode, source: 'project' }
  return { mode: settings?.permissions.defaultMode ?? 'ask', source: 'global' }
}

export function modeSourceLabel(source: ModeSource): string {
  return t(`set2.permissions.source.${source}` as const)
}

export function bypassGrants(): string[] {
  return [
    t('set2.permissions.bypass.1'),
    t('set2.permissions.bypass.2'),
    t('set2.permissions.bypass.3'),
    t('set2.permissions.bypass.4')
  ]
}

export function alwaysBlocked(): string[] {
  return [
    t('set2.permissions.blocked.1'),
    t('set2.permissions.blocked.2'),
    t('set2.permissions.blocked.3'),
    t('set2.permissions.blocked.4'),
    t('set2.permissions.blocked.5'),
    t('set2.permissions.blocked.6'),
    t('set2.permissions.blocked.7')
  ]
}
