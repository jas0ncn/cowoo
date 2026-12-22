import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CowooDatabase } from '../../db/cowoo-database.js'
import { resolveCowooPaths, threadAttachmentsDir } from '../../paths/cowoo-paths.js'
import { cleanOrphanThreadAttachments } from './thread-attachment-orphans.js'

const fixtures: Array<{ root: string; database?: CowooDatabase }> = []

afterEach(async () => {
  for (const { root, database } of fixtures.splice(0)) {
    database?.close()
    await rm(root, { recursive: true, force: true })
  }
})

describe('cleanOrphanThreadAttachments folder safety', () => {
  it('never touches user directories referenced by folder attachments while still removing orphan file snapshots', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cowoo-orphan-folder-'))
    const paths = resolveCowooPaths(join(root, '.cowoo'))
    const cowooDb = new CowooDatabase(paths.dbFile)
    fixtures.push({ root, database: cowooDb })

    const userFolder = join(root, 'precious-user-folder')
    await mkdir(userFolder, { recursive: true })
    await writeFile(join(userFolder, 'keep.txt'), 'do not delete')

    const attachDir = threadAttachmentsDir(paths, 't1')
    await mkdir(attachDir, { recursive: true })
    const orphanFileId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.txt'
    await writeFile(join(attachDir, orphanFileId), 'orphan')

    cleanOrphanThreadAttachments(
      paths,
      cowooDb.db,
      't1',
      [
        {
          id: '11111111-1111-1111-1111-111111111111',
          kind: 'folder',
          name: 'precious-user-folder',
          path: userFolder,
          entryCount: 1
        },
        {
          id: orphanFileId,
          kind: 'file',
          name: 'orphan.txt',
          mimeType: 'text/plain',
          size: 6
        }
      ],
      []
    )

    // Allow async fire-and-forget rm to settle.
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(existsSync(join(userFolder, 'keep.txt'))).toBe(true)
    expect(existsSync(join(attachDir, orphanFileId))).toBe(false)
  })
})
