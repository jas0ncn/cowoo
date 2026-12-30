import { isKnownMacBundleName } from '@cowoo/shared'
import type { DroppedFolderFingerprint } from '@cowoo/shared'
import { NativeFolderPickerUnavailableError } from './web-desktop-shim'

export type FolderSelection = (
  | { mode: 'paths'; paths: string[] }
  | { mode: 'fingerprints'; folders: DroppedFolderFingerprint[] }
) & { nonFolderCount: number; unreadableCount: number; totalItems: number }
type Directory = { name: string; kind: 'directory'; keys(): AsyncIterable<string> }
async function fromHandle(handle: Directory) {
  const childNames: string[] = []
  for await (const name of handle.keys()) {
    childNames.push(name)
    if (childNames.length === 200) break
  }
  return { name: handle.name, childNames }
}
async function fromEntry(entry: FileSystemDirectoryEntry) {
  const reader = entry.createReader()
  const childNames: string[] = []
  while (childNames.length < 200) {
    const batch = await new Promise<FileSystemEntry[]>((ok, fail) => reader.readEntries(ok, fail))
    if (!batch.length) break
    childNames.push(...batch.map((child) => child.name))
  }
  return { name: entry.name, childNames: childNames.slice(0, 200) }
}
export async function extractDroppedEntries(data: DataTransfer): Promise<FolderSelection> {
  // Chromium invalidates the drag data store when the synchronous event handler returns.
  const items = Array.from(data.items)
    .filter((i) => i.kind === 'file')
    .map((item) => {
      const entry = item.webkitGetAsEntry?.()
      const file = item.getAsFile()
      const path = file && window.cowooDesktop?.getFilePath?.(file)
      const handle = (
        item as DataTransferItem & {
          getAsFileSystemHandle?: () => Promise<Directory | { kind: 'file' } | null>
        }
      )
        .getAsFileSystemHandle?.()
        .catch(() => null)
      return { entry, path, handle }
    })
  const totalItems = items.length
  let unreadableCount = 0
  if (window.cowooDesktop && !window.cowooDesktop.isWebMode) {
    const paths: string[] = []
    const incoming = items.flatMap((i) => (i.path ? [i.path] : []))
    unreadableCount = totalItems - incoming.length
    for (let i = 0; i < incoming.length; i += 50) {
      for (const file of await window.cowooDesktop.inspectLocalFiles(incoming.slice(i, i + 50))) {
        if (
          file.kind === 'directory' &&
          !(window.cowooDesktop.platform === 'darwin' && isKnownMacBundleName(file.name))
        )
          paths.push(file.normalizedPath)
        if (file.kind === 'unreadable') unreadableCount++
      }
    }
    return {
      mode: 'paths',
      paths,
      totalItems,
      unreadableCount,
      nonFolderCount: totalItems - paths.length - unreadableCount
    }
  }
  const folders: DroppedFolderFingerprint[] = []
  for (const { entry, handle } of items) {
    try {
      const h = await handle
      if (entry?.isDirectory) folders.push(await fromEntry(entry as FileSystemDirectoryEntry))
      else if (h?.kind === 'directory') folders.push(await fromHandle(h))
    } catch {
      unreadableCount++
    }
  }
  return {
    mode: 'fingerprints',
    folders,
    totalItems,
    nonFolderCount: totalItems - folders.length - unreadableCount,
    unreadableCount
  }
}
function inputFolder() {
  return new Promise<DroppedFolderFingerprint[]>((done) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.webkitdirectory = true
    input.addEventListener('cancel', () => done([]))
    input.addEventListener('change', () => {
      const names = new Set<string>()
      let name = ''
      for (const file of Array.from(input.files ?? [])) {
        const [top, child] = file.webkitRelativePath.split('/')
        if (top && child) {
          name = top
          names.add(child)
        }
        if (names.size === 200) break
      }
      done(name ? [{ name, childNames: [...names] }] : [])
    })
    input.click()
  })
}
export async function pickFoldersWithWebFallback(options: {
  multiple: boolean
  defaultPath?: string
}): Promise<FolderSelection> {
  const counts = { unreadableCount: 0, nonFolderCount: 0 }
  try {
    const paths = await window.cowooDesktop?.pickFolders?.(options)
    if (paths) return { ...counts, mode: 'paths', paths, totalItems: paths.length }
  } catch (error) {
    if (!(error instanceof NativeFolderPickerUnavailableError)) throw error
  }
  const browser = window as Window & {
    showDirectoryPicker?: (options: { mode: 'read' }) => Promise<Directory>
  }
  let folders: DroppedFolderFingerprint[] = []
  try {
    folders = browser.showDirectoryPicker
      ? [await fromHandle(await browser.showDirectoryPicker({ mode: 'read' }))]
      : await inputFolder()
  } catch (error) {
    if (error instanceof DOMException && error.name === 'SecurityError')
      folders = await inputFolder()
    else if (!(error instanceof DOMException && error.name === 'AbortError')) throw error
  }
  return { ...counts, mode: 'fingerprints', folders, totalItems: folders.length }
}
