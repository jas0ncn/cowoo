import type { AgentTurnInput } from '@cowoo/agent-engine'
import { CHIEF_AGENT_ID, type UnifiedAgentEvent } from '@cowoo/shared'
import { expect, it } from 'vitest'
import {
  chiefMessagesPath,
  createProject,
  profilePath,
  tool,
  turnCredentials,
  withRunningDaemon
} from './chief-acceptance-daemon.js'
import { scriptAcceptanceEngine } from './chief-acceptance-fixtures.js'

it('preserves the effective profile on Chief and project owner session resumes after over-limit saves', async () => {
  await withRunningDaemon(async (harness) => {
    const { request, waitForMessage } = harness
    const { manager, thread } = await createProject(harness, 'Owner profile')
    const projectPath = `/api/threads/${thread.id}/messages`
    const lines = Array.from({ length: 60 }, (_, index) => `Effective preference ${index + 1}.`)
    const forty = lines.slice(0, 40).join('\n')
    const sixty = lines.join('\n')
    const exactChars = `Latest valid preference. ${'🟢'.repeat(3975)}`
    expect([...exactChars]).toHaveLength(4000)
    const overLines = `${sixty}\nUnapplied preference: too many lines.`
    const overChars = `${exactChars}🔴`
    const save = async (content: string, status = 200) =>
      request(
        profilePath,
        'PUT',
        { content, expectedVersion: (await request(profilePath)).version },
        status
      )
    expect(await save(forty)).toMatchObject({
      status: 'saved',
      measure: { lines: 40, needsCompaction: true, overLimit: false }
    })
    const validLines = await save(sixty)
    expect(validLines).toMatchObject({ status: 'saved', measure: { lines: 60, overLimit: false } })

    const cycles = [
      { text: 'Start', valid: lines[59], invalid: 'Unapplied preference' },
      { text: 'Resume after line overflow', valid: lines[59], invalid: 'Unapplied preference' },
      { text: 'Resume after character overflow', valid: 'Latest valid preference.', invalid: '🔴' }
    ]
    const participants = [
      { id: CHIEF_AGENT_ID, path: chiefMessagesPath },
      { id: manager.id, path: projectPath }
    ]
    const run = scriptAcceptanceEngine(
      ...cycles.flatMap(({ text, valid, invalid }, index) =>
        participants.map(
          ({ id }) =>
            async function* (input: AgentTurnInput): AsyncIterable<UnifiedAgentEvent> {
              expect(turnCredentials(input).caller.agentId).toBe(id)
              expect(input.prompt).toContain(text)
              expect(input.systemContext).toContain(valid)
              expect(input.systemContext + input.prompt).not.toContain(invalid)
              if (index === 2) expect(input.systemContext).not.toContain(lines[59])
              const nativeSessionId = `profile-resume-${id}`
              if (index) expect(input.resumeHandle?.nativeSessionId).toBe(nativeSessionId)
              else yield { type: 'session_init', nativeSessionId }
              const completion = `Completed: ${text}`
              if (id === CHIEF_AGENT_ID) yield { type: 'message_delta', text: completion }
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
            ...(id === CHIEF_AGENT_ID ? {} : { targetAgentId: id })
          },
          201
        )
        await waitForMessage(path, `Completed: ${content}`)
      }
    }

    await send(cycles[0]!.text)
    expect(await save(overLines, 422)).toMatchObject({
      status: 'draft',
      measure: { lines: 61, overLimit: true, reason: 'lines' }
    })
    expect(await request(profilePath)).toMatchObject({
      content: sixty,
      draft: overLines,
      effectiveVersion: validLines.version
    })
    await send(cycles[1]!.text)

    const validChars = await save(exactChars)
    expect(validChars).toMatchObject({
      status: 'saved',
      measure: { chars: 4000, overLimit: false }
    })
    expect(await save(overChars, 422)).toMatchObject({
      status: 'draft',
      measure: { chars: 4001, overLimit: true, reason: 'chars' }
    })
    expect(await request(profilePath)).toMatchObject({
      content: exactChars,
      draft: overChars,
      effectiveVersion: validChars.version
    })
    await send(cycles[2]!.text)
    expect(run).toHaveBeenCalledTimes(6)
  })
}, 20000)
