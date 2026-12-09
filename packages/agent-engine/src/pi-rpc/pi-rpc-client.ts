import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { engineExecutableCommand } from '../engine-executable-command.js'

const MAX_RECORD_LENGTH = 16 * 1024 * 1024
const RecordSchema = z.looseObject({ type: z.string() })
const ResponseSchema = RecordSchema.extend({
  id: z.string(),
  command: z.string(),
  success: z.boolean()
})
export type PiRecord = z.infer<typeof RecordSchema>

export class PiRpcRejectedError extends Error {}

export class PiRpcClient {
  private readonly child
  private readonly exited: Promise<void>
  private readonly pending = new Map<
    string,
    {
      command: string
      complete: (error: Error | null, data?: unknown) => void
    }
  >()
  private failure?: Error
  private shutdown?: Promise<void>

  constructor(
    executable: string,
    args: string[],
    options: { cwd: string; env: NodeJS.ProcessEnv },
    onEvent?: (event: PiRecord) => void,
    onFailure?: (error: Error) => void
  ) {
    const invocation = engineExecutableCommand(executable, args)
    const child = spawn(invocation.command, invocation.args, {
      ...options,
      stdio: ['pipe', 'pipe', 'ignore']
    })
    this.child = child
    this.exited = new Promise((resolve) => child.once('close', () => resolve()))

    const fail = (error: Error) => {
      if (this.failure) return
      this.failure = error
      for (const request of this.pending.values()) request.complete(error)
      onFailure?.(error)
    }
    child.on('error', () => fail(new Error('Could not start the Pi executable.')))
    child.stdin.on('error', () => fail(new Error('Pi RPC stopped accepting commands.')))
    child.once('close', () => fail(new Error('Pi RPC exited before the operation finished.')))

    let buffered = ''
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      if (this.failure) return
      buffered += chunk

      try {
        let end: number
        while ((end = buffered.indexOf('\n')) !== -1) {
          if (end > MAX_RECORD_LENGTH) throw new Error('Record too large')
          const line = buffered.slice(0, end)
          buffered = buffered.slice(end + 1)
          if (!line.trim()) continue

          const event = RecordSchema.parse(JSON.parse(line))
          if (event.type !== 'response') {
            onEvent?.(event)
            continue
          }

          const response = ResponseSchema.parse(event)
          const request = this.pending.get(response.id)
          if (!request) continue
          if (response.command !== request.command) throw new Error('Command mismatch')
          request.complete(
            response.success ? null : new PiRpcRejectedError(`Pi RPC rejected ${request.command}.`),
            response.data
          )
        }
        if (buffered.length > MAX_RECORD_LENGTH) throw new Error('Record too large')
      } catch {
        fail(new Error('Pi RPC returned an invalid protocol record.'))
      }
    })
  }

  request(type: string, fields: Record<string, unknown> = {}, timeout = 15_000): Promise<unknown> {
    if (this.failure) return Promise.reject(this.failure)
    if (this.pending.size >= 16)
      return Promise.reject(new Error('Too many pending Pi RPC commands.'))

    const id = randomUUID()
    return new Promise((resolve, reject) => {
      const complete = (error: Error | null, data?: unknown) => {
        if (!this.pending.delete(id)) return
        clearTimeout(timer)
        if (error) reject(error)
        else resolve(data)
      }

      const timer = setTimeout(
        () => complete(new Error(`Pi RPC timed out waiting for ${type}.`)),
        timeout
      )
      this.pending.set(id, { command: type, complete })
      void this.send({ ...fields, type, id }).catch(() =>
        complete(new Error('Could not write to Pi RPC.'))
      )
    })
  }

  async send(record: PiRecord): Promise<void> {
    const stdin = this.child.stdin
    if (!stdin.writable || stdin.writableLength > 1024 * 1024) {
      throw new Error('Pi RPC input is unavailable.')
    }

    await new Promise<void>((resolve, reject) => {
      stdin.write(JSON.stringify(record) + '\n', (error) => (error ? reject(error) : resolve()))
    })
  }

  close(abort = false): Promise<void> {
    this.shutdown ??= this.stop(abort)
    return this.shutdown
  }

  private async stop(abort: boolean): Promise<void> {
    if (abort && !this.failure) await this.request('abort', {}, 500).catch(() => undefined)
    this.child.stdin.end()

    for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
      if (await Promise.race([this.exited.then(() => true), delay(500, false, { ref: false })]))
        return
      this.child.kill(signal)
    }

    await Promise.race([this.exited, delay(500, undefined, { ref: false })])
    for (const request of this.pending.values()) request.complete(new Error('Pi RPC was closed.'))
  }
}
