import type { AgentTurnInput } from '@cowoo/agent-engine'
import { WOO_AGENT_ID, formatThreadLink, type Message, type UnifiedAgentEvent } from '@cowoo/shared'
import { expect, it, vi } from 'vitest'
import { scriptAcceptanceEngine } from './woo-acceptance-fixtures.js'
import {
  wooMessagesPath,
  profilePath,
  withRunningDaemon,
  turnCredentials,
  turnRequest,
  toolResult,
  tool,
  createProject
} from './woo-acceptance-daemon.js'

const learn = (
  input: AgentTurnInput,
  text: string,
  ids: string[],
  options: { strength?: 'explicit' | 'inferred'; oneOff?: boolean; sensitive?: boolean } = {}
) =>
  tool<{ status: string; entry?: { id: string; evidenceRefs: string[] } }>(
    input,
    'woo_learn_preference',
    { text, messageIds: ids, strength: 'explicit', oneOff: false, sensitive: false, ...options }
  )

it('learns, explains, corrects and forgets preferences with authenticated engine turns', async () => {
  await withRunningDaemon(async (harness) => {
    const { request, history, waitForMessage } = harness
    const shared = 'C14 standing preference: lead with conclusions.'
    const corrected = 'C14 corrected preference: lead with evidence.'
    const inferred = 'C14 repeated preference: show named owners.'
    const privateFact = 'C14 confidential background: project Coral.'
    const oneOff = 'C14 one-off instruction: use uppercase today.'
    const agentSuggestion = 'C14 agent-authored suggestion.'
    const unauthorized = 'C14 unauthorized proposed preference.'
    const firstPrompt = `${shared} ${oneOff}`
    const nativeSessionId = 'c14-profile-owner'

    const sites = [await createProject(harness, 'Website'), await createProject(harness, 'Desktop')]
    const messagePaths = sites.map(({ thread }) => `/api/threads/${thread.id}/messages`)
    const ownerId = async (path: string, content: string) => {
      const item = (await history(path)).find(
        (message) => message.senderType === 'user' && message.content === content
      )
      expect(item).toBeDefined()
      return item!.id
    }
    let firstId = ''
    let sharedId = ''
    let correctedId = ''
    let privateId = ''
    const checks: string[] = []
    const failures: unknown[] = []
    const scenario = async function* (input: AgentTurnInput): AsyncIterable<UnifiedAgentEvent> {
      try {
        const { caller } = turnCredentials(input)
        if (caller.agentId !== WOO_AGENT_ID) {
          expect(input.systemContext).toContain(shared)
          expect(input.systemContext + input.prompt).not.toContain(privateFact)
          const manifest = await turnRequest<{ tools: { name: string }[] }>(
            input,
            '/api/woo/actions/list',
            {}
          )
          expect(manifest.tools.map(({ name }) => name)).not.toContain('woo_learn_preference')
          expect(await toolResult(input, 'woo_list_preferences')).toMatchObject({ isError: true })
          expect(
            await toolResult(input, 'woo_learn_preference', {
              text: unauthorized,
              strength: 'explicit',
              oneOff: false,
              sensitive: false,
              messageIds: [firstId]
            })
          ).toMatchObject({ isError: true })
          await tool(input, 'send_message', { text: agentSuggestion })
          checks.push(caller.threadId)
        } else if (input.prompt.endsWith(firstPrompt)) {
          const manifest = await turnRequest<{ tools: { name: string }[] }>(
            input,
            '/api/woo/actions/list',
            {}
          )
          expect(manifest.tools.map(({ name }) => name)).toEqual(
            expect.arrayContaining([
              'woo_learn_preference',
              'woo_explain_preference',
              'woo_correct_preference',
              'woo_forget_preference'
            ])
          )
          firstId = await ownerId(wooMessagesPath, firstPrompt)
          const result = await learn(input, shared, [firstId])
          expect(result).toMatchObject({ status: 'recorded', entry: { evidenceRefs: [firstId] } })
          sharedId = result.entry!.id
          expect(await learn(input, shared, [firstId])).toMatchObject({
            status: 'ignored',
            reason: 'duplicate'
          })
          expect(await learn(input, oneOff, [firstId], { oneOff: true })).toMatchObject({
            status: 'ignored',
            reason: 'one_off'
          })
          expect(
            await tool(input, 'woo_explain_preference', { preferenceId: sharedId })
          ).toMatchObject({
            text: shared,
            evidenceRefs: [firstId]
          })
          checks.push('learned and explained')
          yield { type: 'session_init', nativeSessionId }
        } else if (input.prompt.endsWith(privateFact)) {
          const evidence = await ownerId(wooMessagesPath, privateFact)
          const result = await learn(input, privateFact, [evidence], { sensitive: true })
          expect(result).toMatchObject({
            status: 'recorded',
            entry: { target: 'private', evidenceRefs: [evidence] }
          })
          privateId = result.entry!.id
          checks.push('private preference recorded')
        } else if (input.prompt.endsWith(corrected)) {
          const projectEvidence = await Promise.all(
            messagePaths.map((path) => ownerId(path, inferred))
          )
          expect(
            await learn(input, inferred, [projectEvidence[0]!], { strength: 'inferred' })
          ).toMatchObject({
            status: 'pending',
            reason: 'needs_repetition'
          })
          expect(
            await learn(input, inferred, [projectEvidence[0]!], { strength: 'inferred' })
          ).toMatchObject({
            status: 'pending',
            reason: 'needs_repetition'
          })
          expect(
            await learn(input, inferred, [projectEvidence[1]!], { strength: 'inferred' })
          ).toMatchObject({
            status: 'recorded',
            entry: { evidenceRefs: expect.arrayContaining(projectEvidence) }
          })
          const suggestion = (await history(messagePaths[0]!)).find(
            (item) => item.content === agentSuggestion
          )!
          expect(suggestion.senderType).toBe('agent')
          expect(await learn(input, agentSuggestion, [suggestion.id])).toMatchObject({
            status: 'ignored',
            reason: 'no_user_evidence'
          })
          const result = await tool<{ entry: { id: string } }>(input, 'woo_correct_preference', {
            preferenceId: sharedId,
            text: corrected
          })
          correctedId = result.entry.id
          expect(
            await tool(input, 'woo_explain_preference', { preferenceId: correctedId })
          ).toMatchObject({
            text: corrected,
            correctedAt: expect.any(String),
            supersedes: sharedId,
            evidenceRefs: [firstId]
          })
          expect(await learn(input, shared, [firstId])).toMatchObject({
            status: 'ignored',
            reason: 'blocked_evidence'
          })
          expect(
            await tool(input, 'woo_explain_preference', { preferenceId: privateId })
          ).toMatchObject({
            text: privateFact,
            target: 'private'
          })
          checks.push('corrected and verified source boundaries')
        } else {
          expect(input.resumeHandle?.nativeSessionId).toBe(nativeSessionId)
          expect(input.systemContext).toContain(inferred)
          expect(input.systemContext + input.prompt).not.toContain(shared)
          expect(input.systemContext + input.prompt).not.toContain(corrected)
          const correctedEvidence = await ownerId(wooMessagesPath, corrected)
          expect(await learn(input, corrected, [correctedEvidence])).toMatchObject({
            status: 'ignored',
            reason: 'blocked_evidence'
          })
          expect(await tool(input, 'woo_forget_preference', { preferenceId: privateId })).toEqual({
            forgotten: true
          })
          expect(JSON.stringify(await tool(input, 'woo_list_preferences'))).not.toContain(
            privateFact
          )
          expect(
            await learn(input, privateFact, [await ownerId(wooMessagesPath, privateFact)], {
              sensitive: true
            })
          ).toMatchObject({ status: 'ignored', reason: 'blocked_evidence' })
          checks.push('forgotten on native resume')
        }
        if (caller.agentId === WOO_AGENT_ID) {
          yield { type: 'message_delta', text: `C14 receipt: ${checks.at(-1)}` }
        }
        yield { type: 'turn_complete' }
      } catch (error) {
        failures.push(error)
        throw error
      }
    }
    const runTurn = scriptAcceptanceEngine(...Array.from({ length: 6 }, () => scenario))
    const wooTurn = async (content: string, expected: string) => {
      await request(wooMessagesPath, 'POST', { content }, 201)
      await vi.waitFor(
        () => {
          expect(failures).toEqual([])
          expect(checks).toContain(expected)
        },
        { timeout: 4000 }
      )
      await waitForMessage(wooMessagesPath, `C14 receipt: ${expected}`)
    }

    await wooTurn(firstPrompt, 'learned and explained')
    await wooTurn(privateFact, 'private preference recorded')
    expect((await request(profilePath)).content).toContain(shared)
    expect((await request(profilePath)).content).not.toContain(privateFact)
    for (const [index, { manager }] of sites.entries()) {
      await request(
        messagePaths[index]!,
        'POST',
        { content: inferred, targetAgentId: manager.id },
        201
      )
      await waitForMessage(messagePaths[index]!, agentSuggestion)
      expect(JSON.stringify(await history(messagePaths[index]!))).not.toContain(privateFact)
    }
    await wooTurn(corrected, 'corrected and verified source boundaries')
    const profile = await request(profilePath)
    expect(profile.content).toContain(corrected)
    expect(profile.content).not.toContain(shared)
    expect(profile.content).not.toContain(oneOff)
    expect(profile.content).not.toContain(unauthorized)
    await request(profilePath, 'PUT', {
      content: profile.content
        .split('\n')
        .filter((line: string) => !line.includes(corrected))
        .join('\n'),
      expectedVersion: profile.version
    })
    await wooTurn('Continue with the current profile.', 'forgotten on native resume')
    expect((await request(profilePath)).content).toContain(inferred)
    expect((await request(profilePath)).content).not.toContain(corrected)
    expect(runTurn).toHaveBeenCalledTimes(6)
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
