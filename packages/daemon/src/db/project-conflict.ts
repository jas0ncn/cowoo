import { CHIEF_STORAGE_PROJECT_ID } from '../chief/chief-identity.js'
import type { Project } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import { rowToProject, type ProjectRow } from './row-mappers.js'

export class ProjectAlreadyExistsError extends Error {
  constructor() {
    super('A project with this name and these linked folders already exists.')
  }
}

export function assertUniqueProject(db: DatabaseSync, project: Project): void {
  const paths = new Set(project.repos.map(({ path }) => path))
  const name = project.name.toLowerCase()
  const rows = db
    .prepare('SELECT * FROM projects WHERE id != ?')
    .all(CHIEF_STORAGE_PROJECT_ID) as unknown as ProjectRow[]
  const duplicate = rows.some((row) => {
    if (row.name.toLowerCase() !== name) return false
    const existingPaths = new Set(rowToProject(row).repos.map(({ path }) => path))
    return paths.size === existingPaths.size && [...paths].every((path) => existingPaths.has(path))
  })
  if (duplicate) throw new ProjectAlreadyExistsError()
}
