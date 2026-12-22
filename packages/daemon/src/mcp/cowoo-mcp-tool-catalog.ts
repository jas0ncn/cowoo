import { CreateAgentBatchInputSchema, CreateManagedAgentInputSchema } from '@cowoo/shared'
import { z } from 'zod'
import {
  COWOO_MCP_TOOL_NAMES,
  CreateAgentThreadToolInputSchema,
  GROWTH_COWOO_MCP_TOOLS,
  ListMyWorkToolInputSchema,
  ListProjectWorkToolInputSchema,
  ReadMyThreadWorkToolInputSchema
} from './cowoo-mcp-contract.js'

import {
  CurrentThreadMessagesInput,
  PublishMessageInput,
  ThreadMessagesInput
} from './thread-conversation-mcp-tools.js'

export interface CowooMcpToolDefinition {
  readonly name: string
  readonly description: string
  readonly inputSchema: Record<string, unknown>
}

export const BASE_COWOO_MCP_TOOLS: readonly CowooMcpToolDefinition[] = [
  {
    name: COWOO_MCP_TOOL_NAMES.setThreadTitle,
    description:
      'Name this task thread with a brief summary of its opening request in the user’s language.',
    inputSchema: {
      type: 'object',
      properties: { title: { type: 'string', minLength: 1, maxLength: 120 } },
      required: ['title']
    }
  },
  {
    name: COWOO_MCP_TOOL_NAMES.updateIdentity,
    description:
      'Save your full current role identity and one-line roster summary when your ongoing responsibilities become clear or change.',
    inputSchema: {
      type: 'object',
      properties: {
        scope_summary: {
          type: 'string',
          description: 'Concise 1-line summary (<= 160 chars) of what you own in this project.'
        },
        identity_md: {
          type: 'string',
          description:
            'Full Markdown describing your responsibilities, boundaries, and conventions.'
        }
      },
      required: ['scope_summary', 'identity_md']
    }
  },
  {
    name: COWOO_MCP_TOOL_NAMES.writeMemory,
    description:
      'Save the full updated note for a topic, preserving relevant existing entries. Use topic="index" for the concise MEMORY.md index, or a lowercase slug for a durable project note. Only for durable knowledge that changes how future, unrelated tasks are done: standing user preferences and corrections, conventions, verified pitfalls, decisions with rationale. Skip: completed-work logs, feature summaries, task progress, commit hashes or push status, and anything easily re-discovered from code or Git. Do not call it just because a task finished.',
    inputSchema: {
      type: 'object',
      properties: {
        topic: {
          type: 'string',
          description: 'Use "index" for MEMORY.md, or a slug like "api-client" or "architecture".'
        },
        content: {
          type: 'string',
          description: 'Markdown content to persist.'
        }
      },
      required: ['topic', 'content']
    }
  },
  {
    name: COWOO_MCP_TOOL_NAMES.readMemory,
    description: 'Read your own MEMORY.md ("index") or a specific topic note.',
    inputSchema: {
      type: 'object',
      properties: {
        topic: {
          type: 'string',
          description: 'Topic slug or "index" for MEMORY.md.'
        }
      },
      required: ['topic']
    }
  },
  {
    name: COWOO_MCP_TOOL_NAMES.listMemories,
    description: 'List all saved memory topics in your own sandboxed memory store.',
    inputSchema: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: COWOO_MCP_TOOL_NAMES.deleteMemory,
    description: 'Delete an outdated topic note from your own memory store.',
    inputSchema: {
      type: 'object',
      properties: {
        topic: {
          type: 'string',
          description: 'Topic slug to remove.'
        }
      },
      required: ['topic']
    }
  },
  ...GROWTH_COWOO_MCP_TOOLS,
  {
    name: COWOO_MCP_TOOL_NAMES.createThread,
    description:
      'Create a task thread only when the user explicitly asks. In local workspace mode, optionally pass subdir (existing folder by default) and create_subdir=true to create missing folders; the subdirectory binding is locked after creation. Opening Markdown messages publish in order and each wakes only its first @Name or <mention>@Name</mention>. Share the returned thread link in send_message using [thread title](link) with the returned title and link.',
    inputSchema: z.toJSONSchema(CreateAgentThreadToolInputSchema)
  },
  {
    name: COWOO_MCP_TOOL_NAMES.sendMessage,
    description:
      'Publish Markdown in the current thread, or pass thread_id to publish in another task thread in this project when the user explicitly asks. Only the first @Name or <mention>@Name</mention> wakes a teammate in a task thread. Native final text is not delivered to the user, so end the turn with a brief non-empty native note (e.g. "Done.") after publishing.',
    inputSchema: z.toJSONSchema(PublishMessageInput)
  },
  {
    name: COWOO_MCP_TOOL_NAMES.readCurrentThreadMessages,
    description:
      'Read up to eight published messages and see which messages other agents are working on in the current thread.',
    inputSchema: z.toJSONSchema(CurrentThreadMessagesInput)
  }
]

