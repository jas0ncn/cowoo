import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, isAbsolute, resolve } from 'node:path'
import { decodeCursorFolderUri } from './cursor-transcript-parser.js'

const MAX_WORKSPACE_FILE_BYTES = 256 * 1024

/** Strip line/block comments outside strings, then trailing commas. */
export function stripJsonc(text: string): string {
  let out = ''
  let i = 0
  let inString = false
  let escape = false
  let lineComment = false
  let blockComment = false
  while (i < text.length) {
    const c = text[i]!
    const n = text[i + 1]
    if (lineComment) {
      if (c === '\n' || c === '\r') {
        lineComment = false
        out += c
      }
      i += 1
      continue
    }
    if (blockComment) {
      if (c === '*' && n === '/') {
        blockComment = false
        i += 2
      } else i += 1
      continue
    }
    if (inString) {
      out += c
      if (escape) escape = false
      else if (c === '\\') escape = true
      else if (c === '"') inString = false
      i += 1
      continue
    }
    if (c === '"') {
      inString = true
      out += c
      i += 1
      continue
    }
    if (c === '/' && n === '/') {
      lineComment = true
      i += 2
      continue
    }
    if (c === '/' && n === '*') {
      blockComment = true
      i += 2
      continue
    }
    out += c
    i += 1
  }
  // Second pass: drop trailing commas before } or ] (string-aware).
  let cleaned = ''
  inString = false
  escape = false
  i = 0
  while (i < out.length) {
    const c = out[i]!
    if (inString) {
      cleaned += c
      if (escape) escape = false
      else if (c === '\\') escape = true
      else if (c === '"') inString = false
      i += 1
      continue
    }
    if (c === '"') {
      inString = true
      cleaned += c
      i += 1
      continue
    }
    if (c === ',') {
      let j = i + 1
      while (j < out.length && /\s/.test(out[j]!)) j += 1
      if (j < out.length && (out[j] === '}' || out[j] === ']')) {
        i += 1
        continue
      }
    }
    cleaned += c
    i += 1
  }
  return cleaned
}

function readJsoncFile(filePath: string): unknown | null {
  try {
    if (!existsSync(filePath) || statSync(filePath).size > MAX_WORKSPACE_FILE_BYTES) return null
    return JSON.parse(stripJsonc(readFileSync(filePath, 'utf8'))) as unknown
  } catch {
    return null
  }
}

function isRemoteSchemeUri(uri: string): boolean {
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(uri) && !uri.startsWith('file://')
}

/** Extract local folder paths from a `.code-workspace` file. */
export function parseCodeWorkspaceFolders(filePath: string): string[] {
  const parsed = readJsoncFile(filePath)
  if (!parsed || typeof parsed !== 'object') return []
  const folders = (parsed as { folders?: unknown }).folders
  if (!Array.isArray(folders)) return []
  const baseDir = dirname(filePath)
  const result: string[] = []
  const seen = new Set<string>()
  for (const entry of folders) {
    if (!entry || typeof entry !== 'object') continue
    const rec = entry as { path?: unknown; uri?: unknown }
    let resolved: string | null = null
    if (typeof rec.path === 'string' && rec.path.trim()) {
      const trimmed = rec.path.trim()
      resolved = isAbsolute(trimmed) ? trimmed : resolve(baseDir, trimmed)
    } else if (typeof rec.uri === 'string' && rec.uri.trim()) {
      const uri = rec.uri.trim()
      if (!isRemoteSchemeUri(uri)) {
        const decoded = decodeCursorFolderUri(uri)
        if (decoded && !isRemoteSchemeUri(decoded)) resolved = decoded
      }
    }
    if (resolved && !seen.has(resolved)) {
      seen.add(resolved)
      result.push(resolved)
    }
  }
  return result
}

/**
 * Resolve all local project folder paths from a Cursor `workspace.json`.
 * Supports single-folder and multi-root `.code-workspace` references.
 */
export function resolveCursorWorkspacePaths(
  workspaceJsonPath: string,
  cursorUserDir: string
): string[] {
  const parsed = readJsoncFile(workspaceJsonPath)
  if (!parsed || typeof parsed !== 'object') return []
  const rec = parsed as { folder?: unknown; workspace?: unknown }

  if (typeof rec.folder === 'string' && rec.folder.trim()) {
    const folderUri = rec.folder.trim()
    if (isRemoteSchemeUri(folderUri)) return []
    const decoded = decodeCursorFolderUri(folderUri)
    return decoded && !isRemoteSchemeUri(decoded) ? [decoded] : []
  }

  let workspaceFile: string | null = null
  if (typeof rec.workspace === 'string' && rec.workspace.trim()) {
    const raw = rec.workspace.trim()
    if (!isRemoteSchemeUri(raw)) workspaceFile = decodeCursorFolderUri(raw)
  } else if (rec.workspace && typeof rec.workspace === 'object') {
    const configPath = (rec.workspace as { configPath?: unknown }).configPath
    if (typeof configPath === 'string' && configPath.trim()) {
      const raw = configPath.trim()
      if (!isRemoteSchemeUri(raw)) workspaceFile = decodeCursorFolderUri(raw)
    }
  }

  if (!workspaceFile || !existsSync(workspaceFile)) return []
  // Deleted/empty cases never treat <cursorUserDir>/Workspaces as a project folder.
  const workspacesDir = resolve(cursorUserDir, 'Workspaces')
  return parseCodeWorkspaceFolders(workspaceFile).filter((p) => resolve(p) !== workspacesDir)
}
