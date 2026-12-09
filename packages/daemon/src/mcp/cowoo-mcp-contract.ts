import { z } from 'zod'

export const UpdateIdentityToolInputSchema = z.object({
  scope_summary: z.string().trim().min(1).max(160),
  identity_md: z.string().trim().min(1)
})

export const WriteMemoryToolInputSchema = z.object({
  topic: z.string().trim().min(1).max(64),
  content: z.string().trim().min(1)
})

export const ReadMemoryToolInputSchema = z.object({
  topic: z.string().trim().min(1).max(64)
})

export const DeleteMemoryToolInputSchema = z.object({
  topic: z.string().trim().min(1).max(64)
})

export const SetupThreadWorktreeToolInputSchema = z.object({
  repos: z.array(z.string().trim().min(1)).min(1),
  branch_name: z.string().trim().min(1).max(120)
})

export const SetThreadTitleInputSchema = z.object({ title: z.string().trim().min(1).max(120) })

export const ReadSessionContextToolInputSchema = z.object({
  session_ref: z.string().trim().min(1).max(200),
  mode: z.enum(['outline', 'recent', 'range']).default('recent'),
  start_turn: z.number().int().positive().optional(),
  limit: z.number().int().min(1).max(40).optional(),
  include_tool_output: z.boolean().optional()
})

export const SearchSessionContextToolInputSchema = z.object({
  session_ref: z.string().trim().min(1).max(200),
  query: z.string().trim().min(1).max(200),
  limit: z.number().int().min(1).max(25).optional()
})

export const WorkViewModeSchema = z.enum(['outline', 'recent', 'range'])

export const ListMyWorkToolInputSchema = z.object({
  limit: z.number().int().min(1).max(30).optional(),
  include_archived: z.boolean().optional()
})

export const ReadMyThreadWorkToolInputSchema = z.object({
  thread_id: z.string().trim().min(1).max(200),
  mode: WorkViewModeSchema.default('recent'),
  start_message: z.number().int().positive().optional(),
  limit: z.number().int().min(1).max(40).optional()
})

export const ListProjectWorkToolInputSchema = z.object({
  limit: z.number().int().min(1).max(50).optional(),
  agent_id: z.string().trim().min(1).max(200).optional(),
  include_archived: z.boolean().optional()
})

export const ListThreadAttachmentsToolInputSchema = z.object({})

export const ReadThreadAttachmentToolInputSchema = z.object({
  attachment_id: z.string().trim().min(1).max(80),
  start_line: z.number().int().min(1).optional(),
  max_lines: z.number().int().min(1).max(500).optional()
})

export const SearchThreadAttachmentToolInputSchema = z.object({
  attachment_id: z.string().trim().min(1).max(80),
  query: z.string().min(1).max(200),
  case_sensitive: z.boolean().optional(),
  max_matches: z.number().int().min(1).max(50).optional()
})

export const PublicationTextSchema = z
  .string()
  .min(1)
  .max(200_000)
  .refine((text) => Boolean(text.trim()))

export const CreateAgentThreadToolInputSchema = z.strictObject({
  title: z.string().trim().min(1).max(120),
  opening_messages: z
    .array(PublicationTextSchema)
    .max(20)
    .optional()
    .describe(
      'Ordered Markdown messages. Each wakes only the first agent mentioned with @Name or <mention>@Name</mention>. Example: @Next Say hi.'
    )
})

export const COWOO_MCP_TOOL_NAMES = {
  setThreadTitle: 'set_thread_title',
  sendMessage: 'send_message',
  createThread: 'create_thread',
  readCurrentThreadMessages: 'read_current_thread_messages',
  readThreadMessages: 'read_thread_messages',
  updateIdentity: 'update_identity',
  writeMemory: 'write_memory',
  readMemory: 'read_memory',
  listMemories: 'list_memories',
  deleteMemory: 'delete_memory',
  createAgent: 'create_agent',
  setupThreadWorktree: 'setup_thread_worktree',
  readSessionContext: 'read_session_context',
  searchSessionContext: 'search_session_context',
  listMyWork: 'list_my_work',
  readMyThreadWork: 'read_my_thread_work',
  listProjectWork: 'list_project_work',
  listThreadAttachments: 'list_thread_attachments',
  readThreadAttachment: 'read_thread_attachment',
  searchThreadAttachment: 'search_thread_attachment'
} as const
