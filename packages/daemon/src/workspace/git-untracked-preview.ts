import { constants } from 'node:fs'
import { lstat, open, readlink, realpath } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'

export async function buildUntrackedPreview(
  repoPath: string,
  filePath: string,
  maxPatchBytes: number
): Promise<{ patch: string; additions: number; truncated: boolean; isBinary: boolean }> {
  const fullPath = resolve(repoPath, filePath)
  try {
    const lstats = await lstat(fullPath)
    // Never follow untracked symlinks into targets outside the repository; render symlink target like Git.
    if (lstats.isSymbolicLink()) {
      const target = await readlink(fullPath)
      const header = `--- /dev/null\n+++ b/${filePath}\n@@ -0,0 +1,1 @@`
      return {
        patch: `${header}\n+${target}`,
        additions: 1,
        truncated: false,
        isBinary: false
      }
    }
    if (!lstats.isFile()) {
      return { patch: '', additions: 0, truncated: false, isBinary: true }
    }
    const repoReal = await realpath(resolve(repoPath))
    const fileReal = await realpath(fullPath)
    const rel = relative(repoReal, fileReal)
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
      throw new Error(`File path escapes repository boundary: ${filePath}`)
    }
    const bytesToRead = Math.min(lstats.size, maxPatchBytes)
    const buf = Buffer.alloc(bytesToRead)
    const fd = await open(
      fileReal,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
    )
    try {
      await fd.read(buf, 0, bytesToRead, 0)
    } finally {
      await fd.close()
    }
    if (buf.includes(0)) {
      return { patch: '', additions: 0, truncated: false, isBinary: true }
    }
    const text = buf.toString('utf8')
    const lines = text.length === 0 ? [] : text.replace(/\n$/, '').split('\n')
    const header = `--- /dev/null\n+++ b/${filePath}\n@@ -0,0 +1,${lines.length} @@`
    const body = lines.map((line) => `+${line}`).join('\n')
    const truncated = lstats.size > maxPatchBytes
    return {
      patch: body ? `${header}\n${body}` : header,
      additions: lines.length,
      truncated,
      isBinary: false
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes('escapes repository boundary')) {
      throw error
    }
    return { patch: '', additions: 0, truncated: false, isBinary: false }
  }
}
