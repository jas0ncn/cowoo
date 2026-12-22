export const CLI_EXIT_CODES = {
  ok: 0,
  error: 1,
  usage: 2,
  unauthorized: 3,
  unreachable: 4
} as const

export type CliExitCode = (typeof CLI_EXIT_CODES)[keyof typeof CLI_EXIT_CODES]

export interface CliConnection {
  readonly baseUrl: string
  readonly token: string
  readonly mode: 'agent_turn' | 'master'
}

export interface CliIo {
  readonly stdin?: string
  readonly stdout: (text: string) => void
  readonly stderr: (text: string) => void
}

export interface CliFlagSpec {
  readonly type: 'string' | 'boolean'
  readonly short?: string
  readonly description: string
  readonly required?: boolean
  readonly multiple?: boolean
}

export interface CliRequestSpec {
  readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  readonly path: string
  readonly query?: Record<string, string | undefined>
  readonly body?: unknown
  readonly headers?: Record<string, string>
}

export interface CliCommandContext {
  readonly flags: Readonly<
    Record<string, string | boolean | readonly (string | boolean)[] | undefined>
  >
  readonly positionals: readonly string[]
  readonly stdin?: string
  readonly connection: CliConnection
  readonly defaultIdempotencyKey?: string
  readonly readBodyText: () => Promise<string | undefined>
}

export interface CliCommandSpec {
  readonly domain: string
  readonly verb: string
  readonly capabilityId: string
  readonly summary: string
  readonly usage: string
  readonly flags?: Readonly<Record<string, CliFlagSpec>>
  readonly buildRequest: (ctx: CliCommandContext) => Promise<CliRequestSpec> | CliRequestSpec
}

export class CliUsageError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CliUsageError'
  }
}

export class CliAuthError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CliAuthError'
  }
}

export class CliUnreachableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CliUnreachableError'
  }
}
