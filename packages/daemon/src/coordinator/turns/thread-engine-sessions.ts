import { WOO_AGENT_ID, WOO_THREAD_ID } from '@cowoo/shared'
import { createHash } from 'node:crypto'
import type { AgentTurnInput, EngineSession } from '@cowoo/agent-engine'
import type { TurnCredentials, TurnGrant } from '../../auth/turn-credentials.js'

const IDLE_TIMEOUT = 10 * 60_000
const MAX_IDLE = 3

interface Entry extends EngineSession {
  key: string
  engine: AgentTurnInput['engine']
  threadId: string
  fingerprint: string
  credentials: ReturnType<TurnCredentials['createSession']>
  nativeId?: string
  timer?: ReturnType<typeof setTimeout>
  readonly resident: boolean
  invalid: boolean
  disposing?: Promise<void>
}

function fingerprint(input: AgentTurnInput, grant: TurnGrant) {
  const { origin } = grant
  return createHash('sha256')
    .update(
      JSON.stringify([
        grant.caller.projectId,
        origin?.provider,
        origin?.externalChatId,
        origin?.nativeGroupBotId,
        origin?.senderTrustTier,
        origin?.senderTrustTier === 'collaborator'
          ? (origin.collaboratorKey ?? grant.caller.sourceMessageId)
          : undefined,
        grant.browser,
        input.permissionMode,
        input.engine,
        input.cwd,
        input.workspaceMountPaths,
        input.attachedFolderPaths ?? [],
        input.readonlyAttachmentDir,
        input.nativeSessionDirectory,
        input.executableOverride,
        input.extraArgs,
        input.env,
        input.model,
        input.effort,
        input.engine === 'opencode' || input.engine === 'pi' ? undefined : input.systemContext
      ])
    )
    .digest('hex')
}

export class ThreadEngineSessions {
  private readonly closing = new Map<string, Set<{ entry: Entry; closed: Promise<void> }>>()
  private readonly idle = new Map<string, Entry>()
  private readonly active = new Map<string, { entry: Entry; end: () => void }>()

  async checkout(input: AgentTurnInput, grant: TurnGrant, credentials: TurnCredentials) {
    input.signal.throwIfAborted()
    const { threadId, agentId, sourceMessageId } = grant.caller
    const key = JSON.stringify([threadId, agentId])
    while (true) {
      const pending = this.closing.get(key)
      if (!pending || pending.size === 0) break
      await Promise.all([...pending].map(({ closed }) => closed))
      input.signal.throwIfAborted()
    }
    const signature = fingerprint(input, grant)
    let entry = this.idle.get(key)
    if (entry) {
      clearTimeout(entry.timer)
      this.idle.delete(key)
      if (
        entry.invalid ||
        input.forkSession ||
        !input.resumeHandle ||
        input.resumeHandle.nativeSessionId !== entry.nativeId ||
        entry.fingerprint !== signature
      ) {
        await this.dispose(entry)
        entry = undefined
      }
    }

    input.signal.throwIfAborted()
    const session: Entry = entry ?? {
      key,
      engine: input.engine,
      threadId,
      fingerprint: signature,
      resident: threadId === WOO_THREAD_ID && agentId === WOO_AGENT_ID && !grant.origin,
      invalid: false,
      credentials: credentials.createSession(grant.caller),
      invalidate: () => {
        session.invalid = true
        session.credentials.revoke()
        if (this.idle.get(key) === session) void this.dispose(session)
      }
    }

    this.active.set(sourceMessageId, {
      entry: session,
      end: session.credentials.begin(sourceMessageId, grant.browser, input.signal, grant)
    })
    return session
  }

  async release(messageId: string, nativeId?: string) {
    const lease = this.active.get(messageId)
    if (!lease) return
    this.active.delete(messageId)
    lease.end()
    const { entry } = lease
    if (!nativeId || !entry.resource || entry.invalid) return this.dispose(entry)

    const previous = this.idle.get(entry.key)
    if (previous) void this.dispose(previous)
    entry.nativeId = nativeId
    if (!entry.resident)
      entry.timer = setTimeout(() => void this.dispose(entry), IDLE_TIMEOUT).unref()
    this.idle.set(entry.key, entry)

    const expiring = [...this.idle.values()].filter((item) => !item.resident)
    if (expiring.length > MAX_IDLE) void this.dispose(expiring[0]!)
  }

  async clear(filter: { threadId?: string; engine?: AgentTurnInput['engine'] } = {}) {
    const matches = (entry: Entry) =>
      (!filter.threadId || entry.threadId === filter.threadId) &&
      (!filter.engine || entry.engine === filter.engine)

    // A source change must not interrupt an active turn or cache its old process again.
    for (const { entry } of this.active.values()) if (matches(entry)) entry.invalid = true
    await Promise.all([
      ...[...this.closing.values()]
        .flatMap((set) => [...set])
        .filter(({ entry }) => matches(entry))
        .map(({ closed }) => closed),
      ...[...this.idle.values()].filter(matches).map((entry) => this.dispose(entry))
    ])
  }

  private dispose(entry: Entry): Promise<void> {
    if (entry.disposing) return entry.disposing
    clearTimeout(entry.timer)
    if (this.idle.get(entry.key) === entry) this.idle.delete(entry.key)
    entry.credentials.revoke()
    let pendingSet = this.closing.get(entry.key)
    if (!pendingSet) {
      pendingSet = new Set()
      this.closing.set(entry.key, pendingSet)
    }
    const record: { entry: Entry; closed: Promise<void> } = {
      entry,
      closed: Promise.resolve()
    }
    const closed = Promise.resolve()
      .then(() => entry.resource?.close())
      .catch(() => undefined)
      .finally(() => {
        pendingSet.delete(record)
        if (pendingSet.size === 0 && this.closing.get(entry.key) === pendingSet) {
          this.closing.delete(entry.key)
        }
      })
    record.closed = closed
    entry.disposing = closed
    pendingSet.add(record)
    return closed
  }
}
