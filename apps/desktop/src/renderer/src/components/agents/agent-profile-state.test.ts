import type { Agent } from '@cowoo/shared'
import { expect, it } from 'vitest'
import {
  agentProfileReducer,
  avatarForSave,
  createInitialAgentProfileState,
  isProfileDirty,
  type ProfileMemory
} from './agent-profile-state'

const baseline: ProfileMemory = {
  agent: {
    id: 'agent',
    scope: 'project',
    projectId: 'project',
    name: 'Ops',
    scopeSummary: 'Runs checks',
    engine: 'codex',
    transport: 'codex-app-server',
    model: null,
    permissionMode: null,
    config: {},
    createdAt: 1,
    updatedAt: 1
  } as Agent,
  identityMd: '# Ops',
  memoryIndexMd: '- old fact',
  topics: []
}

const loaded = () =>
  agentProfileReducer(createInitialAgentProfileState(undefined, false), {
    type: 'loaded',
    data: baseline
  })

it('treats only explicitly saved fields as unsaved changes', () => {
  const state = loaded()
  expect(isProfileDirty(state, baseline, false)).toBe(false)
  // Memory autosaves separately and must never resurrect the save bar.
  const newerMemory = { ...baseline, memoryIndexMd: '- newer agent fact' }
  expect(isProfileDirty(state, newerMemory, false)).toBe(false)

  for (const patch of [
    { identity: '# Changed' },
    { scope: 'Other duty' },
    { permissionMode: 'ask' as const },
    { assignManager: true }
  ]) {
    const edited = agentProfileReducer(state, { type: 'patch', patch })
    expect(isProfileDirty(edited, baseline, false)).toBe(true)
  }
  const lead = agentProfileReducer(state, { type: 'patch', patch: { assignManager: true } })
  expect(isProfileDirty(lead, baseline, true)).toBe(false)
})

it('clears unsaved changes after a save returns the persisted profile', () => {
  const edited = agentProfileReducer(loaded(), {
    type: 'patch',
    patch: { identity: '# Changed', assignManager: true }
  })
  const saved = { ...baseline, identityMd: '# Changed' }
  const done = agentProfileReducer(edited, { type: 'submit_done', data: saved })
  expect(done.assignManager).toBe(false)
  expect(isProfileDirty(done, saved, true)).toBe(false)
})

it('keeps legacy avatars clean until a shape or color is selected', () => {
  const data = {
    ...baseline,
    agent: { ...baseline.agent, config: { avatar: { text: 'Ops', tone: 3 } } }
  }
  const state = agentProfileReducer(loaded(), { type: 'loaded', data })
  expect(state.avatar.tone).toBe(3)
  expect(avatarForSave(state.avatar, data.agent)).toBeUndefined()
  expect(isProfileDirty(state, data, false)).toBe(false)

  for (const avatar of [
    { ...state.avatar, tone: 0 },
    {
      ...state.avatar,
      shape: state.avatar.shape === 'dome' ? ('cube' as const) : ('dome' as const)
    }
  ]) {
    const edited = agentProfileReducer(state, { type: 'patch', patch: { avatar } })
    expect(isProfileDirty(edited, data, false)).toBe(true)
    expect(avatarForSave(edited.avatar, data.agent)).toEqual(avatar)
  }
})
