import type { AgentTurnInput } from '@cowoo/agent-engine'
import { CHIEF_AGENT_ID, type UnifiedAgentEvent } from '@cowoo/shared'
import { chmod, mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import {
  chiefMessagesPath,
  tool,
  turnCredentials,
  withRunningDaemon
} from './chief-acceptance-daemon.js'
import { scriptAcceptanceEngine } from './chief-acceptance-fixtures.js'

const settingsPath = '/api/settings/chief'

interface ProvisionedProject {
  projectId: string
  managerId: string
  directory: string
  reused: boolean
}

function projectArgs(name: string) {
  return { name, operationKey: 'create-project' }
}

it('links a new project, team and task to the executor reply and the original owner request', async () => {
  await withRunningDaemon(async ({ request, history, waitForMessage }, home) => {
    const initial = (await request(settingsPath)).settings
    const root = join(await realpath(home), 'projects')
    await request(settingsPath, 'PUT', { ...initial, projectDirectory: root })

    const assignment =
      'Build and deliver the studio website. Create a project and assign a builder.'
    const instructions = 'Build the first studio landing page.'
    const reply = 'Landing page built. The preview passed the local checks.'
    const update = 'The builder delivered the studio landing page.'
    const name = 'Studio Website'
    const dispatchReady = Promise.withResolvers<{ messageId: string; agentId: string }>()
    let created: ProvisionedProject | undefined
    let taskId: string | undefined

    async function* provision(input: AgentTurnInput): AsyncIterable<UnifiedAgentEvent> {
      expect(input.prompt).toContain(assignment)
      expect(turnCredentials(input).caller.agentId).toBe(CHIEF_AGENT_ID)
      const args = projectArgs(name)
      const project = await tool<ProvisionedProject>(input, 'chief_create_work_project', args)
      created = project
      expect(project.reused).toBe(false)
      expect(await tool(input, 'chief_create_work_project', args)).toEqual({
        ...project,
        reused: true
      })
      const teamArgs = {
        projectId: project.projectId,
        roles: [
          {
            name: 'Builder',
            engine: 'claude',
            scope_summary: 'Build and check the studio landing page.',
            identity_md: 'You own the implementation and local verification of the landing page.'
          }
        ],
        operationKey: 'build-team'
      }
      const [builder] = await tool<{ agentId: string; name: string; created: boolean }[]>(
        input,
        'chief_ensure_work_team',
        teamArgs
      )
      expect(builder).toMatchObject({ name: 'Builder', created: true })
      expect(await tool(input, 'chief_ensure_work_team', teamArgs)).toEqual([
        { ...builder, created: false }
      ])
      const threadArgs = {
        projectId: project.projectId,
        title: 'Landing page',
        operationKey: 'create-task'
      }
      const task = await tool<{ threadId: string; link: string }>(
        input,
        'chief_create_work_thread',
        threadArgs
      )
      taskId = task.threadId
      expect(await tool(input, 'chief_create_work_thread', threadArgs)).toEqual({
        ...task,
        reused: true
      })
      const target = { link: task.link, agentId: builder!.agentId }
      const { revision } = await tool<{ revision: string }>(
        input,
        'chief_inspect_destination',
        target
      )
      const dispatch = await tool<{ messageId: string; agentId: string }>(
        input,
        'chief_dispatch_work',
        { ...target, revision, text: instructions, operationKey: 'assign-builder' }
      )
      expect(dispatch).toMatchObject({
        agentId: builder!.agentId,
        projectId: project.projectId,
        threadId: taskId,
        local: 'published',
        handoffStatus: 'queued',
        replies: []
      })
      dispatchReady.resolve(dispatch)
      yield { type: 'message_delta', text: 'Assigned the landing page to Builder.' }
      yield { type: 'turn_complete' }
    }

    const run = scriptAcceptanceEngine(
      async function* (input) {
        expect(input.prompt).toContain('I might want a studio website someday.')
        yield { type: 'message_delta', text: 'What would the studio website need?' }
        yield { type: 'turn_complete' }
      },
      provision,
      async function* (input) {
        const dispatch = await dispatchReady.promise
        expect(turnCredentials(input).caller).toMatchObject({
          agentId: dispatch.agentId,
          threadId: taskId
        })
        expect(input.prompt).toContain(instructions)
        await tool(input, 'send_message', { text: reply, reply_to: dispatch.messageId })
        yield { type: 'turn_complete' }
      },
      async function* (input) {
        expect(input.prompt).toContain(reply)
        const { messageId } = await dispatchReady.promise
        expect(await tool(input, 'chief_read_dispatch_receipt', { messageId })).toMatchObject({
          messageId,
          local: 'published',
          replies: [{ messageId: expect.any(String) }]
        })
        await tool(input, 'publish_chief_update', { text: update })
        yield { type: 'turn_complete' }
      }
    )

    await request(
      chiefMessagesPath,
      'POST',
      { content: 'I might want a studio website someday.' },
      201
    )
    await waitForMessage(chiefMessagesPath, 'What would the studio website need?')
    expect((await request('/api/projects')).projects).toEqual([])

    const { userMessage } = await request(chiefMessagesPath, 'POST', { content: assignment }, 201)
    await waitForMessage(chiefMessagesPath, 'Assigned the landing page to Builder.')
    const ownerUpdate = await waitForMessage(chiefMessagesPath, update)
    expect(ownerUpdate.replyToMessageId).toBe(userMessage.id)
    const { projectId, managerId, directory } = created!
    const { messageId, agentId } = await dispatchReady.promise
    expect(dirname(directory)).toBe(root)
    expect((await request('/api/projects')).projects).toMatchObject([
      { id: projectId, name, managerAgentId: managerId, repos: [{ path: directory }] }
    ])
    expect((await request(`/api/projects/${projectId}/agents`)).agents).toHaveLength(2)
    const taskHistory = await history(`/api/threads/${taskId}/messages`)
    expect(taskHistory.filter((message) => message.id === messageId)).toMatchObject([
      { id: messageId, content: expect.stringContaining(instructions) }
    ])
    expect(taskHistory.filter((message) => message.content === reply)).toMatchObject([
      { senderAgentId: agentId, replyToMessageId: messageId }
    ])
    expect(run).toHaveBeenCalledTimes(4)
  })
}, 20000)

it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'keeps existing project paths and files when the new default directory collides or is unwritable',
  async () => {
    await withRunningDaemon(async ({ request, waitForMessage }, home) => {
      const root = await realpath(home)
      const previous = join(root, 'previous')
      const current = join(root, 'current')
      const collision = join(current, 'Existing-Site')
      const locked = join(root, 'locked')
      const sentinel = 'This file existed before changing the default.'
      await mkdir(collision, { recursive: true })
      await writeFile(join(collision, 'index.html'), sentinel)
      await mkdir(locked, { mode: 0o555 })

      const settings = (await request(settingsPath)).settings
      const changeRoot = (projectDirectory: string) =>
        request(settingsPath, 'PUT', { ...settings, projectDirectory })
      const successes: ProvisionedProject[] = []
      const create = async function* (input: AgentTurnInput): AsyncIterable<UnifiedAgentEvent> {
        successes.push(await tool(input, 'chief_create_work_project', projectArgs('Existing Site')))
        yield { type: 'message_delta', text: `Directory created ${successes.length}.` }
        yield { type: 'turn_complete' }
      }
      const recoveryNote =
        'The directory is not writable. Fix it or choose another default in Settings.'
      scriptAcceptanceEngine(create, create, async function* (input) {
        const blocked = await tool(input, 'chief_create_work_project', projectArgs('Blocked Site'))
        expect(blocked).toMatchObject({
          status: 'blocked',
          code: 'EACCES',
          path: expect.stringContaining(locked),
          followUpSaved: true,
          recovery: expect.stringContaining('choose a writable default')
        })
        yield { type: 'message_delta', text: recoveryNote }
        yield { type: 'turn_complete' }
      })

      try {
        await changeRoot(previous)
        await request(chiefMessagesPath, 'POST', { content: 'Create the original project.' }, 201)
        await waitForMessage(chiefMessagesPath, 'Directory created 1.')
        const original = successes[0]!
        expect(dirname(original.directory)).toBe(previous)
        await writeFile(join(original.directory, 'original.txt'), sentinel)

        await changeRoot(current)
        await request(
          chiefMessagesPath,
          'POST',
          { content: 'Create a separate project with the same name.' },
          201
        )
        await waitForMessage(chiefMessagesPath, 'Directory created 2.')
        const second = successes[1]!
        expect(second.projectId).not.toBe(original.projectId)
        expect(dirname(second.directory)).toBe(current)
        expect(second.directory).not.toBe(collision)
        expect((await readdir(current)).toSorted()).toEqual(
          [basename(collision), basename(second.directory)].toSorted()
        )
        expect(await readFile(join(collision, 'index.html'), 'utf8')).toBe(sentinel)
        expect(await readFile(join(original.directory, 'original.txt'), 'utf8')).toBe(sentinel)

        await changeRoot(locked)
        await expect(mkdir(join(locked, 'permission-probe'))).rejects.toMatchObject({
          code: 'EACCES'
        })
        const { userMessage } = await request(
          chiefMessagesPath,
          'POST',
          { content: 'Create the blocked project.' },
          201
        )
        await waitForMessage(chiefMessagesPath, recoveryNote)
        const followUps = await request('/api/chief/files/follow-ups')
        expect(followUps.content).toContain('## Create project: Blocked Site')
        expect(followUps.content).toContain(userMessage.id)
        expect(await readdir(locked)).toEqual([])
        const { projects } = await request('/api/projects')
        expect(projects).toHaveLength(2)
        expect(projects).toEqual(
          expect.arrayContaining(
            successes.map(({ projectId, directory }) =>
              expect.objectContaining({
                id: projectId,
                repos: [expect.objectContaining({ path: directory })]
              })
            )
          )
        )
      } finally {
        await chmod(locked, 0o700)
      }
    })
  },
  20000
)
