import type { Agent, AgentPermissionMode, UpdateThreadAgentOptionsInput } from '@cowoo/shared'
import { useCallback, useState } from 'react'
import { useWorkspaceStore } from '@/state/workspace-store'

export function useComposerAgentOptions(
  projectId: string,
  threadId: string,
  directAgent: Agent | undefined,
  setSendError: (message: string) => void
) {
  const updateThreadAgentOptions = useWorkspaceStore((s) => s.updateThreadAgentOptions)
  const ensureDirectThread = useWorkspaceStore((s) => s.ensureDirectThread)
  const [savingOptions, setSavingOptions] = useState(false)
  const changeOptions = useCallback(
    async (agent: Agent, patch: Omit<UpdateThreadAgentOptionsInput, 'agentId'>) => {
      setSavingOptions(true)
      try {
        const targetThreadId =
          threadId || (directAgent ? (await ensureDirectThread(projectId, directAgent.id)).id : '')
        if (!targetThreadId) return
        await updateThreadAgentOptions(targetThreadId, { agentId: agent.id, ...patch })
      } catch (error) {
        setSendError(error instanceof Error ? error.message : String(error))
      } finally {
        setSavingOptions(false)
      }
    },
    [projectId, threadId, directAgent, updateThreadAgentOptions, ensureDirectThread, setSendError]
  )

  const onChangeModel = useCallback(
    (agent: Agent, model: string | null) => void changeOptions(agent, { model }),
    [changeOptions]
  )
  const onPermission = useCallback(
    (agent: Agent, permissionMode: AgentPermissionMode | null) =>
      void changeOptions(agent, { permissionMode }),
    [changeOptions]
  )
  return { savingOptions, onChangeModel, onPermission }
}
