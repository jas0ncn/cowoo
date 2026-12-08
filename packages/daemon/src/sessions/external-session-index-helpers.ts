import type { Project } from '@cowoo/shared'

/** Stable reorder of active projects: listed IDs first, unlisted keep relative order. */
export function orderProjectsByIds(
  projects: readonly Project[],
  projectOrder?: string | null
): Project[] {
  const ids = (projectOrder ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean)
  if (ids.length === 0) return [...projects]
  const rank = new Map(ids.map((id, index) => [id, index]))
  return projects.toSorted((a, b) => {
    const ra = rank.get(a.id) ?? Number.MAX_SAFE_INTEGER
    const rb = rank.get(b.id) ?? Number.MAX_SAFE_INTEGER
    return ra - rb
  })
}

export function projectsSignature(projects: readonly Project[]): string {
  return projects.map((p) => `${p.id}:${p.updatedAt}`).join(',')
}

export function clampInt(raw: number, fallback: number, min: number, max: number): number {
  if (!Number.isFinite(raw)) return fallback
  return Math.max(min, Math.min(Math.trunc(raw), max))
}

export function parseExpandGroupIds(
  value: string | string[] | undefined
): string[] | undefined {
  if (value === undefined) return undefined
  const list = Array.isArray(value) ? value : [value]
  const cleaned = list.map((id) => id.trim()).filter(Boolean)
  return cleaned.length > 0 ? cleaned : undefined
}
