import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { execFile } from 'node:child_process'
import { lstat, open, opendir, realpath } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { promisify } from 'node:util'
import { classifyArtifactCategory, IGNORED_ARTIFACT_DIRS, isSystemGarbagePath } from '@cowoo/shared'
import { isWithinRoot } from '../project-directory.js'
import type { ArtifactRoots } from './thread-artifact-roots.js'

const maxFiles = 15_000
const maxDepth = 10
const maxDirectories = 15_000
const execFileAsync = promisify(execFile)

export interface ArtifactFingerprint {
  mtimeMs: number
  sizeBytes: number
  contentHash?: string | null
}

export interface ScannedArtifact extends ArtifactFingerprint {
  path: string
  birthtimeMs: number
  private: boolean
  gitTracked: boolean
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
          if (info) files.set(logical, { ...info, private: root.private, gitTracked: false })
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
    if (files.size >= maxFiles) break
    const status = await execFileAsync(
      'git',
      [
        '-C',
        repo.repoPath,
        '--no-optional-locks',
        'status',
        '--porcelain=v1',
        '-z',
        '-uall',
        '--',
        repo.scopePathPrefix ?? '.'
      ],
      { timeout: 4_000, maxBuffer: 4 * 1024 * 1024 }
    ).catch(() => null)
    if (!status) continue
    const records = status.stdout.split('\0').filter(Boolean)
    for (let i = 0; i < records.length; i++) {
      const record = records[i]!
      const path = join(repo.repoPath, record.slice(3))
      if (/^[RC]|^.[RC]/.test(record)) i++
      const tail = relative(repo.scope, path).split(sep).join('/')
      if (
        !isWithinRoot(repo.scope, path) ||
        isSystemGarbagePath(tail) ||
        !classifyArtifactCategory(tail)
      )
        continue
      const info = await fingerprintFile(path, repo.scope).catch(() => null)
      if (info)
        files.set(repo.workspacePrefix + '/' + tail, {
          ...info,
          private: false,
          gitTracked: !record.startsWith('??') && record[0] !== 'A'
        })
      if (files.size >= maxFiles) {
        truncateReason = 'file_limit'
        break
      }
    }
  }

  return { files, directories, truncateReason }
}

const maxHashBytes = 2 * 1024 * 1024
const scanHashBudget = 32 * 1024 * 1024

export function createArtifactFingerprinter() {
  let budget = scanHashBudget
  return async (file: ScannedArtifact): Promise<ScannedArtifact> => {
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
