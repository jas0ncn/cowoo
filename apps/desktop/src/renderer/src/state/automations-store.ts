import type {
  Automation,
  AutomationRun,
  CreateAutomationInput,
  UpdateAutomationInput
} from '@cowoo/shared'
import { create } from 'zustand'
import { daemonFetch } from '@/lib/daemon-client'
import { useWorkspaceStore } from './workspace-store'

export const EMPTY_AUTOMATION_RUNS: readonly AutomationRun[] = []

interface AutomationsState {
  automations: Automation[]
  runsByAutomation: Record<string, AutomationRun[]>
  loading: boolean
  error: string | null

  loadAutomations(projectId?: string): Promise<void>
  loadRuns(automationId: string): Promise<void>
  createAutomation(input: CreateAutomationInput): Promise<Automation>
  updateAutomation(id: string, patch: UpdateAutomationInput): Promise<Automation>
  deleteAutomation(id: string): Promise<void>
  runNow(id: string): Promise<void>
  upsertAutomation(automation: Automation): void
  removeAutomation(id: string): void
  upsertRun(run: AutomationRun): void
}

function getDaemon() {
  const daemon = useWorkspaceStore.getState().daemon
  if (!daemon) throw new Error('Daemon unavailable')
  return daemon
}

export const useAutomationsStore = create<AutomationsState>((set, get) => ({
  automations: [],
  runsByAutomation: {},
  loading: false,
  error: null,

  async loadAutomations(projectId) {
    const daemon = useWorkspaceStore.getState().daemon
    if (!daemon) return
    set({ loading: true, error: null })
    try {
      const query = projectId ? `?projectId=${encodeURIComponent(projectId)}` : ''
      const { automations } = await daemonFetch<{ automations: Automation[] }>(
        daemon,
        `/api/automations${query}`
      )
      set({ automations, loading: false })
    } catch (error) {
      set({
        loading: false,
        error: error instanceof Error ? error.message : String(error)
      })
    }
  },

  async loadRuns(automationId) {
    const daemon = useWorkspaceStore.getState().daemon
    if (!daemon) return
    const { runs } = await daemonFetch<{ runs: AutomationRun[] }>(
      daemon,
      `/api/automations/${automationId}/runs`
    )
    set((state) => ({
      runsByAutomation: { ...state.runsByAutomation, [automationId]: runs }
    }))
  },

  async createAutomation(input) {
    const { automation } = await daemonFetch<{ automation: Automation }>(
      getDaemon(),
      '/api/automations',
      {
        method: 'POST',
        body: JSON.stringify(input)
      }
    )
    get().upsertAutomation(automation)
    return automation
  },

  async updateAutomation(id, patch) {
    const { automation } = await daemonFetch<{ automation: Automation }>(
      getDaemon(),
      `/api/automations/${id}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch)
      }
    )
    get().upsertAutomation(automation)
    return automation
  },

  async deleteAutomation(id) {
    await daemonFetch(getDaemon(), `/api/automations/${id}`, { method: 'DELETE' })
    get().removeAutomation(id)
  },

  async runNow(id) {
    const { run, automation } = await daemonFetch<{
      run: AutomationRun
      automation: Automation
    }>(getDaemon(), `/api/automations/${id}/run`, { method: 'POST' })
    get().upsertRun(run)
    get().upsertAutomation(automation)
  },

  upsertAutomation(automation) {
    set((state) => {
      const idx = state.automations.findIndex((item) => item.id === automation.id)
      const next =
        idx === -1
          ? [automation, ...state.automations]
          : state.automations.map((item, i) => (i === idx ? automation : item))
      return { automations: next }
    })
  },

  removeAutomation(id) {
    set((state) => {
      const { [id]: _removed, ...restRuns } = state.runsByAutomation
      return {
        automations: state.automations.filter((item) => item.id !== id),
        runsByAutomation: restRuns
      }
    })
  },

  upsertRun(run) {
    set((state) => {
      const existing = state.runsByAutomation[run.automationId] ?? []
      const idx = existing.findIndex((item) => item.id === run.id)
      const next =
        idx === -1
          ? [run, ...existing].slice(0, 20)
          : existing.map((item, i) => (i === idx ? run : item))
      return {
        runsByAutomation: { ...state.runsByAutomation, [run.automationId]: next }
      }
    })
  }
}))
