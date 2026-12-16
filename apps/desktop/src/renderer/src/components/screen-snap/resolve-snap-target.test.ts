import { expect, it } from 'vitest'
import { type Agent, type Project, type ScreenSnapTarget, type Thread } from '@cowoo/shared'
import { resolveDefaultScreenSnapTarget, screenSnapMessageContent } from './resolve-snap-target'

const manager = { id: 'lead', name: 'Lead', scope: 'project' } as Agent
const global = { id: 'global', name: 'Global', scope: 'global' } as Agent
const agent = { id: 'dev', name: 'Developer', scope: 'project' } as Agent
const project = { id: 'project', managerAgentId: manager.id } as Project
const task = { id: 'task', projectId: 'project' } as Thread
const roster = [{ project, agents: [manager, global, agent], threads: [task] }]
const to = (agentId: string) => ({ kind: 'agent' as const, projectId: project.id, agentId })

it('uses recent, explicit, workspace and global/manager fallback targets in order', () => {
  const recent: ScreenSnapTarget = { ...to(manager.id), kind: 'thread', threadId: task.id }
  const defaults = { defaultTarget: to(agent.id), lastTarget: recent }
  expect(resolveDefaultScreenSnapTarget(defaults, to(global.id), roster)).toEqual(recent)
  const archived = [{ ...roster[0]!, threads: [{ ...task, archivedAt: 42 }] }]
  expect(resolveDefaultScreenSnapTarget(defaults, to(global.id), archived)).toEqual(to(agent.id))
  const noPreferences = { defaultTarget: null, lastTarget: null }
  expect(resolveDefaultScreenSnapTarget(noPreferences, to(manager.id), roster)).toEqual(
    to(manager.id)
  )
  expect(resolveDefaultScreenSnapTarget(noPreferences, null, roster)).toEqual(to(global.id))
  const inactive = [{ ...roster[0]!, agents: [manager, { ...global, archivedAt: 3 }] }]
  expect(resolveDefaultScreenSnapTarget(noPreferences, to(global.id), inactive)).toEqual(
    to(manager.id)
  )
  expect(resolveDefaultScreenSnapTarget(noPreferences, to(global.id), [])).toBeNull()
})

it('adds structured mention routing only when a task question has no active addressee', () => {
  expect(screenSnapMessageContent('', task, agent, [agent])).toBe('<mention>@Developer</mention>')
  expect(screenSnapMessageContent('What is this?', task, agent, [agent])).toBe(
    '<mention>@Developer</mention> What is this?'
  )
  expect(screenSnapMessageContent('@Lead check this', task, agent, [agent, manager])).toBe(
    '@Lead check this'
  )
  expect(
    screenSnapMessageContent('What is this?', { ...task, directAgentId: agent.id }, agent, [agent])
  ).toBe('What is this?')
})
