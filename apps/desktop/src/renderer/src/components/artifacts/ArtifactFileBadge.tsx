import type { ThreadArtifact } from '@cowoo/shared'
import { cn } from '@/lib/class-names'

export function ArtifactFileBadge({
  artifact,
  className
}: {
  artifact: Pick<ThreadArtifact, 'category' | 'extension' | 'fileName'>
  className?: string
}) {
  const raw =
    artifact.extension.slice(1).toUpperCase() || artifact.fileName.slice(0, 3).toUpperCase()
  return (
    <span
      className={cn(
        `ft-${artifact.category}`,
        'inline-flex h-4 w-7 shrink-0 items-center justify-center rounded-sm font-mono text-[8px] font-bold tracking-tight',
        className
      )}
    >
      {raw.slice(0, 4)}
    </span>
  )
}
