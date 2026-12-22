import {
  CreateThreadInputSchema,
  LocalThreadWorkspaceInputSchema,
  type DaemonWsEvent
} from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import type { Context, Hono } from 'hono'
import { basename, join } from 'node:path'
import type { ProjectRepository } from '../db/project-repository.js'
import { COWOO_MCP_TOOL_NAMES } from '../mcp/cowoo-mcp-contract.js'
import { executeCowooMcpTool } from '../mcp/cowoo-mcp-tool-executor.js'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import type { ThreadArtifactService } from '../workspace/artifacts/thread-artifact-service.js'
import {
  ensureLocalThreadWorkspaceAsync,
  planThreadCreateLocalSubpathAsync
} from '../workspace/thread-local-workspace-async.js'
import {
  buildExecutorDeps,
  toolResultToJsonResponse,
  type DaemonAgentRestDeps
} from './daemon-agent-rest-helpers.js'
import { readJsonBody, resolveProjectIdParam } from './daemon-route-helpers.js'

function parseAgentThreadCreateArgs(
  raw: Record<string, unknown>
):
  | { readonly ok: true; readonly args: Record<string, unknown> }
  | { readonly ok: false; readonly error: unknown } {
  const hasLocalWorkspace = raw['localWorkspace'] !== undefined
  const hasFlatSubdir =
    raw['subdir'] !== undefined ||
    raw['createSubdir'] !== undefined ||
    raw['create_subdir'] !== undefined
  if (hasLocalWorkspace && hasFlatSubdir) {
    return { ok: false, error: 'Specify either localWorkspace or subdir, not both.' }
  }
  if (raw['workspaceMode'] !== undefined || raw['agentOverrides'] !== undefined) {
    return {
      ok: false,
      error: 'workspaceMode and agentOverrides are not supported for agent thread creation.'
    }
  }
  let subdir: unknown = raw['subdir']
  let createSubdir: unknown = raw['createSubdir'] ?? raw['create_subdir']
  if (hasLocalWorkspace) {
    const parsedLocal = LocalThreadWorkspaceInputSchema.safeParse(raw['localWorkspace'])
    if (!parsedLocal.success) {
      return { ok: false, error: parsedLocal.error.flatten() }
    }
    subdir = parsedLocal.data.path
    createSubdir = parsedLocal.data.mode === 'create' ? true : undefined
  }
  const openingMessages = raw['openingMessages'] ?? raw['opening_messages']
  return {
    ok: true,
    args: {
      title: raw['title'],
      ...(openingMessages !== undefined ? { opening_messages: openingMessages } : {}),
      ...(subdir !== undefined ? { subdir } : {}),
      ...(createSubdir !== undefined ? { create_subdir: createSubdir } : {})
    }
  }
}

export function registerThreadCreateRoute(
  app: Hono,
  deps: {
    readonly artifactService?: ThreadArtifactService
    readonly db?: DatabaseSync
    readonly paths: CowooPaths
    readonly repository: ProjectRepository
    readonly agentRestDeps?: DaemonAgentRestDeps
    readonly broadcast: (event: DaemonWsEvent) => void
  }
): void {
  const { paths, repository, broadcast } = deps

  app.post('/api/projects/:projectId/threads', async (c: Context) => {
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    if (body.data === null || typeof body.data !== 'object' || Array.isArray(body.data)) {
      return c.json({ error: 'Request body must be a JSON object.' }, 400)
    }
    const payload = body.data as Record<string, unknown>
    const projectId = resolveProjectIdParam(c)
    const principal = c.get('principal')

    if (principal?.kind === 'agent_turn') {
      if (!deps.agentRestDeps) {
        return c.json({ error: 'Agent thread creation dependencies unavailable.' }, 500)
      }
      const mapped = parseAgentThreadCreateArgs(payload)
      if (!mapped.ok) return c.json({ error: mapped.error }, 400)
      const idempotencyKey = c.req.header('Idempotency-Key') ?? undefined
      const result = await executeCowooMcpTool(
        buildExecutorDeps(deps.agentRestDeps),
        principal.grant.caller,
        COWOO_MCP_TOOL_NAMES.createThread,
        mapped.args,
        idempotencyKey
      )
      return toolResultToJsonResponse(c, result, 201)
    }

    if (payload['openingMessages'] !== undefined || payload['opening_messages'] !== undefined) {
      return c.json({ error: 'openingMessages is only supported for agent turns.' }, 400)
    }

    const parsed = CreateThreadInputSchema.safeParse({
      ...payload,
      projectId
    })
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
    const project = repository.getProjectById(parsed.data.projectId)
    if (!project) return c.json({ error: 'Project not found' }, 404)
    if (parsed.data.agentOverrides) {
      const roster = new Set(repository.listProjectAgents(project.id).map((agent) => agent.id))
      if (Object.keys(parsed.data.agentOverrides).some((agentId) => !roster.has(agentId))) {
        return c.json({ error: 'Agent not found in thread project' }, 404)
      }
    }

    let plannedWorkspace: { readonly subpath?: string; readonly createDir?: string } = {}
    try {
      plannedWorkspace = await planThreadCreateLocalSubpathAsync(project, parsed.data)
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
    }
    const localWorkspaceSubpath = plannedWorkspace.subpath

    const thread = repository.createThread({ ...parsed.data, localWorkspaceSubpath })
    if (localWorkspaceSubpath && project.repos[0]) {
      const targetAbs =
        plannedWorkspace.createDir ?? join(project.repos[0].path, localWorkspaceSubpath)
      try {
        await ensureLocalThreadWorkspaceAsync(
          paths,
          thread.id,
          targetAbs,
          basename(targetAbs),
          Boolean(plannedWorkspace.createDir),
          project.repos[0].path
        )
      } catch (error) {
        deps.db?.prepare('DELETE FROM threads WHERE id = ?').run(thread.id)
        return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
      }
    }
    void deps.artifactService?.captureBaselineAsync(project, thread).catch(() => {})
    // Untitled threads are Desktop UI drafts; broadcasting them leaks empty drafts into the sidebar.
    if (parsed.data.title !== undefined) {
      broadcast({ kind: 'thread_updated', thread })
    }
    return c.json({ thread }, 201)
  })
}
