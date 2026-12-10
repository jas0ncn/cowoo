import { randomUUID } from 'node:crypto'
import {
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile
} from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { parse, stringify } from 'yaml'
import {
  AgentSkillSlugSchema,
  AgentSkillTriggersSchema,
  UpsertAgentSkillInputSchema,
  type Agent,
  type AgentSkillDocument,
  type AgentSkillSummary,
  type AgentSkillTriggers,
  type UpsertAgentSkillInput
} from '@cowoo/shared'
import { agentRootDir, type CowooPaths } from '../paths/cowoo-paths.js'

const SKILL_FILENAME = 'SKILL.md'
const MAX_SKILL_DOC_BYTES = 512 * 1024
const FRONTMATTER_REGEX = /^\uFEFF?---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/

export type SkillAgent = Pick<Agent, 'id' | 'scope' | 'projectId'>

export interface ParsedSkillFrontmatter {
  readonly hasFrontmatter: boolean
  readonly name?: string
  readonly description?: string
  readonly triggers?: AgentSkillTriggers
  readonly body: string
}

function ignoreMissing(error: unknown): null {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  return null
}

function assertSafeSegment(value: string, label: string): string {
  const trimmed = value.trim()
  if (
    !trimmed ||
    trimmed !== value ||
    trimmed === '.' ||
    trimmed === '..' ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('\0')
  ) {
    throw new Error(`Invalid ${label}: ${value}`)
  }
  return trimmed
}

function isContainedPath(parentDir: string, targetPath: string): boolean {
  const rel = relative(parentDir, targetPath)
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel) && !rel.split(sep).includes('..')
}

function sanitizeStringArray(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const items = raw
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
  return items.length > 0 ? items : undefined
}

function normalizeTriggers(raw: unknown): AgentSkillTriggers | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const record = raw as Record<string, unknown>
  const keywords = sanitizeStringArray(record.keywords)
  const paths = sanitizeStringArray(record.paths)
  if (!keywords && !paths) return undefined
  const parsed = AgentSkillTriggersSchema.safeParse({
    ...(keywords ? { keywords } : {}),
    ...(paths ? { paths } : {})
  })
  return parsed.success ? parsed.data : undefined
}

export function parseSkillFrontmatter(text: string): ParsedSkillFrontmatter {
  const trimmedStart = text.replace(/^\uFEFF/, '')
  const match = FRONTMATTER_REGEX.exec(text)
  if (!match) {
    if (/^---[ \t]*(?:\r?\n|$)/.test(trimmedStart)) {
      throw new Error('Malformed skill YAML frontmatter: missing closing --- delimiter')
    }
    return { hasFrontmatter: false, body: text }
  }

  const rawYaml = match[1] ?? ''
  const parsedYaml = rawYaml.trim() ? parse(rawYaml, { schema: 'failsafe', maxAliasCount: 0 }) : {}
  if (parsedYaml !== null && (typeof parsedYaml !== 'object' || Array.isArray(parsedYaml))) {
    throw new Error('Skill YAML frontmatter must be a mapping object')
  }

  const record = (parsedYaml ?? {}) as Record<string, unknown>
  const name =
    typeof record.name === 'string' && record.name.trim() ? record.name.trim() : undefined
  const description = typeof record.description === 'string' ? record.description.trim() : undefined
  const triggers = normalizeTriggers(record.triggers)

  return {
    hasFrontmatter: true,
    name,
    description,
    triggers,
    body: text.slice(match[0].length)
  }
}

function formatSkillDocument(
  slug: string,
  parsed: ParsedSkillFrontmatter,
  input: UpsertAgentSkillInput
): string {
  const hasMetadataOverrides =
    input.name !== undefined || input.description !== undefined || input.triggers !== undefined
  if (parsed.hasFrontmatter && !hasMetadataOverrides) {
    return input.content
  }

  const name = input.name ?? parsed.name ?? slug
  const description = input.description ?? parsed.description ?? ''
  const triggers = normalizeTriggers(input.triggers ?? parsed.triggers)

  const headerObj: Record<string, unknown> = { name, description }
  if (triggers) {
    headerObj.triggers = triggers
  }
  const yamlText = stringify(headerObj).trimEnd()
  const body = parsed.hasFrontmatter ? parsed.body : input.content
  return `---\n${yamlText}\n---\n${body}`
}

