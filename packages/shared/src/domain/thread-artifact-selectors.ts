import type {
  ArtifactAuthorKind,
  ArtifactDirectoryGroup,
  ArtifactTimelineTurn,
  ThreadArtifact
} from './thread-artifact-schema.js'
import { THREAD_WORKSPACE_TREE_PREFIX } from './workspace-file-schema.js'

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

export interface ArtifactMemberGroup {
  readonly memberKey: string
  readonly authorKind: ArtifactAuthorKind
  readonly agentId: string | null
  readonly latestUpdatedAt: number
  readonly artifacts: readonly ThreadArtifact[]
}

export function artifactActorKey(kind: ArtifactAuthorKind, agentId: string | null): string {
  return kind === 'agent' ? `agent:${agentId ?? 'unknown'}` : kind
}

export function buildArtifactMemberGroups(
  artifacts: readonly ThreadArtifact[]
): ArtifactMemberGroup[] {
  const groups = new Map<
    string,
    {
      memberKey: string
      authorKind: ArtifactAuthorKind
      agentId: string | null
      latestUpdatedAt: number
      artifacts: ThreadArtifact[]
    }
  >()

  for (const artifact of artifacts) {
    const memberKey = artifactActorKey(artifact.updatedByKind, artifact.updatedByAgentId)
    let group = groups.get(memberKey)
    if (!group) {
      group = {
        memberKey,
        authorKind: artifact.updatedByKind,
        agentId: artifact.updatedByAgentId,
        latestUpdatedAt: artifact.updatedAt,
        artifacts: []
      }
      groups.set(memberKey, group)
    } else if (artifact.updatedAt > group.latestUpdatedAt) {
      group.latestUpdatedAt = artifact.updatedAt
    }
    group.artifacts.push(artifact)
  }

  return [...groups.values()]
    .filter((group) => group.artifacts.length > 0)
    .toSorted(
      (a, b) => b.latestUpdatedAt - a.latestUpdatedAt || a.memberKey.localeCompare(b.memberKey)
    )
    .map((group) => ({
      ...group,
      artifacts: group.artifacts.toSorted(
        (a, b) =>
          b.updatedAt - a.updatedAt ||
          compareArtifactNamesNatural(a.fileName, b.fileName) ||
          compareArtifactNamesNatural(a.logicalPath, b.logicalPath)
      )
    }))
}

export function artifactTurnKey(turnId: string | null, kind: ArtifactAuthorKind, time: number) {
  return turnId ?? `${kind}:${Math.floor(time / 300_000)}`
}

export function buildArtifactTimelineTurns(
  artifacts: readonly ThreadArtifact[]
): ArtifactTimelineTurn[] {
  const turns = new Map<string, ArtifactTimelineTurn>()
  for (const artifact of artifacts) {
    const turnKey = artifactTurnKey(
      artifact.latestTurnId,
      artifact.updatedByKind,
      artifact.updatedAt
    )
    let turn = turns.get(turnKey)
    if (!turn) {
      turn = {
        turnKey,
        turnId: artifact.latestTurnId,
        messageId: artifact.latestMessageId,
        authorKind: artifact.updatedByKind,
        agentId: artifact.updatedByAgentId,
        timestamp: artifact.updatedAt,
        artifacts: [],
        movedToLaterTurns: []
      }
      turns.set(turnKey, turn)
    } else if (artifact.updatedAt > turn.timestamp) {
      turn.timestamp = artifact.updatedAt
      turn.messageId = artifact.latestMessageId ?? turn.messageId
    }
    turn.artifacts.push(artifact)
  }
  return [...turns.values()]
    .filter((turn) => turn.artifacts.length > 0)
    .toSorted((a, b) => b.timestamp - a.timestamp || a.turnKey.localeCompare(b.turnKey))
    .map((turn) => ({
      ...turn,
      artifacts: turn.artifacts.toSorted(
        (a, b) => b.updatedAt - a.updatedAt || a.fileName.localeCompare(b.fileName)
      )
    }))
}

function splitDirectorySegments(directory: string): string[] {
  const cleaned = directory.replace(/^\.\//, '').replace(/^\.$/, '')
  return cleaned ? cleaned.split('/').filter(Boolean) : []
}

export function disambiguateArtifactNames(
  artifacts: readonly Pick<ThreadArtifact, 'id' | 'fileName' | 'directory' | 'displayPath'>[]
): Map<string, string> {
  const byName = new Map<
    string,
    Pick<ThreadArtifact, 'id' | 'fileName' | 'directory' | 'displayPath'>[]
  >()
  for (const artifact of artifacts) {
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
