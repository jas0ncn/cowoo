import type { SessionTurn } from '@cowoo/shared'
import type { ReadTranscriptOptions } from './session-provider-contract.js'

// Keep global indices and summary metadata even when requesting an older page.
export class TranscriptWindow {
  private readonly buffer: SessionTurn[] = []
  private readonly limit: number
  private readonly before: number
  private eligible = 0
  length = 0
  firstTimestamp: number | null = null
  firstUser: string | undefined
  last: SessionTurn | undefined

  constructor(options?: ReadTranscriptOptions) {
    this.limit = Math.max(1, Math.min(Math.trunc(options?.limit ?? 30) || 1, 200))
    this.before = Number.isFinite(options?.beforeTurn) ? options!.beforeTurn! : Infinity
  }

  push(turn: SessionTurn): void {
    if (!this.length) this.firstTimestamp = turn.timestamp
    if (turn.role === 'user') this.firstUser ??= turn.content
    this.last = turn
    this.length++
    if (turn.index < this.before) this.buffer[this.eligible++ % this.limit] = turn
  }

  page() {
    const start = this.eligible % this.limit
    const slice =
      this.eligible > this.limit
        ? this.buffer.slice(start).concat(this.buffer.slice(0, start))
        : this.buffer.slice()
    return {
      slice,
      totalTurns: this.length,
      hasMoreOlder: this.eligible > this.limit,
      oldestTurnIndex: slice[0]?.index ?? null
    }
  }
}
