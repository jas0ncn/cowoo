import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DaemonWsEvent } from '@cowoo/shared'
import { expect, it } from 'vitest'
import { WorkspaceFileWatcher } from './workspace-file-watcher.js'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitFor(check: () => boolean, timeoutMs = 6000): Promise<void> {
  const startedAt = Date.now()
  while (!check()) {
    if (Date.now() - startedAt > timeoutMs) throw new Error('Timed out waiting for watcher event')
    await sleep(50)
  }
}

function fileEvents(events: DaemonWsEvent[]) {
  return events.filter((event) => event.kind === 'workspace_file_updated')
}

it('broadcasts a workspace file change and stops after unsubscribe', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cowoo-file-watch-'))
  const file = join(dir, 'notes.md')
  await writeFile(file, 'one')
  const events: DaemonWsEvent[] = []
  const watcher = new WorkspaceFileWatcher((event) => events.push(event))
  try {
    const watchId = await watcher.subscribe({
      projectId: 'project-1',
      threadId: 'thread-1',
      logicalPath: 'repo/notes.md',
      targetPath: file
    })
    expect(watchId).toBeTruthy()

    await writeFile(file, 'two')
    await waitFor(() => fileEvents(events).length === 1)
    expect(fileEvents(events)[0]).toMatchObject({
      kind: 'workspace_file_updated',
      projectId: 'project-1',
      threadId: 'thread-1',
      path: 'repo/notes.md',
      deleted: false
    })
    expect(typeof fileEvents(events)[0]!.revision).toBe('string')

    watcher.unsubscribe(watchId!)
    await writeFile(file, 'three')
    await sleep(700)
    expect(fileEvents(events)).toHaveLength(1)
  } finally {
    watcher.closeAll()
    await rm(dir, { recursive: true, force: true })
  }
})

it('keeps a shared directory watcher alive until the last subscriber leaves', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cowoo-file-watch-'))
  const first = join(dir, 'a.txt')
  const second = join(dir, 'b.txt')
  await writeFile(first, 'a')
  await writeFile(second, 'b')
  const events: DaemonWsEvent[] = []
  const watcher = new WorkspaceFileWatcher((event) => events.push(event))
  try {
    const firstId = await watcher.subscribe({
      projectId: 'project-1',
      threadId: 'thread-1',
      logicalPath: 'repo/a.txt',
      targetPath: first
    })
    const secondId = await watcher.subscribe({
      projectId: 'project-1',
      threadId: 'thread-2',
      logicalPath: 'repo/b.txt',
      targetPath: second
    })
    expect(firstId && secondId).toBeTruthy()

    watcher.unsubscribe(firstId!)
    await writeFile(second, 'changed')
    await waitFor(() => fileEvents(events).length === 1)
    expect(fileEvents(events)[0]).toMatchObject({ threadId: 'thread-2', path: 'repo/b.txt' })
  } finally {
    watcher.closeAll()
    await rm(dir, { recursive: true, force: true })
  }
})

it('reports deletion with a null revision', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cowoo-file-watch-'))
  const file = join(dir, 'gone.txt')
  await writeFile(file, 'here')
  const events: DaemonWsEvent[] = []
  const watcher = new WorkspaceFileWatcher((event) => events.push(event))
  try {
    await watcher.subscribe({
      projectId: 'project-1',
      threadId: null,
      logicalPath: 'repo/gone.txt',
      targetPath: file
    })
    await sleep(150)
    await rm(file)
    await waitFor(() => fileEvents(events).length === 1)
    expect(fileEvents(events)[0]).toMatchObject({ deleted: true, revision: null })
  } finally {
    watcher.closeAll()
    await rm(dir, { recursive: true, force: true })
  }
})

it('does not reopen a directory after shutdown races with target resolution', async () => {
  const watcher = new WorkspaceFileWatcher(() => {})
  const pending = watcher.subscribe({
    projectId: 'p',
    threadId: null,
    logicalPath: 'file',
    targetPath: join(tmpdir(), 'file')
  })
  watcher.closeAll()
  expect(await pending).toBeNull()
})
