import {
  configuredEngineExecutable,
  engineDisplayName,
  type Automation,
  type AutomationRun,
  type DaemonWsEvent,
  type EngineKind,
  type TransportKind
} from '@cowoo/shared'
import {
  createEngineAdapters,
  splitCliArgs,
  type AgentEngineAdapter,
  type EngineNodeExecutableResolver
} from '@cowoo/agent-engine'
import type { AgentMemoryStore } from '../agents/agent-memory-store.js'
import {
  currentAgentPermission,
  currentAgentTurnModel
} from '../agents/agent-engine-preferences.js'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import type { DaemonLogWriter } from '../server/daemon-log.js'
import { fileWorkspace } from '../workspace/thread-workspace.js'
import { ensureProjectWorkspace } from '../workspace/workspace-provisioner.js'
import type { EngineSettingsStore } from '../settings/engine-settings-store.js'
import type { AutomationStore } from './automation-store.js'

const TICK_INTERVAL_MS = 15_000

export interface AutomationSchedulerDeps {
  readonly store: AutomationStore
  readonly memoryStore: AgentMemoryStore
  readonly paths: CowooPaths
  readonly engineSettingsStore?: EngineSettingsStore
  readonly acquireEngineUse?: (engine: EngineKind) => () => void
  readonly resolveNodeExecutable?: EngineNodeExecutableResolver
  readonly broadcast: (event: DaemonWsEvent) => void
  readonly log?: DaemonLogWriter
  readonly adapters?: Record<TransportKind, AgentEngineAdapter>
}

export class AutomationScheduler {
  private readonly adapters: Record<TransportKind, AgentEngineAdapter>
  private readonly runs = new Set<Promise<void>>()
  private readonly runningIds = new Set<string>()
  private readonly abortControllers = new Map<string, AbortController>()
  private timer: ReturnType<typeof setInterval> | null = null

