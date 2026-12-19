import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DaemonRuntimeInfoSchema } from '@cowoo/shared'
import { CliAuthError, CliUnreachableError, type CliConnection } from './cli-types.js'

const RUNTIME_CANDIDATES = ['daemon.json', 'daemon-dev.json'] as const

/**
 * Resolves the active Cowoo daemon connection.
 *
 * Security invariant: when `COWOO_TURN_TOKEN` is present in the environment, this function
 * MUST NEVER fall back to reading `~/.cowoo/daemon.json` so an agent subprocess can never
 * escalate to the master operator token.
 */
export function resolveDaemonConnection(env: NodeJS.ProcessEnv = process.env): CliConnection {
  const turnToken = env['COWOO_TURN_TOKEN']?.trim()
  if (turnToken !== undefined) {
    if (!turnToken) {
      throw new CliAuthError('Empty Cowoo turn credentials.')
    }

    const baseUrl = env['COWOO_DAEMON_URL']?.trim().replace(/\/+$/, '')
    if (!baseUrl) {
      throw new CliAuthError(
        'COWOO_TURN_TOKEN is set without COWOO_DAEMON_URL; refusing to fall back to daemon.json.'
      )
    }

    return { baseUrl, token: turnToken, mode: 'agent_turn' }
  }

  const explicitUrl = env['COWOO_DAEMON_URL']?.trim().replace(/\/+$/, '')
  const explicitToken = env['COWOO_DAEMON_TOKEN']?.trim()
  if (explicitUrl && explicitToken) {
    return { baseUrl: explicitUrl, token: explicitToken, mode: 'master' }
  }

  const cowooHome = env['COWOO_HOME']?.trim() || join(homedir(), '.cowoo')
  const explicitRuntime = env['COWOO_DAEMON_RUNTIME_FILE']?.trim()
  const candidates = explicitRuntime
    ? [explicitRuntime]
    : RUNTIME_CANDIDATES.map((file) => join(cowooHome, file))

  for (const filePath of candidates) {
    if (!existsSync(filePath)) {
      continue
    }

    try {
      const parsed = DaemonRuntimeInfoSchema.safeParse(JSON.parse(readFileSync(filePath, 'utf8')))
      if (parsed.success) {
        return {
          baseUrl: `http://${parsed.data.host}:${parsed.data.port}`,
          token: parsed.data.token,
          mode: 'master'
        }
      }
    } catch {
      // Try next candidate runtime file.
    }
  }

  throw new CliUnreachableError(
    `Cowoo daemon runtime file not found under ${cowooHome}. Start Cowoo first.`
  )
}
