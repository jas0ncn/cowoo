import type { CliCommandSpec } from './cli-types.js'
import { ALL_CLI_COMMANDS } from './commands/index.js'

export { ALL_CLI_COMMANDS } from './commands/index.js'

export function filterCommandsByCapabilities(
  commands: readonly CliCommandSpec[],
  allowedCapabilities?: ReadonlySet<string>
): CliCommandSpec[] {
  if (!allowedCapabilities) {
    return [...commands]
  }

  return commands.filter((cmd) => allowedCapabilities.has(cmd.capabilityId))
}

export function renderRootHelp(allowedCapabilities?: ReadonlySet<string>): string {
  const visible = filterCommandsByCapabilities(ALL_CLI_COMMANDS, allowedCapabilities)
  const domains = new Map<string, string>()
  for (const cmd of visible) {
    if (!domains.has(cmd.domain)) {
      domains.set(cmd.domain, cmd.summary)
    }
  }

  const lines = [
    'Usage: cowoo <domain> [verb] [options]',
    '',
    'Domains:',
    ...[...domains.entries()].map(([domain, summary]) => `  ${domain.padEnd(14)} ${summary}`),
    '',
    'Global flags:',
    '  --json                   Output raw JSON response',
    '  --stdin                  Read primary body content from stdin',
    '  -f, --file <path>        Read primary body content from a UTF-8 file',
    '  --idempotency-key <key>  Set Idempotency-Key header on write requests',
    '  --project <id>           Project selector (operator mode)',
    '  --thread <id>            Thread selector (operator mode)',
    '  --agent <id>             Agent selector (operator mode)',
    '  -h, --help               Show help for a domain or command',
    '  -v, --version            Show Cowoo CLI version'
  ]
  return lines.join('\n')
}

export function renderDomainHelp(
  domain: string,
  allowedCapabilities?: ReadonlySet<string>
): string | null {
  const visible = filterCommandsByCapabilities(ALL_CLI_COMMANDS, allowedCapabilities).filter(
    (cmd) => cmd.domain === domain
  )
  if (visible.length === 0) {
    return null
  }

  const lines = [`Commands for "${domain}":`, '']
  for (const cmd of visible) {
    const label = cmd.verb ? `${cmd.domain} ${cmd.verb}` : cmd.domain
    lines.push(`  ${label}`)
    lines.push(`    ${cmd.summary}`)
    lines.push(`    Usage: ${cmd.usage}`)
  }

  return lines.join('\n')
}
