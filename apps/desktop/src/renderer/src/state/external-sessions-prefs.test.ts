import { beforeEach, expect, it, vi } from 'vitest'
import {
  GROUP_EXPANDED_STORAGE_KEY,
  VIEW_MODE_STORAGE_KEY,
  readPersistedGroupExpanded,
  readViewMode,
  resolveGroupExpanded,
  seedDefaultGroupExpanded,
  trimGroupExpandedLru,
  writePersistedGroupExpanded,
  writeViewMode
} from './external-sessions-prefs'

function stubLocalStorage() {
  const data = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value)
    },
    removeItem: (key: string) => {
      data.delete(key)
    },
    clear: () => data.clear()
  })
}

beforeEach(() => {
  stubLocalStorage()
})

it('reads viewMode and falls back to by_project for invalid values', () => {
  expect(readViewMode()).toBe('by_project')
  writeViewMode('by_time')
  expect(localStorage.getItem(VIEW_MODE_STORAGE_KEY)).toBe('by_time')
  expect(readViewMode()).toBe('by_time')
  localStorage.setItem(VIEW_MODE_STORAGE_KEY, 'nope')
  expect(readViewMode()).toBe('by_project')
})

it('treats missing groupExpanded as null and trims LRU over 300', () => {
  expect(readPersistedGroupExpanded()).toBeNull()
  const huge: Record<string, boolean> = {}
  for (let i = 0; i < 305; i += 1) huge[`g${i}`] = i % 2 === 0
  const trimmed = trimGroupExpandedLru(huge, 'g304')
  expect(Object.keys(trimmed)).toHaveLength(300)
  expect(trimmed.g0).toBeUndefined()
  expect(trimmed.g304).toBe(true)
  writePersistedGroupExpanded(trimmed)
  expect(localStorage.getItem(GROUP_EXPANDED_STORAGE_KEY)).toBeTruthy()
  expect(Object.keys(readPersistedGroupExpanded() ?? {})).toHaveLength(300)
})

it('defaults first three groups and only-ungrouped on first visit', () => {
  expect(
    resolveGroupExpanded({
      groupId: 'a',
      groupIndex: 0,
      regularGroupCount: 4,
      hasUngrouped: true,
      isSearching: false,
      persisted: null,
      searchOverrides: {}
    })
  ).toBe(true)
  expect(
    resolveGroupExpanded({
      groupId: 'd',
      groupIndex: 3,
      regularGroupCount: 4,
      hasUngrouped: true,
      isSearching: false,
      persisted: null,
      searchOverrides: {}
    })
  ).toBe(false)
  expect(
    resolveGroupExpanded({
      groupId: 'ungrouped',
      groupIndex: -1,
      regularGroupCount: 0,
      hasUngrouped: true,
      isSearching: false,
      persisted: null,
      searchOverrides: {}
    })
  ).toBe(true)
})

it('seeds defaults on first manual toggle without collapsing earlier groups', () => {
  const seeded = seedDefaultGroupExpanded(['g0', 'g1', 'g2', 'g3'], false)
  expect(seeded).toEqual({ g0: true, g1: true, g2: true })
  const afterToggle: Record<string, boolean> = { ...seeded, g3: true }
  expect(afterToggle['g0']).toBe(true)
  expect(afterToggle['g3']).toBe(true)
})

it('expands all groups while searching and restores persisted snapshot after clear', () => {
  const persisted = { g0: false, g1: true }
  expect(
    resolveGroupExpanded({
      groupId: 'g0',
      groupIndex: 0,
      regularGroupCount: 2,
      hasUngrouped: false,
      isSearching: true,
      persisted,
      searchOverrides: {}
    })
  ).toBe(true)
  expect(
    resolveGroupExpanded({
      groupId: 'g0',
      groupIndex: 0,
      regularGroupCount: 2,
      hasUngrouped: false,
      isSearching: true,
      persisted,
      searchOverrides: { g0: false }
    })
  ).toBe(false)
  expect(
    resolveGroupExpanded({
      groupId: 'g0',
      groupIndex: 0,
      regularGroupCount: 2,
      hasUngrouped: false,
      isSearching: false,
      persisted,
      searchOverrides: { g0: true }
    })
  ).toBe(false)
})
