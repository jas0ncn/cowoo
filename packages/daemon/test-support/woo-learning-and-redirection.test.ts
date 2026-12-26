import { runCowooCli } from '@cowoo/cli'
import type { AgentTurnInput } from '@cowoo/agent-engine'
import { WOO_AGENT_ID, formatThreadLink, type Message, type UnifiedAgentEvent } from '@cowoo/shared'
import { expect, it, vi } from 'vitest'
import { scriptAcceptanceEngine } from './woo-acceptance-fixtures.js'
import {
  wooMessagesPath,
  withRunningDaemon,
  turnCredentials,
  turnRequest,
  toolResult,
  tool,
  createProject
} from './woo-acceptance-daemon.js'

it('binds knowledge changes to authenticated owner requests and keeps them out of project turns', async () => {
  await withRunningDaemon(async (harness) => {
    const { request, waitForMessage } = harness
    const { settings } = await request('/api/settings/woo')
    await request('/api/settings/woo', 'PUT', { ...settings, permissionMode: 'full-access' })
    const { thread, manager } = await createProject(harness, 'Privacy')
    const secret = 'I work on Project Coral'
    const replacement = 'I work on Project Pine'
    let id = ''
    const path = '/api/memories'
    const steps = [
      'Remember ' + secret,
      'Replace ' + secret + ' with ' + replacement,
      'Forget ' + replacement,
      'Continue'
    ]
    const run = scriptAcceptanceEngine(
      ...steps.map(
        (_, index) =>
          async function* (input: AgentTurnInput): AsyncIterable<UnifiedAgentEvent> {
            const op = { operationId: 'op' + index, revision: index }
            if (index === 0) {
              const { origin, token } = turnCredentials(input)
              let output = '',
                error = ''
              const code = await runCowooCli(
                ['memory', 'learn', '--stdin', '--json'],
                {
                  stdout: (s) => (output += s),
                  stderr: (s) => (error += s),
                  stdin: JSON.stringify({
                    operationId: 'save',
                    draft: { title: 'Work', content: secret, kind: 'fact', form: 'fact' }
                  })
                },
                { env: { COWOO_TURN_TOKEN: token, COWOO_DAEMON_URL: origin } }
              )
              expect(code, error).toBe(0)
              const data = JSON.parse(output)
              id = data.id
              expect(data.status).toBe('recorded')
            } else if (index === 1) {
              expect(input.systemContext).toContain(secret)
              await turnRequest(input, path + '/' + id + '/correct', {
                ...op,
                patch: { content: replacement }
              })
            } else if (index === 2) {
              expect(input.systemContext).toContain(replacement)
              expect(input.resumeHandle).toBeUndefined()
              await turnRequest(input, path + '/' + id + '/forget', op)
            } else {
              expect(input.resumeHandle).toBeUndefined()
              expect(input.prompt + input.systemContext).not.toContain(replacement)
              expect(input.prompt + input.systemContext).not.toContain(secret)
            }
            yield { type: 'session_init', nativeSessionId: 'owner-' + index }
            yield { type: 'message_delta', text: 'Completed step ' + index }
            yield { type: 'turn_complete' }
          }
      ),
      async function* (input: AgentTurnInput): AsyncIterable<UnifiedAgentEvent> {
        const { origin, token } = turnCredentials(input)
        expect(input.systemContext).not.toContain(secret)
        const res = await fetch(origin + path + '/' + id, {
          headers: { Authorization: 'Bearer ' + token }
        })
        expect(res.status).toBe(404)
        await tool(input, 'send_message', { text: 'Private fact unavailable' })
        yield { type: 'turn_complete' }
      }
    )
    for (const [index, content] of steps.entries()) {
      await request(wooMessagesPath, 'POST', { content }, 201)
      await waitForMessage(wooMessagesPath, 'Completed step ' + index)
    }
    expect((await request(path)).items).toEqual([])
    const messages = '/api/threads/' + thread.id + '/messages'
    await request(messages, 'POST', { content: 'Review', targetAgentId: manager.id }, 201)
    await waitForMessage(messages, 'Private fact unavailable')
    expect(run).toHaveBeenCalledTimes(5)
  })
}, 20000)

