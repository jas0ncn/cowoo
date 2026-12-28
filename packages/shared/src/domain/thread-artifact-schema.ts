import { z } from 'zod'

export const ArtifactCategorySchema = z.enum([
  'doc',
  'web',
  'image',
  'video',
  'chart',
  'data',
  'code',
  'other'
])
export const ArtifactStatusSchema = z.enum(['added', 'modified', 'deleted'])
export const ArtifactAuthorKindSchema = z.enum(['agent', 'human', 'local'])

export type ArtifactCategory = z.infer<typeof ArtifactCategorySchema>
export type ArtifactStatus = z.infer<typeof ArtifactStatusSchema>
export type ArtifactAuthorKind = z.infer<typeof ArtifactAuthorKindSchema>

export const DELIVERABLE_ARTIFACT_CATEGORIES = new Set<ArtifactCategory>([
  'doc',
  'web',
  'image',
  'video',
  'chart',
  'data'
])

export function isDeliverableCategory(category: ArtifactCategory): boolean {
  return DELIVERABLE_ARTIFACT_CATEGORIES.has(category)
}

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
  isDeliverable: z.boolean(),
  revisionCount: z.number().int().nonnegative().default(0),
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

export const ArtifactCategoryCountsSchema = z.object({
  doc: z.number().int().nonnegative(),
  web: z.number().int().nonnegative(),
  image: z.number().int().nonnegative(),
  video: z.number().int().nonnegative(),
  chart: z.number().int().nonnegative(),
  data: z.number().int().nonnegative(),
  code: z.number().int().nonnegative(),
  other: z.number().int().nonnegative()
})

export const ThreadArtifactsResponseSchema = z.object({
  threadId: z.string().min(1),
  hasGitRepos: z.boolean(),
  baselineReady: z.boolean(),
  baselineFileCount: z.number().int().nonnegative(),
  truncated: z.boolean(),
  truncateReason: z.enum(['file_limit', 'depth_limit', 'watcher_limit']).optional(),
  artifacts: z.array(ThreadArtifactSchema),
  totalCount: z.number().int().nonnegative(),
  deliverableCount: z.number().int().nonnegative(),
  codeCount: z.number().int().nonnegative(),
  deletedCount: z.number().int().nonnegative(),
  totalDeliverables: z.number().int().nonnegative(),
  hiddenNonDeliverableCount: z.number().int().nonnegative().default(0),
  categoryCounts: ArtifactCategoryCountsSchema,
  turns: z.array(ArtifactTimelineTurnSchema)
})

export type ArtifactLineageEvent = z.infer<typeof ArtifactLineageEventSchema>
export type ThreadArtifact = z.infer<typeof ThreadArtifactSchema>
export type ArtifactTimelineTurn = z.infer<typeof ArtifactTimelineTurnSchema>
export type ArtifactCategoryCounts = z.infer<typeof ArtifactCategoryCountsSchema>
export type ThreadArtifactsResponse = z.infer<typeof ThreadArtifactsResponseSchema>

export interface ArtifactDirectoryGroup {
  directory: string
  artifacts: ThreadArtifact[]
  latestUpdatedAt: number
}

const extensions: Record<Exclude<ArtifactCategory, 'other'>, string[]> = {
  doc: [
    'md',
    'mdx',
    'txt',
    'pdf',
    'doc',
    'docx',
    'ppt',
    'pptx',
    'key',
    'pages',
    'rtf',
    'odt',
    'odp'
  ],
  web: ['html', 'htm'],
  image: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif', 'ico'],
  video: ['mp4', 'mov', 'webm', 'mkv', 'm4v'],
  chart: ['svg', 'mmd', 'mermaid', 'drawio', 'excalidraw'],
  data: [
    'csv',
    'tsv',
    'xls',
    'xlsx',
    'numbers',
    'ods',
    'parquet',
    'jsonl',
    'json',
    'yaml',
    'yml',
    'xml'
  ],
  code: [
    'ts',
    'tsx',
    'js',
    'jsx',
    'mjs',
    'cjs',
    'py',
    'go',
    'rs',
    'java',
    'kt',
    'swift',
    'c',
    'cc',
    'cpp',
    'h',
    'hpp',
    'cs',
    'rb',
    'php',
    'sh',
    'bash',
    'zsh',
    'css',
    'scss',
    'less',
    'vue',
    'svelte',
    'astro',
    'sql',
    'graphql',
    'proto',
    'toml',
    'ini',
    'dockerfile',
    'makefile'
  ]
}