  constructor(private readonly deps: AutomationSchedulerDeps) {
    this.adapters =
      deps.adapters ??
      createEngineAdapters({ log: deps.log, resolveNodeExecutable: deps.resolveNodeExecutable })
  }

  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => {
      this.tick()
    }, TICK_INTERVAL_MS)
  }

  async stop(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
    for (const controller of this.abortControllers.values()) {
      controller.abort(new Error('Daemon shutting down'))
    }
    await Promise.allSettled(this.runs)
  }

  tick(now: number = Date.now()): void {
    const due = this.deps.store.listDue(now)
    for (const automation of due) {
      if (this.runningIds.has(automation.id)) continue
      const advanced = this.deps.store.advanceNextRun(automation.id, now)
      if (advanced) this.deps.broadcast({ kind: 'automation_updated', automation: advanced })
      this.executeAutomation(advanced ?? automation)
    }
  }

  runNow(automationId: string): { readonly run: AutomationRun; readonly automation: Automation } {
    const automation = this.deps.store.get(automationId)
    if (!automation) throw new Error(`Automation not found: ${automationId}`)
    if (this.runningIds.has(automationId)) {
      throw new Error(`Automation "${automation.name}" is already running.`)
    }
    const started = this.deps.store.startRun(automation.id)
    this.deps.broadcast({ kind: 'automation_run_updated', run: started.run })
    this.deps.broadcast({ kind: 'automation_updated', automation: started.automation })
    this.trackRun(started.automation, started.run)
    return started
  }

  private executeAutomation(automation: Automation): void {
    if (this.runningIds.has(automation.id)) return
    const started = this.deps.store.startRun(automation.id)
    this.deps.broadcast({ kind: 'automation_run_updated', run: started.run })
    this.deps.broadcast({ kind: 'automation_updated', automation: started.automation })
    this.trackRun(started.automation, started.run)
  }

  private trackRun(automation: Automation, run: AutomationRun): void {
    const running = this.runWithStartedRecord(automation, run)
    this.runs.add(running)
    void running.then(
      () => this.runs.delete(running),
      () => this.runs.delete(running)
    )
  }

  private async runWithStartedRecord(automation: Automation, run: AutomationRun): Promise<void> {
    this.runningIds.add(automation.id)
    const controller = new AbortController()
    this.abortControllers.set(automation.id, controller)

    let output = ''
    let errorMessage: string | null = null
    let releaseEngine: (() => void) | undefined
    let failureKind: 'turn_setup_failed' | 'engine_error' | 'human_input_required' =
      'turn_setup_failed'
    const turnKey = `automation:${automation.id}:${run.id}`
    const startedAt = performance.now()
    this.deps.log?.({ event: 'turn_started', turnKey, source: 'automation' })

    try {
      const { project, agent } = this.deps.store.resolveTarget(
        automation.projectId,
        automation.agentId
      )
      releaseEngine = this.deps.acquireEngineUse?.(agent.engine)
      const engineCli = this.deps.engineSettingsStore?.get(agent.engine)
      if (engineCli && !engineCli.enabled) {
        throw new Error(
          `Engine "${engineDisplayName(agent.engine)}" is disabled in Settings > Agent Engines.`
        )
      }

      const { root: cwd, mounts } = fileWorkspace(this.deps.paths, project, null)
      ensureProjectWorkspace(this.deps.paths, project.id, project.repos)
      const identity = (await this.deps.memoryStore.readIdentity(agent)).trim()
      const memoryIndex = (await this.deps.memoryStore.readMemoryIndex(agent)).trim()
      const systemContext = [
        `You are ${JSON.stringify(agent.name)}, assigned to run the Cowoo automation ${JSON.stringify(automation.name)} for project ${JSON.stringify(project.name)}.`,
        identity && `Role Identity:\n${identity}`,
        memoryIndex && `Memory Index (MEMORY.md):\n${memoryIndex}`,
        mounts.length > 0 &&
          `Workspace top-level directories (search each explicitly, since tools may skip symlinks):\n${mounts.map((mount) => `- ./${mount.name}`).join('\n')}`,
        'Complete the instruction and return a concise summary. Cowoo chat tools are unavailable during automation runs.'
      ]
        .filter(Boolean)
        .join('\n\n')

      const adapter = this.adapters[agent.transport]
      const extraEnv =
        engineCli && Object.keys(engineCli.env).length > 0 ? engineCli.env : undefined
      const extraArgs = engineCli?.extraArgs ? splitCliArgs(engineCli.extraArgs) : undefined

      failureKind = 'engine_error'
      for await (const event of adapter.runTurn({
        turnKey,
        engine: agent.engine,
        cwd,
        workspaceMountPaths: mounts.map((mount) => mount.path),
        prompt: automation.prompt,
        systemContext,
        ...currentAgentTurnModel(this.deps, agent),
        executableOverride: configuredEngineExecutable(engineCli),
        extraArgs,
        env: extraEnv,
        permissionMode: currentAgentPermission(this.deps, agent),
        signal: controller.signal
      })) {
        if (event.type === 'permission_request' || event.type === 'ask_user_request') {
          failureKind = 'human_input_required'
          errorMessage = 'The automation requires human input to continue.'
          controller.abort(new Error(errorMessage))
          break
        }
        if (event.type === 'message_delta') {
          output += event.text
        } else if (event.type === 'error') {
          errorMessage = event.message
        }
      }
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : String(error)
    } finally {
      releaseEngine?.()
      this.runningIds.delete(automation.id)
      this.abortControllers.delete(automation.id)
      const finished = this.deps.store.finishRun(run.id, automation.id, {
        status: errorMessage ? 'error' : 'done',
        output,
        errorMessage
      })
      this.deps.log?.({
        event: 'turn_finished',
        turnKey,
        status: errorMessage ? 'error' : 'done',
        elapsedMs: Math.round(performance.now() - startedAt),
        ...(errorMessage && { failureKind })
      })
      this.deps.broadcast({ kind: 'automation_run_updated', run: finished.run })
      this.deps.broadcast({ kind: 'automation_updated', automation: finished.automation })
    }
  }
}
