import { randomUUID } from 'node:crypto'
import { lstat, mkdir, realpath, rename, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join, posix, relative, resolve, sep } from 'node:path'
import {
  THREAD_WORKSPACE_TREE_PREFIX,
  displayWorkspacePath,
  isThreadArchived,
  type ArtifactExportImageResponse,
  type ArtifactRestoreRevisionResponse,
  type DaemonWsEvent,
  type Project,
  type Thread
} from '@cowoo/shared'
import { isWithinRoot } from '../project-directory.js'
import { createArtifactFingerprinter, fingerprintFile } from './thread-artifact-baseline.js'
import {
  inferArtifactMimeType,
  type ThreadArtifactRevisionStore
} from './thread-artifact-revisions.js'
import type { ArtifactRoots } from './thread-artifact-roots.js'
import type { ThreadArtifactStore } from './thread-artifact-store.js'

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

function isPngBuffer(bytes: Buffer): boolean {
  return bytes.byteLength >= PNG_SIGNATURE.byteLength && bytes.subarray(0, 8).equals(PNG_SIGNATURE)
}

function sanitizePngFileName(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > 180) return null
  if (trimmed.includes('/') || trimmed.includes('\\') || trimmed.includes('\0')) return null
  if (trimmed === '.' || trimmed === '..' || trimmed.includes('..')) return null
  const base = basename(trimmed)
  if (!base.toLowerCase().endsWith('.png') || base.length <= 4 || base.startsWith('.')) return null
  return base
}

export function resolveArtifactTarget(
  scope: ArtifactRoots,
  logicalPath: string
): { root: string; target: string } | null {
  const slash = logicalPath.indexOf('/')
  if (slash <= 0) return null
  const prefix = logicalPath.slice(0, slash)
  const tail = logicalPath.slice(slash + 1)
  if (!tail || tail.includes('\0')) return null
  const folder = scope.folders.find((item) => item.prefix === prefix)
  if (!folder) return null
  const target = resolve(folder.path, tail)
  if (!isWithinRoot(folder.path, target)) return null
  return { root: folder.path, target }
}

export async function restoreArtifactRevisionFile(params: {
  project: Project
  thread: Thread
  scope: ArtifactRoots
  artifactId: string
  revId: string
  store: ThreadArtifactStore
  revisions: ThreadArtifactRevisionStore
  broadcast: (event: DaemonWsEvent) => void
  publish: () => void
}): Promise<
  { ok: true; data: ArtifactRestoreRevisionResponse } | { ok: false; status: number; error: string }
> {
  const { project, thread, scope, artifactId, revId, store, revisions, broadcast, publish } = params
  if (isThreadArchived(thread)) return { ok: false, status: 409, error: 'Thread is archived.' }

  const artifact = store.getArtifactById(thread.id, artifactId, thread.directAgentId)
  if (!artifact) return { ok: false, status: 404, error: 'Artifact not found' }

  const blob = await revisions.readRevisionBlob(thread.id, artifact.id, revId)
  if (!blob) return { ok: false, status: 404, error: 'Revision snapshot not available' }

  const resolved = resolveArtifactTarget(scope, artifact.logicalPath)
  if (!resolved)
    return { ok: false, status: 400, error: 'Artifact target path is outside workspace' }

  const parentDir = dirname(resolved.target)
  await mkdir(parentDir, { recursive: true })
  const canonicalParent = await realpath(parentDir).catch(() => null)
  if (!canonicalParent || !isWithinRoot(resolved.root, canonicalParent)) {
    return { ok: false, status: 400, error: 'Artifact parent path escapes workspace' }
  }
  const existingStat = await lstat(resolved.target).catch(() => null)
  if (existingStat?.isSymbolicLink()) {
    return { ok: false, status: 400, error: 'Refusing to overwrite symbolic link' }
  }

  const tmp = join(canonicalParent, `.cowoo-restore-${randomUUID()}`)
  await writeFile(tmp, blob.bytes)
  try {
    await rename(tmp, resolved.target)
  } catch (error) {
    await unlink(tmp).catch(() => {})
    throw error
  }

  const info = await fingerprintFile(resolved.target, resolved.root)
  const fingerprint = createArtifactFingerprinter()
  const scanned = info
    ? await fingerprint(info)
    : { mtimeMs: Date.now(), sizeBytes: blob.bytes.byteLength }
  store.recordChanges(thread, [
    {
      path: artifact.logicalPath,
      file: scanned,
      status: artifact.status === 'deleted' ? 'added' : 'modified',
      actor: { kind: 'human', agentId: null, turnId: null }
    }
  ])

  const newRev = await revisions.recordRevisionFromBytes({
    threadId: thread.id,
    artifactId: artifact.id,
    bytes: blob.bytes,
    mimeType: inferArtifactMimeType(artifact.logicalPath),
    authorKind: 'human',
    agentId: null,
    turnId: null,
    force: true
  })

  broadcast({
    kind: 'workspace_file_updated',
    projectId: project.id,
    threadId: thread.id,
    path: artifact.logicalPath,
    revision: `${Math.trunc(scanned.mtimeMs)}:${scanned.sizeBytes}`,
    deleted: false,
    updatedByKind: 'human',
    updatedByAgentId: null
  })
  publish()

  return {
    ok: true,
    data: {
      ok: true,
      artifactId: artifact.id,
      restoredToRevNum: blob.revision.revNum,
      newRevNum: newRev?.revNum ?? blob.revision.revNum + 1
    }
  }
}

