import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'
import { engineExecutableCommand, engineProcessEnvironment } from './engine-executable-command.js'

export interface JsonRpcRequestMessage {
  readonly jsonrpc: '2.0'
  readonly id: number | string
  readonly method: string
  readonly params?: unknown
}

export interface JsonRpcNotificationMessage {
  readonly jsonrpc: '2.0'
  readonly method: string
  readonly params?: unknown
}

export interface JsonRpcResponseMessage {
  readonly jsonrpc: '2.0'
  readonly id: number | string
  readonly result?: unknown
  readonly error?: { readonly code: number; readonly message: string; readonly data?: unknown }
}

interface PendingCall {
  resolve(value: unknown): void
  reject(error: Error): void
}

export interface JsonRpcStdioHandlers {
  onNotification?(method: string, params: unknown): void
  onRequest?(method: string, params: unknown): Promise<unknown>
  onStderr?(line: string): void
  onSpawn?(): void
  onExit?(error: JsonRpcProcessExitError): void
}

export class JsonRpcProcessExitError extends Error {
  constructor(
    command: string,
    readonly exitCode: number | null,
    readonly signal: NodeJS.Signals | null
  ) {
    super(`JSON-RPC process "${command}" exited (code=${exitCode}, signal=${signal})`)
  }
}

export class JsonRpcRequestError extends Error {
  constructor(
    readonly rpcCode: number,
    message: string
  ) {
    super(`RPC error (${rpcCode}): ${message}`)
  }
}

export class JsonRpcStdioClient {
  private readonly child: ChildProcessWithoutNullStreams
  private readonly processClosed: Promise<void>
  private readonly pending = new Map<number, PendingCall>()
  private nextId = 1
  private closed = false

  constructor(
    command: string,
    args: readonly string[],
    options: {
      readonly cwd: string
      readonly env?: Record<string, string>
      readonly nodeExecutable?: string
    },
    private readonly handlers: JsonRpcStdioHandlers = {}
  ) {
    const invocation = engineExecutableCommand(command, args, options.nodeExecutable)
    this.child = spawn(invocation.command, invocation.args, {
      cwd: options.cwd,
      env: engineProcessEnvironment(options.env, options.nodeExecutable),
      stdio: ['pipe', 'pipe', 'pipe']
    })
    this.processClosed = new Promise((resolve) => this.child.once('close', () => resolve()))

    const stdoutLines = createInterface({ input: this.child.stdout, crlfDelay: Infinity })
    stdoutLines.on('line', (line) => {
      const trimmed = line.trim()
      if (!trimmed.startsWith('{')) {
        return
      }
      this.handleLine(trimmed)
    })

    const stderrLines = createInterface({ input: this.child.stderr, crlfDelay: Infinity })
    stderrLines.on('line', (line) => {
      this.handlers.onStderr?.(line)
    })

    this.child.once('error', (error) => {
      this.rejectAllPending(error)
    })
    this.child.once('spawn', () => this.handlers.onSpawn?.())

    // Prevent EPIPE on early child exit from emitting an unhandled stream error.
    this.child.stdin.on('error', () => {
      this.closed = true
    })

    this.child.once('exit', (code, signal) => {
      this.closed = true
      const error = new JsonRpcProcessExitError(command, code, signal)
      this.rejectAllPending(error)
      this.handlers.onExit?.(error)
    })
  }

  private handleLine(line: string): void {
    let message: Record<string, unknown>
    try {
      message = JSON.parse(line) as Record<string, unknown>
    } catch {
      return
    }

    const hasId =
      'id' in message && (typeof message['id'] === 'number' || typeof message['id'] === 'string')
    const hasMethod = typeof message['method'] === 'string'

    if (hasId && !hasMethod) {
      if (typeof message['id'] !== 'number') {
        return
      }
      const entry = this.pending.get(message['id'])
      if (!entry) {
        return
      }
      this.pending.delete(message['id'])
      const err = message['error'] as { code?: number; message?: string } | undefined
      if (err) {
        entry.reject(new JsonRpcRequestError(err.code ?? -1, err.message ?? 'Unknown error'))
      } else {
        entry.resolve(message['result'])
      }
      return
    }

    if (hasId && hasMethod) {
      const id = message['id'] as number | string
      const method = message['method'] as string
      const params = message['params']
      void Promise.resolve(this.handlers.onRequest?.(method, params)).then(
        (result) => {
          this.writeFrame({ jsonrpc: '2.0', id, result: result ?? {} })
        },
        (error: unknown) => {
          this.writeFrame({
            jsonrpc: '2.0',
            id,
            error: {
              code: -32603,
              message: error instanceof Error ? error.message : String(error)
            }
          })
        }
      )
      return
    }

    if (hasMethod) {
      this.handlers.onNotification?.(message['method'] as string, message['params'])
    }
  }

  private writeFrame(frame: unknown): void {
    if (this.closed || !this.child.stdin.writable) {
      return
    }
    this.child.stdin.write(`${JSON.stringify(frame)}\n`)
  }

  private rejectAllPending(error: Error): void {
    for (const entry of this.pending.values()) {
      entry.reject(error)
    }
    this.pending.clear()
  }

  request<T = unknown>(method: string, params?: unknown, signal?: AbortSignal): Promise<T> {
    if (this.closed) {
      return Promise.reject(new Error(`Cannot send "${method}": JSON-RPC process is closed.`))
    }
    const id = this.nextId
    this.nextId += 1

    return new Promise<T>((resolve, reject) => {
      const onAbort = () => {
        this.pending.delete(id)
        reject(new Error(`RPC request "${method}" aborted.`))
      }
      if (signal?.aborted) {
        onAbort()
        return
      }
      signal?.addEventListener('abort', onAbort, { once: true })

      this.pending.set(id, {
        resolve: (value) => {
          signal?.removeEventListener('abort', onAbort)
          resolve(value as T)
        },
        reject: (error) => {
          signal?.removeEventListener('abort', onAbort)
          reject(error)
        }
      })
      this.writeFrame({ jsonrpc: '2.0', id, method, ...(params !== undefined ? { params } : {}) })
    })
  }

  notify(method: string, params?: unknown): void {
    this.writeFrame({ jsonrpc: '2.0', method, ...(params !== undefined ? { params } : {}) })
  }

  close(): void {
    if (this.closed) {
      return
    }
    this.closed = true
    this.child.stdin.end()
    if (this.child.exitCode === null) {
      this.child.kill('SIGTERM')
    }
  }

  async closeAndWait(): Promise<void> {
    this.close()
    const forceClose = setTimeout(() => {
      this.child.stdin.destroy()
      this.child.stdout.destroy()
      this.child.stderr.destroy()
      if (this.child.exitCode === null && this.child.signalCode === null) {
        this.child.kill('SIGKILL')
      }
    }, 500)
    forceClose.unref()
    try {
      await this.processClosed
    } finally {
      clearTimeout(forceClose)
    }
  }
}
