// Skills ve özel komutlar: proje ve kullanıcı klasörlerindeki SKILL.md'ler (Claude Code ile uyumlu), aç/kapat, yeni skill.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { FolderOpen, Plus, ScrollText, Search, TerminalSquare } from 'lucide-react'
import type { CommandView, SkillView } from '@shared/types'
import { call, errorMessage } from '../../lib/api'
import { t as tr, useLang, useT } from '../../lib/i18n'
import { toast } from '../../stores/toast'
import { selectActiveProject, useApp } from '../../stores/app'
import { Button } from '../ui/button'
import { Dialog, Input, Switch } from '../ui/primitives'
import { Card, Row, Title } from './parts'

const scopeLabel = (scope: 'project' | 'user'): string => (scope === 'project' ? tr('set2.SkillsSection.scopeProject') : tr('set2.SkillsSection.scopeUser'))

export function SkillsSection() {
  const t = useT()
  const locale = useLang((x) => (x.lang === 'en' ? 'en-US' : 'tr-TR'))
  const s = useApp((x) => x.settings?.skills)
  const update = useApp((x) => x.updateSettings)
  const project = useApp(selectActiveProject)
  const [skills, setSkills] = useState<SkillView[] | null>(null)
  const [commands, setCommands] = useState<CommandView[]>([])
  const [q, setQ] = useState('')
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [desc, setDesc] = useState('')

  const pid = project ? { projectId: project.id } : {}
  const load = useCallback((): void => {
    void call('skills:list', pid).then(setSkills).catch((e) => toast.error(errorMessage(e)))
    void call('commands:list', pid).then(setCommands).catch(() => setCommands([]))
  }, [project?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(load, [load])

  const shown = useMemo(() => {
    const needle = q.trim().toLocaleLowerCase(locale)
    return (skills ?? []).filter((k) => !needle || k.name.toLocaleLowerCase(locale).includes(needle) || k.description.toLocaleLowerCase(locale).includes(needle))
  }, [skills, q, locale])
  if (!s) return null

  const groups: Array<{ title: string; list: SkillView[] }> = [
    { title: project ? t('set2.SkillsSection.thisProject', { name: project.name }) : t('set2.SkillsSection.scopeProject'), list: shown.filter((k) => k.scope === 'project') },
    { title: t('set2.SkillsSection.scopeUser'), list: shown.filter((k) => k.scope === 'user') }
  ]

  return (
    <>
      <Title desc={t('set2.SkillsSection.titleDesc')}>Skills</Title>
      <Card>
        <Row label="Skills" desc={t('set2.SkillsSection.enabledDesc')}>
          <Switch checked={s.enabled} onCheckedChange={(v) => void update({ skills: { enabled: v } })} />
        </Row>
      </Card>

      <div className="mb-2 mt-6 flex items-center gap-2">
        <div className="flex flex-1 items-center gap-2 rounded-md border border-border bg-panel-2 px-2.5">
          <Search className="size-3.5 text-subtle" />
          <input data-testid="skills-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('set2.SkillsSection.searchPh')} className="h-8 min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-subtle" />
        </div>
        <Button size="sm" variant="secondary" onClick={() => void call('skills:openDir', {}).catch((e) => toast.error(errorMessage(e)))} title="~/.codepartner/skills">
          <FolderOpen /> {t('set2.SkillsSection.folder')}
        </Button>
        <Button size="sm" variant="primary" data-testid="skills-new" onClick={() => setCreating(true)}>
          <Plus /> {t('set2.SkillsSection.newSkill')}
        </Button>
      </div>

      {skills && skills.length === 0 && (
        <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-[12.5px] text-muted">
          {t('set2.SkillsSection.emptyA')}<span className="font-mono">.codepartner/skills/&lt;{t('set2.SkillsSection.nameToken')}&gt;/SKILL.md</span>{t('set2.SkillsSection.emptyB')}
        </p>
      )}
      {groups
        .filter((g) => g.list.length)
        .map((g) => (
          <div key={g.title} className="mb-4">
            <h3 className="mb-1.5 text-[12.5px] font-semibold text-muted">
              {g.title} <span className="font-normal text-subtle">{g.list.length}</span>
            </h3>
            <Card>
              {g.list.map((k) => (
                <div key={k.key} data-testid="skill-row" className="flex items-center gap-3 border-b border-border py-2.5 last:border-b-0">
                  <ScrollText className="size-4 shrink-0 text-subtle" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-[13px] font-medium">
                      {k.name}
                      {k.compat && <span className="rounded border border-border px-1 text-[10px] font-normal text-subtle">Claude</span>}
                    </div>
                    <div className="truncate text-[12px] text-muted" title={k.description}>
                      {k.description || t('set2.SkillsSection.noDescription')}
                    </div>
                  </div>
                  <Button size="sm" variant="ghost" title={k.dir} onClick={() => void call('skills:openDir', { ...pid, key: k.key }).catch((e) => toast.error(errorMessage(e)))}>
                    <FolderOpen />
                  </Button>
                  <Switch
                    checked={k.enabled}
                    onCheckedChange={(v) =>
                      void call('skills:setEnabled', { key: k.key, enabled: v })
                        .then(load)
                        .catch((e) => toast.error(errorMessage(e)))
                    }
                  />
                </div>
              ))}
            </Card>
          </div>
        ))}

      <h3 className="mb-1.5 mt-6 flex items-center gap-1.5 text-[13px] font-semibold">
        <TerminalSquare className="size-4" /> {t('set2.SkillsSection.commands')}
      </h3>
      <p className="mb-2 text-[12px] text-muted">
        {t('set2.SkillsSection.cmdA')}<span className="font-mono">/</span>{t('set2.SkillsSection.cmdB')}<span className="font-mono">.codepartner/commands/&lt;{t('set2.SkillsSection.nameToken')}&gt;.md</span>{t('set2.SkillsSection.cmdC')}<span className="font-mono">.claude/commands</span>{t('set2.SkillsSection.cmdD')}<span className="font-mono">$ARGUMENTS</span>{t('set2.SkillsSection.cmdE')}<span className="font-mono">$1…$9</span>{t('set2.SkillsSection.cmdF')}
      </p>
      <Card>
        {commands.length === 0 ? (
          <div className="py-3 text-[12.5px] text-muted">{t('set2.SkillsSection.noCommands')}</div>
        ) : (
          commands.map((c) => (
            <Row key={`${c.scope}-${c.name}`} label={`/${c.name}${c.argumentHint ? ` ${c.argumentHint}` : ''}`} desc={c.description}>
              <span className="text-[11px] text-subtle">
                {scopeLabel(c.scope as 'project' | 'user')}
                {c.compat ? ' · Claude' : ''}
              </span>
            </Row>
          ))
        )}
      </Card>

      <Dialog
        open={creating}
        onOpenChange={setCreating}
        title={t('set2.SkillsSection.newSkill')}
        description={t('set2.SkillsSection.dialogDesc')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreating(false)}>
              {t('set2.SkillsSection.cancel')}
            </Button>
            <Button
              variant="primary"
              data-testid="skills-create"
              disabled={!name.trim() || desc.trim().length < 10}
              onClick={() =>
                void call('skills:create', { name: name.trim(), description: desc.trim() })
                  .then((v) => {
                    toast.success(t('set2.SkillsSection.created', { name: v.name }))
                    setCreating(false)
                    setName('')
                    setDesc('')
                    load()
                  })
                  .catch((e) => toast.error(errorMessage(e)))
              }
            >
              {t('set2.SkillsSection.create')}
            </Button>
          </>
        }
      >
        <div className="space-y-2">
          <Input data-testid="skills-name" value={name} onChange={(e) => setName(e.target.value.toLowerCase())} placeholder={t('set2.SkillsSection.namePh')} />
          <textarea
            data-testid="skills-desc"
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
            rows={3}
            placeholder={t('set2.SkillsSection.descPh')}
            className="w-full resize-none rounded-md border border-border bg-panel-2 px-2.5 py-2 text-[13px] outline-none focus:border-border-strong"
          />
        </div>
      </Dialog>
    </>
  )
}
