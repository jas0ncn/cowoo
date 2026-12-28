import { z } from 'zod'
import { WorkspaceModeSchema } from './project-schema.js'

export const GitFileStatusSchema = z.enum(['modified', 'added', 'deleted', 'renamed', 'untracked'])
export type GitFileStatus = z.infer<typeof GitFileStatusSchema>

export const GitDiffFileSchema = z.object({
  path: z.string().min(1),
  status: GitFileStatusSchema,
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  patch: z.string(),
  truncated: z.boolean().default(false)
})
export type GitDiffFile = z.infer<typeof GitDiffFileSchema>

export const RepoGitDiffSchema = z.object({
  repoName: z.string().min(1),
  repoPath: z.string().min(1),
  branch: z.string().nullable(),
  files: z.array(GitDiffFileSchema)
})
export type RepoGitDiff = z.infer<typeof RepoGitDiffSchema>

export const ThreadGitDiffResponseSchema = z.object({
  threadId: z.string().min(1),
  workspaceMode: WorkspaceModeSchema,
  totalFiles: z.number().int().nonnegative(),
  repos: z.array(RepoGitDiffSchema)
})
export type ThreadGitDiffResponse = z.infer<typeof ThreadGitDiffResponseSchema>

export const GitChangeSectionSchema = z.enum(['staged', 'unstaged'])
export type GitChangeSection = z.infer<typeof GitChangeSectionSchema>

export const GitAttributionAuthorKindSchema = z.enum(['agent', 'human'])
export type GitAttributionAuthorKind = z.infer<typeof GitAttributionAuthorKindSchema>

export const GitAttributionLineRangeSchema = z.object({
  side: z.enum(['new', 'old']),
  start: z.number().int().positive(),
  end: z.number().int().positive()
})
export type GitAttributionLineRange = z.infer<typeof GitAttributionLineRangeSchema>

export const GitFileAttributionSummarySchema = z.object({
  authorKind: GitAttributionAuthorKindSchema,
  agentId: z.string().nullable(),
  agentName: z.string().nullable(),
  threadId: z.string().nullable(),
  threadTitle: z.string().nullable(),
  isDirectThread: z.boolean().default(false),
  messageId: z.string().nullable(),
  linesChanged: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative()
})
export type GitFileAttributionSummary = z.infer<typeof GitFileAttributionSummarySchema>

export const GitDiffLineAttributionSchema = z.object({
  authorKind: GitAttributionAuthorKindSchema,
  agentId: z.string().nullable(),
  agentName: z.string().nullable(),
  threadId: z.string().nullable(),
  threadTitle: z.string().nullable(),
  isDirectThread: z.boolean().default(false),
  messageId: z.string().nullable(),
  side: z.enum(['new', 'old']),
  startLine: z.number().int().positive(),
  endLine: z.number().int().positive(),
  updatedAt: z.number().int().nonnegative()
})
export type GitDiffLineAttribution = z.infer<typeof GitDiffLineAttributionSchema>

export const DiffQuoteScopeSchema = z.enum(['line', 'file', 'folder', 'repo', 'agent', 'commit'])
export type DiffQuoteScope = z.infer<typeof DiffQuoteScopeSchema>

export const GIT_COMMIT_SHA_RE = /^[0-9a-f]{7,40}$/i
export const GitCommitShaSchema = z.string().regex(GIT_COMMIT_SHA_RE)

