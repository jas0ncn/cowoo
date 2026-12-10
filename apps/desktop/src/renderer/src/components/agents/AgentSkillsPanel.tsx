import { Plus, Sparkles } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { AgentSkillEditor } from '@/components/growth/AgentSkillEditor'
import { useAgentSkills } from '@/components/growth/use-agent-skills'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'

export function AgentSkillsPanel({ agentId }: { readonly agentId: string }) {
  const { t } = useTranslation()
  const state = useAgentSkills(agentId)

  return (
    <div className="flex h-full min-h-80 gap-4">
      <div className="flex w-60 shrink-0 flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-muted-foreground">
            {t('growth.skillsOwnedHeading', 'Agent Skills')}
          </span>
          <Button variant="outline" size="xs" disabled={!state.daemon} onClick={state.startCreate}>
            <Plus className="size-3.5" aria-hidden="true" />
            {t('growth.newSkillButton', 'New')}
          </Button>
        </div>

        <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-0.5">
          {state.loading && state.skills.length === 0 && (
            <p className="py-6 text-center text-xs text-muted-foreground">
              {t('common.loading', 'Loading')}
            </p>
          )}
          {!state.loading && state.skills.length === 0 && (
            <div className="rounded-xl border border-dashed border-border p-4 text-center">
              <Sparkles className="mx-auto mb-1.5 size-4 text-muted-foreground/70" />
              <p className="text-xs text-muted-foreground">
                {t('growth.skillsEmpty', 'No personal skills yet.')}
              </p>
            </div>
          )}
          {state.skills.map((skill) => {
            const active = !state.creating && skill.slug === state.selectedSlug
            const count = skill.useCount ?? state.usageBySlug[skill.slug] ?? 0
            const triggers = [...(skill.triggers?.keywords ?? []), ...(skill.triggers?.paths ?? [])]
            return (
              <button
                key={skill.slug}
                type="button"
                onClick={() => state.selectSkill(skill.slug)}
                className={cn(
                  'flex w-full flex-col gap-1 rounded-xl border p-2.5 text-left transition',
                  active
                    ? 'border-border bg-muted/70 text-foreground'
                    : 'border-transparent hover:border-border/70 hover:bg-muted/40'
                )}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="truncate text-xs font-semibold text-foreground">
                    {skill.name}
                  </span>
                  <Badge variant="neutral" className="tabular-nums">
                    {t('growth.skillUseCount', { count, defaultValue: '{{count}} uses' })}
                  </Badge>
                </div>
                {skill.description && (
                  <p className="line-clamp-2 text-[11px] text-muted-foreground">
                    {skill.description}
                  </p>
                )}
                {triggers.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {triggers.slice(0, 3).map((chip) => (
                      <Badge
                        key={chip}
                        variant="outline"
                        className="max-w-full truncate px-1.5 py-0 text-[10px]"
                      >
                        {chip}
                      </Badge>
                    ))}
                  </div>
                )}
              </button>
            )
          })}
        </div>
      </div>

      {state.creating || state.selectedDoc ? (
        <AgentSkillEditor
          mode={state.creating ? 'create' : 'edit'}
          skill={state.selectedDoc}
          saving={state.saving}
          deleting={state.deleting}
          promoting={state.promoting}
          error={state.error}
          notice={state.notice}
          onSave={state.saveSkill}
          onDelete={state.removeSkill}
          onPromote={state.promoteSkill}
          onCancelCreate={state.cancelCreate}
        />
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-border p-6 text-center">
          <Sparkles className="mb-2 size-5 text-muted-foreground/60" aria-hidden="true" />
          <p className="text-xs font-medium text-foreground">
            {t(
              'growth.skillsSelectHint',
              'Select a skill to inspect or edit, or create a new one.'
            )}
          </p>
          {state.error && (
            <p role="alert" className="mt-2 text-xs text-destructive">
              {state.error}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
