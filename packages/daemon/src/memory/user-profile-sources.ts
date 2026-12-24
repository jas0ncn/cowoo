import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import type { UserProfileSource, UserProfileSourceRef } from '@cowoo/shared'
import { containsCredential } from '../woo/profile-file-access.js'
import { sensitiveFact, temporary, unsafeMemory } from '../woo/learning-evidence.js'
import {
  PROFILE_INPUT_MAX_CHARS,
  PROFILE_INPUT_MAX_MEMORIES,
  hashText
} from './user-profile-renderer.js'

const PROFILE_MEMORY_MAX_CHARS = 2_000

export interface GeneralProfileMemory {
  readonly id: string
  readonly revision: number
  readonly title: string
  readonly content: string
  readonly kind: string
  readonly form: string
  readonly source: string
  readonly pinned: boolean
  readonly updatedAt: number
  readonly hash: string
}

interface MemoryRow {
  readonly id: string
  readonly revision: number
  readonly title: string | null
  readonly content: string | null
  readonly kind: string | null
  readonly form: string | null
  readonly source: string | null
  readonly pinned: number | null
  readonly updated_at: number | null
}

export function memoryContentHash(
  record: Pick<GeneralProfileMemory, 'kind' | 'form' | 'content'>
): string {
  return hashText(JSON.stringify([record.kind, record.form, record.content]))
}

function rowToMemory(row: MemoryRow): GeneralProfileMemory {
  const content = String(row.content ?? '')
  const kind = String(row.kind ?? '')
  const form = String(row.form ?? '')
  return {
    id: String(row.id),
    revision: Number(row.revision),
    title: String(row.title ?? ''),
    content,
    kind,
    form,
    source: String(row.source ?? ''),
    pinned: Number(row.pinned ?? 0) === 1,
    updatedAt: Number(row.updated_at ?? 0),
    hash: memoryContentHash({ kind, form, content })
  }
}

function currentGeneralProfileMemory(item: GeneralProfileMemory, now: number): boolean {
  return (
    item.pinned ||
    item.source !== 'inferred' ||
    (item.kind !== 'preference' && item.kind !== 'constraint') ||
    now - item.updatedAt < 90 * 86400000
  )
}

export function activeGeneralProfileMemories(
  db: DatabaseSync,
  now: number,
  ids?: readonly string[]
): GeneralProfileMemory[] {
  if (ids && ids.length === 0) return []
  const filters = [
    "owner_type='user'",
    "owner_id='local'",
    'project_id IS NULL',
    "status='active'",
    '(expires_at IS NULL OR expires_at>?)'
  ]
  const args: SQLInputValue[] = [now]
  if (ids) {
    filters.push(`id IN (${ids.map(() => '?').join(',')})`)
    args.push(...ids)
  }
  const rows = db
    .prepare(
      `SELECT id,revision,json_extract(data,'$.title') title,json_extract(data,'$.content') content,
        json_extract(data,'$.kind') kind,json_extract(data,'$.form') form,
        json_extract(data,'$.source') source,pinned,updated_at
       FROM memories WHERE ${filters.join(' AND ')} ORDER BY pinned DESC,updated_at DESC,id ASC`
    )
    .all(...args) as unknown as MemoryRow[]
  return rows.map(rowToMemory).filter((item) => currentGeneralProfileMemory(item, now))
}

export function activeGeneralProfileSourceMap(
  db: DatabaseSync,
  now: number,
  ids: readonly string[]
): Map<string, GeneralProfileMemory> {
  return new Map(activeGeneralProfileMemories(db, now, ids).map((item) => [item.id, item]))
}

function profileEligible(item: GeneralProfileMemory): boolean {
  return (
    item.content.trim().length > 0 &&
    item.content.length <= PROFILE_MEMORY_MAX_CHARS &&
    !containsCredential(item.content) &&
    !unsafeMemory(item.content) &&
    !sensitiveFact(item.content) &&
    !temporary(item.content)
  )
}

export interface ProfileInputSnapshot {
  readonly memories: readonly GeneralProfileMemory[]
  readonly batches: readonly (readonly GeneralProfileMemory[])[]
  readonly inputHash: string
}

function partitionProfileBatches(
  memories: readonly GeneralProfileMemory[]
): GeneralProfileMemory[][] {
  const batches: GeneralProfileMemory[][] = []
  let batch: GeneralProfileMemory[] = []
  let chars = 0
  for (const item of memories) {
    if (
      batch.length > 0 &&
      (batch.length >= PROFILE_INPUT_MAX_MEMORIES ||
        chars + item.content.length > PROFILE_INPUT_MAX_CHARS)
    ) {
      batches.push(batch)
      batch = []
      chars = 0
    }
    batch.push(item)
    chars += item.content.length
  }
  if (batch.length > 0) batches.push(batch)
  return batches
}

export function profileInputSnapshot(db: DatabaseSync, now: number): ProfileInputSnapshot {
  const memories = activeGeneralProfileMemories(db, now).filter(profileEligible)
  const inputHash = hashText(
    JSON.stringify({
      version: 1,
      memories: memories
        .toSorted((a, b) => a.id.localeCompare(b.id))
        .map((item) => ({
          id: item.id,
          hash: item.hash,
          kind: item.kind,
          pinned: item.pinned
        }))
    })
  )
  return { memories, batches: partitionProfileBatches(memories), inputHash }
}

export function profileSourceSummaries(
  db: DatabaseSync,
  ids: readonly string[]
): UserProfileSource[] {
  if (ids.length === 0) return []
  const filters = ids.map(() => '?').join(',')
  const rows = db
    .prepare(
      `SELECT id,revision,status,json_extract(data,'$.title') title FROM memories WHERE id IN (${filters})`
    )
    .all(...ids) as unknown as Array<{
    id: string
    revision: number
    status: string
    title: string | null
  }>
  const found = new Map(rows.map((row) => [String(row.id), row]))
  return ids.map((id) => {
    const row = found.get(id)
    if (!row) return { id, title: '', revision: 1, status: 'missing' as const }
    const status =
      row.status === 'active' ||
      row.status === 'candidate' ||
      row.status === 'archived' ||
      row.status === 'forgotten'
        ? row.status
        : 'missing'
    return {
      id,
      title: String(row.title ?? ''),
      revision: Number(row.revision),
      status
    }
  })
}

export function manifestRefs(manifest: {
  readonly sections: readonly {
    readonly items: readonly { readonly sources: readonly UserProfileSourceRef[] }[]
  }[]
}): UserProfileSourceRef[] {
  const seen = new Map<string, UserProfileSourceRef>()
  for (const section of manifest.sections) {
    for (const item of section.items) {
      for (const source of item.sources) {
        if (!seen.has(source.id)) seen.set(source.id, source)
      }
    }
  }
  return [...seen.values()]
}
