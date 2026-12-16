import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, opendir, realpath } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { classifyArtifactCategory, IGNORED_ARTIFACT_DIRS, isSystemGarbagePath } from '@cowoo/shared'
import { isWithinRoot } from '../project-directory.js'
import { readArtifactGitStatus, type ArtifactGitChange } from './git-artifact-status.js'
import type { ArtifactRoots } from './thread-artifact-roots.js'

const maxFiles = 15_000
const maxDepth = 10
const maxDirectories = 15_000

export interface ArtifactFingerprint {
  mtimeMs: number
  sizeBytes: number
  contentHash?: string | null
}

export interface ScannedArtifact extends ArtifactFingerprint {
  path: string
  birthtimeMs: number
  private: boolean
}

export async function fingerprintFile(path: string, root: string) {
  const canonical = await realpath(path)
  if (!isWithinRoot(root, canonical) || (await lstat(path)).isSymbolicLink()) return null
  const info = await lstat(canonical)
  if (!info.isFile()) return null
  return {
    path: canonical,
    mtimeMs: info.mtimeMs,
    sizeBytes: info.size,
    birthtimeMs: info.birthtimeMs
  }
}

export async function scanArtifacts(scope: ArtifactRoots) {
  const gitHeads = new Map<string, string>()
  const gitChanges = new Map<string, ArtifactGitChange>()
  const gitRoots = scope.git.map((repo) => repo.scope)
  const files = new Map<string, ScannedArtifact>()
  const directories: { root: string; path: string; prefix: string; excludeNames: Set<string> }[] =
    []
  let truncateReason: 'file_limit' | 'depth_limit' | undefined

  for (const root of scope.roots) {
    const walk = async (path: string, prefix: string, depth: number): Promise<void> => {
      if (files.size >= maxFiles || directories.length >= maxDirectories) {
        truncateReason = 'file_limit'
        return
      }
      const canonical = await realpath(path).catch(() => null)
      if (canonical !== path || root.excludePaths.has(canonical)) return
      // A worktree can appear on disk before its mount is registered.
      if (await lstat(join(path, '.git')).catch(() => null)) {
        gitRoots.push(path)
        return
      }
      const dir = await opendir(path).catch(() => null)
      if (!dir) return
      directories.push({
        root: root.path,
        path,
        prefix,
        excludeNames: depth === 0 ? root.excludeNames : new Set()
      })
      for await (const entry of dir) {
        if (depth === 0 && root.excludeNames.has(entry.name)) continue
        if (isSystemGarbagePath(entry.name)) continue
        const child = join(path, entry.name)
        const logical = prefix + '/' + entry.name
        if (entry.isDirectory() && !IGNORED_ARTIFACT_DIRS.has(entry.name.toLowerCase())) {
          if (depth < maxDepth) await walk(child, logical, depth + 1)
          else truncateReason ??= 'depth_limit'
        } else if (entry.isFile()) {
          const info = await fingerprintFile(child, root.path).catch(() => null)
          if (info) files.set(logical, { ...info, private: root.private })
        }
        if (truncateReason === 'file_limit' || files.size >= maxFiles) {
          truncateReason = 'file_limit'
          break
        }
      }
    }
    await walk(root.path, root.prefix, 0)
  }

  for (const repo of scope.git) {
    if (files.size >= maxFiles || gitChanges.size >= maxFiles) break
    const status = await readArtifactGitStatus(repo)
    if (!status) continue
    gitHeads.set(repo.repoPath, status.head)
    for (const entry of status.entries) {
      const path = join(repo.repoPath, entry.path)
      const tail = relative(repo.scope, path).split(sep).join('/')
      if (
        !isWithinRoot(repo.scope, path) ||
        isSystemGarbagePath(tail) ||
        !classifyArtifactCategory(tail)
      )
        continue
      const logical = repo.workspacePrefix + '/' + tail
      gitChanges.set(logical, { repoPath: repo.repoPath, head: status.head, kind: entry.kind })
      if (entry.kind !== 'deleted') {
        const info = await fingerprintFile(path, repo.scope).catch(() => null)
        if (info) files.set(logical, { ...info, private: false })
      }
      if (files.size >= maxFiles || gitChanges.size >= maxFiles) {
        truncateReason = 'file_limit'
        break
      }
    }
  }

  return { files, directories, truncateReason, gitHeads, gitChanges, gitRoots }
}

const maxHashBytes = 2 * 1024 * 1024
const scanHashBudget = 32 * 1024 * 1024

export function createArtifactFingerprinter() {
  let budget = scanHashBudget
  return async (file: ArtifactFingerprint & { path: string }): Promise<ArtifactFingerprint> => {
    if (file.sizeBytes > maxHashBytes || file.sizeBytes + 1 > budget) return file
    budget -= file.sizeBytes + 1
    try {
      const handle = await open(
        file.path,
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
      )
      try {
        const info = await handle.stat()
        if (
          !info.isFile() ||
          info.size !== file.sizeBytes ||
          info.mtimeMs !== file.mtimeMs ||
          (await realpath(file.path)) !== file.path
        )
          return file
        const hash = createHash('sha256')
        const buffer = Buffer.alloc(Math.min(info.size, 64 * 1024))
        let offset = 0
        while (offset < info.size) {
          const { bytesRead } = await handle.read(
            buffer,
            0,
            Math.min(buffer.length, info.size - offset),
            offset
          )
          if (!bytesRead) return file
          hash.update(buffer.subarray(0, bytesRead))
          offset += bytesRead
        }
        const final = await handle.stat()
        if (final.size === info.size && final.mtimeMs === info.mtimeMs) {
          return { ...file, contentHash: hash.digest('hex') }
        }
      } finally {
        await handle.close()
      }
    } catch {
      // A concurrent replacement will be reconciled on the next scan.
    }
    return file
  }
}