async function assertPathChainSafe(
  ancestors: readonly string[],
  rootBoundary?: string
): Promise<void> {
  for (const pathItem of ancestors) {
    const entryStat = await lstat(pathItem).catch(ignoreMissing)
    if (entryStat?.isSymbolicLink()) {
      throw new Error(`Skill path cannot traverse symlink: ${pathItem}`)
    }
  }
  if (rootBoundary) {
    const boundaryStat = await lstat(rootBoundary).catch(ignoreMissing)
    if (boundaryStat) {
      const boundaryReal = await realpath(rootBoundary)
      for (const pathItem of ancestors) {
        const exists = await lstat(pathItem).catch(ignoreMissing)
        if (!exists) continue
        const itemReal = await realpath(pathItem)
        if (!isContainedPath(boundaryReal, itemReal)) {
          throw new Error(`Skill path escapes sandbox: ${pathItem}`)
        }
      }
    }
  }
}

async function writeAtomicFile(file: string, content: string): Promise<void> {
  const dir = dirname(file)
  await mkdir(dir, { recursive: true })
  const temporary = join(dir, `.skill-${randomUUID()}.tmp`)
  try {
    await writeFile(temporary, content, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
    await rename(temporary, file)
  } finally {
    await rm(temporary, { force: true })
  }
}

export class AgentSkillStore {
  constructor(private readonly paths: CowooPaths) {}

  private resolveAgentDir(agent: SkillAgent): string {
    const safeId = assertSafeSegment(agent.id, 'agent id')
    const safeProjectId =
      agent.projectId === null ? null : assertSafeSegment(agent.projectId, 'project id')
    return resolve(agentRootDir(this.paths, agent.scope, safeId, safeProjectId))
  }

  private resolveSkillsDir(agent: SkillAgent): string {
    const agentDir = this.resolveAgentDir(agent)
    const skillsDir = resolve(agentDir, 'skills')
    if (!isContainedPath(agentDir, skillsDir)) {
      throw new Error(`Skills directory escapes agent sandbox: ${agent.id}`)
    }
    return skillsDir
  }

  resolveSkillFilePath(
    agent: SkillAgent,
    slug: string
  ): {
    slug: string
    agentDir: string
    skillsDir: string
    skillDir: string
    filePath: string
  } {
    if (slug.trim() !== slug) {
      throw new Error(`Invalid skill slug: ${slug}`)
    }
    const validSlug = AgentSkillSlugSchema.parse(slug)
    const agentDir = this.resolveAgentDir(agent)
    const skillsDir = this.resolveSkillsDir(agent)
    const skillDir = resolve(skillsDir, validSlug)
    const filePath = resolve(skillDir, SKILL_FILENAME)
    if (!isContainedPath(skillsDir, skillDir) || !isContainedPath(skillDir, filePath)) {
      throw new Error(`Skill path escapes agent sandbox: ${slug}`)
    }
    return { slug: validSlug, agentDir, skillsDir, skillDir, filePath }
  }

  async listSkills(agent: SkillAgent): Promise<AgentSkillSummary[]> {
    const agentDir = this.resolveAgentDir(agent)
    const skillsDir = this.resolveSkillsDir(agent)
    await assertPathChainSafe([skillsDir], agentDir)

    const entries = await readdir(skillsDir, { withFileTypes: true }).catch(ignoreMissing)
    if (!entries) return []

    const results: AgentSkillSummary[] = []
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue
      const parsedSlug = AgentSkillSlugSchema.safeParse(entry.name)
      if (!parsedSlug.success || parsedSlug.data !== entry.name) continue

      const skillDir = join(skillsDir, entry.name)
      const filePath = join(skillDir, SKILL_FILENAME)
      const fileStat = await lstat(filePath).catch(ignoreMissing)
      if (!fileStat || fileStat.isSymbolicLink() || !fileStat.isFile()) continue
      if (fileStat.size > MAX_SKILL_DOC_BYTES) continue

      const content = await readFile(filePath, 'utf8').catch(ignoreMissing)
      if (content === null) continue
      try {
        const meta = parseSkillFrontmatter(content)
        results.push({
          slug: entry.name,
          name: meta.name ?? entry.name,
          description: meta.description ?? '',
          ...(meta.triggers ? { triggers: meta.triggers } : {}),
          updatedAt: Math.trunc(fileStat.mtimeMs)
        })
      } catch {
        continue
      }
    }

    return results.toSorted((a, b) => a.slug.localeCompare(b.slug))
  }

  async readSkill(agent: SkillAgent, slug: string): Promise<AgentSkillDocument | null> {
    const {
      slug: validSlug,
      agentDir,
      skillsDir,
      skillDir,
      filePath
    } = this.resolveSkillFilePath(agent, slug)
    await assertPathChainSafe([skillsDir, skillDir, filePath], agentDir)

    const fileStat = await stat(filePath).catch(ignoreMissing)
    if (!fileStat) return null
    if (!fileStat.isFile() || fileStat.size > MAX_SKILL_DOC_BYTES) {
      throw new Error(`Skill file unavailable or exceeds size limit: ${validSlug}`)
    }

    const content = await readFile(filePath, 'utf8')
    const meta = parseSkillFrontmatter(content)
    return {
      slug: validSlug,
      name: meta.name ?? validSlug,
      description: meta.description ?? '',
      ...(meta.triggers ? { triggers: meta.triggers } : {}),
      updatedAt: Math.trunc(fileStat.mtimeMs),
      content
    }
  }

  prepareSkillContent(slug: string, input: UpsertAgentSkillInput | string): string {
    const rawInput = typeof input === 'string' ? { content: input } : input
    const validated = UpsertAgentSkillInputSchema.parse(rawInput)
    const parsed = parseSkillFrontmatter(validated.content)
    const finalContent = formatSkillDocument(slug, parsed, validated)
    if (Buffer.byteLength(finalContent, 'utf8') > MAX_SKILL_DOC_BYTES) {
      throw new Error(`Skill document exceeds maximum size (${MAX_SKILL_DOC_BYTES} bytes)`)
    }

    return finalContent
  }

  async writeSkill(
    agent: SkillAgent,
    slug: string,
    input: UpsertAgentSkillInput | string
  ): Promise<AgentSkillDocument> {
    const {
      slug: validSlug,
      agentDir,
      skillsDir,
      skillDir,
      filePath
    } = this.resolveSkillFilePath(agent, slug)
    await assertPathChainSafe([skillsDir, skillDir, filePath], agentDir)

    const finalContent = this.prepareSkillContent(validSlug, input)
    await writeAtomicFile(filePath, finalContent)
    const saved = await this.readSkill(agent, validSlug)
    if (!saved) {
      throw new Error(`Failed to read back saved skill: ${validSlug}`)
    }
    return saved
  }

  async deleteSkill(agent: SkillAgent, slug: string): Promise<boolean> {
    const { agentDir, skillsDir, skillDir, filePath } = this.resolveSkillFilePath(agent, slug)
    await assertPathChainSafe([skillsDir, skillDir, filePath], agentDir)

    const existing = await lstat(skillDir).catch(ignoreMissing)
    if (!existing) return false
    await rm(skillDir, { recursive: true, force: true })
    return true
  }

  async promoteSkill(
    agent: SkillAgent,
    slug: string,
    target: 'project' | 'global',
    destinationRoot?: string
  ): Promise<{ destinationPath: string; skill: AgentSkillDocument }> {
    const doc = await this.readSkill(agent, slug)
    if (!doc) {
      throw new Error(`Skill not found: ${slug}`)
    }

    const rootInput = destinationRoot ?? (target === 'global' ? homedir() : '')
    if (!rootInput.trim()) {
      throw new Error(`Destination root is required to promote skill to ${target}`)
    }

    const root = resolve(rootInput)
    const agentsDir = resolve(root, '.agents')
    const skillsDir = resolve(agentsDir, 'skills')
    const skillDir = resolve(skillsDir, doc.slug)
    const destFile = resolve(skillDir, SKILL_FILENAME)
    if (!isContainedPath(root, destFile)) {
      throw new Error(`Promoted skill path escapes destination root: ${destFile}`)
    }

    await assertPathChainSafe([agentsDir, skillsDir, skillDir, destFile], root)
    await writeAtomicFile(destFile, doc.content)

    return {
      destinationPath: destFile,
      skill: doc
    }
  }
}
