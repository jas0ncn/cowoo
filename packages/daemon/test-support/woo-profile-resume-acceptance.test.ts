import type { AgentTurnInput } from '@cowoo/agent-engine'
import { WOO_AGENT_ID, type UnifiedAgentEvent } from '@cowoo/shared'
import { expect, it } from 'vitest'
import {
  wooMessagesPath,
  createProject,
  profilePath,
  tool,
  turnCredentials,
  withRunningDaemon
} from './woo-acceptance-daemon.js'
import { scriptAcceptanceEngine } from './woo-acceptance-fixtures.js'

it('isolates owner preferences and resets only Woo after removal', async () => {
  await withRunningDaemon(async (harness) => {
    const { request, waitForMessage } = harness
    const { manager, thread } = await createProject(harness, 'Owner profile')
    const projectPath = `/api/threads/${thread.id}/messages`
    const save = async (about: string, status = 200) => {
      const { preferences, revision } = await request(profilePath)
      return request(
        profilePath,
        'PUT',
        { preferences: { ...preferences, about }, revision },
        status
      )
    }
    await save('Private preference')
    const cycles = ['Start', 'Resume after rejection', 'After removal']
    const participants = [
      { id: WOO_AGENT_ID, path: wooMessagesPath },
      { id: manager.id, path: projectPath }
    ]
    const run = scriptAcceptanceEngine(
      ...cycles.flatMap((text, index) =>
        participants.map(
          ({ id }) =>
            async function* (input: AgentTurnInput): AsyncIterable<UnifiedAgentEvent> {
              expect(turnCredentials(input).caller.agentId).toBe(id)
              expect(input.prompt).toContain(text)
              expect(input.systemContext.includes('Private preference')).toBe(
                id === WOO_AGENT_ID && index < 2
              )
              const nativeSessionId = `profile-resume-${id}`
              if (index === 1 || (index === 2 && id !== WOO_AGENT_ID)) {
                expect(input.resumeHandle?.nativeSessionId).toBe(nativeSessionId)
              } else {
                expect(input.resumeHandle).toBeUndefined()
                yield {
                  type: 'session_init',
                  nativeSessionId: index === 0 ? nativeSessionId : `fresh-${id}`
                }
              }
              const completion = `Completed: ${text}`
              if (id === WOO_AGENT_ID) yield { type: 'message_delta', text: completion }
              else await tool(input, 'send_message', { text: completion })
              yield { type: 'turn_complete' }
            }
        )
      )
    )
    const send = async (content: string) => {
      for (const { id, path } of participants) {
        await request(
          path,
          'POST',
          {
            content,
            ...(id === WOO_AGENT_ID ? {} : { targetAgentId: id })
          },
          201
        )
        await waitForMessage(path, `Completed: ${content}`)
      }
    }

    await send(cycles[0]!)
    await save('x'.repeat(1501), 400)
    await send(cycles[1]!)
    await save('')
    await send(cycles[2]!)
    expect(run).toHaveBeenCalledTimes(6)
  })
}, 20000)
