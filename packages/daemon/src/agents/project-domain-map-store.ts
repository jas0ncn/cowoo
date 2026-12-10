import { randomUUID } from 'node:crypto'
import {
  lstat,
  mkdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  unlink,
  writeFile
} from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { UpdateProjectDomainMapInputSchema } from '@cowoo/shared'
import type { CowooPaths } from '../paths/cowoo-paths.js'

const DOMAIN_MAP_FILENAME = 'DOMAIN_MAP.md'

function ignoreMissing(error: unknown): null {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  return null
}

function isContainedPath(parentDir: string, targetPath: string): boolean {
  const rel = relative(parentDir, targetPath)
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel) && !rel.split(sep).includes('..')
}

async function assertNoSymlinkEscape(
  baseDir: string,
  projectDir: string,
  filePath: string
): Promise<void> {
  const baseStat = await lstat(baseDir).catch(ignoreMissing)
  if (baseStat?.isSymbolicLink()) {
    throw new Error(`Projects root cannot be a symlink: ${baseDir}`)
  }

  const projectStat = await lstat(projectDir).catch(ignoreMissing)
  if (projectStat) {
    if (projectStat.isSymbolicLink()) {
      throw new Error(`Project directory escapes sandbox via symlink: ${projectDir}`)
    }
    const [baseReal, projectReal] = await Promise.all([realpath(baseDir), realpath(projectDir)])
    if (!isContainedPath(baseReal, projectReal)) {
      throw new Error(`Project directory escapes sandbox: ${projectDir}`)
    }
  }

  const fileStat = await lstat(filePath).catch(ignoreMissing)
  if (fileStat?.isSymbolicLink()) {
    throw new Error(`DOMAIN_MAP.md cannot be a symlink: ${filePath}`)
  }
}

async function writeAtomicFile(file: string, content: string): Promise<void> {
  const dir = dirname(file)
  await mkdir(dir, { recursive: true })
  const temporary = join(dir, `.domain-map-${randomUUID()}.tmp`)
  try {
    await writeFile(temporary, content, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
    await rename(temporary, file)
  } finally {
    await rm(temporary, { force: true })
  }
}

export class ProjectDomainMapStore {
  constructor(private readonly paths: CowooPaths) {}

  resolveFilePath(projectId: string): string {
    const trimmed = projectId.trim()
    if (
      !trimmed ||
      trimmed !== projectId ||
      trimmed === '.' ||
      trimmed === '..' ||
      trimmed.includes('/') ||
      trimmed.includes('\\') ||
      trimmed.includes('\0')
    ) {
      throw new Error(`Invalid project id: ${projectId}`)
    }

    const projectsBase = resolve(this.paths.projectsDir)
    const projectDir = resolve(projectsBase, trimmed)
    const filePath = resolve(projectDir, DOMAIN_MAP_FILENAME)
    if (!isContainedPath(projectsBase, projectDir) || !isContainedPath(projectDir, filePath)) {
      throw new Error(`Project domain map path escapes sandbox: ${projectId}`)
    }
    return filePath
  }

  async readSnapshot(projectId: string): Promise<string | null> {
    const filePath = this.resolveFilePath(projectId)
    await assertNoSymlinkEscape(resolve(this.paths.projectsDir), dirname(filePath), filePath)
    return readFile(filePath, 'utf8').catch(ignoreMissing)
  }

  async read(projectId: string): Promise<string> {
    return (await this.readSnapshot(projectId)) ?? ''
  }

  async readWithMetadata(
    projectId: string
  ): Promise<{ content: string; updatedAt: number | null }> {
    const filePath = this.resolveFilePath(projectId)
    await assertNoSymlinkEscape(resolve(this.paths.projectsDir), dirname(filePath), filePath)

    const content = await readFile(filePath, 'utf8').catch(ignoreMissing)
    if (content === null) {
      return { content: '', updatedAt: null }
    }
    const info = await stat(filePath).catch(ignoreMissing)
    return {
      content,
      updatedAt: info ? Math.trunc(info.mtimeMs) : null
    }
  }

  async write(projectId: string, content: string): Promise<{ updatedAt: number }> {
    const parsed = UpdateProjectDomainMapInputSchema.parse({ content })
    const filePath = this.resolveFilePath(projectId)
    await assertNoSymlinkEscape(resolve(this.paths.projectsDir), dirname(filePath), filePath)
    await writeAtomicFile(filePath, parsed.content)
    const info = await stat(filePath)
    return { updatedAt: Math.trunc(info.mtimeMs) }
  }

  async delete(projectId: string): Promise<boolean> {
    const filePath = this.resolveFilePath(projectId)
    await assertNoSymlinkEscape(resolve(this.paths.projectsDir), dirname(filePath), filePath)
    const result = await unlink(filePath).catch(ignoreMissing)
    return result !== null
  }
}
