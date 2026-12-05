import type { Project } from '@shared/types'
import { useApp } from '../../stores/app'
import { t } from '../../lib/i18n'
import { ConfirmDialog } from '../ui/primitives'

/** Projeyi CodePartner listesinden kaldırma onayı. Diskteki klasöre dokunulmaz; projenin sohbetleri CodePartner'dan silinir. */
export function RemoveProjectDialog({ project, onClose }: { project: Project | null; onClose(): void }) {
  const removeProject = useApp((s) => s.removeProject)
  return (
    <ConfirmDialog
      open={!!project}
      onOpenChange={(v) => {
        if (!v) onClose()
      }}
      title={t('removeProject.title')}
      description={
        project
          ? t('removeProject.desc', { name: project.name, note: project.missing ? t('removeProject.noteMissing') : t('removeProject.noteKept') })
          : ''
      }
      confirmLabel={t('common.remove')}
      danger
      onConfirm={() => {
        if (project) void removeProject(project.id)
      }}
    />
  )
}
