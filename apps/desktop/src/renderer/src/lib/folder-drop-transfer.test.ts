import { it, expect, vi, afterEach } from 'vitest'
import { extractDroppedEntries } from './folder-drop-transfer'
afterEach(() => vi.unstubAllGlobals())
it('snapshots every item synchronously and reads only immediate entry names', async () => {
  vi.stubGlobal('window', { cowooDesktop: { isWebMode: true } })
  const items = ['a', 'b'].map((name) => ({
    kind: 'file',
    getAsFile: () => null,
    getAsFileSystemHandle: async () => ({
      kind: 'directory',
      name,
      async *keys() {
        yield 'inner'
      }
    })
  }))
  const promise = extractDroppedEntries({ items } as unknown as DataTransfer)
  items.splice(0)
  expect(await promise).toMatchObject({
    totalItems: 2,
    folders: [
      { name: 'a', childNames: ['inner'] },
      { name: 'b', childNames: ['inner'] }
    ]
  })
})
it('uses native inspection for files and macOS packages', async () => {
  const paths = ['repo', 'Test.app', 'file']
  vi.stubGlobal('window', {
    cowooDesktop: {
      platform: 'darwin',
      getFilePath: (name: string) => name,
      inspectLocalFiles: async () =>
        paths.map((name) => ({
          name,
          normalizedPath: name,
          kind: name === 'file' ? 'file' : 'directory'
        }))
    }
  })
  const items = paths.map((name) => ({
    kind: 'file',
    getAsFile: () => name,
    webkitGetAsEntry: () => ({ isDirectory: true })
  }))
  expect(await extractDroppedEntries({ items } as unknown as DataTransfer)).toMatchObject({
    paths: ['repo'],
    nonFolderCount: 2
  })
})
