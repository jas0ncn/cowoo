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
  const updateTaskThreadDraftAgent = useWorkspaceStore((s) => s.updateTaskThreadDraftAgent)
  const [savingOptions, setSavingOptions] = useState(false)
  const changeOptions = useCallback(
    async (agent: Agent, patch: Omit<UpdateThreadAgentOptionsInput, 'agentId'>) => {
      setSavingOptions(true)
      try {
        const options = { agentId: agent.id, ...patch }
        const targetThreadId =
          threadId || (directAgent && (await ensureDirectThread(projectId, directAgent.id)).id)
        if (targetThreadId) await updateThreadAgentOptions(targetThreadId, options)
        else await updateTaskThreadDraftAgent(projectId, options)
      } catch (error) {
        setSendError(error instanceof Error ? error.message : String(error))
      } finally {
        setSavingOptions(false)
      }
    },
    [
      projectId,
      threadId,
      directAgent,
      updateThreadAgentOptions,
      ensureDirectThread,
      updateTaskThreadDraftAgent,
      setSendError
    ]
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
