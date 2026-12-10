import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { agentRootDir, resolveCowooPaths } from '../paths/cowoo-paths.js'
import { AgentSkillStore, parseSkillFrontmatter } from './agent-skill-store.js'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('AgentSkillStore', () => {
  const projectAgent = { id: 'agent-fe', scope: 'project' as const, projectId: 'proj-1' }
  const globalAgent = { id: 'agent-global', scope: 'global' as const, projectId: null }

  it('performs sandboxed CRUD and parses YAML frontmatter and triggers', async () => {
    const root = makeTempDir('cowoo-skill-crud-')
    const paths = resolveCowooPaths(root)
    const store = new AgentSkillStore(paths)

    const rawSkill = [
      '---',
      'name: Order Smoke Test',
      'description: Cross-repo verification checklist for checkout changes.',
      'triggers:',
      '  keywords:',
      '    - checkout',
      '    - smoke test',
      '  paths:',
      '    - order-svc/src/checkout/**',
      '---',
      '',
      '# Steps',
      '1. Run checkout smoke suite.'
    ].join('\n')

    const created = await store.writeSkill(projectAgent, 'order-smoke-test', { content: rawSkill })
    expect(created.slug).toBe('order-smoke-test')
    expect(created.name).toBe('Order Smoke Test')
    expect(created.description).toBe('Cross-repo verification checklist for checkout changes.')
    expect(created.triggers).toEqual({
      keywords: ['checkout', 'smoke test'],
      paths: ['order-svc/src/checkout/**']
    })
    expect(created.content).toBe(rawSkill)

    const skillFile = store.resolveSkillFilePath(projectAgent, 'order-smoke-test').filePath
    expect(statSync(skillFile).mode & 0o777).toBe(0o600)

    const readBack = await store.readSkill(projectAgent, 'order-smoke-test')
    expect(readBack).toEqual(created)
    expect(await store.readSkill(globalAgent, 'order-smoke-test')).toBeNull()

    const updated = await store.writeSkill(projectAgent, 'order-smoke-test', {
      name: 'Updated Smoke Test',
      description: 'Updated checklist',
      triggers: { keywords: ['payment'] },
      content: '# New Body\nRun tests.'
    })
    expect(updated.name).toBe('Updated Smoke Test')
    expect(updated.triggers).toEqual({ keywords: ['payment'] })
    expect(updated.content).toContain('# New Body')

    const listed = await store.listSkills(projectAgent)
    expect(listed).toHaveLength(1)
    expect(listed[0]?.slug).toBe('order-smoke-test')
    expect(listed[0]?.name).toBe('Updated Smoke Test')

    expect(await store.deleteSkill(projectAgent, 'order-smoke-test')).toBe(true)
    expect(await store.deleteSkill(projectAgent, 'order-smoke-test')).toBe(false)
    expect(await store.listSkills(projectAgent)).toEqual([])
  })

  it('rejects YAML alias bombs and malformed frontmatter', async () => {
    const root = makeTempDir('cowoo-skill-yaml-')
    const store = new AgentSkillStore(resolveCowooPaths(root))

    const aliasBomb = ['---', 'name: &base test', 'description: *base', '---', 'Body'].join('\n')
    expect(() => parseSkillFrontmatter(aliasBomb)).toThrow()
    await expect(
      store.writeSkill(projectAgent, 'alias-bomb', { content: aliasBomb })
    ).rejects.toThrow()

    const unclosed = '---\nname: broken\nBody without closing delimiter'
    await expect(
      store.writeSkill(projectAgent, 'broken-yaml', { content: unclosed })
    ).rejects.toThrow()
  })

  it('rejects invalid slugs, path traversal, and symlink escapes', async () => {
    const root = makeTempDir('cowoo-skill-sandbox-')
    const outside = makeTempDir('cowoo-skill-outside-')
    const paths = resolveCowooPaths(root)
    const store = new AgentSkillStore(paths)

    await expect(store.readSkill(projectAgent, '../other')).rejects.toThrow()
    await expect(store.writeSkill(projectAgent, 'UpperCase', { content: 'hi' })).rejects.toThrow()
    await expect(store.writeSkill(projectAgent, 'bad/slug', { content: 'hi' })).rejects.toThrow()
    await expect(store.deleteSkill(projectAgent, ' spaced ')).rejects.toThrow()

    const skillsDir = join(
      agentRootDir(paths, projectAgent.scope, projectAgent.id, projectAgent.projectId),
      'skills'
    )
    mkdirSync(skillsDir, { recursive: true })
    mkdirSync(outside, { recursive: true })
    writeFileSync(join(outside, 'SKILL.md'), '---\nname: escaped\n---\nsecret')
    symlinkSync(outside, join(skillsDir, 'escaped-dir'), 'dir')

    await expect(store.readSkill(projectAgent, 'escaped-dir')).rejects.toThrow(/symlink/i)
    await expect(
      store.writeSkill(projectAgent, 'escaped-dir', { content: '---\nname: x\n---\nhi' })
    ).rejects.toThrow(/symlink/i)
    await expect(store.deleteSkill(projectAgent, 'escaped-dir')).rejects.toThrow(/symlink/i)

    const okDir = join(skillsDir, 'escaped-file')
    mkdirSync(okDir, { recursive: true })
    symlinkSync(join(outside, 'SKILL.md'), join(okDir, 'SKILL.md'))
    await expect(store.readSkill(projectAgent, 'escaped-file')).rejects.toThrow(/symlink/i)
    expect(await store.listSkills(projectAgent)).toEqual([])
  })

  it('promotes skills to project and global .agents/skills directories with 0o600', async () => {
    const root = makeTempDir('cowoo-skill-promote-')
    const repoRoot = makeTempDir('cowoo-skill-repo-')
    const globalHome = makeTempDir('cowoo-skill-home-')
    const store = new AgentSkillStore(resolveCowooPaths(root))

    const content = '---\nname: deploy-check\ndescription: Pre-deploy checks\n---\nVerify build.\n'
    await store.writeSkill(globalAgent, 'deploy-check', { content })

    const projectPromoted = await store.promoteSkill(
      globalAgent,
      'deploy-check',
      'project',
      repoRoot
    )
    const expectedProjectPath = join(repoRoot, '.agents', 'skills', 'deploy-check', 'SKILL.md')
    expect(projectPromoted.destinationPath).toBe(expectedProjectPath)
    expect(readFileSync(expectedProjectPath, 'utf8')).toBe(content)
    expect(statSync(expectedProjectPath).mode & 0o777).toBe(0o600)

    const globalPromoted = await store.promoteSkill(
      globalAgent,
      'deploy-check',
      'global',
      globalHome
    )
    const expectedGlobalPath = join(globalHome, '.agents', 'skills', 'deploy-check', 'SKILL.md')
    expect(globalPromoted.destinationPath).toBe(expectedGlobalPath)
    expect(readFileSync(expectedGlobalPath, 'utf8')).toBe(content)
    expect(statSync(expectedGlobalPath).mode & 0o777).toBe(0o600)

    await expect(
      store.promoteSkill(globalAgent, 'missing-skill', 'project', repoRoot)
    ).rejects.toThrow()
  })
})
