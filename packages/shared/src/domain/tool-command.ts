const commandTools = new Set([
  'bash',
  'shell',
  'run_command',
  'execute',
  'exec_command',
  'commandexecution',
  'shell_command',
  'run_shell_command',
  'powershell',
  'terminal'
])

export function isCommandTool(name: string): boolean {
  return commandTools.has(name.toLowerCase())
}

function commandText(value: unknown): string | undefined {
  if (typeof value === 'string') {
    return value.trim() || undefined
  }
  if (Array.isArray(value) && value.every((part) => typeof part === 'string')) {
    return value.join(' ').trim() || undefined
  }
  return undefined
}

export function toolCommand(input: unknown, depth = 0): string | undefined {
  if (typeof input === 'string' && input.trimStart().startsWith('{')) {
    try {
      input = JSON.parse(input)
    } catch {
      return commandText(input)
    }
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return commandText(input)
  }

  const fields = input as Record<string, unknown>
  if (typeof fields.command === 'string' && Array.isArray(fields.args) && fields.args.length) {
    return commandText([fields.command, ...fields.args]) ?? commandText(fields.command)
  }
  for (const key of ['command', 'cmd', 'commandLine', 'command_line', 'argv', 'script']) {
    const text = commandText(fields[key])
    if (text) {
      return text
    }
  }
  if (depth < 2) {
    for (const key of ['arguments', 'input', 'args', 'rawInput']) {
      const text = toolCommand(fields[key], depth + 1)
      if (text) {
        return text
      }
    }
  }
  return undefined
}