export async function exportArtifactPngFile(params: {
  thread: Thread
  scope: ArtifactRoots
  pngBytes: Buffer
  rawFileName: string
  sourcePath?: string
  store: ThreadArtifactStore
  revisions: ThreadArtifactRevisionStore
  reconcileHumanSave: (canonicalDest: string) => Promise<void>
  publish: () => void
}): Promise<
  { ok: true; data: ArtifactExportImageResponse } | { ok: false; status: number; error: string }
> {
  const {
    thread,
    scope,
    pngBytes,
    rawFileName,
    sourcePath,
    store,
    revisions,
    reconcileHumanSave,
    publish
  } = params
  if (isThreadArchived(thread)) return { ok: false, status: 409, error: 'Thread is archived.' }
  if (!isPngBuffer(pngBytes))
    return { ok: false, status: 400, error: 'Payload is not a valid PNG image' }
  const cleanName = sanitizePngFileName(rawFileName)
  if (!cleanName) return { ok: false, status: 400, error: 'Invalid PNG file name' }

  let targetFolder = scope.folders.find((folder) => folder.prefix === THREAD_WORKSPACE_TREE_PREFIX)
  let targetDir = targetFolder?.path ?? scope.cwd
  if (sourcePath) {
    const resolvedSource = resolveArtifactTarget(scope, sourcePath)
    if (resolvedSource) {
      const canonicalSourceDir = await realpath(dirname(resolvedSource.target)).catch(() => null)
      if (canonicalSourceDir && isWithinRoot(resolvedSource.root, canonicalSourceDir)) {
        targetFolder = scope.folders.find((f) => f.path === resolvedSource.root)
        targetDir = canonicalSourceDir
      }
    }
  }
  if (!targetFolder) {
    return { ok: false, status: 400, error: 'Workspace target directory not available' }
  }
  await mkdir(targetDir, { recursive: true })
  const canonicalDir = await realpath(targetDir).catch(() => null)
  if (!canonicalDir || !isWithinRoot(targetFolder.path, canonicalDir)) {
    return { ok: false, status: 400, error: 'Target directory escapes workspace' }
  }

  const stem = cleanName.slice(0, -4)
  let finalName = cleanName
  let destPath = join(canonicalDir, finalName)
  for (let suffix = 2; suffix < 1000; suffix += 1) {
    const exists = await lstat(destPath).then(
      () => true,
      () => false
    )
    if (!exists) break
    finalName = `${stem}-${suffix}.png`
    destPath = join(canonicalDir, finalName)
  }

  const tmp = join(canonicalDir, `.cowoo-export-${randomUUID()}`)
  await writeFile(tmp, pngBytes)
  try {
    await rename(tmp, destPath)
  } catch (error) {
    await unlink(tmp).catch(() => {})
    throw error
  }

  const canonicalDest = await realpath(destPath)
  if (!isWithinRoot(targetFolder.path, canonicalDest)) {
    await unlink(destPath).catch(() => {})
    return { ok: false, status: 400, error: 'Exported file escapes workspace' }
  }

  const logicalPath = `${targetFolder.prefix}/${relative(targetFolder.path, canonicalDest).split(sep).join('/')}`
  await reconcileHumanSave(canonicalDest)

  let artifact = store.getArtifactByPath(thread.id, logicalPath, thread.directAgentId)
  if (!artifact) {
    const info = await fingerprintFile(canonicalDest, targetFolder.path)
    const recorded = store.recordChanges(thread, [
      {
        path: logicalPath,
        file: info ?? { mtimeMs: Date.now(), sizeBytes: pngBytes.byteLength },
        status: 'added',
        actor: { kind: 'human', agentId: null, turnId: null }
      }
    ])
    if (recorded[0]) {
      await revisions.recordRevisionFromBytes({
        threadId: thread.id,
        artifactId: recorded[0].id,
        bytes: pngBytes,
        mimeType: 'image/png',
        authorKind: 'human',
        agentId: null,
        turnId: null
      })
      publish()
    }
    artifact = store.getArtifactByPath(thread.id, logicalPath, thread.directAgentId)
  }

  const singleMount = scope.folders.length === 2 ? scope.folders[1]?.prefix : undefined
  const displayPath = displayWorkspacePath(logicalPath, singleMount)
  return {
    ok: true,
    data: {
      logicalPath,
      displayPath,
      fileName: posix.basename(displayPath),
      artifactId: artifact?.id ?? randomUUID()
    }
  }
}
