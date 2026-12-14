export type ArtifactSurface = 'checker' | 'light' | 'dark'
export type ArtifactSurfaceChoice = ArtifactSurface | 'auto'

export interface ArtifactViewportState {
  zoom: number
  tx: number
  ty: number
  surface: ArtifactSurfaceChoice
}

export interface FileTabViewState {
  path: string
  preview: boolean
  lineRequest: number | undefined
  viewport?: ArtifactViewportState
}
