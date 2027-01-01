import { CreateAgentInputSchema } from '@cowoo/shared'
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TelegramConnectorEntry } from '@/components/settings/connectors/telegram/TelegramConnectorEntry'
import { Button } from '@/components/ui/button'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import { AgentAvatarEditor } from './AgentAvatarEditor'
import { AgentConnectorPanel } from './AgentConnectorPanel'
import { AgentProfileHeader } from './AgentProfileHeader'
import { AgentProfileSaveBar } from './AgentProfileSaveBar'
import { AgentProfileTabs, PROFILE_COLUMN } from './AgentProfileTabs'
import { AgentRoleFields } from './AgentRoleFields'
import { AgentRuntimeFields } from './AgentRuntimeFields'
import { useAgentProfile } from './use-agent-profile'

export function AgentProfileForm({
  projectId,
  agentId,
  close,
  onBusyChange,
  onDirtyChange
}: {
  projectId: string
  agentId?: string
  close: () => void
  onBusyChange: (busy: boolean) => void
  onDirtyChange?: (dirty: boolean) => void
}) {
  const { t } = useTranslation()
  const formId = useId()
  const [nameTouched, setNameTouched] = useState(false)
  const profile = useAgentProfile(projectId, agentId, close)
  const { original, isManager, name, ready, saving: busy, selectedEngine, dirty } = profile
  useEffect(() => onBusyChange(busy), [onBusyChange, busy])
  useEffect(() => onDirtyChange?.(dirty), [onDirtyChange, dirty])

  const [composing, setComposing] = useState(false)
  const validName = CreateAgentInputSchema.shape.name.safeParse(name).success
  const showNameError = nameTouched && !composing && !validName
  const canSave = !composing && ready && !busy && Boolean(selectedEngine)
  const error =
    profile.archiveError === 'busy'
      ? t(
          'agent.archiveBusy',
          'Wait for the current turn to finish and resolve any pending handoffs before archiving.'
        )
      : profile.archiveError
        ? t('agent.archiveError', 'Could not archive this agent.')
        : profile.error

  const submit = () => {
    if (!validName) {
      setNameTouched(true)
      document.getElementById(`${formId}-name`)?.focus()
      return
    }
    if (canSave) void profile.save(agentId ? '' : t('agent.welcomeMessage'))
  }

  const runtime = (
    <AgentRuntimeFields
      selectedEngine={selectedEngine}
      selectEngine={profile.selectEngine}
      options={profile.options}
      model={profile.model}
      selectModel={profile.selectModel}
      modelReasoning={profile.modelReasoning}
      catalog={profile.catalog}
      {...(agentId && {
        permissionMode: profile.permissionMode,
        setPermissionMode: profile.setPermissionMode
      })}
    />
  )
  const canArchive =
    original && !isManager && original.scope !== 'builtin' && original.archivedAt == null

  return (
    <div className="@container flex min-h-0 flex-1 flex-col">
      {agentId && (
        <AgentProfileHeader
          title={t('agent.configureNamed', { name: original?.name ?? name })}
          isLead={isManager || profile.assignManager}
          leadLocked={isManager}
          onLeadChange={profile.setAssignManager}
          disabled={!ready || busy}
          onArchive={
            canArchive
              ? () => {
                  if (window.confirm(t('agent.archiveConfirm', { name: original.name })))
                    void profile.archive()
                }
              : undefined
          }
        />
      )}
      <fieldset
        disabled={!ready || busy}
        className="flex min-h-0 w-full min-w-0 flex-1 flex-col gap-10 overflow-y-auto px-4 pt-5 pb-4"
      >
        <section className={`${PROFILE_COLUMN} shrink-0`}>
          <div className="flex items-start gap-4">
            <AgentAvatarEditor
              agent={{ id: agentId ?? '', scope: original?.scope ?? 'project', name }}
              avatar={profile.avatar}
              onChange={profile.setAvatar}
            />
            <div className="min-w-0 flex-1 space-y-3">
              <FormField label={t('agent.nameLabel')} htmlFor={`${formId}-name`}>
                <Input
                  id={`${formId}-name`}
                  required
                  onCompositionStart={() => setComposing(true)}
                  onCompositionEnd={() => setComposing(false)}
                  aria-invalid={showNameError}
                  aria-describedby={showNameError ? `${formId}-name-error` : undefined}
                  className="aria-invalid:border-destructive"
                  onBlur={() => setNameTouched(true)}
                  onKeyDown={(e) => {
                    if (
                      e.key === 'Enter' &&
                      !composing &&
                      e.keyCode !== 229 &&
                      !e.nativeEvent.isComposing
                    )
                      submit()
                  }}
                  value={name}
                  onChange={(e) => profile.setName(e.target.value)}
                />
                {showNameError && (
                  <p id={`${formId}-name-error`} className="text-xs text-destructive">
                    {t('agent.nameFormat')}
                  </p>
                )}
              </FormField>
              {agentId && (
                <AgentRoleFields
                  formId={formId}
                  scope={profile.scope}
                  setScope={profile.setScope}
                />
              )}
              <div className="pt-3">{runtime}</div>
            </div>
          </div>
        </section>
        {agentId && (
          <AgentProfileTabs
            projectId={projectId}
            agentId={agentId}
            identity={profile.identity}
            setIdentity={profile.setIdentity}
            connector={
              original && (
                <div className="space-y-6">
                  <TelegramConnectorEntry target={{ kind: 'agent', agentId: original.id }} />
                  <AgentConnectorPanel
                    agent={original}
                    currentProjectId={projectId}
                    variant="page"
                  />
                </div>
              )
            }
          />
        )}
      </fieldset>
      {agentId ? (
        <AgentProfileSaveBar
          dirty={dirty}
          saving={busy}
          canSave={canSave}
          error={error}
          onDiscard={profile.discard}
          onSave={submit}
        />
      ) : (
        <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-border bg-card p-3">
          {error && (
            <p role="alert" className="mr-auto min-w-0 truncate text-xs text-destructive">
              {error}
            </p>
          )}
          <Button type="button" variant="ghost" disabled={busy} onClick={close}>
            {t('common.cancel')}
          </Button>
          <Button type="button" disabled={!canSave} onClick={submit}>
            {t('agent.createOnly')}
          </Button>
        </footer>
      )}
    </div>
  )
}
