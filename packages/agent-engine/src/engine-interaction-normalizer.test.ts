import { describe, expect, it } from 'vitest'
import {
  InteractionWaiterMap,
  buildClaudeAskUserAnswers,
  buildCodexUserInputResponse,
  mapCodexApprovalDecision,
  parseAcpApprovalOptions,
  parseClaudeAskUserQuestions,
  parseCodexUserInputQuestions,
  selectAcpPermissionResponse
} from './engine-interaction-normalizer.js'

describe('engine-interaction-normalizer', () => {
  it('parses multi-question Claude AskUserQuestion and builds answer map', () => {
    const questions = parseClaudeAskUserQuestions({
      questions: [
        {
          header: 'Auth',
          question: 'Which auth strategy should we use?',
          multiSelect: false,
          options: [
            { label: 'JWT', description: 'Stateless bearer tokens' },
            { label: 'Session', description: 'HTTP-only cookies' }
          ]
        },
        {
          header: 'Features',
          question: 'Which features should be enabled?',
          multiSelect: true,
          options: [
            { label: 'Audit log', description: 'Track all writes' },
            { label: 'Rate limit', description: 'Protect endpoints' }
          ]
        }
      ]
    })

    expect(questions).toHaveLength(2)
    expect(questions[0]?.id).toBe('Which auth strategy should we use?')
    expect(questions[1]?.multiSelect).toBe(true)

    const answers = buildClaudeAskUserAnswers(questions, {
      kind: 'ask_user',
      answers: {
        'Which auth strategy should we use?': ['JWT'],
        'Which features should be enabled?': ['Audit log', 'Rate limit']
      }
    })
    expect(answers).toEqual({
      'Which auth strategy should we use?': 'JWT',
      'Which features should be enabled?': 'Audit log, Rate limit'
    })
  })

  it('parses Codex requestUserInput and builds Codex answer payload', () => {
    const questions = parseCodexUserInputQuestions({
      questions: [
        {
          id: 'db_choice',
          header: 'Database',
          question: 'Pick a database engine',
          isOther: true,
          isSecret: false,
          options: [{ label: 'SQLite', description: 'Zero-config local DB' }]
        },
        {
          id: 'api_key',
          header: 'Secret',
          question: 'Enter webhook secret',
          isOther: true,
          isSecret: true,
          options: null
        }
      ]
    })

    expect(questions).toHaveLength(2)
    expect(questions[1]?.isSecret).toBe(true)
    expect(questions[1]?.allowOther).toBe(true)

    const payload = buildCodexUserInputResponse(questions, {
      kind: 'ask_user',
      answers: {
        db_choice: ['SQLite'],
        api_key: ['top-secret']
      }
    })
    expect(payload).toEqual({
      answers: {
        db_choice: { answers: ['SQLite'] },
        api_key: { answers: ['top-secret'] }
      }
    })

    expect(mapCodexApprovalDecision({ kind: 'approval', decision: 'allow_once' })).toBe('accept')
    expect(mapCodexApprovalDecision({ kind: 'approval', decision: 'allow_session' })).toBe(
      'acceptForSession'
    )
    expect(mapCodexApprovalDecision({ kind: 'approval', decision: 'deny' })).toBe('decline')
  })

  it('preserves native ACP optionIds when selecting permission response', () => {
    const params = {
      options: [
        { optionId: 'opt-1', name: 'Allow once', kind: 'allow_once' },
        { optionId: 'opt-2', name: 'Always allow', kind: 'allow_always' },
        { optionId: 'opt-3', name: 'Reject', kind: 'reject_once' }
      ]
    }
    const parsed = parseAcpApprovalOptions(params)
    expect(parsed.map((o) => o.id)).toEqual(['opt-1', 'opt-2', 'opt-3'])
    expect(
      selectAcpPermissionResponse(params, {
        kind: 'approval',
        decision: 'allow_session',
        optionId: 'opt-2'
      })
    ).toEqual({ outcome: { outcome: 'selected', optionId: 'opt-2' } })
  })

  it('resolves waiters by requestId and falls back immediately on abort', async () => {
    const waiters = new InteractionWaiterMap()
    const controller = new AbortController()
    const pending = waiters.wait('r1', controller.signal, { kind: 'approval', decision: 'deny' })
    expect(waiters.resolve('r1', { kind: 'approval', decision: 'allow_once' })).toBe(true)
    expect(waiters.resolve('r1', { kind: 'approval', decision: 'deny' })).toBe(false)
    await expect(pending).resolves.toEqual({ kind: 'approval', decision: 'allow_once' })

    const abortController = new AbortController()
    const aborted = waiters.wait('r2', abortController.signal, {
      kind: 'approval',
      decision: 'deny'
    })
    abortController.abort()
    await expect(aborted).resolves.toEqual({ kind: 'approval', decision: 'deny' })
    expect(waiters.resolve('r2', { kind: 'approval', decision: 'allow_once' })).toBe(false)
  })
})
