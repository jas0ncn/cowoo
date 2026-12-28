import type { ArtifactDirectoryGroup, ThreadArtifact } from './thread-artifact-schema.js'
import { THREAD_WORKSPACE_TREE_PREFIX } from './workspace-file-schema.js'

export {
  artifactActorKey,
  artifactTurnKey,
  buildArtifactMemberGroups,
  buildArtifactTimelineTurns,
  getArtifactParticipants,
  type ArtifactMemberGroup,
  type ArtifactParticipant
} from './thread-artifact-lineage-selectors.js'

export interface ArtifactFileTreeFolderNode {
  readonly kind: 'folder'
  readonly path: string
  readonly segments: readonly string[]
  readonly isThreadWorkspaceRoot: boolean
  readonly children: readonly ArtifactFileTreeNode[]
}

export interface ArtifactFileTreeFileNode {
  readonly kind: 'file'
  readonly path: string
  readonly artifact: ThreadArtifact
}

export type ArtifactFileTreeNode = ArtifactFileTreeFolderNode | ArtifactFileTreeFileNode

const naturalCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

export function compareArtifactNamesNatural(a: string, b: string): number {
  return naturalCollator.compare(a, b)
}

export function sortArtifactsNaturally(artifacts: readonly ThreadArtifact[]): ThreadArtifact[] {
  return artifacts.toSorted(
    (a, b) =>
      compareArtifactNamesNatural(a.fileName, b.fileName) ||
      compareArtifactNamesNatural(a.displayPath, b.displayPath) ||
      compareArtifactNamesNatural(a.logicalPath, b.logicalPath)
  )
}

interface MutableArtifactFolder {
  name: string
  path: string
  folders: Map<string, MutableArtifactFolder>
  files: ThreadArtifact[]
}

function buildSortedTreeNodes(
  folder: MutableArtifactFolder,
  isRootLevel: boolean
): ArtifactFileTreeNode[] {
  const sortedFolders = [...folder.folders.values()].toSorted((a, b) => {
    if (isRootLevel) {
      if (a.name === THREAD_WORKSPACE_TREE_PREFIX && b.name !== THREAD_WORKSPACE_TREE_PREFIX) {
        return -1
      }
      if (b.name === THREAD_WORKSPACE_TREE_PREFIX && a.name !== THREAD_WORKSPACE_TREE_PREFIX) {
        return 1
      }
    }
    return compareArtifactNamesNatural(a.name, b.name)
  })

  const folderNodes: ArtifactFileTreeFolderNode[] = sortedFolders.map((sub) => {
    let current = sub
    const segments = [current.name]
    // Preserve top-level workspace roots unmerged; compact deep empty single-child folders.
    if (!isRootLevel) {
      while (current.files.length === 0 && current.folders.size === 1) {
        const onlyChild = current.folders.values().next().value
        if (!onlyChild) break
        current = onlyChild
        segments.push(current.name)
      }
    }
    return {
      kind: 'folder',
      path: current.path,
      segments,
      isThreadWorkspaceRoot: isRootLevel && sub.name === THREAD_WORKSPACE_TREE_PREFIX,
      children: buildSortedTreeNodes(current, false)
    }
  })

  const fileNodes: ArtifactFileTreeFileNode[] = folder.files
    .toSorted(
      (a, b) =>
        compareArtifactNamesNatural(a.fileName, b.fileName) ||
        compareArtifactNamesNatural(a.logicalPath, b.logicalPath)
    )
    .map((artifact) => ({
      kind: 'file',
      path: artifact.logicalPath,
      artifact
    }))

  return [...folderNodes, ...fileNodes]
}

