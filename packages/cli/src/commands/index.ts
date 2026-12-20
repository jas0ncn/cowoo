import { MEMORY_RECORD_COMMANDS } from './memory-records.js'
import type { CliCommandSpec } from '../cli-types.js'
import { AGENT_COMMANDS } from './agent.js'
import { ATTACHMENT_COMMANDS } from './attachment.js'
import { AUTOMATION_COMMANDS } from './automation.js'
import { BROWSER_COMMANDS } from './browser.js'
import { WOO_COMMANDS } from './woo.js'
import { CHANNEL_COMMANDS } from './channel.js'
import { CONNECTOR_COMMANDS } from './connector.js'
import { DISCUSSION_COMMANDS } from './discussion.js'
import { GROWTH_COMMANDS } from './growth.js'
import { MEMORY_COMMANDS } from './memory.js'
import { PROJECT_COMMANDS } from './project.js'
import { SESSION_COMMANDS } from './session.js'
import { STATUS_COMMANDS } from './status.js'
import { THREAD_COMMANDS } from './thread.js'
import { WORK_COMMANDS } from './work.js'
import { WORKTREE_COMMANDS } from './worktree.js'

export const ALL_CLI_COMMANDS: readonly CliCommandSpec[] = [
  ...STATUS_COMMANDS,
  ...PROJECT_COMMANDS,
  ...THREAD_COMMANDS,
  ...WORKTREE_COMMANDS,
  ...AGENT_COMMANDS,
  ...MEMORY_RECORD_COMMANDS,
  ...MEMORY_COMMANDS,
  ...GROWTH_COMMANDS,
  ...DISCUSSION_COMMANDS,
  ...WORK_COMMANDS,
  ...ATTACHMENT_COMMANDS,
  ...SESSION_COMMANDS,
  ...AUTOMATION_COMMANDS,
  ...CONNECTOR_COMMANDS,
  ...CHANNEL_COMMANDS,
  ...WOO_COMMANDS,
  ...BROWSER_COMMANDS
]
