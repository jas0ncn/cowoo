import type { DatabaseSync, SQLInputValue } from 'node:sqlite'

export type ForgottenMemoryAssetKind = 'memory_index' | 'memory_topic'

function hasAssetRevisionsTable(db: DatabaseSync): boolean {
  return Boolean(
    db
      .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='agent_asset_revisions'")
      .get()
  )
}

function matchingAssetKeys(assetKind: ForgottenMemoryAssetKind, assetKey: string): string[] {
  if (assetKind === 'memory_index') {
    return ['MEMORY.md', 'index']
  }

  const base = assetKey.endsWith('.md') ? assetKey.slice(0, -3) : assetKey
  return [...new Set([assetKey, base, `${base}.md`])]
}

/**
 * Removes growth snapshot payloads for a forgotten Agent memory asset so old revisions cannot
 * restore the payload. Keeps unrelated revisions in the same growth event available for undo.
 */
export function scrubForgottenMemoryGrowthRevisions(
  db: DatabaseSync,
  agentId: string,
  assetKind: ForgottenMemoryAssetKind,
  assetKey: string
): void {
  if (!hasAssetRevisionsTable(db)) {
    return
  }

  const keys = matchingAssetKeys(assetKind, assetKey)
  const placeholders = keys.map(() => '?').join(',')
  const filter = `agent_id=? AND asset_kind=? AND asset_key IN (${placeholders})`
  const params: SQLInputValue[] = [agentId, assetKind, ...keys]
  const events = db
    .prepare(`SELECT DISTINCT growth_event_id AS id FROM agent_asset_revisions WHERE ${filter}`)
    .all(...params) as Array<{ id: string }>
  if (events.length === 0) {
    return
  }

  db.prepare(`DELETE FROM agent_asset_revisions WHERE ${filter}`).run(...params)

  const remaining = db.prepare(
    'SELECT 1 FROM agent_asset_revisions WHERE growth_event_id=? LIMIT 1'
  )
  const markPruned = db.prepare(
    "UPDATE agent_growth_events SET metadata_json=json_set(metadata_json,'$.revisionsPruned',json('true')) WHERE id=?"
  )

  for (const event of events) {
    if (!remaining.get(event.id)) {
      markPruned.run(event.id)
    }
  }
}
