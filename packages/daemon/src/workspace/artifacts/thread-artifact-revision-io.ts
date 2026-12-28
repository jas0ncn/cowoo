import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, readdir, rename, unlink, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { promisify } from 'node:util'
import { resolveGitBinary } from '../git-command-runner.js'

const execFileAsync = promisify(execFile)

export const MAX_REVISION_BLOB_BYTES = 25 * 1024 * 1024
export const MAX_REVISIONS_PER_ARTIFACT = 20
export const MAX_THREAD_REVISION_BYTES = 200 * 1024 * 1024

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.m4v': 'video/x-m4v',
  '.mkv': 'video/x-matroska',
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.mdx': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.tsv': 'text/tab-separated-values; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jsonl': 'application/x-ndjson; charset=utf-8',
  '.yaml': 'text/yaml; charset=utf-8',
  '.yml': 'text/yaml; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.ts': 'text/plain; charset=utf-8',
  '.tsx': 'text/plain; charset=utf-8',
  '.pdf': 'application/pdf'
}

export function inferArtifactMimeType(path: string): string {
  return MIME_BY_EXT[extname(path).toLowerCase()] ?? 'application/octet-stream'
}

export async function readRegularFileBounded(
  filePath: string
): Promise<{ sizeBytes: number; bytes: Buffer | null } | null> {
  let handle
  try {
    handle = await open(filePath, constants.O_RDONLY | constants.O_NOFOLLOW)
    const info = await handle.stat()
    if (!info.isFile()) return null
    if (info.size > MAX_REVISION_BLOB_BYTES) return { sizeBytes: info.size, bytes: null }
    const bytes = Buffer.alloc(info.size)
    let offset = 0
    while (offset < info.size) {
      const { bytesRead } = await handle.read(bytes, offset, info.size - offset, offset)
      if (!bytesRead) break
      offset += bytesRead
    }
    return { sizeBytes: offset, bytes: bytes.subarray(0, offset) }
  } catch {
    return null
  } finally {
    await handle?.close().catch(() => {})
  }
}

export async function writeContentAddressedBlob(dir: string, bytes: Buffer): Promise<string> {
  const hash = createHash('sha256').update(bytes).digest('hex')
  await mkdir(dir, { recursive: true })
  const dest = join(dir, hash)
  const exists = await lstat(dest).then(
    () => true,
    () => false
  )
  if (!exists) {
    const tmp = join(dir, `.tmp-${randomUUID()}`)
    await writeFile(tmp, bytes)
    try {
      await rename(tmp, dest)
    } catch {
      await unlink(tmp).catch(() => {})
    }
  }
  return hash
}

export async function readGitHeadBlob(repoPath: string, relPath: string): Promise<Buffer | null> {
  try {
    const git = await resolveGitBinary()
    const { stdout } = await execFileAsync(
      git,
      ['--no-optional-locks', '-C', repoPath, 'show', `HEAD:${relPath}`],
      { encoding: 'buffer', maxBuffer: MAX_REVISION_BLOB_BYTES + 4096, timeout: 3_000 }
    )
    return Buffer.isBuffer(stdout) && stdout.byteLength <= MAX_REVISION_BLOB_BYTES ? stdout : null
  } catch {
    return null
  }
}

export async function pruneRevisionBlobFiles(
  dir: string,
  activeHashes: ReadonlySet<string>
): Promise<void> {
  const entries = await readdir(dir).catch(() => [] as string[])
  for (const name of entries) {
    if (name.startsWith('.tmp-') || activeHashes.has(name)) continue
    await unlink(join(dir, name)).catch(() => {})
  }
}