export const DiffQuoteReferenceSchema = z.object({
  id: z.string().min(1),
  scope: DiffQuoteScopeSchema.default('line'),
  label: z.string().min(1).optional(),
  fileCount: z.number().int().positive().optional(),
  filePaths: z.array(z.string().min(1)).max(200).optional(),
  repoId: z.string().min(1),
  repoName: z.string().min(1),
  path: z.string().min(1),
  section: GitChangeSectionSchema,
  side: z.enum(['new', 'old', 'mixed']),
  startLine: z.number().int().positive(),
  endLine: z.number().int().positive(),
  additions: z.number().int().nonnegative().default(0),
  deletions: z.number().int().nonnegative().default(0),
  snippet: z.string().max(12_000),
  authorAgentId: z.string().nullable().optional(),
  authorAgentName: z.string().nullable().optional(),
  originThreadId: z.string().nullable().optional(),
  originThreadTitle: z.string().nullable().optional(),
  commitSha: GitCommitShaSchema.optional(),
  commitShortSha: z.string().min(4).max(12).optional(),
  commitSubject: z.string().max(300).optional()
})
export type DiffQuoteReference = z.infer<typeof DiffQuoteReferenceSchema>

export const GitStatusFileSchema = z.object({
  path: z.string().min(1),
  originalPath: z.string().min(1).optional(),
  status: GitFileStatusSchema,
  section: GitChangeSectionSchema,
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  attributions: z.array(GitFileAttributionSummarySchema).optional()
})
export type GitStatusFile = z.infer<typeof GitStatusFileSchema>

export const RepoGitStatusSchema = z.object({
  repoId: z.string().min(1),
  repoName: z.string().min(1),
  repoPath: z.string().min(1),
  workspacePrefix: z.string().min(1),
  branch: z.string().nullable(),
  ahead: z.number().int().nonnegative().default(0),
  behind: z.number().int().nonnegative().default(0),
  staged: z.array(GitStatusFileSchema),
  unstaged: z.array(GitStatusFileSchema)
})
export type RepoGitStatus = z.infer<typeof RepoGitStatusSchema>

export const ThreadGitStatusResponseSchema = z.object({
  threadId: z.string().min(1),
  workspaceMode: WorkspaceModeSchema,
  totalFiles: z.number().int().nonnegative(),
  totalStaged: z.number().int().nonnegative(),
  totalUnstaged: z.number().int().nonnegative(),
  repos: z.array(RepoGitStatusSchema)
})
export type ThreadGitStatusResponse = z.infer<typeof ThreadGitStatusResponseSchema>

export const ThreadGitFileDiffResponseSchema = z.object({
  repoId: z.string().min(1),
  repoName: z.string().min(1),
  path: z.string().min(1),
  section: GitChangeSectionSchema,
  status: GitFileStatusSchema,
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  patch: z.string(),
  truncated: z.boolean().default(false),
  isBinary: z.boolean().default(false),
  workspaceFilePath: z.string().min(1),
  lineAttributions: z.array(GitDiffLineAttributionSchema).optional()
})
export type ThreadGitFileDiffResponse = z.infer<typeof ThreadGitFileDiffResponseSchema>

export const GitStageFilesInputSchema = z
  .object({
    repoId: z.string().min(1),
    paths: z.array(z.string().min(1)).optional(),
    all: z.boolean().optional()
  })
  .refine((value) => value.all === true || (value.paths !== undefined && value.paths.length > 0), {
    message: 'Either all=true or a non-empty paths list is required.'
  })
export type GitStageFilesInput = z.infer<typeof GitStageFilesInputSchema>

export const GitDiscardFilesInputSchema = z.object({
  repoId: z.string().min(1),
  paths: z.array(z.string().min(1)).min(1)
})
export type GitDiscardFilesInput = z.infer<typeof GitDiscardFilesInputSchema>

export const GitCommitInputSchema = z.object({
  repoId: z.string().min(1),
  message: z.string().trim().min(1).max(4000)
})
export type GitCommitInput = z.infer<typeof GitCommitInputSchema>

export const GitCommitResponseSchema = z.object({
  repoId: z.string().min(1),
  commitHash: z.string().min(1),
  status: ThreadGitStatusResponseSchema
})
export type GitCommitResponse = z.infer<typeof GitCommitResponseSchema>

export const GitBlameCommitSchema = z.object({
  hash: z.string().min(1),
  shortHash: z.string(),
  author: z.string(),
  authorEmail: z.string(),
  authorTime: z.number().int().nonnegative(),
  summary: z.string(),
  uncommitted: z.boolean()
})
export type GitBlameCommit = z.infer<typeof GitBlameCommitSchema>