export const CREATE_AGENT_COWOO_MCP_TOOL: CowooMcpToolDefinition = {
  name: COWOO_MCP_TOOL_NAMES.createAgent,
  description:
    'Create approved teammates in the current project. Supply one definition directly, or pass an agents array containing the entire team in one call. Each definition needs a distinct name, scope_summary and identity_md. The engine defaults to your engine and the model defaults to the selected engine’s configured model.',
  inputSchema: z.toJSONSchema(
    CreateManagedAgentInputSchema.partial().extend(CreateAgentBatchInputSchema.partial().shape),
    { io: 'input' }
  )
}

export const SESSION_CONTEXT_COWOO_MCP_TOOLS: readonly CowooMcpToolDefinition[] = [
  {
    name: COWOO_MCP_TOOL_NAMES.readSessionContext,
    description:
      'Read turns from a live referenced session (internal Cowoo thread or external Codex/Cursor/Antigravity/Claude session). Use mode="outline" to scan all turns, "recent" for latest turns, or "range" with start_turn (1-based). Never recursively expands nested session references.',
    inputSchema: {
      type: 'object',
      properties: {
        session_ref: {
          type: 'string',
          description:
            'Session reference key from the prompt (e.g. "codex:01a1..." or "cowoo:<threadId>").'
        },
        mode: {
          type: 'string',
          enum: ['outline', 'recent', 'range'],
          description: 'Reading mode: "outline", "recent" (default), or "range".'
        },
        start_turn: {
          type: 'integer',
          minimum: 1,
          description: '1-based starting turn index when mode="range".'
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 40,
          description: 'Maximum number of turns to return (default 12).'
        },
        include_tool_output: {
          type: 'boolean',
          description: 'Set true only when detailed tool output is specifically required.'
        }
      },
      required: ['session_ref']
    }
  },
  {
    name: COWOO_MCP_TOOL_NAMES.searchSessionContext,
    description:
      'Search inside a live referenced session for a keyword or phrase and return matching turn snippets.',
    inputSchema: {
      type: 'object',
      properties: {
        session_ref: {
          type: 'string',
          description: 'Session reference key (e.g. "codex:01a1..." or "cowoo:<threadId>").'
        },
        query: {
          type: 'string',
          description: 'Keyword or phrase to search inside the referenced session.'
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 25,
          description: 'Maximum number of matching turns to return (default 10).'
        }
      },
      required: ['session_ref', 'query']
    }
  }
]

export const WORKTREE_COWOO_MCP_TOOL: CowooMcpToolDefinition = {
  name: COWOO_MCP_TOOL_NAMES.setupThreadWorktree,
  description:
    'Provision isolated Git worktrees on demand for selected repositories in the active task Thread.',
  inputSchema: {
    type: 'object',
    properties: {
      repos: {
        type: 'array',
        items: { type: 'string' },
        description: 'Repository names in this Project to check out as isolated worktrees.'
      },
      branch_name: {
        type: 'string',
        description:
          'Short Git branch name describing the current work (e.g. fix-login-redirect). Call separately for repositories that need different branch names. Existing worktrees keep their branches.'
      }
    },
    required: ['repos', 'branch_name']
  }
}

