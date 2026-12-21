import type { SessionTurnStep } from '@cowoo/shared'
import { MAX_TRANSCRIPT_STEPS, truncateToolSummary } from './safe-jsonl-reader.js'

// Parallel calls can finish out of order and in later JSONL records.
export class TranscriptToolResults {
  private readonly pending = new Map<string, SessionTurnStep>()

  constructor(private readonly includeOutput: boolean) {}

  start(id: unknown, name: string, input: string): SessionTurnStep {
    const step: SessionTurnStep = { kind: 'tool', name, summary: this.includeOutput ? '' : input }
    if (typeof id === 'string' && id) {
      if (this.pending.size >= MAX_TRANSCRIPT_STEPS) {
        this.pending.delete(this.pending.keys().next().value!)
      }
      this.pending.set(id, step)
    }
    return step
  }

  finish(id: unknown, output: unknown, failed?: boolean): void {
    if (typeof id !== 'string') {
      return
    }
    const step = this.pending.get(id)
    if (!step) {
      return
    }
    this.pending.delete(id)
    if (failed !== undefined) {
      step.status = failed ? 'error' : 'ok'
    }
    if (this.includeOutput) {
      const text = Array.isArray(output)
        ? output
            .filter((block) => block?.type === 'text' && typeof block.text === 'string')
            .map((block) => block.text)
            .join('\n')
        : output
      step.summary = typeof text === 'string' ? truncateToolSummary(text) : ''
    }
  }
}