const categories = new Map(
  (Object.keys(extensions) as Exclude<ArtifactCategory, 'other'>[]).flatMap((category) =>
    extensions[category].map((extension) => [extension, category] as const)
  )
)

const PROJECT_CONFIG_FILENAMES = new Set([
  'package.json',
  'package-lock.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'composer.json',
  'manifest.json',
  'cargo.toml',
  'pyproject.toml',
  'go.mod',
  'go.sum'
])

const CODE_EXTENSIONLESS_FILENAMES = new Set(['dockerfile', 'makefile'])

export function isProjectConfigPath(path: string): boolean {
  const normalized = path.replaceAll('\\', '/').toLowerCase()
  const parts = normalized.split('/').filter(Boolean)
  const baseName = parts.at(-1) ?? ''
  if (!baseName) return false
  if (PROJECT_CONFIG_FILENAMES.has(baseName)) return true
  if (/^(?:ts|js)config(?:\.[^/]+)?\.json$/.test(baseName)) return true
  if (/\.config\.(?:json|ya?ml|ts|js|mjs|cjs)$/.test(baseName)) return true
  if (/^docker-compose[^/]*\.ya?ml$/.test(baseName)) return true
  if (baseName.endsWith('.lock')) return true
  if (
    baseName.endsWith('.json') &&
    parts.slice(0, -1).some((part) => part === 'i18n' || part === 'locales')
  ) {
    return true
  }
  if ((baseName.endsWith('.yml') || baseName.endsWith('.yaml')) && parts.includes('.github')) {
    return true
  }
  return false
}

export const IGNORED_ARTIFACT_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  'out',
  'target',
  'vendor',
  'coverage',
  '__pycache__',
  'venv',
  'deriveddata',
  'pods',
  '.next',
  '.turbo'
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

export function classifyArtifactCategory(path: string): ArtifactCategory {
  if (isProjectConfigPath(path)) return 'code'
  const normalized = path.replaceAll('\\', '/')
  const baseName = normalized.split('/').at(-1)?.toLowerCase() ?? ''
  if (CODE_EXTENSIONLESS_FILENAMES.has(baseName)) return 'code'
  const extension = /\.([^./]+)$/.exec(baseName)?.[1]?.toLowerCase()
  return extension ? (categories.get(extension) ?? 'other') : 'other'
}

export function createEmptyCategoryCounts(): ArtifactCategoryCounts {
  return {
    doc: 0,
    web: 0,
    image: 0,
    video: 0,
    chart: 0,
    data: 0,
    code: 0,
    other: 0
  }
}

export {
  artifactActorKey,
  artifactTurnKey,
  buildArtifactFileTree,
  buildArtifactMemberGroups,
  buildArtifactTimelineTurns,
  compareArtifactNamesNatural,
  disambiguateArtifactNames,
  getArtifactParticipants,
  groupArtifactsByDirectory,
  sortArtifactsNaturally,
  type ArtifactFileTreeFileNode,
  type ArtifactFileTreeFolderNode,
  type ArtifactFileTreeNode,
  type ArtifactMemberGroup,
  type ArtifactParticipant
} from './thread-artifact-selectors.js'
export {
  matchArtifactRevision,
  type ArtifactRevisionMatchResult,
  type ArtifactRevisionMatchTarget
} from './thread-artifact-revision-match.js'
