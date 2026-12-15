import { resolve } from 'node:path'
import { stripThreadWorkspacePrefix, type Thread } from '@cowoo/shared'
import { isWithinRoot } from '../project-directory.js'
import type { ArtifactRoots } from './thread-artifact-roots.js'
import type { ArtifactActor } from './thread-artifact-store.js'

export type ArtifactTurn = {
  threadId: string
  turnId: string
  agentId: string
  hints: Set<string>
  requiresPathHint: boolean
}

interface ArtifactTurnScope {
  thread: Thread
  turns: ReadonlyMap<string, ArtifactTurn>
  scope?: ArtifactRoots
}

const localActor: ArtifactActor = { kind: 'local', turnId: null, agentId: null }
const humanActor: ArtifactActor = { ...localActor, kind: 'human' }

export function collectToolPaths(input: unknown, paths: Set<string>, depth = 0): void {
  if (!input || typeof input !== 'object' || depth > 4 || paths.size >= 512) return
  for (const [key, value] of Object.entries(input).slice(0, 64)) {
    if (
      typeof value === 'string' &&
      value.length <= 4096 &&
      /^(?:file_?path|path|filename|destination|target)$/i.test(key)
    )
      paths.add(value)
    else if (typeof value === 'object') collectToolPaths(value, paths, depth + 1)
  }
}

export function noteSharedTurnOverlap(
  current: ArtifactTurnScope,
  turn: ArtifactTurn,
  active: Iterable<ArtifactTurnScope>
) {
  if (!current.scope) return
  for (const sibling of active) {
    if (sibling === current || !sibling.turns.size || !sibling.scope) continue
    if (!current.thread.directAgentId && !sibling.thread.directAgentId) continue
    const sharesWorkspace = sibling.scope.folders.some((other) =>
      current.scope!.folders.some(
        ({ path }) => isWithinRoot(path, other.path) || isWithinRoot(other.path, path)
      )
    )
    if (!sharesWorkspace) continue
    // Once scopes overlap, a later scan cannot recover ownership from timing alone.
    if (current.thread.directAgentId) turn.requiresPathHint = true
    if (sibling.thread.directAgentId) {
      for (const other of sibling.turns.values()) other.requiresPathHint = true
    }
  }
}

export function attributeArtifactChange(
  state: ArtifactTurnScope,
  path: string,
  canonical: string,
  humanPath?: string
): ArtifactActor {
  if (canonical === humanPath) return humanActor
  const turns = [...state.turns.values()]
  const cwd = state.scope!.cwd
  const workspaceAlias = resolve(cwd, stripThreadWorkspacePrefix(path))
  const matching = turns.filter((turn) =>
    [...turn.hints].some((hint) => {
      const absolute = resolve(cwd, hint)
      return (
        hint.replace(/^\.\//, '') === path || absolute === canonical || absolute === workspaceAlias
      )
    })
  )
  const turn =
    matching.length === 1
      ? matching[0]
      : turns.length === 1 && !turns[0]?.requiresPathHint
        ? turns[0]
        : undefined
  return turn ? { kind: 'agent', turnId: turn.turnId, agentId: turn.agentId } : localActor
}