it('prevents a late result from dispatching work after the owner redirects the same thread', async () => {
  await withRunningDaemon(async (harness) => {
    const { request, history, waitForMessage } = harness
    const { project, manager } = await createProject(harness, 'Website redirection')
    const { thread } = await request(
      `/api/projects/${project.id}/threads`,
      'POST',
      {
        title: 'Home redesign'
      },
      201
    )
    const path = `/api/threads/${thread.id}/messages`
    const projectThreadsPath = `/api/projects/${project.id}/threads`
    const projectThreadIds = async () =>
      (await request(projectThreadsPath)).threads.map(({ id }: { id: string }) => id).toSorted()
    const beforeThreadIds = await projectThreadIds()
    const link = formatThreadLink(project.id, thread.id)
    const oldGoal = 'C14: Polish the website visuals.'
    const newGoal = 'C14: Stop polish and collect beta signups.'
    const oldResult = 'C14 old visual proposal after redirection.'
    const newResult = 'C14 new signup scope confirmed.'
    const obsoleteDispatch = 'C14 obsolete work must not be dispatched.'
    const oldRunning = Promise.withResolvers<void>()
    const releaseOld = Promise.withResolvers<void>()
    const newAcknowledged = Promise.withResolvers<void>()
    const dispatches = new Map<string, { messageId: string; handoffId: string }>()
    const workerInputs: AgentTurnInput[] = []
    const rejected: string[] = []
    const failures: unknown[] = []

    let priorRevision = ''
    const dispatchArgs = async (input: AgentTurnInput, goal: string, operationKey: string) => {
      const destination = await tool<{ revision: string }>(input, 'woo_inspect_destination', {
        link,
        agentId: manager.id
      })
      if (goal === oldGoal) priorRevision = destination.revision
      return { link, agentId: manager.id, revision: destination.revision, text: goal, operationKey }
    }

    async function* exercise(input: AgentTurnInput): AsyncIterable<UnifiedAgentEvent> {
      try {
        const { caller } = turnCredentials(input)
        if (caller.agentId !== WOO_AGENT_ID) {
          workerInputs.push(input)
          if (workerInputs.length === 1) {
            yield { type: 'session_init', nativeSessionId: 'c14-redirection-worker' }
            oldRunning.resolve()
            await releaseOld.promise
            await tool(input, 'send_message', {
              text: oldResult,
              reply_to: dispatches.get(oldGoal)!.messageId
            })
          } else {
            expect(workerInputs).toHaveLength(2)
            await tool(input, 'send_message', {
              text: newResult,
              reply_to: dispatches.get(newGoal)!.messageId
            })
          }
        } else if (input.prompt.includes('Internal asynchronous work report')) {
          if (input.prompt.includes(oldResult)) {
            expect(
              await toolResult(input, 'woo_inspect_destination', { link, agentId: manager.id })
            ).toMatchObject({ isError: true })
            const priorWork = await tool<{ dispatches: { messageId: string }[] }>(
              input,
              'woo_list_dispatches',
              {}
            )
            expect(priorWork.dispatches.length).toBeGreaterThan(0)
            expect(
              await toolResult(input, 'woo_cancel_dispatch', {
                messageId: priorWork.dispatches[0]!.messageId
              })
            ).toMatchObject({ isError: true })
            expect(await toolResult(input, 'woo_match_agents', {})).toMatchObject({ isError: true })
            expect(priorRevision).toBeTruthy()
            const attempt = await toolResult(input, 'woo_dispatch_work', {
              link,
              agentId: manager.id,
              revision: priorRevision,
              text: obsoleteDispatch,
              operationKey: 'late-result-new-operation'
            })
            expect(attempt).toMatchObject({
              isError: true,
              content: [{ text: expect.stringContaining('Action unavailable for this turn') }]
            })
            expect(
              await toolResult(input, 'send_message', { text: obsoleteDispatch })
            ).toMatchObject({ isError: true })
            rejected.push(oldResult)
          } else if (input.prompt.includes(newResult)) {
            await tool(input, 'publish_woo_update', {
              text: 'C14 confirmed the new signup goal.'
            })
            newAcknowledged.resolve()
          }
        } else {
          const isRedirect = input.prompt.endsWith(newGoal)
          const goal = isRedirect ? newGoal : oldGoal
          expect(input.prompt.endsWith(goal)).toBe(true)
          const result = await tool<{ messageId: string; handoffId: string }>(
            input,
            'woo_dispatch_work',
            await dispatchArgs(input, goal, isRedirect ? 'new-goal' : 'old-goal')
          )
          if (isRedirect) expect(result).toMatchObject({ handoffStatus: 'queued', replies: [] })
          dispatches.set(goal, result)
          yield { type: 'session_init', nativeSessionId: 'c14-redirection-woo' }
          yield {
            type: 'message_delta',
            text: isRedirect ? 'C14 new goal published.' : 'C14 original goal published.'
          }
        }
        yield { type: 'turn_complete' }
      } catch (error) {
        failures.push(error)
        throw error
      }
    }

    scriptAcceptanceEngine(...Array.from({ length: 6 }, () => exercise))
    try {
      await request(wooMessagesPath, 'POST', { content: oldGoal }, 201)
      const oldReceipt = await waitForMessage(wooMessagesPath, 'C14 original goal published.')
      await oldRunning.promise
      const { userMessage: redirected } = (await request(
        wooMessagesPath,
        'POST',
        {
          content: newGoal,
          quote: {
            scope: 'message',
            sourceMessageId: oldReceipt.id,
            parts: [{ messageId: oldReceipt.id, text: oldReceipt.content }]
          }
        },
        201
      )) as { userMessage: Message }
      await waitForMessage(wooMessagesPath, 'C14 new goal published.')
      expect(workerInputs).toHaveLength(1)
      releaseOld.resolve()
      await vi.waitFor(
        () => {
          expect(failures).toEqual([])
          expect(workerInputs).toHaveLength(2)
        },
        { timeout: 4000 }
      )
      await waitForMessage(path, oldResult)
      await waitForMessage(path, newResult)
      const confirmed = await waitForMessage(wooMessagesPath, 'C14 confirmed the new signup goal.')
      await newAcknowledged.promise
      expect(confirmed.replyToMessageId).toBe(redirected.id)
      expect(workerInputs[1]?.resumeHandle?.nativeSessionId).toBe('c14-redirection-worker')
      expect(rejected).toEqual([oldResult])
      const publicMessages = await history(path)
      expect(publicMessages).toContainEqual(
        expect.objectContaining({
          content: oldResult,
          replyToMessageId: dispatches.get(oldGoal)!.messageId
        })
      )
      expect(publicMessages).toContainEqual(
        expect.objectContaining({
          content: newResult,
          replyToMessageId: dispatches.get(newGoal)!.messageId
        })
      )
      expect(JSON.stringify(publicMessages)).not.toContain(obsoleteDispatch)
      expect(
        (await request(`/api/threads/${thread.id}/handoffs`)).handoffs
          .map(({ id }: { id: string }) => id)
          .toSorted()
      ).toEqual([...dispatches.values()].map(({ handoffId }) => handoffId).toSorted())
      expect(await projectThreadIds()).toEqual(beforeThreadIds)
      expect(failures).toEqual([])
    } finally {
      releaseOld.resolve()
    }
  })
}, 15000)
