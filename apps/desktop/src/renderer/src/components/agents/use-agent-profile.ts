import {
  type Agent,
  type AgentPermissionMode,
  type AvatarAppearance,
  type EngineKind,
  type TurnReasoning
} from '@cowoo/shared'
import { useCallback, useEffect, useMemo, useReducer, useRef } from 'react'
import { DaemonRequestError, daemonFetch } from '@/lib/daemon-client'
import { useLatestCallback } from '@/lib/use-latest-callback'
import { useEngineSettingsStore } from '@/state/engine-settings-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import {
  agentProfileReducer,
  avatarForSave,
  createInitialAgentProfileState,
  isProfileDirty,
  type ProfileMemory
} from './agent-profile-state'
import { modelReasoningControl } from './model-reasoning'

export function useAgentProfile(projectId: string, agentId: string | undefined, close: () => void) {
  const daemon = useWorkspaceStore((s) => s.daemon)
  const original = useWorkspaceStore((s) =>
    s.agentsByProject[projectId]?.find((a) => a.id === agentId)
  )
  const managerId = useWorkspaceStore(
    (s) => s.projects.find((p) => p.id === projectId)?.managerAgentId
  )
  const isManager = Boolean(agentId && managerId === agentId)
  const engines = useEngineSettingsStore((s) => s.engines)
  const settings = useEngineSettingsStore((s) => s.engineSettings)

  const [state, dispatch] = useReducer(agentProfileReducer, undefined, () =>
    createInitialAgentProfileState(original, !agentId)
  )
  const baseline = useRef<ProfileMemory | null>(null)

  const enabled = useMemo(
    () => engines.filter((e) => e.available && settings[e.engine]?.enabled),
    [engines, settings]
  )
  const options = useMemo(
    () => engines.filter((e) => enabled.includes(e) || e.engine === original?.engine),
    [engines, enabled, original?.engine]
  )
  const selectedEngine = state.engine
    ? options.find((option) => option.engine === state.engine)?.engine
    : enabled[0]?.engine
  const catalog = useEngineSettingsStore((s) =>
    selectedEngine ? s.modelCatalogs[selectedEngine] : undefined
  )

  useEffect(() => {
    if (!daemon || !agentId || baseline.current) return
    let active = true
    void daemonFetch<ProfileMemory>(daemon, `/api/agents/${agentId}/memory`)
      .then((data) => {
        if (!active) return
        baseline.current = data
        dispatch({ type: 'loaded', data })
      })
      .catch((e) => {
        if (active) dispatch({ type: 'load_error', error: String(e) })
      })
    return () => {
      active = false
    }
  }, [daemon, agentId])

  const save = useLatestCallback(async (welcomeMessage: string) => {
    if (!daemon || !state.ready || state.saving || !selectedEngine) return
    dispatch({ type: 'submit_start' })
    try {
      const workspace = useWorkspaceStore.getState()
      const fields = {
        name: state.name.trim(),
        avatar: avatarForSave(state.avatar, baseline.current?.agent),
        engine: selectedEngine,
        model: state.model,
        reasoning: state.reasoning
      }
      if (!agentId) {
        const { thread } = await workspace.createAgent(projectId, { ...fields, welcomeMessage })
        workspace.selectThread(projectId, thread.id)
        dispatch({ type: 'submit_done' })
        close()
        return
      }
      const { agent } = await daemonFetch<{ agent: Agent }>(daemon, `/api/agents/${agentId}`, {
        method: 'PATCH',
        body: JSON.stringify({ ...fields, permissionMode: state.permissionMode })
      })
      workspace.upsertAgent(agent)
      const before = baseline.current
      // Memory autosaves on its own; resending it here would overwrite newer agent writes.
      const patch = {
        ...(state.identity !== (before?.identityMd ?? '') && { identityMd: state.identity }),
        ...(state.scope !== (before?.agent.scopeSummary ?? '') && { scopeSummary: state.scope })
      }
      const data = await daemonFetch<ProfileMemory>(daemon, `/api/agents/${agent.id}/memory`, {
        method: Object.keys(patch).length ? 'PUT' : 'GET',
        ...(Object.keys(patch).length && { body: JSON.stringify(patch) })
      })
      baseline.current = data
      workspace.upsertAgent(data.agent)
      if (state.assignManager && !isManager) {
        await workspace.updateProject(projectId, { managerAgentId: agent.id })
      }
      if (!agent.projectId) await workspace.loadProjectChildren(projectId)
      dispatch({ type: 'submit_done', data })
    } catch (e) {
      dispatch({ type: 'submit_error', error: e instanceof Error ? e.message : String(e) })
    }
  })

  const discard = useCallback(() => {
    if (baseline.current) dispatch({ type: 'loaded', data: baseline.current })
    dispatch({ type: 'patch', patch: { assignManager: false } })
  }, [])

  const archive = useLatestCallback(async () => {
    if (!agentId || state.saving) return
    dispatch({ type: 'submit_start' })
    try {
      await useWorkspaceStore.getState().setAgentArchived(agentId, true)
      dispatch({ type: 'submit_done' })
      close()
    } catch (failure) {
      dispatch({
        type: 'submit_error',
        archiveError:
          failure instanceof DaemonRequestError && failure.status === 409 ? 'busy' : 'failed'
      })
    }
  })

  const effectiveCatalog = useMemo(
    () =>
      catalog && selectedEngine
        ? {
            ...catalog,
            defaultModel: settings[selectedEngine]?.defaultModel ?? catalog.defaultModel
          }
        : catalog,
    [catalog, selectedEngine, settings]
  )

  const setAssignManager = useCallback(
    (assignManager: boolean) => dispatch({ type: 'patch', patch: { assignManager } }),
    []
  )
  const setName = useCallback((name: string) => dispatch({ type: 'patch', patch: { name } }), [])
  const setAvatar = useCallback(
    (avatar: AvatarAppearance) => dispatch({ type: 'patch', patch: { avatar } }),
    []
  )
  const selectEngine = useCallback(
    (next: EngineKind) =>
      dispatch({
        type: 'patch',
        patch: { engine: next, model: null, reasoning: null, permissionMode: null }
      }),
    []
  )
  const setPermissionMode = useCallback(
    (permissionMode: AgentPermissionMode | null) =>
      dispatch({ type: 'patch', patch: { permissionMode } }),
    []
  )
  const selectModel = useCallback(
    (value: string | null) =>
      dispatch({
        type: 'patch',
        patch: { engine: selectedEngine, model: value, reasoning: null }
      }),
    [selectedEngine]
  )
  const setReasoning = useCallback(
    (reasoning: TurnReasoning | null) => dispatch({ type: 'patch', patch: { reasoning } }),
    []
  )
  const setIdentity = useCallback(
    (identity: string) => dispatch({ type: 'patch', patch: { identity } }),
    []
  )
  const setScope = useCallback((scope: string) => dispatch({ type: 'patch', patch: { scope } }), [])

  return {
    original,
    isManager,
    assignManager: state.assignManager,
    setAssignManager,
    archive,
    archiveError: state.archiveError,
    name: state.name,
    setName,
    avatar: state.avatar,
    setAvatar,
    selectedEngine,
    selectEngine,
    options,
    model: state.model,
    selectModel,
    modelReasoning: modelReasoningControl(
      selectedEngine,
      state.model,
      effectiveCatalog,
      state.reasoning,
      [selectedEngine ? settings[selectedEngine]?.defaultReasoning : undefined],
      setReasoning
    ),
    catalog: effectiveCatalog,
    identity: state.identity,
    setIdentity,
    scope: state.scope,
    setScope,
    permissionMode: state.permissionMode,
    setPermissionMode,
    dirty: isProfileDirty(state, baseline.current, isManager),
    discard,
    ready: state.ready,
    saving: state.saving,
    error: state.error,
    save
  }
}