export function buildArtifactFileTree(
  artifacts: readonly ThreadArtifact[]
): ArtifactFileTreeNode[] {
  const root: MutableArtifactFolder = { name: '', path: '', folders: new Map(), files: [] }

  for (const artifact of artifacts) {
    const parts = artifact.logicalPath.split('/').filter(Boolean)
    if (parts.length <= 1) {
      root.files.push(artifact)
      continue
    }
    let cursor = root
    for (let i = 0; i < parts.length - 1; i += 1) {
      const segment = parts[i]!
      const nextPath = cursor.path ? `${cursor.path}/${segment}` : segment
      let child = cursor.folders.get(segment)
      if (!child) {
        child = { name: segment, path: nextPath, folders: new Map(), files: [] }
        cursor.folders.set(segment, child)
      }
      cursor = child
    }
    cursor.files.push(artifact)
  }

  const topNodes = buildSortedTreeNodes(root, true)
  // Mirror WorkspaceFileTree expandRoot: unwrap a sole top-level root folder to save indentation.
  if (topNodes.length === 1 && topNodes[0]?.kind === 'folder') {
    return [...topNodes[0].children]
  }
  return topNodes
}

function splitDirectorySegments(directory: string): string[] {
  const cleaned = directory.replace(/^\.\//, '').replace(/^\.$/, '')
  return cleaned ? cleaned.split('/').filter(Boolean) : []
}

export function disambiguateArtifactNames(
  artifacts: readonly Pick<ThreadArtifact, 'id' | 'fileName' | 'directory' | 'displayPath'>[]
): Map<string, string> {
  const uniqueById = new Map<
    string,
    Pick<ThreadArtifact, 'id' | 'fileName' | 'directory' | 'displayPath'>
  >()
  for (const artifact of artifacts) {
    if (!uniqueById.has(artifact.id)) uniqueById.set(artifact.id, artifact)
  }

  const byName = new Map<
    string,
    Pick<ThreadArtifact, 'id' | 'fileName' | 'directory' | 'displayPath'>[]
  >()
  for (const artifact of uniqueById.values()) {
    const key = artifact.fileName.toLowerCase()
    const bucket = byName.get(key)
    if (bucket) bucket.push(artifact)
    else byName.set(key, [artifact])
  }

  const result = new Map<string, string>()
  for (const group of byName.values()) {
    if (group.length < 2) continue
    const segmentsById = new Map(
      group.map((item) => [item.id, splitDirectorySegments(item.directory)] as const)
    )
    const maxDepth = Math.max(1, ...[...segmentsById.values()].map((segs) => segs.length))
    for (const item of group) {
      const segs = segmentsById.get(item.id) ?? []
      let chosen = item.directory === '.' ? '.' : item.directory.replace(/^\.\//, '')
      for (let depth = 1; depth <= maxDepth; depth += 1) {
        const candidate = segs.length === 0 ? '.' : segs.slice(-depth).join('/')
        const unique = group.every((other) => {
          if (other.id === item.id) return true
          const otherSegs = segmentsById.get(other.id) ?? []
          const otherCandidate = otherSegs.length === 0 ? '.' : otherSegs.slice(-depth).join('/')
          return otherCandidate !== candidate
        })
        if (unique) {
          chosen = candidate
          break
        }
      }
      result.set(item.id, chosen)
    }
  }
  return result
}

export function groupArtifactsByDirectory(
  artifacts: readonly ThreadArtifact[]
): ArtifactDirectoryGroup[] {
  const groups = new Map<string, ArtifactDirectoryGroup>()
  for (const artifact of artifacts) {
    const dir = artifact.directory || '.'
    let group = groups.get(dir)
    if (!group) {
      group = { directory: dir, artifacts: [], latestUpdatedAt: artifact.updatedAt }
      groups.set(dir, group)
    }
    group.artifacts.push(artifact)
    if (artifact.updatedAt > group.latestUpdatedAt) {
      group.latestUpdatedAt = artifact.updatedAt
    }
  }
  return [...groups.values()]
    .map((group) => ({
      ...group,
      artifacts: group.artifacts.toSorted(
        (a, b) => b.updatedAt - a.updatedAt || a.fileName.localeCompare(b.fileName)
      )
    }))
    .toSorted((a, b) => {
      if (a.directory === '.' && b.directory !== '.') return -1
      if (b.directory === '.' && a.directory !== '.') return 1
      return b.latestUpdatedAt - a.latestUpdatedAt || a.directory.localeCompare(b.directory)
    })
}
