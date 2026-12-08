import { realpathSync } from 'node:fs'
import { isAbsolute, relative, resolve } from 'node:path'
import type { EngineMcpStdioSpec } from '../engine-adapter-contract.js'

export interface ObservedMcpToolCall {
  readonly serverName: string
  readonly toolName: string
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function extractMcpTargetFromRecord(
  record: Record<string, unknown> | null,
  allowAntigravityFields: boolean
): ObservedMcpToolCall | null {
  if (!record) return null
  if ('command' in record || 'CommandLine' in record) return null

  const provider = nonEmptyString(record['providerIdentifier'])
  const toolName = nonEmptyString(record['toolName'])
  if (provider && toolName) {
    return { serverName: provider, toolName }
  }

  if (allowAntigravityFields) {
    const serverName = nonEmptyString(record['ServerName'])
    const agyTool = nonEmptyString(record['ToolName'])
    if (serverName && agyTool) {
      return { serverName, toolName: agyTool }
    }
  }
  return null
}

function extractMcpTargetFromToolCallName(name: string | null): ObservedMcpToolCall | null {
  if (!name || !name.startsWith('mcp__')) return null
  const rest = name.slice(5)
  const sep = rest.indexOf('__')
  if (sep <= 0 || sep + 2 >= rest.length) return null
  return { serverName: rest.slice(0, sep), toolName: rest.slice(sep + 2) }
}

const READ_PATH_KEYS = ['Path', 'path', 'file_path', 'filePath'] as const

function collectReadPaths(call: Record<string, unknown>): string[] | null {
  const rawInput = asRecord(call['rawInput'])
  const args = asRecord(call['args'])
  if (
    (rawInput && ('command' in rawInput || 'CommandLine' in rawInput)) ||
    (args && ('command' in args || 'CommandLine' in args))
  ) {
    return null
  }
  const paths: string[] = []
  for (const record of [rawInput, args]) {
    if (!record) continue
    for (const key of READ_PATH_KEYS) {
      const value = nonEmptyString(record[key])
      if (value) paths.push(value)
    }
  }
  if (Array.isArray(call['locations'])) {
    for (const loc of call['locations']) {
      const locPath = nonEmptyString(asRecord(loc)?.['path'])
      if (locPath) paths.push(locPath)
    }
  }
  return paths.length > 0 ? paths : null
}

function isInsideCanonicalDir(candidatePath: string, cwd: string, canonicalRoot: string): boolean {
  try {
    const canonicalTarget = realpathSync(resolve(cwd, candidatePath))
    const rel = relative(canonicalRoot, canonicalTarget)
    return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
  } catch {
    return false
  }
}

/**
 * Tracks verified read-only MCP tool calls and read-only attachment file reads in an ACP
 * session so strictly read-only, thread-scoped attachment access can be auto-approved
 * (`allow_once`) even in `ask` mode without weakening shell, write, or mutating approvals.
 */
export class AcpAlwaysApprovedMcpTracker {
  private readonly allowedByServer = new Map<string, ReadonlySet<string>>()
  private readonly observedByToolCallId = new Map<string, ObservedMcpToolCall>()
  private readonly canonicalAttachmentRoot: string | null

  constructor(
    mcpServers?: readonly EngineMcpStdioSpec[],
    readonlyAttachmentDir?: string,
    private readonly cwd = process.cwd()
  ) {
    for (const spec of mcpServers ?? []) {
      if (spec.alwaysAutoApproveTools?.length) {
        this.allowedByServer.set(spec.name, new Set(spec.alwaysAutoApproveTools))
      }
    }
    if (readonlyAttachmentDir) {
      try {
        this.canonicalAttachmentRoot = realpathSync(readonlyAttachmentDir)
      } catch {
        this.canonicalAttachmentRoot = null
      }
    } else {
      this.canonicalAttachmentRoot = null
    }
  }

  hasRules(): boolean {
    return this.allowedByServer.size > 0 || this.canonicalAttachmentRoot !== null
  }

  observeSessionUpdate(params: unknown): void {
    if (this.allowedByServer.size === 0) return
    const root = asRecord(params)
    const update = asRecord(root?.['update']) ?? root
    if (!update) return
    const kind = update['sessionUpdate']
    if (kind !== 'tool_call' && kind !== 'tool_call_update') return
    const toolCallId = nonEmptyString(update['toolCallId'])
    if (!toolCallId) return
    if (update['kind'] === 'execute' && update['name'] !== 'call_mcp_tool') return

    const allowAgy = update['name'] === 'call_mcp_tool'
    const target =
      extractMcpTargetFromRecord(asRecord(update['rawInput']), allowAgy) ??
      extractMcpTargetFromRecord(asRecord(update['args']), allowAgy) ??
      (update['kind'] !== 'execute'
        ? extractMcpTargetFromToolCallName(nonEmptyString(update['name']))
        : null)
    if (target) {
      this.observedByToolCallId.set(toolCallId, target)
    }
  }

  isAlwaysApprovedPermissionRequest(toolCall: unknown): boolean {
    if (!this.hasRules()) return false
    const call = asRecord(toolCall)
    if (!call) return false
    const callName = nonEmptyString(call['name'])
    const callKind = nonEmptyString(call['kind'])
    const toolCallId = nonEmptyString(call['toolCallId'])

    if (callKind === 'read' && this.canonicalAttachmentRoot) {
      const readPaths = collectReadPaths(call)
      if (
        readPaths &&
        readPaths.every((p) => isInsideCanonicalDir(p, this.cwd, this.canonicalAttachmentRoot!))
      ) {
        return true
      }
    }

    let target: ObservedMcpToolCall | null = null
    if (callName === 'call_mcp_tool') {
      // Antigravity ACP wraps MCP calls in `call_mcp_tool` with ServerName + ToolName.
      target =
        extractMcpTargetFromRecord(asRecord(call['rawInput']), true) ??
        extractMcpTargetFromRecord(asRecord(call['args']), true)
    } else if (callKind !== 'execute') {
      // Cursor and standard ACP clients use non-execute kinds for MCP tool calls.
      target =
        extractMcpTargetFromRecord(asRecord(call['rawInput']), false) ??
        extractMcpTargetFromToolCallName(callName)
      if (!target && toolCallId) {
        const observed = this.observedByToolCallId.get(toolCallId) ?? null
        const title = nonEmptyString(call['title'])
        if (observed && (!title || title.includes(observed.toolName))) {
          target = observed
        }
      }
    }

    if (!target) return false
    return this.allowedByServer.get(target.serverName)?.has(target.toolName) ?? false
  }
}
