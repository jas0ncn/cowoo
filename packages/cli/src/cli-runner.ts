import { readFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import {
  CLI_EXIT_CODES,
  CliAuthError,
  CliUnreachableError,
  CliUsageError,
  type CliCommandSpec,
  type CliConnection,
  type CliExitCode,
  type CliIo
} from './cli-types.js'
import { resolveCliVersion } from './cli-version.js'
import { resolveDaemonConnection } from './daemon-connection.js'
import { ALL_CLI_COMMANDS, renderDomainHelp, renderRootHelp } from './help-renderer.js'

export interface RunCowooCliOptions {
  readonly connection?: CliConnection
  readonly env?: NodeJS.ProcessEnv
  readonly fetchImpl?: typeof fetch
  readonly defaultIdempotencyKey?: string
}

function findCommand(domain: string, verb: string | undefined): CliCommandSpec | undefined {
  if (verb) {
    const exact = ALL_CLI_COMMANDS.find((cmd) => cmd.domain === domain && cmd.verb === verb)
    if (exact) {
      return exact
    }
  }

  return ALL_CLI_COMMANDS.find((cmd) => cmd.domain === domain && cmd.verb === '')
}

async function fetchAllowedCapabilities(
  connection: CliConnection,
  fetchImpl: typeof fetch
): Promise<ReadonlySet<string> | undefined> {
  try {
    const res = await fetchImpl(`${connection.baseUrl}/api/cli/context`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${connection.token}` }
    })
    if (!res.ok) {
      return undefined
    }

    const payload = (await res.json()) as { capabilities?: unknown }
    if (!Array.isArray(payload.capabilities)) {
      return undefined
    }

    return new Set(payload.capabilities.filter((item): item is string => typeof item === 'string'))
  } catch {
    return undefined
  }
}

function buildUrl(baseUrl: string, path: string, query?: Record<string, string | undefined>) {
  const url = new URL(`${baseUrl}${path}`)
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) {
        url.searchParams.set(key, value)
      }
    }
  }
  return url.toString()
}

function parseCliTokens(argv: readonly string[], spec?: CliCommandSpec) {
  const options: Record<
    string,
    { type: 'string' | 'boolean'; short?: string; multiple?: boolean }
  > = {
    help: { type: 'boolean', short: 'h' },
    json: { type: 'boolean' },
    stdin: { type: 'boolean' },
    file: { type: 'string', short: 'f' },
    'idempotency-key': { type: 'string' },
    project: { type: 'string' },
    thread: { type: 'string' },
    agent: { type: 'string' }
  }

  if (spec?.flags) {
    for (const [name, flag] of Object.entries(spec.flags)) {
      options[name] = {
        type: flag.type,
        ...(flag.short ? { short: flag.short } : {}),
        ...(flag.multiple ? { multiple: true } : {})
      }
    }
  }

  try {
    return parseArgs({
      args: [...argv],
      options,
      allowPositionals: true,
      strict: true
    })
  } catch (error) {
    throw new CliUsageError(error instanceof Error ? error.message : String(error))
  }
}

export async function runCowooCli(
  argv: readonly string[],
  io: CliIo,
  options: RunCowooCliOptions = {}
): Promise<CliExitCode> {
  const fetchImpl = options.fetchImpl ?? fetch
  const domain = argv[0]
  const wantsHelp = argv.includes('--help') || argv.includes('-h')
  const wantsVersion = domain === 'version' || domain === '--version' || domain === '-v'

  if (wantsVersion) {
    const version = resolveCliVersion()
    if (argv.includes('--json')) {
      io.stdout(`${JSON.stringify({ version })}\n`)
    } else {
      io.stdout(`${version}\n`)
    }

    return CLI_EXIT_CODES.ok
  }

  const rootHelp = !domain || domain === '--help' || domain === '-h' || domain === 'help'
  if (rootHelp || wantsHelp) {
    let conn = options.connection
    if (!conn) {
      try {
        conn = resolveDaemonConnection(options.env)
      } catch (error) {
        if ((options.env ?? process.env)['COWOO_TURN_TOKEN'] !== undefined) {
          io.stderr(`${error instanceof Error ? error.message : 'Invalid turn credentials'}\n`)
          return CLI_EXIT_CODES.unauthorized
        }
      }
    }

    const allowed = conn ? await fetchAllowedCapabilities(conn, fetchImpl) : undefined
    if (conn?.mode === 'agent_turn' && !allowed) {
      io.stderr('Could not verify the capabilities of this turn.\n')
      return CLI_EXIT_CODES.unauthorized
    }

    if (rootHelp) {
      io.stdout(`${renderRootHelp(allowed)}\n`)
      return CLI_EXIT_CODES.ok
    }

    const domainHelp = renderDomainHelp(domain, allowed)
    if (!domainHelp) {
      io.stderr(`Unknown or unavailable command domain: ${domain}\n`)
      return CLI_EXIT_CODES.usage
    }

    io.stdout(`${domainHelp}\n`)
    return CLI_EXIT_CODES.ok
  }

  try {
    const maybeVerb = argv[1] && !argv[1].startsWith('-') ? argv[1] : undefined
    const spec = findCommand(domain, maybeVerb)
    if (!spec) {
      throw new CliUsageError(`Unknown command: cowoo ${domain}${maybeVerb ? ` ${maybeVerb}` : ''}`)
    }

    const restArgv = spec.verb ? argv.slice(2) : argv.slice(1)
    const parsed = parseCliTokens(restArgv, spec)
    const connection = options.connection ?? resolveDaemonConnection(options.env)

    const readBodyText = async (): Promise<string | undefined> => {
      if (parsed.values['stdin']) {
        return io.stdin ?? ''
      }

      const filePath = parsed.values['file']
      if (typeof filePath === 'string' && filePath.length > 0) {
        return readFile(filePath, 'utf8')
      }

      return undefined
    }

    const req = await spec.buildRequest({
      flags: parsed.values,
      positionals: parsed.positionals,
      stdin: io.stdin,
      connection,
      defaultIdempotencyKey: options.defaultIdempotencyKey,
      readBodyText
    })

    let response: Response
    try {
      response = await fetchImpl(buildUrl(connection.baseUrl, req.path, req.query), {
        method: req.method,
        headers: {
          Authorization: `Bearer ${connection.token}`,
          ...(req.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...req.headers
        },
        ...(req.body !== undefined ? { body: JSON.stringify(req.body) } : {})
      })
    } catch (error) {
      throw new CliUnreachableError(
        `Failed to reach Cowoo daemon at ${connection.baseUrl}: ${error instanceof Error ? error.message : String(error)}`
      )
    }

    const text = await response.text()
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        io.stderr(`${text || response.statusText}\n`)
        return CLI_EXIT_CODES.unauthorized
      }

      io.stderr(`${text || response.statusText}\n`)
      return CLI_EXIT_CODES.error
    }

    // Chief actions can return a tool-level failure inside a successful HTTP response.
    if (spec.capabilityId === 'chief.call' && text && JSON.parse(text)?.isError === true) {
      io.stderr(`${text}\n`)
      return CLI_EXIT_CODES.error
    }
    if (text.length > 0) {
      if (parsed.values['json']) {
        io.stdout(`${text}\n`)
      } else {
        try {
          io.stdout(`${JSON.stringify(JSON.parse(text), null, 2)}\n`)
        } catch {
          io.stdout(`${text}\n`)
        }
      }
    }

    return CLI_EXIT_CODES.ok
  } catch (error) {
    if (error instanceof CliUsageError) {
      io.stderr(`${error.message}\nRun "cowoo ${domain} --help" for usage.\n`)
      return CLI_EXIT_CODES.usage
    }

    if (error instanceof CliAuthError) {
      io.stderr(`${error.message}\n`)
      return CLI_EXIT_CODES.unauthorized
    }

    if (error instanceof CliUnreachableError) {
      io.stderr(`${error.message}\n`)
      return CLI_EXIT_CODES.unreachable
    }

    io.stderr(`${error instanceof Error ? error.message : String(error)}\n`)
    return CLI_EXIT_CODES.error
  }
}