export const FileGitBlameResponseSchema = z.object({
  isGitRepo: z.boolean(),
  tracked: z.boolean(),
  commits: z.record(z.string(), GitBlameCommitSchema),
  lines: z.array(z.string())
})
export type FileGitBlameResponse = z.infer<typeof FileGitBlameResponseSchema>

export const GitRepoActivitySummarySchema = z.object({
  repoId: z.string().min(1),
  lastCommitSha: z.string().nullable(),
  lastCommitShortSha: z.string().nullable(),
  lastCommitSubject: z.string().nullable(),
  lastCommitAt: z.number().int().nonnegative().nullable()
})
export type GitRepoActivitySummary = z.infer<typeof GitRepoActivitySummarySchema>

export const ThreadGitRepoActivityResponseSchema = z.object({
  threadId: z.string().min(1),
  repos: z.array(GitRepoActivitySummarySchema)
})
export type ThreadGitRepoActivityResponse = z.infer<typeof ThreadGitRepoActivityResponseSchema>

export const GitCommitSummarySchema = z.object({
  sha: z.string().min(7),
  shortSha: z.string().min(4),
  subject: z.string(),
  body: z.string().optional(),
  authorName: z.string(),
  authorEmail: z.string(),
  authoredAt: z.number().int().nonnegative(),
  isAhead: z.boolean().default(false),
  isMerge: z.boolean().default(false),
  filesChanged: z.number().int().nonnegative().default(0),
  additions: z.number().int().nonnegative().default(0),
  deletions: z.number().int().nonnegative().default(0)
})
export type GitCommitSummary = z.infer<typeof GitCommitSummarySchema>

export const ThreadGitCommitsResponseSchema = z.object({
  threadId: z.string().min(1),
  repoId: z.string().min(1),
  repoName: z.string().min(1),
  branch: z.string().nullable(),
  aheadCount: z.number().int().nonnegative(),
  commits: z.array(GitCommitSummarySchema),
  hasMore: z.boolean(),
  nextCursor: z.string().nullable()
})
export type ThreadGitCommitsResponse = z.infer<typeof ThreadGitCommitsResponseSchema>

export const GitCommitChangedFileSchema = z.object({
  path: z.string().min(1),
  originalPath: z.string().min(1).optional(),
  status: GitFileStatusSchema,
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative()
})
export type GitCommitChangedFile = z.infer<typeof GitCommitChangedFileSchema>

export const ThreadGitCommitDetailResponseSchema = z.object({
  threadId: z.string().min(1),
  repoId: z.string().min(1),
  repoName: z.string().min(1),
  workspacePrefix: z.string().min(1),
  commit: GitCommitSummarySchema,
  totalFiles: z.number().int().nonnegative(),
  truncated: z.boolean().default(false),
  totalAdditions: z.number().int().nonnegative(),
  totalDeletions: z.number().int().nonnegative(),
  files: z.array(GitCommitChangedFileSchema)
})
export type ThreadGitCommitDetailResponse = z.infer<typeof ThreadGitCommitDetailResponseSchema>

export const ThreadGitCommitFileDiffResponseSchema = z.object({
  repoId: z.string().min(1),
  repoName: z.string().min(1),
  commitSha: z.string().min(7),
  commitShortSha: z.string().min(4),
  commitSubject: z.string(),
  commitAuthorName: z.string(),
  path: z.string().min(1),
  originalPath: z.string().min(1).optional(),
  status: GitFileStatusSchema,
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  patch: z.string(),
  truncated: z.boolean().default(false),
  isBinary: z.boolean().default(false),
  workspaceFilePath: z.string().min(1),
  currentFileExists: z.boolean()
})
export type ThreadGitCommitFileDiffResponse = z.infer<typeof ThreadGitCommitFileDiffResponseSchema>
