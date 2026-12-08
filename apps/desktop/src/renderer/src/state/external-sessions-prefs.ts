import {
  ExternalSessionViewModeSchema,
  type ExternalSessionViewMode
} from '@cowoo/shared'

export const VIEW_MODE_STORAGE_KEY = 'cowoo.externalSessions.viewMode'
export const GROUP_EXPANDED_STORAGE_KEY = 'cowoo.externalSessions.groupExpanded'
const MAX_GROUP_EXPANDED = 300

export function readBoolFlag(key: string, fallback = false): boolean {
  try {
    const raw = localStorage.getItem(key)
    if (raw === 'true') return true
    if (raw === 'false') return false
    return fallback
  } catch {
    return fallback
  }
}

export function writeBoolFlag(key: string, value: boolean): void {
  try {
    localStorage.setItem(key, String(value))
  } catch {
    // Ignore storage quota errors.
  }
}

export function readBoolRecord(key: string): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const clean: Record<string, boolean> = {}
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'boolean') clean[k] = v
    }
    return clean
  } catch {
    return {}
  }
}

export function writeBoolRecord(key: string, value: Record<string, boolean>): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Ignore storage quota errors.
  }
}

export function readViewMode(): ExternalSessionViewMode {
  try {
    const raw = localStorage.getItem(VIEW_MODE_STORAGE_KEY)
    const parsed = ExternalSessionViewModeSchema.safeParse(raw)
    return parsed.success ? parsed.data : 'by_project'
  } catch {
    return 'by_project'
  }
}

export function writeViewMode(mode: ExternalSessionViewMode): void {
  try {
    localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode)
  } catch {
    // Ignore storage quota errors.
  }
}

/** `null` means the user has never manually toggled a group (first-visit defaults apply). */
export function readPersistedGroupExpanded(): Record<string, boolean> | null {
  try {
    const raw = localStorage.getItem(GROUP_EXPANDED_STORAGE_KEY)
    if (raw === null) return null
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    const clean: Record<string, boolean> = {}
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'boolean') clean[k] = v
    }
    return clean
  } catch {
    return null
  }
}

export function trimGroupExpandedLru(
  record: Record<string, boolean>,
  touchedKey?: string
): Record<string, boolean> {
  const next: Record<string, boolean> = { ...record }
  if (touchedKey !== undefined && touchedKey in next) {
    const value = next[touchedKey]!
    delete next[touchedKey]
    next[touchedKey] = value
  }
  const keys = Object.keys(next)
  if (keys.length <= MAX_GROUP_EXPANDED) return next
  const trimmed = { ...next }
  for (const key of keys.slice(0, keys.length - MAX_GROUP_EXPANDED)) {
    delete trimmed[key]
  }
  return trimmed
}

export function writePersistedGroupExpanded(
  value: Record<string, boolean>,
  touchedKey?: string
): void {
  writeBoolRecord(GROUP_EXPANDED_STORAGE_KEY, trimGroupExpandedLru(value, touchedKey))
}

export function seedDefaultGroupExpanded(
  regularGroupIds: readonly string[],
  hasUngrouped: boolean
): Record<string, boolean> {
  const next: Record<string, boolean> = {}
  for (const [index, id] of regularGroupIds.entries()) {
    if (index < 3) next[id] = true
  }
  if (regularGroupIds.length === 0 && hasUngrouped) next.ungrouped = true
  return next
}

export interface ResolveGroupExpandedInput {
  readonly groupId: string
  readonly groupIndex: number
  readonly regularGroupCount: number
  readonly hasUngrouped: boolean
  readonly isSearching: boolean
  readonly persisted: Record<string, boolean> | null
  readonly searchOverrides: Record<string, boolean>
}

export function resolveGroupExpanded(input: ResolveGroupExpandedInput): boolean {
  if (input.isSearching) return input.searchOverrides[input.groupId] ?? true
  if (input.persisted === null) {
    if (input.regularGroupCount === 0 && input.hasUngrouped && input.groupId === 'ungrouped') {
      return true
    }
    return input.groupIndex >= 0 && input.groupIndex < 3
  }
  return input.persisted[input.groupId] ?? false
}
