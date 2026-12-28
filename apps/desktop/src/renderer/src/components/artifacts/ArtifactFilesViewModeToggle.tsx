import { useState } from 'react'

export const ARTIFACTS_FILES_VIEW_MODE_KEY = 'cowoo.artifacts.filesViewMode'

export type ArtifactsFilesViewMode = 'tree' | 'list'

function readStoredFilesViewMode(): ArtifactsFilesViewMode {
  try {
    return localStorage.getItem(ARTIFACTS_FILES_VIEW_MODE_KEY) === 'list' ? 'list' : 'tree'
  } catch {
    return 'tree'
  }
}

export function useArtifactsFilesViewMode(): [
  ArtifactsFilesViewMode,
  (next: ArtifactsFilesViewMode) => void
] {
  const [mode, setMode] = useState<ArtifactsFilesViewMode>(readStoredFilesViewMode)

  function updateMode(next: ArtifactsFilesViewMode) {
    setMode(next)
    try {
      localStorage.setItem(ARTIFACTS_FILES_VIEW_MODE_KEY, next)
    } catch {
      /* ignore restricted storage */
    }
  }

  return [mode, updateMode]
}
