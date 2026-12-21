import type { AgentSwitchNotice } from '@cowoo/shared'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'

function modelLabel(
  id: string | null | undefined,
  name: string | null | undefined,
  defaultLabel: string
): string {
  if (id === undefined) return name ?? ''
  if (id === null) return defaultLabel
  return name || id
}

export const AgentSwitchNoticeLine = memo(function AgentSwitchNoticeLine({
  notice,
  isDirectChat
}: {
  readonly notice: AgentSwitchNotice
  readonly isDirectChat: boolean
}) {
  const { t } = useTranslation()
  const fromEngine = notice.previousEngineName ?? notice.previousEngine ?? ''
  const toEngine = notice.nextEngineName ?? notice.nextEngine ?? ''
  let text: string

  if (notice.engineChanged && notice.modelChanged) {
    const values = {
      ...(isDirectChat ? {} : { agent: notice.agentName }),
      fromEngine,
      toEngine,
      fromModel: modelLabel(
        notice.previousModel,
        notice.previousModelName,
        t('agent.defaultModel', 'Engine Default')
      ),
      toModel: modelLabel(
        notice.nextModel,
        notice.nextModelName,
        t('agent.defaultModel', 'Engine Default')
      )
    }
    text = isDirectChat
      ? t('agentSwitch.engineAndModelDirect', {
          ...values,
          defaultValue:
            'Engine and model switched from {{fromEngine}} ({{fromModel}}) to {{toEngine}} ({{toModel}})'
        })
      : t('agentSwitch.engineAndModel', {
          ...values,
          defaultValue:
            "{{agent}}'s engine and model switched from {{fromEngine}} ({{fromModel}}) to {{toEngine}} ({{toModel}})"
        })
  } else if (notice.engineChanged) {
    const values = {
      ...(isDirectChat ? {} : { agent: notice.agentName }),
      from: fromEngine,
      to: toEngine
    }
    text = isDirectChat
      ? t('agentSwitch.engineDirect', {
          ...values,
          defaultValue: 'Engine switched from {{from}} to {{to}}'
        })
      : t('agentSwitch.engine', {
          ...values,
          defaultValue: "{{agent}}'s engine switched from {{from}} to {{to}}"
        })
  } else {
    const values = {
      ...(isDirectChat ? {} : { agent: notice.agentName }),
      from: modelLabel(
        notice.previousModel,
        notice.previousModelName,
        t('agent.defaultModel', 'Engine Default')
      ),
      to: modelLabel(
        notice.nextModel,
        notice.nextModelName,
        t('agent.defaultModel', 'Engine Default')
      )
    }
    text = isDirectChat
      ? t('agentSwitch.modelDirect', {
          ...values,
          defaultValue: 'Model switched from {{from}} to {{to}}'
        })
      : t('agentSwitch.model', {
          ...values,
          defaultValue: "{{agent}}'s model switched from {{from}} to {{to}}"
        })
  }

  return (
    <p
      role="status"
      data-agent-switch-notice={notice.id}
      className="flex w-full justify-center px-4 py-5 text-center text-xs leading-5 text-muted-foreground"
    >
      <span className="max-w-full break-words">{text}</span>
    </p>
  )
})
