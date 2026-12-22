import { randomUUID } from 'node:crypto'
import { basename, join } from 'node:path'
import { formatThreadLink, type Message } from '@cowoo/shared'
import { withTransaction } from '../db/row-mappers.js'
import { insertAgentPublication } from '../chat/messages/agent-publication.js'
import { insertMessageRow } from '../chat/messages/thread-message-store.js'
import {
  ensureLocalThreadWorkspaceAsync,
  planThreadCreateLocalSubpathAsync
} from '../workspace/thread-local-workspace-async.js'
import { CreateAgentThreadToolInputSchema } from './cowoo-mcp-contract.js'
import type { CowooMcpCallerContext, CowooMcpExecutorDeps } from './cowoo-mcp-tool-executor.js'

export async function createAgentThread(
  deps: CowooMcpExecutorDeps,
  caller: CowooMcpCallerContext,
  args: unknown,
  invocationId?: string
) {
  const { db, repository } = deps
  const originId = deps.getActiveTurnTrigger?.(caller)
  const source = repository?.getThreadById(caller.threadId)
  const origin =
    originId &&
    db
      .prepare(`SELECT 1 FROM messages WHERE id = ? AND thread_id = ?
    AND sender_type = 'user' AND turn_anchor = 0`)
      .get(originId, caller.threadId)
  if (!repository || !source || source.projectId !== caller.projectId || !origin || !originId) {
    throw new Error('Creating a thread requires an explicit request from the user in this turn.')
  }

  const input = CreateAgentThreadToolInputSchema.parse(args)
  const previous =
    invocationId &&
    (db
      .prepare(`SELECT created_thread_id FROM agent_thread_creations
    WHERE source_turn_id = ? AND invocation_id = ?`)
      .get(caller.sourceMessageId, invocationId) as { created_thread_id: string } | undefined)
  if (previous) {
    const thread = repository.getThreadById(previous.created_thread_id)
    if (!thread) throw new Error('The thread created by this invocation was deleted.')
    return {
      thread_id: thread.id,
      title: thread.title,
      link: formatThreadLink(thread.projectId, thread.id),
      ...(thread.localWorkspaceSubpath
        ? { local_workspace_subpath: thread.localWorkspaceSubpath }
        : {})
    }
  }

  const project = repository.getProjectById(caller.projectId)
  if (!project) throw new Error('Project not found.')

  const roster = repository.listProjectAgents(caller.projectId)
  const agent = roster.find(({ id }) => id === caller.agentId)
  if (!agent) throw new Error('The creating agent is unavailable in this project.')

  const plannedWorkspace =
    input.subdir !== undefined
      ? await planThreadCreateLocalSubpathAsync(project, {
          localWorkspace: {
            mode: input.create_subdir ? 'create' : 'existing',
            path: input.subdir
          }
        })
      : {}
  const localWorkspaceSubpath = plannedWorkspace.subpath

  const created = withTransaction(db, () => {
    const thread = repository.createThread({
      projectId: caller.projectId,
      title: input.title,
      localWorkspaceSubpath
    })
    const notice: Message = {
      id: randomUUID(),
      threadId: thread.id,
      senderType: 'system',
      senderAgentId: null,
      targetAgentId: null,
      content: '',
      steps: [],
      status: 'done',
      usage: null,
      createdAt: thread.createdAt,
      completedAt: thread.createdAt,
      threadOrigin: {
        projectId: caller.projectId,
        sourceThreadId: source.id,
        sourceMessageId: originId,
        sourceTitle: source.title,
        sourceIsDirect: Boolean(source.directAgentId),
        agentId: agent.id,
        agentName: agent.name
      }
    }
    insertMessageRow(db, notice)
    db.prepare('UPDATE messages SET thread_origin_json = ? WHERE id = ?').run(
      JSON.stringify(notice.threadOrigin),
      notice.id
    )

    const publications = (input.opening_messages ?? []).map((text) =>
      insertAgentPublication(
        db,
        {
          threadId: thread.id,
          turnId: caller.sourceMessageId,
          agentId: caller.agentId,
          text,
          now: thread.createdAt
        },
        roster
      )
    )

    if (invocationId) {
      db.prepare('INSERT INTO agent_thread_creations VALUES (?, ?, ?)').run(
        caller.sourceMessageId,
        invocationId,
        thread.id
      )
    }
    return { thread, notice, publications }
  })

  const { thread, notice, publications } = created
  if (localWorkspaceSubpath && project.repos[0] && deps.paths) {
    const targetAbs =
      plannedWorkspace.createDir ?? join(project.repos[0].path, localWorkspaceSubpath)
    try {
      await ensureLocalThreadWorkspaceAsync(
        deps.paths,
        thread.id,
        targetAbs,
        basename(targetAbs),
        Boolean(plannedWorkspace.createDir),
        project.repos[0].path
      )
    } catch (error) {
      withTransaction(db, () => {
        db.prepare('DELETE FROM agent_thread_creations WHERE created_thread_id = ?').run(thread.id)
        db.prepare('DELETE FROM threads WHERE id = ?').run(thread.id)
      })
      throw error
    }
  }
  void deps.artifactService?.captureBaselineAsync(project, thread).catch(() => {})
  deps.onThreadCreated?.(repository.getThreadById(thread.id) ?? thread)
  deps.onMessagePublished?.(notice)
  for (const { message, delivery } of publications) {
    deps.onMessagePublished?.(message)
    if (delivery) deps.onHandoffQueued?.(delivery)
  }
  if (publications.some(({ delivery }) => delivery)) deps.onPublicDeliveriesCommitted?.(thread.id)
  return {
    thread_id: thread.id,
    title: thread.title,
    link: formatThreadLink(thread.projectId, thread.id),
    ...(thread.localWorkspaceSubpath
      ? { local_workspace_subpath: thread.localWorkspaceSubpath }
      : {})
  }
}
