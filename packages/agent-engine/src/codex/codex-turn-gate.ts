// A reused app-server can deliver notifications before turn/start returns the new ID.
export class CodexTurnGate {
  private readonly ready = Promise.withResolvers<string | undefined>()
  private readonly pending: { id: string; deliver: () => void }[] = []
  private current?: string

  constructor(private readonly reused: boolean) {}

  receive(id: string | undefined, method: string, deliver: () => void) {
    if (!id) return deliver()
    if (this.reused && !this.current) {
      this.pending.push({ id, deliver })
      return
    }
    if (this.current && this.current !== id) return
    if (method === 'turn/started') this.current = id
    deliver()
  }

  start(id?: string) {
    if (this.reused && !id) throw new Error('Codex did not identify the new turn.')
    this.current ??= id
    this.ready.resolve(this.current)
    for (const item of this.pending.splice(0)) if (item.id === this.current) item.deliver()
  }

  async accepts(id: string) {
    if (this.reused) return id === (await this.ready.promise)
    return !this.current || this.current === id
  }

  close() {
    this.ready.resolve(undefined)
    this.pending.length = 0
  }
}
