import type { EngineMcpStdioSpec } from '../engine-adapter-contract.js'

function formatTomlString(value: string): string {
  return JSON.stringify(value)
}

export function buildCodexLaunchArgs(options: {
  readonly autoApprovePermissions?: boolean
  readonly mcpSpecs?: readonly EngineMcpStdioSpec[]
  readonly extraArgs?: readonly string[]
}): string[] {
  // Isolate Codex native memories via CLI override without modifying user's global config.toml.
  const args = ['app-server', '-c', 'features.memories=false']
  if (options.extraArgs && options.extraArgs.length > 0) {
    args.push(...options.extraArgs)
  }

  const specs = options.mcpSpecs ?? []
  for (const spec of specs) {
    const approvedTools = new Set<string>([
      ...(spec.alwaysAutoApproveTools ?? []),
      ...(options.autoApprovePermissions ? (spec.autoApproveTools ?? []) : [])
    ])
    for (const tool of approvedTools) {
      args.push('-c', `mcp_servers.${spec.name}.tools.${tool}.approval_mode="approve"`)
    }

    const { command, args: mcpArgs, env } = spec
    args.push('-c', `mcp_servers.${spec.name}.command=${formatTomlString(command)}`)
    args.push(
      '-c',
      `mcp_servers.${spec.name}.args=[${mcpArgs.map((arg) => formatTomlString(arg)).join(', ')}]`
    )
    const envPairs = Object.entries(env)
      .map(([k, v]) => `${formatTomlString(k)} = ${formatTomlString(v)}`)
      .join(', ')
    args.push('-c', `mcp_servers.${spec.name}.env={ ${envPairs} }`)
  }

  return args
}
