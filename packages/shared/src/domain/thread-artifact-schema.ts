import { z } from 'zod'

export const ArtifactCategorySchema = z.enum(['doc', 'web', 'image', 'video', 'chart', 'data'])
export const ArtifactStatusSchema = z.enum(['added', 'modified', 'deleted'])
export const ArtifactAuthorKindSchema = z.enum(['agent', 'human', 'local'])

export const ArtifactLineageEventSchema = z.object({
  id: z.string().min(1),
  turnId: z.string().nullable(),
  messageId: z.string().nullable(),
  authorKind: ArtifactAuthorKindSchema,
  agentId: z.string().nullable(),
  action: ArtifactStatusSchema,
  occurredAt: z.number().int()
})

export const ThreadArtifactSchema = z.object({
  id: z.string().min(1),
  threadId: z.string().min(1),
  projectId: z.string().min(1),
  logicalPath: z.string().min(1), // Matches FileWorkspace logical path (used for openTool & @[file:...])
  displayPath: z.string().min(1), // Human-facing relative path, e.g. "./design/prd.md"
  fileName: z.string().min(1),
  directory: z.string(), // Compact parent dir, e.g. "./design" or "."
  extension: z.string(), // Lowercase with leading dot, e.g. ".md"
  category: ArtifactCategorySchema,
  sizeBytes: z.number().int().nonnegative(),
  mtimeMs: z.number().int().nonnegative(),
  status: ArtifactStatusSchema,
  createdByKind: ArtifactAuthorKindSchema,
  createdByAgentId: z.string().nullable(),
  createdAt: z.number().int(),
  createdTurnId: z.string().nullable(),
  createdMessageId: z.string().nullable(),
  updatedByKind: ArtifactAuthorKindSchema,
  updatedByAgentId: z.string().nullable(),
  updatedAt: z.number().int(),
  latestTurnId: z.string().nullable(),
  latestMessageId: z.string().nullable(),
  lineage: z.array(ArtifactLineageEventSchema)
})

export const ArtifactMovedTurnHintSchema = z.object({
  artifactId: z.string().min(1),
  fileName: z.string().min(1),
  logicalPath: z.string().min(1),
  latestTurnKey: z.string().min(1),
  updatedAt: z.number().int()
})

export const ArtifactTimelineTurnSchema = z.object({
  turnKey: z.string().min(1), // turnId for agent turns; "local:<5m-bucket>" or "human:<5m-bucket>"
  turnId: z.string().nullable(),
  messageId: z.string().nullable(), // Jump target in MessageTimeline (preferred visible publication ID)
  authorKind: ArtifactAuthorKindSchema,
  agentId: z.string().nullable(),
  timestamp: z.number().int(),
  artifacts: z.array(ThreadArtifactSchema),
  movedToLaterTurns: z.array(ArtifactMovedTurnHintSchema)
})

export const ThreadArtifactsResponseSchema = z.object({
  threadId: z.string().min(1),
  hasGitRepos: z.boolean(),
  baselineReady: z.boolean(),
  baselineFileCount: z.number().int().nonnegative(),
  truncated: z.boolean(),
  truncateReason: z.enum(['file_limit', 'depth_limit', 'watcher_limit']).optional(),
  totalDeliverables: z.number().int().nonnegative(),
  hiddenNonDeliverableCount: z.number().int().nonnegative(),
  categoryCounts: z.object({
    doc: z.number().int().nonnegative(),
    web: z.number().int().nonnegative(),
    image: z.number().int().nonnegative(),
    video: z.number().int().nonnegative(),
    chart: z.number().int().nonnegative(),
    data: z.number().int().nonnegative()
  }),
  turns: z.array(ArtifactTimelineTurnSchema)
})

export type ArtifactCategory = z.infer<typeof ArtifactCategorySchema>
export type ArtifactStatus = z.infer<typeof ArtifactStatusSchema>
export type ArtifactAuthorKind = z.infer<typeof ArtifactAuthorKindSchema>
export type ArtifactLineageEvent = z.infer<typeof ArtifactLineageEventSchema>
export type ThreadArtifact = z.infer<typeof ThreadArtifactSchema>
export type ArtifactTimelineTurn = z.infer<typeof ArtifactTimelineTurnSchema>
export type ThreadArtifactsResponse = z.infer<typeof ThreadArtifactsResponseSchema>

