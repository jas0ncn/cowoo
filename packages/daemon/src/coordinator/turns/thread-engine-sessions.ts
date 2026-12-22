import { createHash } from 'node:crypto'
import type { AgentTurnInput, EngineSession } from '@cowoo/agent-engine'
import type { TurnCredentials, TurnGrant } from '../../auth/turn-credentials.js'

const IDLE_TIMEOUT = 10 * 60_000
const MAX_IDLE = 3

interface Entry extends EngineSession {
  key: string
  threadId: string
  fingerprint: string
  credentials: ReturnType<TurnCredentials['createSession']>
  nativeId?: string
  timer?: ReturnType<typeof setTimeout>
  invalid: boolean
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
        grant.browser,
        input.permissionMode,
        input.engine,
        input.cwd,
        input.workspaceMountPaths,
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
  private readonly closing = new Map<string, Promise<void>>()
  private readonly idle = new Map<string, Entry>()
  private readonly active = new Map<string, { entry: Entry; end: () => void }>()

  async checkout(input: AgentTurnInput, grant: TurnGrant, credentials: TurnCredentials) {
    input.signal.throwIfAborted()
    const { threadId, agentId, sourceMessageId } = grant.caller
    const key = JSON.stringify([threadId, agentId])
    const pending = this.closing.get(key)
    if (pending) {
      await pending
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
      threadId,
      fingerprint: signature,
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
    entry.timer = setTimeout(() => void this.dispose(entry), IDLE_TIMEOUT).unref()
    this.idle.set(entry.key, entry)

    if (this.idle.size > MAX_IDLE) {
      const oldest = this.idle.values().next().value
      if (oldest) void this.dispose(oldest)
    }
  }

  async clear(threadId?: string) {
    await Promise.all(
      [...this.idle.values()]
        .filter((entry) => !threadId || entry.threadId === threadId)
        .map((entry) => this.dispose(entry))
    )
  }

  private async dispose(entry: Entry) {
    clearTimeout(entry.timer)
    if (this.idle.get(entry.key) === entry) this.idle.delete(entry.key)
    entry.credentials.revoke()
    const closed = Promise.resolve(entry.resource?.close())
    this.closing.set(entry.key, closed)
    try {
      await closed
    } finally {
      if (this.closing.get(entry.key) === closed) this.closing.delete(entry.key)
    }
  }
}
