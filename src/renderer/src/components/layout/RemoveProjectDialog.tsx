import type { Project } from '@shared/types'
import { useApp } from '../../stores/app'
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
      title="Proje listeden kaldırılsın mı?"
      description={
        project
          ? `"${project.name}" ve bu projeye ait sohbet geçmişi CodePartner'dan kaldırılır.${project.missing ? ' Klasör zaten diskte bulunamıyor.' : ' Diskteki dosyalarınız silinmez.'}`
          : ''
      }
      confirmLabel="Kaldır"
      danger
      onConfirm={() => {
        if (project) void removeProject(project.id)
      }}
    />
  )
}
