import type { AgentSkillDocument, PromoteAgentSkillInput } from '@cowoo/shared'
import { ArrowUpRight, Save, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

interface AgentSkillEditorToolbarProps {
  readonly mode: 'create' | 'edit'
  readonly slug: string
  readonly skill: AgentSkillDocument | null
  readonly saving: boolean
  readonly deleting: boolean
  readonly promoting: boolean
  readonly onSave: () => void
  readonly onDelete: (slug: string) => Promise<void>
  readonly onPromote: (slug: string, input: PromoteAgentSkillInput) => Promise<void>
  readonly onCancelCreate: () => void
}

export function AgentSkillEditorToolbar({
  mode,
  slug,
  skill,
  saving,
  deleting,
  promoting,
  onSave,
  onDelete,
  onPromote,
  onCancelCreate
}: AgentSkillEditorToolbarProps) {
  const { t } = useTranslation()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [promoteOpen, setPromoteOpen] = useState(false)
  const busy = saving || deleting || promoting

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
      <span className="truncate font-mono text-xs text-muted-foreground">
        {mode === 'create'
          ? t('growth.newSkillHeader', 'skills/<slug>/SKILL.md')
          : `skills/${slug}/SKILL.md`}
      </span>
      <div className="flex flex-wrap items-center gap-1.5">
        {mode === 'edit' && skill && (
          <>
            <Popover open={promoteOpen} onOpenChange={setPromoteOpen}>
              <PopoverTrigger asChild>
                <Button variant="outline" size="xs" disabled={busy}>
                  <ArrowUpRight className="size-3.5" aria-hidden="true" />
                  {t('growth.promoteSkill', 'Promote')}
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-60 space-y-1.5 p-2">
                <p className="px-2 py-1 text-[11px] font-medium text-muted-foreground">
                  {t('growth.promoteTargetTitle', 'Copy skill to shared catalog')}
                </p>
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full justify-start"
                  disabled={busy}
                  onClick={() => {
                    setPromoteOpen(false)
                    void onPromote(skill.slug, { target: 'project' })
                  }}
                >
                  {t('growth.promoteToProject', 'Project (.agents/skills)')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full justify-start"
                  disabled={busy}
                  onClick={() => {
                    setPromoteOpen(false)
                    void onPromote(skill.slug, { target: 'global' })
                  }}
                >
                  {t('growth.promoteToGlobal', 'Global (~/.agents/skills)')}
                </Button>
              </PopoverContent>
            </Popover>

            {confirmDelete ? (
              <div className="flex items-center gap-1">
                <Button variant="ghost" size="xs" onClick={() => setConfirmDelete(false)}>
                  {t('common.cancel', 'Cancel')}
                </Button>
                <Button
                  variant="destructive"
                  size="xs"
                  disabled={busy}
                  onClick={() => {
                    setConfirmDelete(false)
                    void onDelete(skill.slug)
                  }}
                >
                  {t('growth.confirmDeleteSkill', 'Delete')}
                </Button>
              </div>
            ) : (
              <Button
                variant="ghost"
                size="icon-xs"
                disabled={busy}
                aria-label={t('growth.deleteSkill', 'Delete skill')}
                title={t('growth.deleteSkill', 'Delete skill')}
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 className="size-3.5" />
              </Button>
            )}
          </>
        )}

        {mode === 'create' && (
          <Button variant="ghost" size="xs" disabled={busy} onClick={onCancelCreate}>
            {t('common.cancel', 'Cancel')}
          </Button>
        )}

        <Button variant="default" size="xs" disabled={busy} onClick={onSave}>
          <Save className="size-3.5" aria-hidden="true" />
          {saving
            ? t('memory.saving', 'Saving…')
            : mode === 'create'
              ? t('growth.createSkill', 'Create')
              : t('common.save', 'Save')}
        </Button>
      </div>
    </div>
  )
}
