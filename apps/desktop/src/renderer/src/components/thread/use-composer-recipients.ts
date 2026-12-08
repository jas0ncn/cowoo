import type { Agent } from '@cowoo/shared'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  composerRecipientsKey,
  readComposerRecipientIds,
  writeComposerRecipientIds
} from '@/state/composer-recipients'

/**
 * Explicit assignee list for the composer. Recipients are chosen here, never
 * inferred from prose, so body `@` mentions stay references.
 */
export function useComposerRecipients({
  draftKey,
  agents,
  defaultAgent,
  directAgent
}: {
  readonly draftKey: string
  readonly agents: readonly Agent[]
  readonly defaultAgent: Agent | undefined
  readonly directAgent?: Agent
}) {
  const storageKey = composerRecipientsKey(draftKey)
  const [ids, setIdsState] = useState<string[]>(() =>
    resolveIds(storageKey, directAgent, defaultAgent)
  )

  useEffect(() => {
    setIdsState(resolveIds(storageKey, directAgent, defaultAgent))
  }, [storageKey, directAgent, defaultAgent?.id])

  const setIds = useCallback(
    (next: string[]) => {
      setIdsState(next)
      if (!directAgent) writeComposerRecipientIds(storageKey, next)
    },
    [directAgent, storageKey]
  )

  const recipients = useMemo(
    () => ids.map((id) => agents.find((agent) => agent.id === id)).filter(isAgent),
    [ids, agents]
  )

  const addRecipient = useCallback(
    (agent: Agent) => setIds(ids.includes(agent.id) ? ids : [...ids, agent.id]),
    [ids, setIds]
  )

  const removeRecipient = useCallback(
    (agentId: string) => setIds(ids.filter((id) => id !== agentId)),
    [ids, setIds]
  )

  return { recipients, addRecipient, removeRecipient }
}

function resolveIds(
  storageKey: string,
  directAgent: Agent | undefined,
  defaultAgent: Agent | undefined
): string[] {
  if (directAgent) return [directAgent.id]
  // A stored `[]` means the user cleared the row; do not fall back to the default.
  const stored = readComposerRecipientIds(storageKey)
  if (stored) return stored
  return defaultAgent ? [defaultAgent.id] : []
}

function isAgent(agent: Agent | undefined): agent is Agent {
  return Boolean(agent)
}
