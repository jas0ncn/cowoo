import type { ArtifactRevisionSummary } from '@cowoo/shared'
import { useEffect, useState } from 'react'
import { fetchArtifactRevisionBlob } from '@/state/thread-artifacts-store'
import { parseCsv } from '../../artifacts/csv-parser'
import { computeCsvCellDiff, type CsvCellDiffMap } from '../csv-cell-diff'

export function useCsvRevisionDiff({
  threadId,
  artifactId,
  comparingRev,
  delimiter,
  rows
}: {
  threadId?: string | null
  artifactId?: string
  comparingRev?: ArtifactRevisionSummary | null
  delimiter: ',' | '\t'
  rows: readonly (readonly string[])[]
}): CsvCellDiffMap | null {
  const [diffMap, setDiffMap] = useState<CsvCellDiffMap | null>(null)

  useEffect(() => {
    if (!comparingRev || !threadId || !artifactId) {
      setDiffMap(null)
      return
    }
    let active = true
    void fetchArtifactRevisionBlob(threadId, artifactId, comparingRev.id)
      .then((blob) => blob.text())
      .then((beforeText) => {
        if (!active) return
        const parsed = parseCsv(beforeText, delimiter)
        setDiffMap(parsed.ok ? computeCsvCellDiff(parsed.rows, rows) : null)
      })
      .catch(() => {
        if (active) setDiffMap(null)
      })
    return () => {
      active = false
    }
  }, [artifactId, comparingRev, delimiter, rows, threadId])

  return diffMap
}