const extensions: Record<ArtifactCategory, string[]> = {
  doc: ['md', 'mdx', 'txt', 'pdf', 'doc', 'docx', 'ppt', 'pptx', 'rtf'],
  web: ['html', 'htm'],
  image: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif', 'ico'],
  video: ['mp4', 'mov', 'webm', 'mkv', 'm4v'],
  chart: ['svg', 'mmd', 'mermaid', 'drawio', 'excalidraw'],
  data: ['csv', 'tsv', 'xls', 'xlsx', 'json', 'jsonl', 'yaml', 'yml', 'xml']
}
const categories = new Map(
  ArtifactCategorySchema.options.flatMap((category) =>
    extensions[category].map((extension) => [extension, category] as const)
  )
)

export const IGNORED_ARTIFACT_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  'out',
  'target',
  'vendor',
  'coverage',
  '__pycache__',
  'venv'
])

export function isSystemGarbagePath(path: string): boolean {
  const parts = path.toLowerCase().split('/')
  return (
    parts.some(
      (part) =>
        part.startsWith('.') ||
        part === 'thumbs.db' ||
        /\.(?:tmp|temp|swp|swo|bak|log|lock|pyc|o|map|sqlite-wal|sqlite-shm|pid)$/.test(part)
    ) || parts.slice(0, -1).some((part) => IGNORED_ARTIFACT_DIRS.has(part))
  )
}

export function classifyArtifactCategory(path: string): ArtifactCategory | null {
  const extension = /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase()
  return extension ? (categories.get(extension) ?? null) : null
}

export function artifactTurnKey(turnId: string | null, kind: ArtifactAuthorKind, time: number) {
  return turnId ?? `${kind}:${Math.floor(time / 300_000)}`
}

export function buildArtifactTimelineTurns(
  artifacts: readonly ThreadArtifact[]
): ArtifactTimelineTurn[] {
  const turns = new Map<string, ArtifactTimelineTurn>()
  const getTurn = (
    turnId: string | null,
    authorKind: ArtifactAuthorKind,
    agentId: string | null,
    messageId: string | null,
    timestamp: number
  ) => {
    const turnKey = artifactTurnKey(turnId, authorKind, timestamp)
    let turn = turns.get(turnKey)
    if (!turn) {
      turn = {
        turnKey,
        turnId,
        authorKind,
        agentId,
        messageId,
        timestamp,
        artifacts: [],
        movedToLaterTurns: []
      }
      turns.set(turnKey, turn)
    } else if (timestamp > turn.timestamp) {
      turn.timestamp = timestamp
      turn.messageId = messageId ?? turn.messageId
    }
    return turn
  }
  for (const artifact of artifacts) {
    const latest = getTurn(
      artifact.latestTurnId,
      artifact.updatedByKind,
      artifact.updatedByAgentId,
      artifact.latestMessageId,
      artifact.updatedAt
    )
    latest.artifacts.push(artifact)
    const seen = new Set([latest.turnKey])
    for (const event of artifact.lineage) {
      const earlier = getTurn(
        event.turnId,
        event.authorKind,
        event.agentId,
        event.messageId,
        event.occurredAt
      )
      if (seen.has(earlier.turnKey)) continue
      seen.add(earlier.turnKey)
      earlier.movedToLaterTurns.push({
        artifactId: artifact.id,
        fileName: artifact.fileName,
        logicalPath: artifact.logicalPath,
        latestTurnKey: latest.turnKey,
        updatedAt: artifact.updatedAt
      })
    }
  }
  return [...turns.values()]
    .toSorted((a, b) => b.timestamp - a.timestamp || a.turnKey.localeCompare(b.turnKey))
    .map((turn) => ({
      ...turn,
      artifacts: turn.artifacts.toSorted(
        (a, b) => b.updatedAt - a.updatedAt || a.fileName.localeCompare(b.fileName)
      )
    }))
}