export const SELF_WORK_AWARENESS_MCP_TOOLS: readonly CowooMcpToolDefinition[] = [
  {
    name: COWOO_MCP_TOOL_NAMES.listMyWork,
    description:
      'Summarize your own work across threads in this project: last activity, latest reply, open handoffs, and files you changed. Derived from the timeline; use it to recall what you have done in other threads before acting.',
    inputSchema: z.toJSONSchema(ListMyWorkToolInputSchema, { io: 'input' })
  },
  {
    name: COWOO_MCP_TOOL_NAMES.readMyThreadWork,
    description:
      'Read your own messages and tool steps inside one thread, paged. Returns only messages you authored or that were addressed to you (mode="outline" | "recent" | "range").',
    inputSchema: z.toJSONSchema(ReadMyThreadWorkToolInputSchema, { io: 'input' })
  }
]

export const COORDINATOR_WORK_AWARENESS_MCP_TOOLS: readonly CowooMcpToolDefinition[] = [
  {
    name: COWOO_MCP_TOOL_NAMES.listProjectWork,
    description:
      "As project coordinator, summarize every agent's work across all threads in this project: per-thread participants, last activity, latest reply, open handoffs, and changed files. Derived from the timeline; read-only and on demand.",
    inputSchema: z.toJSONSchema(ListProjectWorkToolInputSchema, { io: 'input' })
  },
  {
    name: COWOO_MCP_TOOL_NAMES.readThreadMessages,
    description: 'Read up to eight published messages from a task thread in your project.',
    inputSchema: z.toJSONSchema(ThreadMessagesInput)
  }
]

export const THREAD_ATTACHMENT_MCP_TOOLS: readonly CowooMcpToolDefinition[] = [
  {
    name: COWOO_MCP_TOOL_NAMES.listThreadAttachments,
    description:
      'List file, image, and local folder attachments referenced by messages in the current thread (id, name, kind, path, messageId, and file/folder metadata).',
    inputSchema: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: COWOO_MCP_TOOL_NAMES.readThreadAttachment,
    description:
      'Read a UTF-8 thread attachment by id with line pagination. Hard-capped to 32 KB per response. attachment_id must belong to a message in this thread.',
    inputSchema: {
      type: 'object',
      properties: {
        attachment_id: {
          type: 'string',
          description: 'Attachment id from list_thread_attachments or the prompt XML.'
        },
        start_line: {
          type: 'integer',
          minimum: 1,
          description: '1-based starting line (default 1).'
        },
        max_lines: {
          type: 'integer',
          minimum: 1,
          maximum: 500,
          description: 'Maximum lines to return (default 200, max 500).'
        }
      },
      required: ['attachment_id']
    }
  },
  {
    name: COWOO_MCP_TOOL_NAMES.searchThreadAttachment,
    description:
      'Literal substring search inside a UTF-8 thread attachment. Returns matching lines with context; output hard-capped to 16 KB.',
    inputSchema: {
      type: 'object',
      properties: {
        attachment_id: {
          type: 'string',
          description: 'Attachment id referenced by a message in this thread.'
        },
        query: {
          type: 'string',
          minLength: 1,
          maxLength: 200,
          description: 'Literal substring to find (not a regex).'
        },
        case_sensitive: {
          type: 'boolean',
          description: 'When true, match case exactly (default false).'
        },
        max_matches: {
          type: 'integer',
          minimum: 1,
          maximum: 50,
          description: 'Maximum matches to return (default 20, max 50).'
        }
      },
      required: ['attachment_id', 'query']
    }
  }
]
