# Cowoo Technical Architecture Document

> **Purpose**: Defines Cowoo's system architecture, technology stack, multi-engine transport layer, persistence model, workspace provisioning, and handoff scheduling mechanics.  
> **Architecture Baseline**: Designed as a **pure TypeScript, zero-native-C++-addon** architecture tailored for minimalist group-chat collaboration.  
> **Companion Doc**: See [`docs/PRODUCT_DESIGN.md`](./PRODUCT_DESIGN.md) for product positioning and interaction specifications.

---

## 1. Architectural Principles & System Topology

### 1.1 Core Principles

1. **Strict Daemon / UI Decoupling**: All stateful logic (engine subprocesses, workspace/worktree provisioning, SQLite persistence, Cowoo MCP bridge and CLI, handoff scheduling, and rate limiting) runs inside a standalone pure-Node process (`cowoo-daemon`). Neither `packages/daemon` nor `packages/shared` may ever import `electron`.
2. **Zero Native C++ Addons**: No `node-pty`, `xterm.js`, or `better-sqlite3`. Persistence uses Node 24+'s built-in `node:sqlite` (`DatabaseSync`), eliminating `node-gyp` and `electron-rebuild` friction across platforms.
3. **Multi-Engine Core**: The Node.js `@cowoo/agent-engine` package provides four transports (`claude-sdk`, `codex-app-server`, `acp`, `pi-rpc`) behind `AgentEngineAdapter` and `UnifiedAgentEvent`. The daemon owns persistence, workspace and turn lifecycle, and scoped MCP authorization.
4. **Dual-Track Persistence**: Structured state (projects, agents, threads, messages, sessions, handoffs) lives in SQLite (`WAL` mode); agent identities, memories, and large handoff notes live as plain Markdown files on disk.

### 1.2 System Topology

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                    Electron Desktop App (apps/desktop)                  │
│  ┌──────────────────────────────┐   ┌────────────────────────────────┐  │
│  │ Electron Main Process        │   │ Renderer (React 19 + Zustand)  │  │
│  │ - Spawn/attach cowoo-daemon  │   │ - Minimalist group-chat Thread │  │
│  │ - Native folder picker / OS  │   │ - Live stream & auto-collapse  │  │
│  └──────────────┬───────────────┘   │ - Collapsible Git Diff drawer  │  │
│                 │                   └───────────────┬────────────────┘  │
└─────────────────┼───────────────────────────────────┼───────────────────┘
                  │ lifecycle / health                │ HTTP + WebSocket
                  ▼                                   ▼ (127.0.0.1 + token)
┌─────────────────────────────────────────────────────────────────────────┐
│              Local Core Daemon (packages/daemon, Pure Node 24+)         │
│                                                                         │
│  ┌──────────────┐  ┌─────────────────────┐  ┌────────────────────────┐  │
│  │ Hono HTTP +  │  │ Thread Orchestrator │  │ Workspace Provisioner  │  │
│  │ WS Server    │  │ - @mention routing  │  │ - Project symlinks     │  │
│  │              │  │ - Async Relay queue │  │ - Thread Git Worktrees │  │
│  │              │  │ - Sliding-window    │  │ - Per-repo Git Diffs   │  │
│  └──────────────┘  └──────────┬──────────┘  └────────────────────────┘  │
│                               │                                         │
│  ┌────────────────────────────┴──────────────────────────────────────┐  │
│  │                     Engine Runtime Manager                        │  │
│  │  ┌──────────────────┐ ┌─────────────────────┐ ┌────────────────┐  │  │
│  │  │ ClaudeSdkAdapter │ │ CodexAppServer      │ │ AcpAdapter     │  │  │
│  │  │ (claude-agent-   │ │ Adapter             │ │ (JSON-RPC 2.0  │  │  │
│  │  │  sdk + local CLI)│ │ (codex app-server)  │ │  + dialects)   │  │  │
│  │  └────────┬─────────┘ └──────────┬──────────┘ └───────┬────────┘  │  │
│  └───────────┼──────────────────────┼────────────────────┼───────────┘  │
│              │                      │                    │              │
│  ┌───────────┴──────────────────────┴────────────────────┴───────────┐  │
│  │  Cowoo MCP Bridge & CLI (constant 2-tool stdio shim)             │  │
│  │  - send_message + cowoo({ args, stdin }) -> authenticated REST   │  │
│  │  - thread / memory / skill / discussion / worktree / work ...    │  │
│  └───────────────────────────┬───────────────────────────────────────┘  │
│                              ▼                                          │
│  ┌───────────────────────────────────────────────────────────────────┐  │
│  │  Persistence Layer                                                │  │
│  │  - node:sqlite (~/.cowoo/cowoo.db, WAL)                           │  │
│  │  - Filesystem (~/.cowoo/agents, projects, threads)                │  │
│  └───────────────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Technology Stack & Monorepo Structure

### 2.1 Stack Summary

| Layer                         | Selection                                                            | Rationale                                                                       |
| :---------------------------- | :------------------------------------------------------------------- | :------------------------------------------------------------------------------ |
| **Package Manager & Runtime** | `pnpm` Workspace + `Node.js >= 24`                                   | Native `node:sqlite`, aligns with modern Electron bundled Node runtime          |
| **Language & Validation**     | `TypeScript` + `Zod`                                                 | Single source of truth for domain schemas, HTTP/WS contracts, and events        |
| **Desktop Shell**             | `Electron` + `electron-vite` + `electron-builder`                    | Thin desktop shell with native dialogs, notifications, and daemon supervision   |
| **Frontend UI**               | `React 19` + `Vite` + `Tailwind CSS v4` + `Zustand` + `lucide-react` | Fast, restrained chat UI with minimal state boilerplate                         |
| **Daemon Server**             | `Hono` + `@hono/node-server` + `ws`                                  | Lightweight local HTTP REST + WebSocket event streaming                         |
| **Agent / MCP SDKs**          | `@modelcontextprotocol/sdk` + `@anthropic-ai/claude-agent-sdk`       | Official TS SDKs; Claude SDK bundled binaries ignored via `pnpm-workspace.yaml` |
| **Database**                  | Node built-in `node:sqlite` (`DatabaseSync`)                         | Zero native compilation, synchronous performance, WAL durability                |
| **Quality & Testing**         | `oxlint` + `oxfmt` + `Vitest`                                        | Fast static checks, formatting, and high-signal unit tests                      |

### 2.2 Monorepo Layout

```text
cowoo/
├── docs/
│   ├── CONNECTOR.md
│   ├── PRODUCT_DESIGN.md
│   └── TECHNICAL_ARCHITECTURE.md
├── packages/
│   ├── agent-engine/            # Engine registry, protocol adapters, model and quota discovery
│   ├── connector/               # Pure Node provider-agnostic connector contracts & Feishu/Lark adapter
│   ├── shared/                   # Zod schemas, domain types, UnifiedAgentEvent, Daemon WS contracts
│   └── daemon/                   # Pure Node daemon (zero electron imports)
│       └── src/
│           ├── connectors/       # Connector manager, secret encryption, inbound router, outbound renderer
│           ├── paths/            # Canonical ~/.cowoo/ directory resolution
│           ├── db/               # node:sqlite database, migrations, repositories
│           ├── workspace/        # Project symlink & Thread worktree provisioning
│           ├── agents/           # Agent definitions, engine preferences, identity and learned memory
│           ├── chat/             # Threads, visible messages, recipients and searchable session history
│           ├── engine-quota/     # Daemon quota scheduling and snapshots
│           ├── mcp/              # Cowoo MCP bridge, tool contracts & stdio shim
│           ├── coordinator/      # Per-thread agent turns, queues, steering, async handoffs and work records
│           └── server/           # Authenticated Hono HTTP + WebSocket server & runtime file
└── apps/
    └── desktop/                  # Electron desktop app (electron-vite)
        └── src/
            ├── main/             # Daemon supervisor, window lifecycle, native folder dialog
            ├── preload/          # Minimal contextBridge API
            └── renderer/         # React 19 UI (sidebar, group-chat thread, diff drawer)
```

---

## 3. Multi-Engine Integration Layer

An explicit executable path takes precedence over the persisted engine selection. With no override, Cowoo uses the existing selected installation or searches PATH. Windows discovery resolves recognized npm `.cmd` shims to their declared package bin entries and launches the entries directly. If Codex has no explicit configuration or PATH match, Cowoo also searches the Codex desktop application's version directories under `%LOCALAPPDATA%/OpenAI/Codex/bin`. A built-in engine is available once its version probe succeeds. Custom ACP commands may omit version output.

On Windows x64 and supported macOS targets, the engine probe reports whether each built-in CLI has a managed install source. `GET /api/settings/engines/:engine/install-preview` supplies the source, installation directory, runtime requirements, and expected selection for the confirmation dialog. `POST /api/settings/engines/:engine/operations` accepts `install`, `update`, or `uninstall` and responds with `202` and an operation ID. `GET /api/settings/engines/operations` returns the latest operation per engine. The daemon continues an accepted job after its requester disconnects. Repeating an active request returns the same operation, and an optional request UUID makes retries idempotent within the daemon's recent request history.

For usable CLI installations, engine probes expose `signInMode`, `signOutMode`, and a reason for terminal-only actions. Authenticated `POST /api/settings/engines/:engine/sign-in` returns `202` with the started mode. The sign-in and sign-out POST routes default to background execution. A background request for a terminal-only action returns `409` with `code: terminal-required`. On macOS and Windows, an explicit `?mode=terminal` opens the selected CLI and stops a pending browser attempt before starting an interactive sign-in. Cowoo discards stdout and stderr from native background commands. The provider owns browser authorization, callbacks, and credential storage.

`GET /api/settings/engines/:engine/sign-in` reports the observed CLI status as `signed-in`, `signed-out`, or `unknown`, and can report a pending or failed browser operation. Agent Accounts omits the signed-out label when it displays a sign-in action. Its **Sign out** action calls the background sign-out route directly when supported. When sign-out requires a terminal, it first shows a confirmation dialog. **Cancel** dismisses the dialog. **Open Terminal** sends `POST /api/settings/engines/:engine/sign-out?mode=terminal`, which opens the CLI and returns `202` with `mode: terminal`. Antigravity handles `/logout` in its CLI, and Cowoo confirms the resulting provider status through its read-only ACP session list. Antigravity sign-in also requires confirmation in Agent Accounts. An explicit terminal request runs the selected `agy` without ACP arguments so the user can enter any browser-issued Google authorization code at the original prompt. Cowoo keeps native terminal authentication unavailable for custom ACP directory overrides and can still read the configured profile through ACP. CLI environment credentials may remain usable after sign-out. The daemon serializes authentication actions per engine and cancels background work during shutdown.

For installations Cowoo owns, the daemon stages each release under the data root, verifies the download against the vendor checksum or npm integrity, and probes the executable before saving its installed path and version. Cowoo invokes npm with lifecycle scripts disabled and restricts dependency sources to the registry. Settings retain separate fields for the user override and the installed version. During probing, Cowoo recognizes the original installer layout under `engines/<engine>/install-*` when the selected path matches the expected provider entry and resolves within that directory. It records the installation while keeping the existing executable and enabled state. A later confirmed uninstall removes the recognized legacy copy along with its Cowoo-installed replacement. An active turn, automation, or daemon-controlled authentication action holds an engine lease. Updates and uninstalls refuse to start while that engine is leased and block new leases until the operation finishes. A failed staged update leaves the previously selected version available. A separate standalone Node runtime cache supports DeepSeek Harness install, model discovery, turns, and automations.

Daemon shutdown rejects new engine operations, cancels pending vendor requests and installation subprocesses, and waits for staging cleanup before completing. Local archive extraction can take time to finish closing files, especially after a large archive has already been downloaded.

When a saved Codex session fails to resume, the adapter waits five seconds and retries that session once. A second failure ends the turn and preserves the session handle. ACP requires advertised resume or load support for existing sessions. Claude Code resumes through the SDK. Pi verifies its saved session file and workspace before resuming. Transport adapters report session conflicts with retry actions. An explicit `POST /api/threads/:threadId/messages/:messageId/fork` retries via Codex `thread/fork`, the Claude SDK `forkSession` option, or ACP `session/fork` when advertised. Only a confirmed fork ID becomes the new session handle. The message stores the original retry inputs in `messages.resume_retry_json`. An authenticated `POST /api/threads/:threadId/messages/:messageId/retry` restarts the same reply after verifying the agent is idle and the original session is still assigned.

Settings can register multiple named ACP engines via `POST /api/settings/engines`. Each `custom:<name>` entry persists its own executable, launch arguments, and environment variables in `engine-settings.json`. Only enabled, installed engines participate in sorting. Newly enabled engines join the end of the active list. The desktop saves display order with `PUT /api/settings/engines/order`. The daemon preserves engine key order on reload and returns probes in that order. Agent creation defaults to the first enabled, available engine. Agents reference the engine ID. Custom commands receive the configured arguments over the standard ACP stdio transport.

The engine settings page loads `selectedUpdates` from `GET /api/settings/engines/updates`. Each candidate binds the active executable and installed version to its release source. For a candidate with `action: update`, the desktop sends its opaque `updateTarget` with the update POST. The daemon rechecks the selected path, version, ownership, release, and engine lease before running the update. Unknown, fixed, and conflicting installations return `action: manual` with an explanation and, when available, an official guide. The previous `updates` and `managedUpdates` lists remain in the response for compatibility.

The selected Cowoo installation uses the existing staged downloader. On macOS, an official Claude Code launcher pointing into the native versions directory uses `claude update` and the installation's configured release channel. Codex uses `volta install` for the requested package version after verifying the shim, Volta's package record, and its resolved global entry. The Volta command runs outside the project and preserves its version pins. The daemon re-probes the selected CLI after the command and requires a verified version increase before reporting success. Agent Accounts consumes the existing authentication APIs and quota data for each engine.

`EngineQuotaService` tracks session, weekly, monthly, and model-pool quota windows for enabled quota-capable engines (`claude`, `codex`, `antigravity`, `cursor`, `trae`). Claude reads local CLI OAuth credentials read-only in memory to query `https://api.anthropic.com/api/oauth/usage` with rejected-token fingerprint cooldown and `Retry-After` backoff; Codex queries `account/rateLimits/read` via a short-lived `codex app-server`; TRAE CLI queries `account/rateLimits/read` and `account/read` via a short-lived `traecli app-server -c features.memories=false`; Antigravity verifies `agy --version >= 1.1.11` before running `agy -p /usage --output-format json`; Cursor reads local CLI or desktop `state.vscdb` credentials read-only in memory (including `cursor-safe-storage:v1:` decryption when present) to query `https://api2.cursor.sh/aiserver.v1.DashboardService/GetCurrentPeriodUsage` and `GetPlanInfo` with rejected-token cooldown and `Retry-After` backoff. Authenticated quota requests reject redirects and discard raw network errors. Live turn rate-limit events from Claude (`rate_limit_event`), Codex (`account/rateLimits/updated`), and TRAE CLI (`account/rateLimits/updated`, strictly isolated per engine) update their respective snapshots immediately. The daemon exposes `GET /api/engines/quota` and `POST /api/engines/quota/refresh` and broadcasts `engine_quota_updated` over WebSocket.

Chat sends accept `reasoningByAgentId`, a map from recipient ID to `{ model, effort }`. All entries must target actual recipients and pass catalog validation before the daemon records or queues the message. For a single recipient the map entry takes precedence over the `reasoning` field, which applies only to single-recipient sends. Each queued turn retains its recipient's pair and checks it again against the current model and catalog at dispatch. A different model, reasoning effort, or permission mode defers automatic steering until a fresh turn can start.

Engine probes advertise whether the settings model dialog can request a fresh catalog through `POST /api/models/:engine/refresh`. Codex uses app-server `model/list`, Claude uses SDK `supportedModels`, Antigravity runs `agy models`, OpenCode v2 runs `opencode models` and v1 installations are flagged in engine probes with a settings warning, Pi uses RPC `get_available_models`, and Cursor runs `agent models`. DeepSeek Harness reads model options from an ACP session in a temporary workspace with separate session storage. Cursor applies a chosen CLI model ID at launch with `--model`. DeepSeek Harness sends the advertised ACP model value with `session/set_config_option` before prompting. Custom ACP engines do not expose model discovery. Refreshed catalogs are cached in desktop local storage and used by model selectors. Codex reasoning choices remain sourced from its local CLI catalog, which the daemon also uses to validate them.

Agents store a nullable `reasoning` pair in SQLite (`reasoning_json`). Engine settings store the same pair in `defaultReasoning` in `engine-settings.json`. Omitting a setting in a patch preserves it unless the configured model or engine changes. An explicit `null` clears it. When changing the model and setting a new effort, send both fields in the same patch. An inherited model can still have an explicit effort paired with its current model ID.

Each assistant turn records its launch model and any model reported by the engine in `messages.turn_model`. Publications retain the turn model across configuration changes and branches. Desktop renders each published message independently and permits copying and quoting during execution in writable threads. `messages.turn_pending` gates completion-dependent actions such as branching and distillation. Branching still uses the end of the native turn. Historical messages without a recorded model omit the badge.

The effective model is the agent's configured model, followed by the engine setting and then the native model. For chat turns, the daemon resolves effort from the per-recipient send, the agent preference, and the engine setting in that order. Each pair must match the effective model and an advertised level. Codex provides the supported levels and accepts the effort through `turn/start`. Explicit unsupported writes and sends are rejected. Stale stored or queued choices fall through, and when no valid pair exists the daemon leaves effort unset so the engine uses its native default. The catalog's `defaultReasoning` on a model option is a display hint for the native default.

Pi RPC uses provider-qualified model IDs and queries the selected model's reasoning levels before applying an explicit effort.

Completed Claude and Codex turns record their native session and turn checkpoints. Selecting a publication branches through the end of its turn. Each agent forks its own session at its recorded checkpoint, or seeds a new session from its recent completed messages when it lacks a checkpoint. Migration 32 preserves pending Pi history seeds and adds any missing checkpoint columns without backfilling old messages.

When an agent's engine differs from the engine stored for that thread, the next dispatched turn prepares an `agent_session_handoffs` row instead of resuming the old native session. The first turn receives recent visible Cowoo messages relevant to that agent (targeted user requests, its own publications, quoted originals, and delivered teammate handoffs), bounded to 100 messages and 32,768 characters, plus opaque `handoff:<token>` references to recent previous sessions. `cowoo session read` and `cowoo session search` resolve those references only for the owning project, thread, agent, and active switch lineage. Legacy Claude, Codex, Cursor, and Antigravity providers are read through existing transcript parsers without exposing local paths; thinking steps are omitted, tool names and status are visible by default, and tool output requires `--include-tool-output`, redaction, length limits, and user approval when crossing engine providers. Missing or rotated logs return an availability explanation while Cowoo history remains usable.

A handoff stays pending until the adapter emits `session_init`. Confirmation atomically saves the new native session, creates one persisted system notice (`messages.agent_switch_notice_json`), and clears the old model baseline. Failed startup discards the pending handoff. A first turn that fails after `session_init` keeps the notice and resumes the created session without re-injecting history. Engine and model notices anchor to the turn and appear centered in the desktop timeline as non-interactive system messages excluded from unread counts, summaries, search, and model context. The first output or successful completion records the effective selection (explicit model versus default) in `thread_agent_runtime_snapshots` unless the adapter reported an unconfirmed model. A simultaneous model change updates the engine notice in place. Model-only changes preserve the native session.

### Woo Settings

Authenticated `GET /api/settings/woo` and `PUT /api/settings/woo` read and update the shared `WooSettings` object. PUT preserves omitted optional fields so runtime edits cannot clear a concurrent connector binding. Explicit `feishuOwner: null` clears the selection and prevents automatic selection on restart. The daemon persists settings atomically in `woo-settings.json` in the Cowoo data root. Woo starts with no engine selected. Woo defaults to Full access when onboarding recommends a new engine or the user selects a different engine. Changing models on the same engine preserves the saved permission mode. A null model and reasoning defer to engine defaults. Permission mode is explicit and is validated against the selected engine. The settings store exposes an independent snapshot for a Woo turn to read at startup. Project directory changes apply to future projects. Daily review defaults to enabled at 09:00 local time. Existing saved settings take precedence. Each owner turn receives the current daily review state (engine, enablement and local time) in its system context, so Woo can describe its own patrol schedule and check `cowoo patrol status` or `cowoo patrol history` instead of guessing.

The desktop opens the reserved Woo conversation (Woo) on every launch and keeps a dedicated entry above the project tabs. It restores project order and expansion independently of the conversation. Woo has a separate, initially collapsed memory panel. Starter prompts append to the local draft and require an explicit send. It uses the standard message timeline, read watermarks, quote drafts, and desktop approval controls with Woo-specific HTTP routes. The status summary includes the reserved Woo conversation while excluding private coordination threads. Settings and conversation details share the identity editor. The memory panel manages SQLite entries and links to private preferences. Scheduled items have a dedicated follow-up panel.

### Project Automations

Automations are configured per project agent in its profile's **Automations** tab; there is no global automation workspace. Every task stores a name, Markdown instructions, a cron schedule, an independent enable switch, and one run context:

- `new_thread`: each run creates a task thread with the project's default workspace mode and wakes the owning agent. The run record links to that thread.
- `fixed_thread`: each run continues in a selected active, visible task thread, or the agent's own active, visible direct chat, and wakes the owning agent. The selected thread must belong to the automation's project. Archiving or deleting it pauses the automation until a replacement is chosen.

The daemon validates the agent and thread when the automation is saved and when it runs. Runs are dispatched through `ThreadTurnRunner` as user turns, so they use the selected thread's workspace and the agent's engine, model, reasoning, permissions, identity, and memory. A fixed thread skips a trigger while the agent still has an active or queued turn there. Missed triggers are skipped rather than backfilled; re-enabling starts from the next scheduled time. The run reaches a terminal status when the agent turn finishes, and output and errors remain in the run history.

The automation HTTP API (`GET/POST /api/automations`, `PATCH/DELETE /api/automations/:automationId`, `POST /api/automations/:automationId/run`, `GET /api/automations/:automationId/runs`) lists automations by `projectId` and optional `agentId` and accepts `runContext` and `threadId` on create/update. Create defaults to `new_thread`. With `runContext: "fixed_thread"`, an `agent_turn` request that omits `threadId` binds the caller's current thread; a Desktop/master request still requires an explicit `threadId`. On update, it keeps the existing binding if present and otherwise binds the caller's current thread. Supplying only a thread ID on update rebinds an existing `fixed_thread` automation. Switching to `new_thread` clears the thread binding. The agent CLI exposes `cowoo automation list`, `create`, `update`, `delete`, and `run`.

Fixed targets must belong to the automation's project and be visible and unarchived. A direct chat must belong to the assigned agent. Each automation returns `runContext` and `threadId`. Automations added before run contexts existed stay paused with an unset context until a run context is selected.

### 3.1 Unified Adapter Contract & Event Stream

All engines implement `AgentEngineAdapter` and emit `UnifiedAgentEvent`:

```ts
export interface AgentTurnInput {
  readonly cwd: string
  readonly prompt: string
  readonly systemContext: string // IDENTITY.md + authorized recall + Project Roster
  readonly resumeHandle?: SessionHandle // { transport, engine, nativeSessionId }
  readonly mcpServer: CowooMcpEndpoint // scoped to projectId/threadId/agentId
  readonly env?: Record<string, string> // includes native auto-memory isolation flags
  readonly model?: string | null
  readonly effort?: string
  readonly signal: AbortSignal
}

export type UnifiedAgentEvent =
  | { type: 'session_init'; nativeSessionId: string }
  | { type: 'session_title'; title: string }
  | { type: 'thinking_delta'; text: string }
  | { type: 'message_delta'; text: string; itemId?: string }
  | { type: 'tool_start'; toolCallId: string; name: string; input?: unknown }
  | { type: 'tool_update'; toolCallId: string; input: unknown }
  | { type: 'tool_end'; toolCallId: string; status: 'ok' | 'error'; output?: string }
  | { type: 'permission_request'; requestId: string; action: string; detail: unknown }
  | { type: 'turn_complete'; usage?: TokenUsage }
  | { type: 'error'; message: string; recoverable?: boolean }
```

`TokenUsage` on `turn_complete` describes context occupancy after the turn's last model call, not the turn's summed billing: `contextTokens` is the tokens in the context window and `contextWindow` is the engine-reported window size (falling back to the model catalog). Claude maps the last top-level assistant call (cache writes count as input; subagent calls are excluded). Codex maps `thread/tokenUsage/updated` `last` + `modelContextWindow`. ACP maps the `usage_update` session update (`used` / `size`, USD `cost`).

ACP adapters preserve tool input and file locations received after a call starts. `tool_update` updates the existing step by tool call ID, so the trace can show parameters while the call is running and retain them in the saved message.

### 3.2 Underlying Transports

The project agent creation endpoint accepts optional `welcomeMessage` text. When supplied, the daemon creates the agent, its direct thread, and a completed welcome message in one SQLite transaction, then returns the agent and thread. The next user message starts or resumes the engine session through the normal turn runner.

Desktop messages enter the transcript before delivery. A busy recipient has an ordered queue keyed by the published message IDs. The coordinator serializes native steering per active turn. Codex uses `turn/steer`, Pi uses RPC `steer`, Claude streams high-priority input into its SDK query, and ACP agents that advertise `_meta.steering.supported` (OpenCode v2) use the `_session/steering` extension. The original trigger stays fixed. Each follow-up carries its own ID for explicit replies. A rejected or incompatible delivery waits for normal completion and starts a new turn using the existing message. Agent-to-agent `send_message` handoffs and `cowoo discussion send` peer messages also attempt native steering when the recipient has an active steerable turn; accepted injections are consumed as dispatched, while rejected injections remain queued for a normal turn. Connector-origin turns remain isolated and scheduled work keeps its own queue.

Migration 43 adds `messages.steer_status`. Pending messages show inline delivery status. Acceptance or dispatch clears it. A stopped or failed turn cancels undelivered follow-ups. Unconfirmed delivery and orphaned pending rows after restart surface as uncertain without automatic replay. The queue retains published IDs in memory and the composer hides these entries.

User-triggered turns that finish without calling `send_message`, sending a discussion peer message via `cowoo discussion send`, or closing a discussion via `cowoo discussion close` receive one non-recursive completion-check turn for the same agent with the original user message as its reply target. Forced automation turns and handoff-only turns do not receive this fallback.

Migration 44 records the daemon instance UUID and PID on streaming anchors. Startup aborts turns owned by an exited instance and releases their pending publications. A live daemon from before this migration can own an anchor without an instance ID, so startup preserves those anchors until no such daemon is online.

A finishing turn retains its in-memory owner while SQLite is busy. The daemon retries the whole transaction that saves the anchor, checkpoint and publications, then broadcasts each update independently. The renderer refreshes an open conversation if a settled thread still shows streaming or pending messages.

`POST /api/threads/:threadId/messages/:messageId/abort` signals a local turn or checks the persisted anchor when no local turn exists. Stop aborts an orphan and releases its pending publications using the same sibling liveness rules as startup. A terminal anchor keeps its original outcome and is replayed with its publications. The response `aborted` is true only for a newly signaled or repaired turn. The renderer refreshes history even when no signal was sent.

The coordinator builds per-turn context in `coordinator/turns/agent-system-context.ts` and relay prompts in `coordinator/handoffs/handoff-prompt.ts`. Agents own the `/learn` instructions in `agents/learn-prompt.ts`. The two bridge tool definitions live in `mcp/cowoo-mcp-bridge-tools.ts`; legacy internal tool contracts remain in `mcp/cowoo-mcp-tool-catalog.ts`. The adapters deliver the assembled context through their native transports.

Thread message history is returned in pages of up to 100 messages. `GET /api/threads/:threadId/messages` returns `nextCursor` when another page exists. Pass it as the `cursor` query parameter to fetch the next page in chronological order.

Thread listings include the latest completed agent reply time. Task thread listings also include a bounded preview of the latest human or agent text and the agent IDs recorded as senders or recipients. Each thread stores `threads.last_user_message_at`, updated when the user sends a message, so project thread listings can order pinned threads first, then by that timestamp descending (falling back to the thread's `created_at` when it has no user messages) without scanning the messages table. The desktop updates each thread summary from message creation and update events without refetching history or processing streaming deltas. The desktop stores a per-thread read timestamp when the conversation is visible and focused. A dispatched handoff records `handoff_events.dispatched_at` so the composer can compare it with later user mentions and queued messages. Older handoffs use their creation time.

Assistant replies persist ordered text and tool steps. Adjacent text chunks from the same engine message form one step, and the latest text step supplies the visible reply. Earlier text is available alongside tool calls in the collapsed execution trace. Messages without text steps keep their stored body. User messages persist their explicit recipient list in `messages.recipient_agent_ids_json`; `target_agent_id` remains the primary recipient for attribution, thread previews, and backward compatibility. Messages without a stored recipient list fall back to the legacy inline-mention display.

Thread turns and the file browser use the same mount layout. Local threads, including direct chats, use `projects/{project_id}/workspace-0` as their working directory. Worktree threads use `threads/{thread_id}/workspace`, including before any repositories are provisioned. The daemon ensures the configured project symlinks are present before a local turn. A running turn keeps its workspace root. The conversation can add worktrees in place when it already uses the thread workspace root. A path copied from the file browser, such as `./frontend/src/app.ts`, resolves from the conversation's working directory even when the workspace has one mount.

Authenticated `GET /api/projects/:projectId/files/tree`, `/files/preview`, and `/files/resolve` accept a `path` and optional `threadId`. The tree starts at project mounts or thread worktrees and follows linked directories on expansion, checking canonical ancestors for cycles. Saves require the canonical target to belong to a mount. Preview reads a single regular UTF-8 file (up to 2 MiB), including explicitly opened external paths. The renderer receives the absolute path preserving the requested workspace alias, a nullable workspace-relative tree selection, a resolved `localPath` (unwrapping Cowoo mount symlinks to the real local repository, thread subpath, or isolated worktree while preserving user-created symlinks inside repositories), an `isDirectory` flag, and a SHA-256 revision. Authenticated `GET /files/resolve` returns `{ localPath }` on demand for file tree context menu actions without calling `realpath`, delegating live filesystem validation to Electron Main. Desktop Main registers `cowoo:open-in-file-manager` (and preserves boolean `cowoo:reveal-in-file-manager` for legacy callers) with `mainFrame` sender isolation, null-byte and URI-scheme rejection, `shell.showItemInFolder` for files, broken symlinks, and macOS bundles (detected via shared bundle extensions, symlink target inspection, and `Contents/Info.plist` / Xcode project markers without native addons or `shell.openExternal`), and `shell.openPath` exclusively for verified non-bundle directories. For local `.html`/`.htm` files, Desktop Main also registers a dedicated `cowoo:open-html-in-browser` channel (keeping `cowoo:open-external-url` strictly `http:`/`https:`) that enforces `mainFrame` sender isolation, Zod request validation, control-character/URI-scheme rejection, pre- and post-`realpath` `.html`/`.htm` regular-file whitelist checks (blocking directories, macOS bundles, non-HTML targets, and symlink escapes), `pathToFileURL` encoding with optional `?search`/`#hash`, and cross-platform `https://` default web browser launch (macOS `getApplicationInfoForProtocol` / NSWorkspace JXA + `/usr/bin/open -a`, Windows `getApplicationInfoForProtocol` + detached `spawn` without `shell: true`, Linux `xdg-settings` + `gtk-launch`, falling back to `shell.openExternal`). Inline HTML preview renders in an `<iframe sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc>` with an injected strict CSP `<meta>` (forbidding `http:`, `file:`, external `connect-src`, `form-action`, `object-src`, `frame-src`, and `base-uri`) and a per-mount token-authenticated `postMessage` bridge (never invoking OS browser launch from iframe messages), reinforced by `mainWindow.webContents.setWindowOpenHandler` denial and `will-frame-navigate` containment to `about:srcdoc` only. Authenticated `GET /files/image` returns image bytes up to 16 MiB for file tabs and local Markdown images. Preview metadata identifies images and unsupported files. Authenticated `PUT /files/preview` saves edited UTF-8 content using a same-directory atomic rename and checks the supplied revision to detect conflicting edits. Authenticated `GET /files/blame` runs `git blame --porcelain` (supporting both SHA-1 and SHA-256 repositories) to return deduplicated commit metadata and per-line hashes for inline cursor blame in the code editor.

The renderer shows a context menu for local file links. Selecting the file manager action asks Electron Main to reveal the file. For relative links, authenticated `GET /api/projects/:projectId/files/resolve` accepts a `path` and optional `threadId` and returns the canonical absolute path without reading file contents.

Authenticated multi-repo Git review routes under `/api/threads/:threadId/git/` discover repositories recursively in local workspaces (pruning at `.git` boundaries and skipping symlink cycles and targets outside each linked root) while strictly isolating worktree threads to `thread.worktrees`. `GET /git/status` returns staged and unstaged file inventories per repository along with Cowoo-owned per-file author attributions, `GET /git/diff` loads a single file's patch on demand (with symlink and 64 KiB truncation guards) plus line-range author attributions, and `POST /git/stage`, `/git/unstage`, `/git/discard`, and `/git/commit` execute path-validated `--literal-pathspecs` mutations with atomic pre-validation, rename-aware unstaging, and stale attribution cleanup. Four read-only commit history routes (`GET /git/commits/summary`, `GET /git/commits`, `GET /git/commits/:sha/files`, and `GET /git/commits/:sha/diff` in `thread-git-commits.ts`) back the renderer's `git-commits-store.ts` with bounded concurrency (6 repos, 2s per-repo timeout), unborn-HEAD and no-upstream ahead-count handling, `localWorkspaceSubpath` scoping, case-insensitive commit search, 400-file commit detail caps, strict SHA regex and path-containment validation, 128 KiB patch truncation, and `currentFileExists` disk checks. Commit diff tabs include `commitSha` in `WorkspaceGitDiffTab` and `toolTabId` so historical commit diffs never collide with working-tree diff tabs for the same path. Cowoo stores per-file author attributions in `git_change_attributions` (keyed by `(repo_realpath, file_path)` with `head_sha`, `author_kind`, `agent_id`, `thread_id`, `message_id`, and line ranges captured via lightweight pre/post-turn workspace snapshots and editor saves) and structured diff quote cards (supporting optional `commitSha`, `commitShortSha`, `commitSubject`, and `scope: 'commit'`) in `messages.diff_refs_json` for prompt context expansion.

Authenticated `GET /api/projects/:projectId/files/mentions` searches mounted repository or worktree paths and local skill catalogs. Selected file, folder, and skill references retain their kind and encoded full path in the message and draft. The composer and timeline display short names. Engine adapters expand references to paths, and Codex also receives UTF-8 text ranges and explicit `skill` inputs. The daemon routes task-thread user messages to the first addressed agent in body order. User messages, agent publications and opening messages recognize both structured mentions and plain roster mentions anywhere in prose. Plain agent references render with the matching agent's color. Markdown code spans and fenced code blocks are excluded from agent and workspace mention recognition. The picker groups agents, skills, folders, and files in that order. An empty query lists direct repository children. A search descends into the workspace and returns up to 20 folders and 20 files separately. The daemon shares skill discovery with `GET /api/settings/skills`, which lists user skills alone or includes mounted project or worktree roots for an optional `projectId` and `threadId`. Each root contributes only direct children of `.agents/skills`, `.claude/skills`, and `.codex/skills` containing `SKILL.md`. Canonical file paths deduplicate symlinked installations. YAML frontmatter supplies the display name and description. Missing names fall back to the directory name.

Task threads store a `pinned` flag in SQLite. Project thread lists place pinned threads first. Deleting an inactive task thread cascades to its conversation, handoffs, and session records, preserves files and Git worktrees, and emits `thread_deleted` to connected clients.

SQLite enforces one direct thread per `(project_id, direct_agent_id)` with a partial unique index. `POST /api/projects/:projectId/agents/:agentId/direct-thread` verifies project membership and returns or creates that thread transactionally. Direct conversations use the project workspace policy, a fixed human-message recipient, and no agent-to-agent handoff or discussion commands. Authenticated `GET /api/threads/status-summary?since=<ms>` (alongside legacy `GET /api/direct-threads/summary?since=<ms>`) returns active task and direct threads across non-archived projects and active agents with up to `THREAD_COMPLETION_CAP` (`100`) recent terminal agent completions (`done`/`error`, `completed_at >= since`, ordered deterministically by `completed_at DESC, id DESC`), `pendingConfirmHandoffIds` (backed by schema migration v25 `idx_messages_agent_terminal_completion` and migration v34 `idx_handoff_pending_confirm`), and active-thread `pendingInteractions` from `ThreadTurnRunner.listAllInteractions()`. On bootstrap, WebSocket reconnect, and project restore, the renderer's unified `thread-status-store` and `thread-interactions-store` hydrate atomically (buffering and replaying live WebSocket interaction deltas recorded during the in-flight HTTP fetch to prevent lost requests or resurrected approvals); `thread_status_changed`, `handoff_updated`, `message_created`/`message_updated`, `thread_deleted`, and archive events update all task rows, direct chat avatars, `+N` overflow buttons, `>6` collapsed thread toggles, collapsed project rows, and right-sidebar rows in real time without per-row polling. Persisted read watermarks (`cowoo.threadReadThrough` with `__baseline__`) store backward-compatible composite `(at, id)` cursors advanced monotonically by `use-timeline-read-tracker` using real mounted DOM `getBoundingClientRect().bottom` measurements under a 5-condition focus guard, coordinated with `use-timeline-scroll-anchor` / `use-timeline-drift-pin` (`ResizeObserver` pinning and gated virtualizer `anchorTo`/`followOnAppend`) so P1/P2/P3 entry positioning and scrolled-up history reading never drift or jump prematurely. Agent avatar preferences in `config_json.avatar` contain a jelly shape and a stable palette index (`tone`). Legacy strings and thumbnails are ignored on display. Missing values are derived from the agent ID and existing palette indices are preserved. No database migration is required. Identity and memory remain agent-scoped Markdown files.

Cowoo stores the assigned coordinator in `projects.manager_agent_id`. `PATCH /api/projects/:projectId` accepts `managerAgentId` from the active project roster. Assignment, Cowoo CLI/REST access and prompt context are project-specific, including for shared global agents. Reassign the role before archiving a manager.

`POST /api/projects` accepts an empty `repoPaths` array and returns `{ project, manager, thread, hasContent }`. The creation transaction rejects an existing project with the same case-insensitive name and the same set of linked paths with HTTP 409, regardless of folder order or workspace mode. The daemon provisions the workspace and stores a built-in Lead, its direct thread, the welcome message, and its preset identity with the project name. The daemon selects the first installed, enabled engine with Claude as the fallback. After the user confirms in Lead setup, `POST /api/projects/:projectId/lead/familiarization` starts a read-only familiarization turn in the Lead's direct chat if there is linked content beyond `.git` and `.DS_Store` and the conversation has yet to start. Repeated confirmations return the direct thread without starting another turn. The Lead proposes a starter team and asks whether to create it. The turn adds no synthetic user message. Empty projects and users who skip setup can open the Lead's regular direct chat.

The nullable `agents.archived_at` timestamp records archive state while preserving the agent, messages, threads, native sessions, and Markdown files. The project roster endpoint includes archived records for historical rendering. The daemon excludes them from turn routing and agent handoff lookup. `PATCH /api/agents/:agentId/archive` accepts `{ archived: boolean }` and broadcasts `agent_updated`. It rejects built-in agents and blocks archiving while a turn or unresolved handoff involves the agent. `GET /api/settings/archived-agents` supplies the Global and project archive lists.

The desktop keeps the sidebar's new task thread in a local draft until the first submission. At submission it calls `POST /api/projects/:projectId/threads` with the chosen local workspace and any `agentOverrides`. The route verifies the override recipients belong to the project before provisioning the workspace and saves the options on the thread. The composer uses the new ID for attachment uploads and message submission, then selects the thread once the message is accepted.

Task threads start unnamed. Cowoo instructs the first addressed agent to summarize the opening request in the user's language using `cowoo thread title <title>` during its regular turn. Only the first addressed agent may name an unnamed or prompt-titled task thread. A native session title can also supply the summary. The first accepted title is persisted with `title_source = 'native'` and broadcast through `thread_updated`. Direct chats and manually named threads are excluded.

| Transport              | Initial Engines                                                                                                                                                          | Launch & Protocol                                                                                                                                                    | Session Resume                                                                                        | Native Auto-Memory Isolation                                                                                                                    |
| :--------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------- |
| **`claude-sdk`**       | **Claude Code** (`claude`)                                                                                                                                               | `@anthropic-ai/claude-agent-sdk` `query()` with `ignoredOptionalDependencies` excluding bundled binaries and `pathToClaudeCodeExecutable` pointing to local `claude` | Persist `session_id` from init/result events and pass via `resume`                                    | Inject `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` into subprocess env                                                                                  |
| **`codex-app-server`** | **Codex** (`codex`), **TRAE CLI** (`traecli`)                                                                                                                           | `codex app-server` / `traecli app-server` JSON-RPC 2.0 over stdio                                                                                                    | `thread/start` and `thread/resume` mapped to `nativeSessionId`                                        | Launch with `-c features.memories=false`                                                                                                        |
| **`acp`**              | **Antigravity** (`agy acp`), OpenCode (`opencode acp`), Cursor CLI (`agent acp`), DeepSeek Harness (`dsh --profile acp`), CodeBuddy Code (`codebuddy --acp`), custom ACP | Generic JSON-RPC 2.0 over stdio (`initialize`, `session/new`, `session/load`, `session/prompt`, `session/request_permission`) + lightweight `dialect` spec; OpenCode v2 advertises `_session/steering` via `_meta.steering.supported` | Persist ACP `sessionId` and resume via an advertised `session/resume` or `session/load`               | Set `AGY_CLI_DISABLE_AUTO_UPDATE=true`; isolate auto-memory per dialect                                                                         |
| **`pi-rpc`**           | **Pi** (`pi --mode rpc`)                                                                                                                                                 | Native JSONL over stdio (`get_state`, `prompt`, `agent_settled`)                                                                                                     | Persist the verified session file and Pi session ID under the thread's agent-specific notes directory | Disable automatic extension loading, load the Cowoo MCP bridge explicitly, and route Ask tool calls through Cowoo for approval before execution |

- **CLI Auto-Discovery**: `cowoo-daemon` probes local `PATH` on demand to report availability and versions for `claude`, `codex`, and `agy`.
- **Shared Repo Instructions Preserved**: Repository `CLAUDE.md` and `AGENTS.md` files stay intact so all roles follow project conventions; only per-cwd/global native auto-memory is disabled to avoid cross-role contamination.

The daemon leases a process per thread and agent for interactive turns. Reuse requires the saved native session, matching workspace, engine configuration, permissions and connector trust domain. Feishu collaborator turns carry an opaque `collaboratorKey` derived from the bot, chat and typed sender ID. Changing collaborators replaces the process and bearer while preserving the shared topic history. A missing key disables cross-turn reuse for that collaborator. Forks and cancellations discard the process. Up to three ordinary idle processes survive for ten minutes. The local Woo owner chat gets one additional resident process after a successful turn on Claude, Codex, OpenCode or Pi. Its credentials are inactive between turns. The local clock travels in the turn prompt so that timestamps alone cannot invalidate the process. Remote Woo turns retire any idle local resident process so the shared owner session stays consistent; background jobs and initial history review never borrow or evict it. Woo runtime changes retire the resident process. Archiving or deleting a task thread and stopping the runner release idle processes. The daemon persists only the native handle, so an eviction resumes through the existing cold path.

Codex retains the open app-server thread, Claude retains one SDK query, OpenCode keeps the ACP session, and Pi keeps the RPC client and session directory lock until eviction. System context changes restart Codex and Claude. OpenCode receives the latest context in its prompt and Pi reads it in the `before_agent_start` hook. Engine diagnostics distinguish `sessionMode: reuse` from a cold `resume`. Background distillation runs outside this pool.

### 3.3 Built-in Cowoo MCP Bridge & CLI

A session bearer identifies one project, thread and agent. Only the active turn has a grant. The daemon binds its message ID, origin, browser access and permission mode at turn start and removes the grant on completion or cancellation. Idle and revoked tokens cannot authenticate. The CLI keeps the existing `COWOO_TURN_TOKEN` environment variable for compatibility. Processes inheriting the same bearer share access during subsequent active turns in that session.

MCP requests are limited to 8 MiB. The daemon checks the active grant and route before reading the body, then verifies the caller and live grant against the same parsed object passed to the handler. Oversized requests return HTTP 413.

Agent memory directories below the configured data root must be real directories. Identity and legacy index and topic imports require regular files with a single hard link. The storage layer reserves the slug `memory` to avoid aliasing `MEMORY.md` on case-insensitive volumes. Use `index` for the SQLite index and a distinct slug for each topic.

- Exposed by `cowoo-daemon` through a tiny stdio shim (`cowoo-mcp-stdio-shim.ts`) that advertises strictly two MCP tools: `send_message` and `cowoo({ args, stdin? })`. `cowoo` embeds `runCowooCli` and executes the same authenticated REST API as the shell CLI.
- Identity is bound via a per-session Bearer token carrying `(projectId, threadId, agentId)`, strictly sandboxing memory operations to the calling agent's own folder.
- The composer stores each agent's permission override in the nullable `agents.permission_mode` column. Changing engines clears the override. A new turn, including a handoff or a queued turn, resolves the override before launching. With no override, engines supporting Auto use the engine's default switch and the others ask. In the Desktop composer, Full access requires an explicit selection.
- Codex Ask selects a read-only permission profile for the working directory, repository mounts, and the runtime's minimal system paths. Cowoo checks that the server applied the named profile and human review before starting a turn. Out-of-workspace shell reads use the Owner's approval flow. Codex Auto uses automatic review in the workspace-write sandbox and Full access uses unsandboxed execution.
- Claude uses native SDK permission modes. TRAE uses the legacy app-server sandbox modes. ACP confirms native mode changes for CodeBuddy and Antigravity; generic ACP providers offer human review or a one-time grant per supported request. Load replays and foreign ACP sessions are excluded from live output. Claude child frames and OpenCode child-session updates are excluded from the parent timeline.
- Both bridge tools are listed in `autoApproveTools` / `alwaysAutoApproveTools` so all four transports (ACP, Claude SDK, Codex App Server, and Pi RPC) allow them without interactive approval stalls. The daemon REST route policy still enforces scoped caller identity, thread relay policy, and ask-mode local approvals for mutating operations.
- **Agent CLI capabilities** (through `cowoo ...` in shell or via the `cowoo` MCP bridge):
  - Identity & Memory (all agents, sandboxed): `cowoo agent update-identity`, `cowoo memory topics`, `cowoo memory read`, `cowoo memory write`, `cowoo memory delete`
  - Domain Map & Skills (all agents; the project manager maintains the domain map): `cowoo domain-map read`, `cowoo domain-map write`, `cowoo skill list`, `cowoo skill read`, `cowoo skill write`, `cowoo skill delete`
  - Session Context (all agents, read-only & Depth = 1): `cowoo session read`, `cowoo session search` (scoped to `thread_referenced_sessions` whitelist by default, or enabled project sessions under `project_search`)
  - Thread Attachments (all agents, read-only, exposed only when the caller's thread already has message attachments): `cowoo attachment list`, `cowoo attachment read` (line-paged, 32 KiB response cap), `cowoo attachment search` (literal substring search, 16 KiB response cap). Each call requires the attachment ID to be referenced by a message in `caller.threadId`; the attachment route policy allows them without interactive approval.
  - Work Awareness (all agents, derived read-only): `cowoo work mine` summarizes the caller's own threads with last activity, latest reply, open handoffs, and changed files; `cowoo work thread <threadId>` pages only the caller's authored or addressed messages inside one thread. Both are projections over `messages`, `handoff_events`, `thread_agent_sessions`, and `git_change_attributions`; they add no table, write path, or background push.
  - Conversation (all agents): `cowoo thread messages` reads the latest eight published records per page and overlays live work markers beside their trigger messages. `send_message` publishes Markdown in the current thread by default; `cowoo thread send` is its CLI equivalent. At the user's explicit request, agents in task threads or direct chats can pass `thread_id` to post in another active task thread in the same project. The publication is standalone in its destination and can queue delivery to its first agent mention there. `cowoo thread create --title <title> [--opening-message <text>...]` creates a task thread with attribution, ordered opening messages, optional `local`-mode project subdirectory binding (`--subdir` / `--create-subdir`, locked after creation, with managed symlink mounting and artifact baseline capture), and idempotent replay after an explicit user request; `cowoo thread title <title>` names a task thread; read-only subdirectory discovery is exposed via `cowoo project subdirs`.
  - Internal Discussions (task threads only; see [`docs/THREAD_DISCUSSION_DESIGN.md`](./THREAD_DISCUSSION_DESIGN.md)): `cowoo discussion start --topic "<topic>"` opens or joins the thread's single active discussion, `cowoo discussion send --to "<Agent Name>" "<message>"` enqueues asynchronous private P2P messages and auto-joins teammates, `cowoo discussion read` pages active peer history, and `cowoo discussion close "<final summary>"` atomically publishes a single user-facing summary and archives peer messages for read-only human review. `send_message` accepts an optional `wait_for_human` boolean to explicitly mark the discussion as waiting for human input and pause its stall heartbeat until the user replies or a discussion participant resumes work.
  - Worktree task-thread agents: `cowoo worktree setup --branch <branch_name> <repo...>` provisions one or more repositories. Separate commands can use different branch names while checkouts stay at `workspace/{repoName}`. Already provisioned repositories keep their branches.
  - Current project manager: `cowoo agent create --name <name> --summary <one-line scope> [--engine <engine>] [--model <model>]` (identity Markdown via `--stdin` or `--file`). The REST endpoint also accepts `{ agents: [definition, ...] }` for atomic team creation.
  - Current project manager (coordinator work views, derived read-only): `cowoo work project` returns per-thread participants with last activity, latest reply, open handoffs, and changed files across the whole project; `cowoo thread messages --thread <threadId>` pages eight public records from a task thread in the coordinator's project. Both reuse the `manager_agent_id` gate that authorizes `cowoo agent create` and stay scoped to the coordinator's project.
    - `cowoo agent create` requires an active coordinator turn in the current project preceded by a user message in the same thread, which excludes the initial familiarization turn. It accepts a name, scope summary, identity Markdown, optional engine, and optional model; the REST batch form accepts an `agents` array and returns them in request order. An invalid definition, conflicting name, or identity-write failure leaves the roster unchanged. Each definition creates a project-scoped agent with an identity, rejects duplicate names in the project roster, and broadcasts `agent_updated`. With no engine specified it uses the coordinator's engine.
  - Automations: `cowoo automation list`, `cowoo automation create`, `cowoo automation update <id>`, `cowoo automation delete <id>`, `cowoo automation run <id>`. Prompts come from `--stdin`, `--file`, or positional text; `--run-context new_thread|fixed_thread` controls threading and `--thread current` or omission binds the current thread.
  - Connectors & native group history: `cowoo connector list`, `cowoo connector guide [provider]`, `cowoo connector configure-bot`, `cowoo connector pair`, `cowoo connector connect-project`, `cowoo connector connect-thread`, `cowoo connector manage <pause|resume|disconnect> --binding <id>`, `cowoo channel history`, `cowoo channel message <id>`, `cowoo channel search <query>`.
  - Browser (when enabled for the turn): `cowoo browser tabs`, `open`, `read`, `click`, `fill`, `screenshot`, `console`.
  - Woo work tools require the authenticated active Woo turn. `woo_search_work` returns candidates across projects, with private chat metadata available by explicit request. `woo_read_thread` resolves an exact Cowoo thread link or session reference and can read a specified public message. Reading a direct chat requires explicit opt-in. Hidden internal and native-group sessions are excluded.
  - Woo owner, patrol and internal report turns can query `POST /api/woo/work/overview` and `POST /api/woo/dispatches/list`. Overview excludes archived, hidden, connector-native and direct conversations. Dispatch history includes archived task destinations. Pages return at most 30 rows and a live offset. Only owner turns can call `POST /api/woo/agents/match` (active local members and attached global agents, ranked by name and declared scope) and `POST /api/woo/dispatches/cancel`. Cancellation atomically retires one unstarted Woo relay and blocks outstanding group retries. It preserves published messages, sibling dispatches and the handoff guard. Repeating cancellation returns the receipt.
  - `woo_inspect_destination` resolves the active recipient from explicit selection, thread assignment evidence or the project manager. It captures an audience and workspace revision. `woo_dispatch_work` revalidates the revision, checks a bound Feishu group's audience and queues ordinary Async Relay in the destination. The recipient resumes its existing thread session when compatible. `woo_read_dispatch_receipt` returns the local publication, relay status and replies linked to the publication by the designated recipient. Linked replies can enqueue a Woo report through the original request association. On an owner redirect, `woo_dispatch_work` accepts `supersedesMessageId` from a previous dispatch. The replacement publication, previous request retirement, and cancellation of its undelivered handoffs commit together. Already started work and replies stay in thread history. Superseded reports cannot enter a Woo turn, a patrol, or an owner update. Owner requests interrupt an active patrol, which retries without advancing its checkpoint.
  - Woo group dispatch uses Feishu group metadata to verify private internal groups. External groups, customer-service groups and confidential work cannot use this path. If the audience cannot be verified, the Owner must confirm the exact group or topic and full message in a one-time desktop approval. The daemon checks the route again before publishing and sends a card labeled Woo. Generic connector events cannot duplicate the card or mirror the delegated turn's replies. The dispatch receipt tracks the local relay separately from remote delivery. Retrying a confirmed rejection uses the same card and provider idempotency key. Uncertain deliveries stay visible and are not resent.
  - `woo_create_work_project`, `woo_create_work_thread` and `woo_ensure_work_team` apply only during active user-request turns. A new project reserves a directory under the configured default root and uses the normal manager and workspace creation path. Resource creation and local dispatch record their outcomes by original request, operation kind and retry key.

### 3.3.1 Isomorphic `@cowoo/cli`, First-Class REST & O(1) MCP Surface

See [`docs/COWOO_CLI_DESIGN.md`](./COWOO_CLI_DESIGN.md) for the full design. Implemented:

- **Unified Dual-Principal Auth (`TurnCredentials`)**: `packages/daemon/src/auth/turn-credentials.ts` issues short-lived `agent_turn` bearer tokens bound to `{ caller, browser, permissionMode, origin }` and revoked automatically when the turn's `AbortSignal` fires. `configureDaemonMiddleware` attaches `DaemonPrincipal` (`master` vs `agent_turn`).
- **Default-Deny Agent Route Policy**: `packages/daemon/src/auth/agent-route-policy.ts` enforces a 7-dimensional allowlist (`AGENT_ROUTE_POLICIES`) across `/api/*` for `agent_turn` principals; unregistered routes (including Desktop management routes such as `/api/interactions/:requestId/respond`, `/api/settings/*`, and `/api/handoffs/*`) default to `403 Forbidden`. Hidden native-group threads return `404` to `master` and are policy-gated for their own scoped `agent_turn`.
- **First-Class REST Convergence**: Legacy `/api/mcp/*` RPC routes are retired. Agent capabilities live as first-class REST routes (`daemon-agent-conversation-routes.ts`, `daemon-agent-capability-routes.ts`, `daemon-workspace-routes.ts`, `daemon-automation-routes.ts`) alongside `GET /api/cli/context` for dynamic capability filtering.
- **Thin CLI (`packages/cli`, `@cowoo/cli`)**: Pure Node.js (`>= 24`) HTTP client organized by domain under `packages/cli/src/commands/`. Exports `runCowooCli(argv, io, options)` for both the executable binary and the MCP bridge. When `COWOO_TURN_TOKEN` is set, `@cowoo/cli` never falls back to `~/.cowoo/daemon.json`.
- **Constant 2-Tool MCP Surface**: `cowoo-mcp-stdio-shim.ts` exposes strictly `send_message` (direct `POST /api/threads/:threadId/publications` with `Idempotency-Key`) and `cowoo({ args, stdin? })` (embedding `runCowooCli` outside engine Bash sandboxes).
- **Launcher & Optional Global `$PATH`**: On startup, the daemon writes `~/.cowoo/bin/cowoo` (`.cmd` on Windows) and `thread-turn-input.ts` prepends it to agent subprocess `PATH` alongside `COWOO_TURN_TOKEN`. Master-only endpoints `GET /api/settings/cli` and `POST /api/settings/cli/install` inspect and create an optional `~/.local/bin/cowoo` symlink on POSIX platforms without modifying shell profiles.

### 3.4 Live Read-Only External Sessions & Unified Session Context

Each external provider starts its worker on demand. After 60 seconds of inactivity the daemon releases the worker. If pending requests receive no replies for five minutes, it rejects the outstanding requests for that provider and terminates the worker. The next request starts a fresh worker. Concurrent watch requests for one session share initialization. Unsubscribe and shutdown invalidate pending opens.

The JSONL reader streams plain and Zstandard-compressed transcripts. It skips malformed lines and records larger than 16 MiB after decompression, then resumes at the next newline. Each provider consumes records incrementally, retaining the requested page (up to 200 turns), summary metadata and the current turn. External turns retain the first 256 tool and thinking steps and set `truncated` when more steps are present. Project matching resolves paths asynchronously and caches them for one scan. Git pointer files larger than 64 KiB are ignored.

- **Zero-Migration Read-Through (`packages/daemon/src/chat/session-history/`)**: Cowoo never copies external transcripts into `cowoo.db`. Read-only providers (`AntigravitySessionProvider`, `CodexSessionProvider`, `CursorSessionProvider`, `ClaudeSessionProvider`) read local SQLite (`node:sqlite` `readOnly: true` + `PRAGMA query_only = ON` + short `busy_timeout`) and JSONL / `.jsonl.zst` (`node:zlib` `zstdDecompressSync`) live alongside `CowooInternalSessionProvider`.
- **Subagent Sessions**: External session discovery uses provider metadata to exclude recognized Codex child threads, Claude sidechains, Cursor subagents, and nested Antigravity conversations. Codex uses source fields and recorded spawn relationships when present.
- **Four-Layer Cowoo Anti-Echo Filter (`cowoo-origin-filter.ts`)**: Excludes Cowoo-spawned native sessions from external listings via (1) `~/.cowoo/` workspace path isolation, (2) protocol client `originator = 'cowoo'` filtering, (3) permanent `owned_native_sessions` tombstone table (no cascade delete), and (4) lazy opening system-context fingerprint detection.
- **Project Attribution & Live Watch (`session-project-matcher.ts`, `session-live-watcher.ts`)**: Matches external `cwd`/`workspace_uris` by canonical `realpath` prefix (deepest project wins) and `.git` `commondir` for external worktrees without spawning `git`. Active read-only center views register on-demand throttled `fs.watch` listeners emitting `external_session_updated` WebSocket events.
- **Workspace File Live Watch (`workspace-file-watcher.ts`)**: Right-sidebar file panels call `POST /api/projects/:projectId/files/watch` on mount and `DELETE .../files/watch/:watchId` on unmount (closing a tab), so subscriptions track panel lifetime. The daemon keeps a reference-counted registry that watches each parent directory once and shares it across files, broadcasting debounced `workspace_file_updated` WebSocket events with a content revision (or `deleted: true`). The renderer refetches clean tabs and keeps unsaved drafts with a disk-change notice; locally saved revisions are acknowledged so the watcher echo does not reset the editor.
- **External Session Settings**: `PATCH /api/settings/external-sessions?includeSources=false` returns only the saved `settings` for policy-only updates and skips source discovery. The default response and updates to enabled source groups return `settings` and refreshed `sources`.
- **Two-Tier Context Injection (`session-context-loader.ts`)**: Extends `WorkspaceMentionSchema` with `kind: 'session'` (`@[session:<source>:<id>|<title>]`) and persists per-thread whitelists in `thread_referenced_sessions`. Referenced sessions under 4,000 cleaned chars inline directly into the turn prompt; larger sessions inject metadata + recent turns and unlock `cowoo session read` / `cowoo session search` commands, stripping nested `<referenced_session>` blocks to enforce Depth = 1.

- **Task Thread Archive Lifecycle & Read-Only Contract**:
  - **Persistence (Migration v30, `migrate-thread-archive.ts`)**: Adds nullable `threads.archived_at INTEGER`, backfills legacy `status = 'archived'` rows, and creates partial index `idx_threads_project_archived(project_id, archived_at DESC) WHERE archived_at IS NOT NULL`. Canonical archived predicate `isThreadArchived(thread)` (`status === 'archived' || archivedAt != null`) lives in `@cowoo/shared`. Archiving/unarchiving atomically updates `status`, `archived_at`, and `pinned` without modifying `updated_at` or `last_user_message_at`, preserving original active sort order and `@` mention relative timestamps.
  - **Lifecycle Routes & Busy Guard (`thread-lifecycle-guard.ts`, `daemon-thread-lifecycle-routes.ts`)**: `POST /api/threads/:threadId/archive` (returns `{ thread, previousPinned }`) and `POST /api/threads/:threadId/unarchive` (accepts optional `{ restorePinned }`) serialize via `withGitMutation('thread:' + threadId)` + `withTransaction`, reject direct chats (`400`), broadcast `thread_updated` with `THREAD_WITH_ACTIVITY_SQL`, and share the unified busy-state guard (`paused_guard`, pending interactions, active/streaming turns, queued turns, and `queued`/`pending_confirm` handoffs -> `409 Conflict`) with `DELETE /api/threads/:threadId`.
  - **Read-Only Write Protection (`409 Conflict`)**: Archived threads reject all write endpoints before secondary lookups (`POST /messages`, `POST /messages/:id/{retry,fork}`, `POST /queue/:id/steer`, `DELETE /queue/:id`, `POST/DELETE /attachments`, `PATCH /api/threads/:threadId`, `POST/DELETE /worktrees`, `POST /git/{stage,unstage,discard,commit}`, `POST /interactions/:id/respond`, `POST /handoffs/:id/{approve,cancel}`, and `PUT /api/projects/:projectId/files/preview?threadId=...`), defensively guard conversation MCP writes (`send_message`, `create_thread`) and `dispatchPublishedMessages`, while allowing all `GET` routes, `/unarchive`, `DELETE /api/threads/:threadId`, and `POST /api/threads/:threadId/branch`.
  - **Session Mentions (`session-mention-ranker.ts`, `cowoo-internal-session-provider.ts`)**: `SessionSummarySchema` exposes `archived: boolean` and `SessionMentionsResponseSchema` exposes `hiddenArchivedCount`. Empty queries suppress unreferenced archived project threads (keeping already-referenced ones), while keyword queries include archived threads ranked after active matches at equal score (`score DESC, archived ASC, updatedAt DESC`).

### 3.5 Connectors Platform & Feishu Connector

* **Combined forwards**: The provider preference `autoReplyForwardedMessages` defaults to true for missing keys in `connector_providers.settings_json`. Dispatch reads it after buffering, including early drains. When disabled, standalone `merge_forward` batches exit before pause notices, topic creation or interaction handling. A merged follow-up retains its seeds. The first reply creating a project topic can resolve its missing root once. Woo accepts remote quotes and attachments only from the same chat.

* **Pure Node Provider Package (`packages/connector`)**: Defines the provider-agnostic `ConnectorProviderAdapter` interface and ships the Feishu / Lark implementation (`FeishuConnectorProvider`) backed by `@larksuiteoapi/node-sdk` (`^1.77.0`), with zero `electron` imports and zero native C++ addons.
* **Official SDK QR Registration & v6/v7 Verification**: Uses `@larksuiteoapi/node-sdk`'s `registerApp()` OAuth 2.0 Device Flow to create or re-authorize Bots, persist `domain: 'feishu' | 'lark'`, resolve scanner `open_id` to cross-app `union_id` (with automatic in-place upgrade on the first inbound event when `contact:user.base:readonly` is absent), verify scopes via `GET /open-apis/application/v6/scopes`, and enforce long-connection delivery via `PATCH /open-apis/application/v7/applications/:appId/config` (`event.subscription_type = 'websocket'`).
* **SQLite Migration v35 (`migrate-connectors.ts` via `post-core-migrations.ts`)**: Adds six provider-agnostic tables (`connector_providers`, `connector_bots`, `connector_channel_bindings`, `connector_thread_links`, `connector_inbound_dedup`, `connector_outbound_messages`) with partial unique indexes and cascades, plus `messages.origin_json`.
* **Local Secret Encryption (`ConnectorSecretStore`)**: Encrypts Bot App Secrets using `node:crypto` AES-256-GCM (`v1:<base64(iv + authTag + ciphertext)>`) with a single macOS Keychain master key (`Cowoo Connector Master Key`, async `execFile('security', ...)`) and `~/.cowoo/connector.key` (`0o600`) fallback. API DTOs (`ConnectorBotSummary`), WS events (`connector_updated`, `connector_auth_session_updated`, `connector_pairing_updated`), and diagnostics never expose plaintext secrets.
* **Bidirectional Sync (`ConnectorInboundRouter` & `ConnectorOutboundRenderer`)**:
  * **Shared group cards**: A Feishu `share_chat` event or fetched reply parent carries `sharedChatId` separately from the conversation's routing `chatId`. The forward buffer waits up to two seconds for a same-sender follow-up. The receiving bot resolves the group name when permitted, keeping the shared ID in the message and in later quotes even if the lookup fails.
  * **Inbound**: Atomic SQLite dedup (`INSERT OR IGNORE` on `(provider, external_message_id)`), anti-echo filter, 5-minute stale message cutoff, Fail-Closed Owner Allowlist, 6-digit pairing code DM, archived-thread & paused reply-once notices (`/status` remains functional), sequential 1-question-at-a-time `ask_user` prompting with `isSecret: true` capture rejection, 0-token cross-project/archived Bot mention guard, mid-thread context-isolation hint injection, and shared-quota attachment downloads via `saveThreadAttachment`.
  * **Outbound**: Observes daemon `broadcast` events (both streaming turn anchors and `send_message` agent publications), consumes Desktop prompt quotes (`💻 From Desktop: ...`), resolves agent-bot vs. creating-bot fallback speakers (`🤖 @AgentName`), streams 1.5s-throttled `interactive` cards patched in place via `PATCH /open-apis/im/v1/messages/:id`, enforces 26 KB / 13.5-day safety margins (attaching `.md` overflow via `im/v1/files`), and syncs handoffs and approvals (never forwarding `connector_auth`).
* **Connector Security Gates (`daemon-connector-routes.ts`, `connector-mcp-tools.ts`)**:
  * Read-only connector lookup is available via `cowoo connector list` and `cowoo connector guide [provider]`.
  * Mutating connector routes (`auth-sessions`, `pairing`, `projects/:projectId/connect`, `threads/:threadId/connect`, `bindings/:bindingId` PATCH/DELETE) are allowlisted for `agent_turn` with local human-triggered turn and approval requirements. Their CLI commands (`configure-bot`, `pair`, `connect-project`, `connect-thread`, `manage`) delegate `agent_turn` calls to the same gated connector tool path, while `master`/Desktop calls keep the direct route behavior.
  * Bot configuration opens a desktop-local `connector_auth` QR card without accepting plaintext `app_secret`. Remote-origin turns (`messages.origin_json != null`) are blocked from credential, pairing, and disconnect writes.

* **Native Feishu groups (Migration v41)**: Bound channel routing retains provider-level deduplication. Unbound chat routing requires the receiving dedicated bot's explicit mention and uses `connector_native_bot_dedup(provider, bot_id, external_message_id)`. `connector_native_sessions` maps a bot, chat, optional topic, and sender trust tier to a hidden Local-mode thread. Hidden threads have no `direct_agent_id`. Desktop listings, work summaries, session history, and background distillation exclude those threads. The daemon delivers their events to the Connector Manager before filtering Desktop WebSocket delivery.
* **Native access and turn isolation**: `connector_native_access_requests` buffers at most one live request per person and group for 10 minutes. `connector_native_group_grants` holds revocable person and group grants. The turn origin carries the receiving bot and sender trust tier through the queue. Native turns use caller-scoped MCP tokens. Each trust tier resumes from its own hidden thread and standard `thread_agent_sessions` handle. Collaborator turns disable browser MCP, force Ask mode, and skip growth commands. Tool catalog and invocation checks apply the same restrictions. `send_message` uses direct routing inside the current session.
* **Woo direct chat bridge**: Authenticated Woo settings store the selected account in `feishuOwner`. Before listening, starting streams or recovering replies, the daemon associates unscoped legacy QR and pairing records with the current global Feishu app and picks a verified account only when the owner field is absent. Explicit null and removed owners survive restart without switching. QR and pairing can establish a new binding. Settings writes and connector changes share an atomic queue and publish `woo_settings_updated`. Only global bot private messages enter Woo. The connector checks the account against the current verified allowlist and pins it to the Woo Bot and its Feishu app. It submits messages to the Woo main-session service with the Feishu message ID, chat ID, and verified owner in `messages.origin_json`. After a direct turn finishes, the daemon passes the persisted request and reply IDs to the connector for delivery. On startup it retries completed replies that lack an outbound mapping. The connector checks the direct user turn in `woo_turns`, rechecks the owner binding, and retains the outbound ID mapping for as long as the Woo conversation retains the reply.
* **Scoped history**: The Feishu adapter normalizes chat or topic history and maps provider restrictions to structured tool results. History tools derive their bot and chat from the active turn and verify returned message IDs and chat IDs before reading or downloading attachments. Third-party conversation data uses an explicit untrusted wrapper. Group-history readback stays optional and separate from mention-free routing for bound groups.

#### Telegram connector

* The Node daemon uses `TelegramClient` to verify each bot with `getMe`, check webhook status, poll with `getUpdates`, and send text with `sendMessage`. Each bot runs an independent outbound HTTPS poller. `ConnectorSecretStore` encrypts tokens. The daemon retains the existing loopback boundary. The [local REST and WebSocket contract](./TELEGRAM_CONNECTOR_API.md) exposes sanitized state under the master credential.
* Telegram preview databases used versions 66–71. Before running Artifact Studio migration 66, the daemon moves those Telegram records to 67–72 in descending order within one transaction. Each preview then runs its remaining migrations.
* Migration 67 stores bot roles, generations, cursors, inbox receipts, account pairing, group bindings, per-bot membership, topic mappings, access grants, durable requests, and an outbox. The inbox and cursor commit together before the next poll acknowledges the updates. User identity and the addressed bot are checked before claiming a group message key. Private message keys also include the receiving bot. Group bindings use a revision that changes on a project move. Old topic mappings still mark the corresponding threads as externally visible.
* Migration 71 adds exact Telegram positions for a normal chat or a forum topic, including General. Existing group bindings become defaults and retain their IDs, revisions and grants. The paired owner can use `/bind@Bot <Cowoo thread link>` or the Desktop share text to link to an existing task thread. `/bind@Bot project:<name or ID>` records a project and the receiving bot without a thread. The first accepted task commits its thread mapping and request association together. Exact positions are resolved before bot, project, topic and member checks. Each has its own binding ID and grants. Disconnecting an exact position leaves a reservation so the legacy default cannot take it over. Chat membership and migration events invalidate the affected bot routes across the group. Accepted addressed group messages receive a best-effort 🫡 via `setMessageReaction` after the inbox receipt commits.
* Migration 72 saves the Telegram binding prompt's actual message ID with its chat or topic, bot generation, and owner pairing revision. A plain link reply must match that record and its issuing bot. A complete link after a Telegram mention uses the same exact-position binding transaction as `/bind`. Linking a position consumes its prompts. The existing REST and WebSocket overview reports the resulting binding and thread link.
* Telegram thread linking checks `connector_channel_bindings` and `connector_thread_links` for existing mappings to the target thread. The project can use Feishu and Telegram on separate threads. The daemon filters Telegram-bound thread events and Telegram-origin message chains before handing message, handoff, and interaction events to the legacy connector pipeline. Feishu resolves its sync destination from the thread binding, while Telegram resolves replies from the original request.
* Project group and member chats use `ThreadTurnRunner`. Woo private chat uses `WooSessionService`. A durable request owns the user message ID. Project turns commit their reply anchor and request association together. Woo commits the queued turn and submitted Telegram request together. Outbound delivery pins the request's bot, original chat and topic, and local binding revision. It rechecks authorization and records each accepted part. A definitive rate limit defers a send. A lost acknowledgment becomes uncertain, including after restart. Ordinary Desktop events and internal Woo updates do not enter the Telegram outbox.
* Migration 70 preserves existing Telegram delivery and retry state and allows multiple deliveries per request. Each delivery is unique by the published response message ID. A project's discussion pins its originating Telegram request at creation through the same-thread publishing turn chain. Closing the discussion atomically queues its public summary as a candidate. An explicit same-thread reply to the original Telegram user message queues a candidate that becomes eligible as the last public reply of a successful turn. Either candidate uses the existing state machine and the original route and ignores any matching first-reply delivery.
* Confirming a Telegram account authorizes its private chat with the enabled Woo Bot. Ingress matches the Telegram sender and private chat ID to that account. Execution and reply delivery recheck the pairing revision, bot generation, and the original Woo route. The REST and WebSocket overview derives `privateChatEnabled` for Woo from the current pairing and bot availability, using the existing schema and database. Member bots retain their project routing and membership checks.
* Migration 68 adds a one-use engine authorization to each new request verified against the paired Telegram account. At engine start the daemon checks the stored sender ID, pairing revision, bot, route, and original turn anchors. The original group or private turn uses the target engine's highest supported permission mode. Migration 69 records which turns used this grant. Same-thread handoffs inherit it once per handoff through a publication from a granted turn. A newer user message ends inheritance for the previous task. Collaborators, Woo cross-thread dispatches and retries after consuming the grant use Ask. Group REST credentials retain Ask policy enforcement. Direct private REST credentials follow the saved agent policy. Existing pending approvals require a Desktop decision, and the REST and WebSocket overview still reports those records. Revoking the pairing, disabling the relevant bot, or changing the binding invalidates the original authorization for pending execution and delivery.

---

## 4. Workspace Provisioning & Filesystem Layout

### 4.1 Cowoo Data Directory Layout

On a first per-user Windows installation, the installer lets users select a data folder independently of the application folder. It suggests `D:\.cowoo` when D: is a ready fixed drive and otherwise suggests `%LOCALAPPDATA%\.cowoo`. The chosen location ends in a `.cowoo` directory. Upgrades retain the recorded folder or an existing legacy data root. The desktop stores preferences and Electron sessions in the `desktop` subdirectory. The daemon keeps its database, logs, connection file, and managed engines in the `daemon` subdirectory. `COWOO_HOME` can override just the daemon directory. Other builds default to `~/.cowoo` for daemon data.

`workspace-0/` (repository mounts) and `agents/` (agent memories) are separate sibling directories. Windows uses junctions for local repository mounts. Other platforms use directory symlinks. Thread worktrees are normal Git checkouts in the thread workspace.

```text
~/.cowoo/
├── cowoo.db                               # node:sqlite (WAL mode)
├── daemon.json                            # Active daemon host, port, PID, app version, Bearer token (0600)
├── logs/                                 # Current six-hour daemon diagnostics log (0600)
├── agents/                                # Global Agents (e.g. @PR)
│   └── {agent_id}/
│       ├── IDENTITY.md
│       └── memory/                     # Legacy import sources only
│           ├── MEMORY.md                  # Imported as a pinned SQLite record
│           └── {topic}.md                 # Imported as keyed SQLite records
├── projects/
│   └── {project_id}/
│       ├── workspace-0/                   # Project mount root (Local mode & /learn)
│       │   ├── shop-fe -> /path/to/fe     # Directory symlink
│       │   └── shop-be -> /path/to/be     # Directory symlink
│       └── agents/                        # Project Agents (e.g. @FE, @BE, @QA)
│           └── {agent_id}/
│               ├── IDENTITY.md
│               └── memory/                     # Legacy import sources only
│                   ├── MEMORY.md
│                   └── {topic}.md
└── threads/
    └── {thread_id}/
        ├── workspace/                     # Worktree mode only (real git worktrees)
        │   ├── shop-fe/                   # branch: cowoo/{slug}
        │   └── shop-be/                   # branch: cowoo/{slug}
        ├── attachments/                   # Hosted message attachment snapshots (0o600; never in user repos)
        └── notes/                         # Large handoff Markdown artifacts (outside user repos)
```

### 4.1.0 Unified Thread Attachments

Composer drops, pastes, and file-picker selections for images and files upload into `threads/{thread_id}/attachments/{uuid}[.{safeExt}]` via `POST /api/threads/:threadId/attachments`. Local folder attachments never upload bytes or create symlinks inside `attachments/`; they persist as validated zero-copy local path references inside `messages.attachments_json` with bounded shallow `opendir` counting (ignoring `.DS_Store`/`Thumbs.db`/`desktop.ini` and short-circuiting at 1,001 entries). Shared Zod contracts distinguish `kind: 'image' | 'file' | 'folder'` (legacy image rows without `kind` normalize to `image` with no SQLite migration). Quotas live in `@cowoo/shared`: 10 attachments total (shared across images, files, and folders) / 8 images / 8 MiB per image / 20 MiB per file / 50 MiB total upload size (folders are exempt from zero-byte, image-count, and upload-byte quotas). `POST /api/threads/:threadId/messages` asynchronously re-validates folder paths on disk (returning `422` when missing or unreadable).

Daemon classification splits A (PNG/JPEG/WebP/GIF, MIME or magic bytes), B (UTF-8 text), and C (binary / non-UTF-8). `GET .../attachments/:id` always sends `X-Content-Type-Options: nosniff` and a sandbox CSP; non-images also send `Content-Disposition: attachment`. `GET .../meta` returns `{ id, path, size }` for preview and Finder reveal. `DELETE` refuses attachments still referenced by messages or the in-memory queue (`409`).

Cross-engine delivery uses three layers: (1) prompt XML injection for small UTF-8 files (≤32 KiB each, ≤100 KiB total), 4 KiB previews for larger text, path-only references for binaries, and `<attached_folder>` blocks carrying the local path plus a bounded shallow sample (up to 20 top-level entries); (2) scoped read-only Cowoo CLI commands when the thread already has attachments (`cowoo attachment list` includes folders; `cowoo attachment read` and `cowoo attachment search` return structured guidance for folder IDs without exposing raw paths to snapshot readers); (3) Claude `additionalDirectories` includes both the hosted `readonlyAttachmentDir` (with write tools denied) and `attachedFolderPaths` (writable under the active permission mode; native steering rejects turns introducing new folder paths), while Codex never adds `readonlyAttachmentDir` or `attachedFolderPaths` to `writable_roots`, and ACP keeps auto-approval strictly scoped to `readonlyAttachmentDir`. Branching copies safe file snapshots and skips folder entries; orphan cleanup, queue removal, and thread/project deletion never touch user directories referenced by `kind: 'folder'`.

### 4.1.1 Daemon Diagnostics

The daemon records timestamped startup, shutdown, request failure, and turn diagnostics in `logs/daemon-<start-ms>.log` under `COWOO_HOME` or `~/.cowoo`. It appends to the active six-hour file across restarts, opens a new file at expiry, and removes older daemon log files. Privacy & Diagnostics settings can export the current log to a local file selected in the native Save dialog. The export works without a live daemon when the current log is available.

Thread and automation turns log their start, outcome, and elapsed time. Claude SDK, Codex App Server, and ACP add engine launch and protocol stages under the same `turnKey`. Engine failures record the stage, a fixed reason, and process exit or RPC codes when available. Claude and Codex launches also record the source of their profile configuration. These engine events omit prompts, message content, credentials, arguments, raw engine output, and executable, workspace, and profile paths.

Operational entries record handoff status and missing targets, pending and resolved interactions, worktree setup and cleanup, MCP and browser command failures, slow or failed external session scans, and WebSocket errors. Request failure entries use the route template and status code. Desktop lifecycle, updater, browser, and renderer connection diagnostics go to their process consoles. Daemon files and Cowoo console diagnostics use one text line per event in the form `timestamp | scope | event | key=value`. Objects and arrays are encoded as JSON. Pipes and line breaks inside fields are escaped. These logs use operation names, states, timings, identifiers, and recognized error codes.

### 4.2 Edge-Case Mitigations

Local threads revalidate the stored canonical subdirectory before mounting it for turns, file access, or Git discovery. A redirected subdirectory is rejected. Inherited project instructions are read asynchronously with a 16 KiB limit per file and 32 KiB total, including truncation markers.

1. **Symlink Traversal (`rg`/`glob`)**: Every turn selects its cwd from the current mounts. One mount uses the folder or isolated checkout itself. Zero or multiple mounts use the container. For multiple mounts the system context explicitly lists top-level repo subdirectories (e.g., `./shop-fe`, `./shop-be`) so agents search inside target folders even when `rg` skips symlinks at root.
2. **Non-Git Workspace Roots**: Codex app-server accepts the multi-repo container as the thread's `cwd`. The `--skip-git-repo-check` flag belongs to `codex exec`.
3. **Worktree Isolation**: Untouched repositories are never symlinked writable into `threads/{thread_id}/workspace/`. Setup validates all requested repositories before creating checkouts. If Git fails during a batch, Cowoo removes the clean checkouts created by that request in reverse order and reports any rollback failures. Existing worktrees and branch refs are preserved.
4. **Same-Repo Write Serialization**: Concurrent handoffs targeting the same repository within a Thread serialize cleanly; handoffs targeting distinct repositories can execute concurrently.

---

## 5. SQLite Persistence Schema (`node:sqlite`)

Migration 50 adds the partial index `idx_messages_visible_transcript(thread_id, created_at)` for completed user and agent messages with `turn_anchor = 0`. Internal transcript reads iterate only text, sender and timestamps in creation and rowid order. A circular buffer retains the requested page while counting sanitized turns, since empty messages do not consume a turn index.

Uses `DatabaseSync` with `PRAGMA journal_mode = WAL` and `PRAGMA foreign_keys = ON`. The core schema consists of the domain tables plus `project_global_agents` and `schema_migrations`:

```sql
CREATE TABLE projects (
  id                     TEXT PRIMARY KEY,
  name                   TEXT NOT NULL,
  repos_json             TEXT NOT NULL,
  default_workspace_mode TEXT NOT NULL DEFAULT 'local',
  created_at             INTEGER NOT NULL,
  updated_at             INTEGER NOT NULL
);

CREATE TABLE agents (
  id             TEXT PRIMARY KEY,
  scope          TEXT NOT NULL,             -- 'project' | 'global' | 'builtin'
  project_id     TEXT,                      -- NULL for global agents
  name           TEXT NOT NULL,
  scope_summary  TEXT NOT NULL DEFAULT '',
  engine         TEXT NOT NULL,             -- EngineKindSchema ID
  transport      TEXT NOT NULL,             -- 'claude-sdk' | 'codex-app-server' | 'acp' | 'pi-rpc'
  model          TEXT,
  config_json    TEXT NOT NULL DEFAULT '{}',
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL
);

CREATE TABLE project_global_agents (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  agent_id   TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  added_at   INTEGER NOT NULL,
  PRIMARY KEY (project_id, agent_id)
);

CREATE TABLE project_agent_orders (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  agent_id   TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  position   INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, agent_id)
);

CREATE TABLE threads (
  id              TEXT PRIMARY KEY,
  project_id      TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title           TEXT NOT NULL,
  direct_agent_id TEXT REFERENCES agents(id) ON DELETE CASCADE,
  title_source    TEXT NOT NULL DEFAULT 'manual',
  workspace_mode  TEXT NOT NULL DEFAULT 'local',
  worktrees_json  TEXT NOT NULL DEFAULT '[]',
  status          TEXT NOT NULL DEFAULT 'idle',
  archived_at     INTEGER,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);

CREATE TABLE thread_agent_sessions (
  thread_id         TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  agent_id          TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  transport         TEXT NOT NULL,
  engine            TEXT NOT NULL,
  native_session_id TEXT NOT NULL,
  updated_at        INTEGER NOT NULL,
  PRIMARY KEY (thread_id, agent_id)
);

CREATE TABLE messages (
  id               TEXT PRIMARY KEY,
  thread_id        TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  sender_type      TEXT NOT NULL,            -- 'user' | 'agent' | 'system'
  sender_agent_id  TEXT,
  target_agent_id  TEXT,
  recipient_agent_ids_json TEXT NOT NULL DEFAULT '[]',
  content          TEXT NOT NULL DEFAULT '',
  steps_json       TEXT NOT NULL DEFAULT '[]',
  status           TEXT NOT NULL DEFAULT 'done',
  streaming_owner_id TEXT,                  -- Daemon instance UUID while a turn anchor is streaming
  streaming_owner_pid INTEGER,              -- Liveness fallback when the runtime file is replaced
  usage_json       TEXT,
  created_at       INTEGER NOT NULL,
  completed_at     INTEGER
);

CREATE TABLE handoff_events (
  id                 TEXT PRIMARY KEY,
  thread_id          TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  source_message_id  TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  from_agent_id      TEXT NOT NULL,
  to_agent_id        TEXT NOT NULL,
  pair_key           TEXT NOT NULL,          -- unordered key: min(a,b):max(a,b)
  title              TEXT NOT NULL,
  content            TEXT NOT NULL,
  refs_json          TEXT NOT NULL DEFAULT '[]',
  status             TEXT NOT NULL DEFAULT 'queued',
  created_at         INTEGER NOT NULL
);

CREATE INDEX idx_project_agent_orders_project_pos ON project_agent_orders(project_id, position, agent_id);
CREATE INDEX idx_messages_thread_time ON messages(thread_id, created_at);
CREATE INDEX idx_messages_agent_terminal_completion
  ON messages(thread_id, completed_at DESC)
  WHERE sender_type = 'agent' AND status IN ('done', 'error') AND completed_at IS NOT NULL;
CREATE INDEX idx_handoff_guard ON handoff_events(thread_id, pair_key, created_at);
```

Project-scoped agent display order is persisted lazily in `project_agent_orders` via `PUT /api/projects/:projectId/agents/order` (returning normalized `{ agents, agentIds }` and broadcasting `{ kind: 'project_agents_reordered', projectId, agentIds }` over WebSocket). Projects without custom rows preserve the default `builtin -> project -> global`, `name ASC` ordering; newly created or restored agents append to the tail of customized rosters, and archiving removes an agent's rank row while preserving remaining relative order.

### Agent Growth Revisions and Distillation

The daemon stores activity in `agent_growth_events`, before/after snapshots in `agent_asset_revisions`, and automatic trigger state in `thread_distillation_state`. Migration 38 adds `apply_owner_pid` to growth events and optional before/after responsibility summaries to identity revisions. The daemon persists a pending batch before editing Markdown, checks each target against its original proposal snapshot, and publishes the growth event after all writes succeed. A partial failure restores the applied assets. At startup the daemon recovers batches left by exited processes and preserves subsequent edits that differ from the pending writes.

Desktop and Cowoo CLI Domain Map and personal skill mutations share this write path. Undo uses the same recovery mechanism, restoring both `IDENTITY.md` and the agent's responsibility summary when the revision contains both. Retention expires entire revision batches when any member crosses the age or per-agent limit. The event remains visible with expired revision history and its undo action is unavailable.

A distillation snapshots the pending reason counts with the last completed turn included in its input. Completion consumes only the captured counts. Corrections recorded during inference stay pending for the next idle window. Thread archive counts completed turn anchors, including legacy completed replies, while publications remain part of the evidence for their parent turn. The manual API returns a shared `DistillThreadResult` with an outcome for each target agent.

### Woo main session (migrations 60 and 55)

Woo preview databases move the session and work migration markers to 60 and 61 before mainline engine handoffs and Weixin claim 51 and 52. These Woo migrations run before the dependent table renames. Migration 55 renames the seven legacy Chief tables and updates connector ownership metadata. Reserved project, agent and thread IDs remain stable to retain history, references, engine sessions and memory. At startup the daemon moves the legacy settings file and private directory to `woo-settings.json` and `woo/` when the corresponding destination does not exist. Patrols checkpoint at most 120 change sequences per batch, saving the pending range and notification message ID before model execution. A retry reuses the existing message.

Woo derives owner, internal report, patrol, private recipient and project manager roles from the authenticated caller and current records. Discovery and execution share an explicit action allowlist. Only owner requests can change preferences, provision projects or dispatch work. Internal reports and patrols use ask mode, may update follow-ups and can notify the owner. Private recipients can only read permitted sources and reply. Project managers can report from eligible project turns.

Woo uses the same turn-scoped CLI in the shell and through the two-tool MCP bridge. `cowoo woo list --brief` returns available commands and descriptions. `cowoo woo list <domain> <verb>` returns one input schema. Each operation in `WOO_OPERATIONS` binds a CLI command to a dedicated HTTP method, path and capability. The daemon checks the active role during both discovery and execution. POST requests contain JSON arguments directly and return ordinary JSON responses or HTTP errors. The generic action-call endpoint has been removed.

A reserved identity and hidden storage project preserve existing thread, message, and engine session foreign keys. Ordinary project and agent APIs exclude the storage project and Woo identity. The authenticated Owner conversation uses `/api/woo/session`, `/api/woo/messages`, and the Woo attachment and interaction routes. Woo's private workspace has no project repositories mounted. Engine MCP credentials expire with the turn and bind to the caller tuple. Woo tool routing verifies the reserved identity, main session, and active response before dispatch.

`woo_turns` queues Owner messages and correlated reports for one native session. The daemon commits an Owner message and its queued turn together, and gives queued Owner messages priority. Startup resumes queued work and retains interrupted turns for review. If a native handle fails, the daemon discards it and reconstructs bounded context from the same conversation for one retry. Reports require a request, source thread, and recipient grant. The daemon deduplicates by source message and checks the grant again before processing. Internal responses stay out of the timeline and unread counts. During an authorized report turn, `publish_woo_update` can create a desktop-only reply linked to the original request.

### Woo private inquiries (migration 53)

Woo uses private inquiries when a question requires a narrower audience than the original work thread. `woo_private_coordinations` tracks the state of a stable coordination derived from the originating delegation or patrol event. `woo_private_sessions` identifies one hidden thread per coordination, project, and recipient, with a whitelist of project work threads for read-only evidence. `woo_private_exchanges` tracks request and reply message IDs, idempotency, attempts, and delivery. The hidden threads store the original messages.

Exchanges run in order within a recipient session. Confidentiality stops dispatch, retries, source reads, and pending delivery. Cancellation releases native resume handles and preserves the chronological Owner and Woo record. Pending and late replies from ended coordinations are excluded from delivery. Ordinary Cowoo and browser MCP tools are unavailable within private inquiry sessions.

`PrivateInquiryService` runs the recipient turn in the hidden session (permission mode `ask`, every approval auto-denied, no distillation, no connector delivery). The answer reaches Woo through `WooSessionService.enqueuePrivateReply` as an internal `woo_turns` report against the original owner request, never as a user message. Woo tools (`woo_ask_private`, `woo_mark_confidential`, `woo_read_private_record`, `woo_cancel_private`, `woo_retry_private`) require an active Woo turn, and `woo_ask_private` refuses source threads whose audience is local-only so ordinary coordination stays in the original thread. The recipient sees only `reply_to_woo` and `read_source_thread` (whitelisted threads). The owner reads records at `/api/woo/private-inquiries` and in the Woo sidebar; "Reply about this" quotes the original request in the Woo composer. After a restart, in-flight exchanges of active coordinations are re-queued and unsent replies are handed over once.

---

### Thread Artifacts & Artifact Studio

Migration 45 adds thread-scoped baseline fingerprints, artifact records, and coalesced lineage events. Migration 66 (`migrate-artifact-studio.ts`) adds `thread_artifact_revisions` and `messages.artifact_selections_json`, backfills legacy config/null categories into an 8-category taxonomy (`doc`, `web`, `image`, `video`, `chart`, `data`, `code`, `other` with an explicit `isDeliverable` split), and clears sticky `watcher_limit` / `depth_limit` flags. Thread deletion cascades through all artifact and revision tables.

The daemon tracks all non-garbage changed files (code and deliverables) across Git and non-Git workspace roots. On macOS and Windows, non-Git roots use a single native recursive `fs.watch({ recursive: true })` per unique root instead of bounded per-directory watchers. Git roots contribute changed paths from porcelain v2 status, preserving turn-finish settlement, tool-path attribution guards across HEAD changes, and direct-chat isolation. Timeline projection uses latest-owner deduplication with zero empty turns and zero tombstone rows, and `ThreadArtifactsResponse` exposes a canonical deduplicated `artifacts[]` list alongside unified `totalCount`, `deliverableCount`, `codeCount`, `deletedCount`, and active-only `categoryCounts`.

`ThreadArtifactRevisionStore` persists content-addressed SHA-256 revision blobs strictly under `~/.cowoo/threads/{threadId}/artifact-revisions/` (25 MB per-blob cap, 20 revisions FIFO per artifact, 200 MB per-thread distinct blob cap), seeding pre-mutation baselines on human save and Git `HEAD` tracked edits so Before/After diff and non-destructive restore (`rev N+1`) work for both Git and non-Git workspaces. `POST /api/threads/:threadId/artifacts/export-image` validates raw PNG magic bytes, rejects path traversal and symlinks, auto-deduplicates filenames, and immediately records exported video frames or image crops.

Cross-modal studio selections (`ArtifactSelectionRef`: `image-region` with optional `regionIndex`, `video-range` covering `point` / `range` / spatial `region` with `bboxNorm`, `bboxPx`, `frameSize`, and `frameTimeSec`, `table-range`, `text-range`, `html-element`, `file`) persist on user messages (`artifact_selections_json`) and inject safely escaped `<artifact_selections>` context into agent turn prompts (`artifact-selection-prompt.ts`). Batch studio dispatch (`dispatchStudioSelections`) deduplicates identical uploaded `Blob` instances across multi-region refs so composite annotated images upload once. HTML element picking reuses the per-preview `channelToken` over `postMessage` while keeping `sandbox="allow-scripts"` and strict CSP intact.

Video previews request a scoped short-lived media ticket from the daemon. The media endpoint opens the validated regular file for each request and streams byte ranges with loopback CORS `Range` / `Content-Range` headers so browser `<video crossOrigin="anonymous">` Canvas frame and region capture works in Web Mode (`pnpm dev:web`). PDF previews stream directly from authenticated `GET`/`HEAD` HTTP `Range` endpoints (`GET/HEAD /api/projects/:projectId/files/pdf` capped at 50 MB and `GET/HEAD /api/threads/:threadId/attachments/:attachmentId` capped at 20 MB, both using shared `O_NOFOLLOW`/`realpath`/`ino`/`dev` regular-file verification and remaining default-deny for `agent_turn` principals), with CORS configured to allow `HEAD`/`Range` and expose `Accept-Ranges`/`Content-Range`/`Content-Length`. The lazy-loaded `pdfjs-dist` renderer runs its worker inline via Vite `?worker&inline` with scripting/eval disabled and loads offline CJK `cmaps`, `standard_fonts`, and `wasm` assets from `./pdfjs/` in dev/Web Mode or Electron Main's restricted read-only `cowoo-asset://pdfjs/` protocol in packaged `file://` builds. The desktop default-app bridge (`cowoo:open-file-in-default-app`) accepts either workspace/external file requests or `{ threadId, attachmentId }` attachment references, checks main-frame identity, and validates the canonical regular file through the daemon before opening. In development, `pnpm dev:web` serves the renderer on loopback with an isolated daemon. Set `COWOO_HOME` to a dedicated test data directory to retain fixtures between runs.

---

### Thread Discussions

The desktop history endpoint pages up to 100 peer messages by creation time and row ID with a discussion-scoped cursor and a retained row count. Agent tokens cannot access this route. Agent reads remain scoped to the active discussion. Delivery updates reuse the message event with the same ID. Thread and project deletion cascade through the archive. Dispatched rows continue to count toward the sliding window across discussion boundaries.

A single peer quote in `quote_json` carries a snapshot of its topic, endpoints, time and archive status, canonicalized against the current visible task. Whole messages require exact text. Rendered selections are length-bounded user input. Only the new message routes recipients. The prompt includes the explicit snapshot as JSON context. Branches preserve peer IDs and engine handoffs skip public message lookups for those IDs.


Migration 46 (`migrate-thread-discussions.ts`) adds `thread_discussions` (with partial unique index `idx_thread_discussions_single_active` enforcing at most one `open` or `paused_guard` discussion per task thread) and thread-scoped `discussion_messages`; migration 49 adds `guard_approved_at` to track the last human guard approval. Agents keep their shared per-`(thread_id, agent_id)` sessions while coordinating asynchronously via `cowoo discussion send`, bounded by the per-pair sliding-window rate guard (`1m <= 10`, `10m <= 20`, `1h <= 60`) combined with public handoffs since the last human message or guard approval plus a 100-message cap per discussion approval cycle. Approving a paused discussion advances the guard baseline so the next messages do not immediately re-trigger approval. Any participant can run `cowoo discussion close` to atomically commit a single public summary via `insertAgentPublication`, cancel pending deliveries, retain peer history, and broadcast `discussion_closed`. While open, `DiscussionCoordinator` schedules a 20-second debounced stall-recovery heartbeat (up to 5 nudges) to wake the initiator (or most recent active member) when all teammates stop without waiting for human input or pending interactions. If a discussion-woken turn ends without `cowoo discussion send`, `send_message`, or `cowoo discussion close`, the coordinator also triggers one non-recursive completion-check turn for that same agent so forgotten plain-text replies can be published through the appropriate command.

### Woo Work Changes (migration 61)

`woo_work_changes` assigns ascending SQLite sequences when a task message becomes visible or a relay changes status. The journal starts recording at installation and contains references, with evidence fetched from the surviving source rows. Direct chats contribute only activity metadata to the feed. Hidden sessions and Woo-originated coordination are excluded. A caller holds a fixed `through` from `getWooWorkUpperBound` while advancing the exclusive `after` cursor with `nextAfter`. SQLite assigns later sequences to commits made while paging, including records with older timestamps. Daemon patrols consume the same range API without opening a model session.

## 6. Async Relay Queue & Sliding-Window Guard Algorithm

### 6.1 Async Relay Lifecycle

1. Agent A calls `send_message` with Markdown containing a structured mention for B.
2. Daemon commits the public message and the associated relay row before returning acknowledgment.
3. Idle recipients may start while the sender is active. Busy recipients wait in the durable relay queue. The sliding-window guard pauses a delivery for inline confirmation when necessary.
4. The agent receives the original publication and can read the public transcript for more context. Turn anchors retain summary metadata and resume state. Detailed engine events are cached only during the turn.

### 6.2 Sliding-Window Consecutive Guard

For any unordered pair `pair_key = min(A, B) + ':' + max(A, B)` within a Thread:

1. Query `baselineMs = MAX(created_at)` of `messages` where `sender_type = 'user'` (or `0` if none).
2. For each window rule in `[(1m, 4), (10m, 8), (1h, 16)]`:
   - Compute `windowFloorMs = Math.max(baselineMs, nowMs - rule.windowMs)`.
   - Count `dispatched` handoffs for `(thread_id, pair_key)` with `created_at > windowFloorMs && created_at <= nowMs`.
   - If `count >= rule.maxConsecutive`, block automatic dispatch and require human confirmation.
3. Approving a paused relay records confirmation on the delivery and resumes dispatch.

---

### Usage statistics

Builds with a configured key enable usage statistics when the preference file is absent. An explicit opt-out persists across launches. An unreadable or malformed preference, or failure to persist a new installation ID, keeps reporting disabled. Users can turn reporting off during onboarding or in Privacy & Diagnostics. Production builds get the Aptabase App Key from the `COWOO_APTABASE_APP_KEY` GitHub Actions variable. Local desktop builds read the same variable from the repository root `.env`. Builds without a configured US or EU App Key leave the switch disabled.

The Electron main process validates typed events and sends the startup, project creation, agent turn, worktree setup, file preview, and external session events directly to Aptabase. Only the main process has access to the locally persisted random installation ID. When enabled, `app_started` carries `anonymous_user_id` and a startup time range on normal launches. A mid-session opt-in records the active installation without a startup duration. To calculate unique active installations over a period, export the startup events and count distinct values of this custom property. Aptabase's built-in user metric uses its own counting method.

The other events carry allowlisted categories and timing ranges. Disabling the switch deletes the local installation ID and cancels pending requests. There is no offline telemetry queue. Events already received by Aptabase follow the service's retention settings.

## 7. Internationalization (i18n) Architecture

Cowoo uses a dual-process `i18next` pattern so both Electron Main (native app menus and dialogs) and Renderer (React UI) stay synchronized without slowing startup:

- **Shared Core (`packages/shared/src/i18n/`)**: Defines `SUPPORTED_UI_LOCALES` (`en`, `zh-CN`, `zh-TW`, `ja`, `ko`, `ru`, `es`, `id`, `th`), `UiLanguage` (`'system' | SupportedUiLocale`), `resolveUiLocale()`, and the `createCowooI18n()` factory built on `i18next`.
- **Canonical English Catalog (`en.json`)**: English is bundled synchronously as the default fallback catalog. Every UI string uses `t('section.key', 'English default')`.
- **Lazy Locale Loading**: Non-English locale catalogs (e.g., `zh-CN.json`, `ja.json`) are registered as lazy loaders and fetched only when selected in Settings or matched via `'system'` OS locale detection.
- **Main <-> Renderer Sync**: Changing the UI language in Settings updates Renderer immediately and notifies Electron Main via IPC (`cowoo:set-language`) to rebuild the native application menu in the active locale.

---

Migration 42 adds optional `messages.reply_to_message_id`. An agent publication defaults to its original group trigger. The `send_message` tool accepts `reply_to` for a public message in the destination thread. Direct and cross-thread posts have no implicit target. Transcript reads expose the link and branching remaps it. Only the new body can trigger a relay. Within the publication transaction, a consecutive identical current-thread send with the same agent, turn and reply target returns the existing message and deliveries without another broadcast or relay.

Conversation migration 27 ensures `messages.thread_origin_json` and the `agent_thread_creations` ledger exist, including on databases that already recorded version 27. The ledger makes thread creation idempotent across retries. Migration 29 adds `turn_anchor`, `turn_id`, `activity_json`, `publication_call_id` and `relay_id` to `messages`. It adds `confirmed_at` to `handoff_events`. A publication and its queued deliveries are committed together. A relay-linked turn anchor records that dispatch began. Startup requeues a dispatched publication when its relay anchor was never inserted. The detailed lifecycle is in [Thread Conversation Design](THREAD_CONVERSATION_DESIGN.md).

## 8. Security & Daemon Lifecycle

1. **Loopback Auth**: `cowoo-daemon` binds strictly to `127.0.0.1` on an ephemeral port by default and publishes its 256-bit random Bearer token through an atomic connection-file replacement. The connection file uses mode `0600` on POSIX. Windows startup creates missing data directories with a private ACL for the current user, SYSTEM, and Administrators, and verifies existing data directories and the connection file before opening them. Every HTTP, WebSocket, and MCP call is validated with constant-time token comparison.
   The event-only WebSocket limits inbound messages to 64 KiB. The daemon disconnects slow WebSocket clients when queued sends would exceed 8 MiB. A single large event can be sent on an empty queue. The desktop reconnects and reloads the active history and thread status.

2. **Process Supervision**: Electron Main checks `daemon.json` in the daemon data root for a healthy running daemon before spawning one via `ELECTRON_RUN_AS_NODE=1` using Electron's embedded Node 24+ runtime. Cowoo Dev uses `daemon-dev.json` for the same discovery and startup flow. If an override points to a shared, redirected, or unwritable Windows location, startup stops and asks the user to choose a private data folder.

   The connection file records the daemon's app version (`COWOO_DAEMON_APP_VERSION`, taken from the desktop version). A discovered daemon is reused only when its `health` check passes and its version matches the running desktop; otherwise the desktop terminates it with `SIGTERM` and spawns its own. This keeps a daemon left behind by a crashed, force-quit, or auto-updated desktop from serving routes the current renderer no longer matches. Older connection files without a version parse as `unknown` and are replaced the same way.

   Every spawned daemon shares an IPC channel with the desktop, so its `disconnect` handler shuts it down when the desktop process dies. On Windows, the desktop also closes that channel to request shutdown from its own daemon. The daemon stops its services, closes SQLite and the log, and exits. Normal quit waits for a confirmed exit and can fall back to termination after a bounded wait. The Windows updater requires a clean exit before invoking the installer. A connected daemon owned by another process is left alone instead of being stopped by a quit.
3. **Transparent Permission Flow**: Destructive tool operations surface via `permission_request` events in the UI and await explicit user approval before resuming.
4. **Zero Credential Custody**: Cowoo never stores or proxies third-party model API keys or OAuth tokens, relying solely on each installed CLI's native authentication state.

## 9. macOS Distribution

Cloudflare Pages serves the website. Public downloads use the `cowoo-downloads` R2 bucket at `download.cowoo.dev`. At build time the website reads `mac/latest-macOS.yml` and `windows/latest-Windows.yml` to show the current version and download artifacts, falling back to legacy aliases when older R2 state lacks the new feeds. The website workflow checks the public feeds and download aliases before deploying, and also redeploys when either release workflow completes.

Release artifacts use the shared name `Cowoo-{version}-{platform}-{arch}.{suffix}` (for example `Cowoo-0.16.4-macOS-arm64.dmg` and `Cowoo-0.16.4-Windows-x64.exe`). Tagged builds package arm64 and x64 DMGs, updater ZIPs, and their blockmaps. Electron Builder writes `dist/latest-mac.yml` and `dist/latest.yml` for the generic R2 providers; the packaging scripts rename them to `latest-macOS.yml` and `latest-Windows.yml`. Newly packaged apps use a custom Electron updater provider that checks `https://download.cowoo.dev/mac/latest-macOS.yml` or `https://download.cowoo.dev/windows/latest-Windows.yml`. GitHub Releases publish installer assets only (DMGs and the Windows installer); update manifests and blockmaps stay on R2. While the GitHub repository is private, users without GitHub access can install a build from `https://cowoo.dev/#download`. Subsequent updates and the app's manual download link use public Cloudflare endpoints without GitHub credentials.

The local and CI packaging paths extract the matching version's section from `CHANGELOG.md` and include it as `releaseNotes` in the update manifests. Cowoo checks for updates periodically. By default it downloads updates in the background and installs them on quit. The workspace sidebar offers a restart button once the download is ready. With automatic updates off, a manual check displays the available version and its release notes before downloading. The user can restart to install once the download is ready.

The release workflow publishes GitHub installer assets first, then runs `bash scripts/publish-mac-r2.sh "$TAG_NAME"`. R2 keeps immutable assets under `releases/<tag>/` and copies them under `mac/` for update and differential downloads. It refreshes the website aliases, then writes `mac/latest-macOS.yml` last. The legacy `mac/latest-mac.yml` feed and old aliases remain updated so existing installations can still find updates. Repeating a tag accepts identical archived assets, and publishing an older tag leaves the current aliases and feed in place. Versioned objects have a one-year cache header. The aliases and update feed have a five-minute cache header. Configure the [R2 custom domain](https://developers.cloudflare.com/r2/buckets/public-buckets/#custom-domains) to make these paths cache-eligible and respect the origin cache headers.

After a successful publication, both release workflows run `node scripts/prune-r2-releases.mjs`, which deletes the versioned macOS and Windows objects of every version older than the newest three. Retention counts published versions rather than arithmetic predecessors, so a skipped version shortens the history instead of the window. The script never deletes the `latest/` aliases, the update feeds, preview builds, or the version currently being published. Set `R2_KEEP_VERSIONS` to change the window and pass `--dry-run` to preview a prune locally.

### 9.1 R2 Setup

1. Create the R2 bucket and bind `download.cowoo.dev` as its custom domain. Keep the bucket dedicated to public release artifacts.
2. Create a bucket-scoped R2 object read/write token. Set `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` as GitHub Actions secrets. The workflow reuses the existing `CLOUDFLARE_ACCOUNT_ID` secret. Set the optional `R2_BUCKET` variable if the bucket name differs from `cowoo-downloads`.
3. Seed R2 with the latest signed release artifacts (installer, updater ZIP, blockmaps, and `latest-macOS.yml`). Install AWS CLI v2, copy `.env.example` to `.env` in the repository root, and fill in `CLOUDFLARE_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, and `R2_SECRET_ACCESS_KEY`. Set `R2_BUCKET` if it differs from `cowoo-downloads`. Git ignores `.env` and the local publishing command loads it automatically. The CI script also accepts credentials through `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`. Run `pnpm dist:mac` and publish its output, or download the Release macOS workflow artifact archive and invoke the script with that directory:

   ```bash
   pnpm dist:mac
   pnpm publish:r2 vX.Y.Z apps/desktop/dist
   ```

4. Verify that the public manifest returns the seeded version and that both architecture aliases respond successfully. Deploy the website after the seed succeeds. The tagged release workflow checks the public legacy feed before publishing a new GitHub release.

For a local release, configure macOS signing and notarization in the repository root `.env`. `CSC_NAME` selects an existing Developer ID identity in Keychain. `CSC_LINK` and `CSC_KEY_PASSWORD` import a `.p12` certificate when needed. `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, and `APPLE_TEAM_ID` configure Apple notarization. You can also store notarization credentials using `xcrun notarytool store-credentials` and set `APPLE_KEYCHAIN_PROFILE` while leaving `APPLE_ID` and `APPLE_APP_SPECIFIC_PASSWORD` empty. Run `pnpm dist:mac`, upload the DMGs to the matching GitHub release, then run `pnpm publish:r2 vX.Y.Z` using the same build output. Keep one publishing run active at a time across CI and local execution. Retry a partially uploaded release with the original artifacts.

## Screen Snap & Ask

The macOS welcome flow and the one-time introduction share
`ScreenSnapGuideScene`. A ResizeObserver aligns the simulated selection to
the rendered toolbar and card. The 7.8-second loop pauses in hidden windows
and uses a still frame for reduced motion. The renderer identifies the Web
Mode shim by `getDaemonWebSocketUrl`, even on a Mac. Only development builds
allow the explicit `?screenSnapGuide` preview in Web Mode.

Settings lists Screen Snap & Ask under Integrations only when the native
macOS bridge reports `platformSupported`, even if capture permissions are off.
The introduction and shortcut conflict notification target the `screenSnap`
section. Preload buffers navigation until React subscribes. A pending capability
check preserves the shortcut highlight request, while an unsupported platform
falls back to Appearance and clears it. Only the active settings page polls
for permission changes. Main registers the shortcut at startup and waits for
the main renderer to apply its UI language before notifying about conflicts.

Main persists `introSeen` and `everUsed` in `userData/screen-snap-settings.json`.
A saved target or dismissed accessibility banner implies prior use in legacy
files without either flag. The renderer mirrors positive flags in local storage.
The first non-idle transition records both flags independently of the renderer.
The workspace must remain ready, idle and free of competing dialogs for 800 ms.
The gate checks native TCC visibility before and after this interval and ignores
its own browser occlusion lock after opening. Permission rows refresh on focus
and every 750 ms. A mounted dialog host waits 180 ms after dismissal before
invoking the picker. Main accepts this request only from its trusted main
frame while idle. The panel retains its existing repick behavior.

Electron Main owns the global shortcut, macOS permission checks, and the transparent
selection overlay, floating conversation, and TCC guide windows. A Swift helper
communicates over NDJSON. It finds the frontmost third-party window before
querying its Accessibility hierarchy. The window scan ignores the transparent
selection surfaces by window ID. A frontmost Cowoo window blocks snapping, and
the nonfocusable overlay consumes the gesture. Display-sized Dock surfaces are skipped
so they do not mask the app underneath. The overlay uses the returned candidate
chain for depth changes. The native overlay frame supplies the origin for input
and drawing. Capture still uses the display bounds for clipping and scaling.
On every presentation the panel and overlay rejoin all Spaces, including
third-party fullscreen Spaces, without changing the app's activation policy.
They are ordered without activation. The Swift helper checks the process and
window IDs against WindowServer's on-screen list before the panel takes focus
or the overlay intercepts input. A verified absence triggers one bounded
rejoin attempt. If a cached panel is still absent, the same invocation creates
a fresh one. When the helper is unavailable, Electron visibility remains the
fallback. Dismissal invalidates pending checks.

Electron Main subscribes to `NSWorkspaceActiveSpaceDidChangeNotification`
through `systemPreferences`. It closes an initial picker or locked selection
on a Space change, cancelling pending captures, scrolling and the input tap.
Repicking returns to the existing chat without requesting focus. An ordinary
app switch does not trigger this listener. Both windows stay below
the system menu bar. The overlay is clamped to the display work area. The
shortcut toggles between an idle desktop and a new picker. Closing any open
state releases the overlay and cancels active capture without interrupting
daemon turns. The panel must be visible and a global Escape shortcut registered
before the overlay can take input.

The native event tap excludes the full panel frame, including transparent
margins, using global screen coordinates. Moving or resizing the panel refreshes
the exclusion. Entering it clears queued previews and invalidates in-flight
hit tests. Main rechecks the live frame before forwarding input and after
asynchronous sampling, including when the native tap is unavailable.

The locked overlay stays interactive beneath the panel. It tracks hover and
display changes independently of the staged attachment. Only a new successful
capture replaces that attachment. Main tracks whether the composer has text.
The overlay is destroyed in chat. A passive AppKit left-click monitor checks
the work area and frontmost window and reports only desktop clicks. The helper
reads requests off the AppKit thread and serializes notifications and replies
on one output stream. Watch IDs discard late events. If monitoring fails,
a debounced panel blur probes the window under the pointer. Missing helper
responses never count as wallpaper.

ScreenSnapMainLink lowers only a focused, visible, non-minimized, windowed
macOS main window on the picker display. It tries a wallpaper anchor, checks
the resulting window order, and falls back to activating the app behind it.
A 350 ms guard suppresses transient activation. A fullscreen text send checks
the originating display and active Space again before handing off. Explicit
handoff closes the panel before restoring and focusing the main window. Silent
sync sends only an IPC event to an existing main window. Both navigation paths
request the latest timeline position and leave read tracking gated by focus.
The main window must have focus on the same display to dismiss a chatting panel.
Returning to a Space can emit `show` while another app still has focus.

The native helper starts with a direct AX hit and builds a per-window spatial
index in the background. It batches geometry and role reads, queries visible
children first, and samples the viewport and tail of long lists. The index
holds up to three windows and 600 nodes per window. A geometry spot check
invalidates a shifted index, and leaving selection clears the cache. The helper
ranks readable semantic blocks and returns the recommended depth alongside the
inner-to-outer candidate chain. The overlay holds its current block across
minor pointer movement and changes depth locally. A smart picker samples the
pointer at the actual overlay origin as soon as its bounds are available.
A concurrent live AX query with a 25 ms budget finds newly revealed controls.
Buttons, links, fields and independent images take priority over rows.
Ordinary groups stay in the security ancestry. Only windows and real viewports
clip nested geometry. Locking verifies live bounds before text extraction.

With Screen Recording permission on macOS 14 or later, a 90 ms dwell over
a coarse AX leaf of at least 120 by 80 points can trigger a pane capture.
The helper scales its long edge to at most 1280 pixels, splits columns,
combines Vision line geometry with color components and groups items into
rows. It keeps geometry and fingerprints for at most four panes per window
for 2.5 seconds. On lock it rechecks AX, geometry and pixels and crops from
that same fresh frame. Secure Event Input stops indexing and protected nodes
are excluded. Hover reads short AX summaries and locking reads up to 4 KiB
of visible text. Vision returns geometry only.

An isolated Swift helper installs a mouse event tap while the overlay and
Escape shortcut are ready. It lets the underlying app track pointer movement,
excludes the panel and system areas, and forwards selection gestures to the
overlay. A drag beyond eight points hands control to the overlay with a
passive monitor for the remaining gesture. A missed heartbeat releases the
tap. Failure to arm or a disabled tap restores the regular overlay.

Main owns one configurable global toggle. It suspends registration during
recording and restores it on cancellation, blur or renderer loss. It reserves
a replacement before releasing the previous shortcut and persists the
preference atomically. Conflicts and write failures preserve the old binding.

ScreenCaptureKit crops the selection on macOS 14 and later, with an Electron
desktop capture fallback. Cropped images are capped at a 2048-pixel long edge
and under 4 MiB, and remain in Main memory until the renderer sends the message
through the existing attachment endpoint.

Manual selection uses drawing, adjusting, and scrolling phases. From an open
conversation, a confirmed capture attaches to the current composer and the
overlay is destroyed. During scrolling the overlay forwards mouse events to
the underlying app. It takes input only over the floating capture toolbar.

Main samples through one native request at a time on a 220 ms timer. On macOS 14
or later, the Swift helper keeps the frames in memory, verifies that the
external target window stays visible and in place, and captures without Cowoo
windows. The stitcher compares grayscale fingerprints across textured rows in
the overlap, excluding scrollbar and stable header or footer pixels. It appends
new pixels only when the overlap has a clear match. If a capture moves past the
last aligned frame, the toolbar asks the user to scroll back and allows an
explicit export of the captured portion. It stops at 30 accepted
frames, 12,000 vertical pixels, or the raw buffer limit.

The first sample and each successful append include an in-memory JPEG thumbnail
of the stitched image, capped at 448 × 1280 pixels and 96 KiB. Main validates
the thumbnail and forwards it only to the overlay on a separate event. The
shared session state carries progress without image data. The overlay places
the preview clear of the toolbar and conversation panel and forwards pointer
events through it. Cancelling or finishing removes the preview. Full frames
stay in Swift until the final PNG or JPEG export below 7.5 MiB.
Screen count and accepted frame count use
the existing structured message context. Closing or cancelling releases the
helper session and restores native mouse input.

The reusable TCC guide resolves the executable's real app bundle
in Main, starts the native drag from its trusted frame, and checks authorization
without prompting.

The selection overlay stays within the display work area beneath the native
menu bar. Both auxiliary windows join fullscreen spaces without transforming the
application activation policy. The main process makes the overlay click-through
until the panel and overlay renderers signal readiness and a global Escape
shortcut is available. Hiding or losing the panel releases the overlay and
unregisters Escape. Capture and submit deadlines prevent stalled work from
leaving the picker busy. A submit ID prevents a late response from changing a
new picker after the user closes the original window.

SQLite migration v48 adds `messages.screen_context_json`. Existing message and
WebSocket contracts carry optional structured screen context. The turn queue
and resume retry retain it. The agent prompt receives an XML-escaped
`<screen_context>` block and a default question for a capture-only message.


### Woo follow-up patrol (`packages/daemon/src/woo/follow-ups/`)

Open items live in SQLite. `follow-up-state.json` in `<root>/woo/` stores only checkpoints and dedupe keys (written atomically, mode 0600).

- **Schedule.** `FollowUpService` runs one catch-up check at daemon start, then arms a timer for the earliest of: the daily slot from `dailyReviewTime` (local time), the next scheduled check, a failure retry, or waiting lead reports. A coarse heartbeat detects sleep, so any number of missed slots merge into one run. Editing settings, a scheduled item or a report recomputes the wake time.
- **Range.** A check freezes `getWooWorkUpperBound()` as `through` and reads `(checkedThrough, through]` through `readWooWorkChanges`. A retry reuses the frozen range, and `checkedThrough` moves only after the run finishes. The first check looks back at most 1,000 change records. Wall-clock time is used for scheduling only.
- **No-op runs.** With no new changes, due items or reports, the check records `skipped_no_work` without opening a model turn.
- **Turn.** The patrol turn goes through `WooSessionService.runInternal`. It is an internal Woo turn with no origin, no stored user message and no `woo_turns` row, and it is refused while the Owner's conversation is queued or running. Success requires the turn's final message status to be `done`; `turnFinished` resolves the wait. Anything else counts as a failure with backoff of 5 minutes doubling to 1 hour. The patrol may review linked items and publish private updates but cannot dispatch work.
- **Idempotence.** Due follow-up checks are keyed by item ID, revision and wake time. The scheduler applies reply deadlines before limiting each batch to 100 items. A reply deadline suppresses further reminders until it passes. Actions claim a key before they take effect, so retries do not resend them.
- **Follow-ups.** Owner turns manage individual items. Internal reports can record progress only for linked requests and sources. Patrols can create silent observations and ask a fixed private question once a day per due owner item, limited to its assigned local teammate and task. Completion requires new evidence from the assigned agent.
- **Lead reports.** `report_to_woo` is offered only to the current project's manager in an active turn. The link must name a visible task thread of that project. Reports are deduplicated by content hash, limited to 10 open per project, and cause at most one run every 10 minutes. Reports cannot trigger handoffs.
- **Status.** `GET /api/woo/patrol` returns the last success, checked range, last run with its actions, failure and next wake.

### Woo preferences and memory (`packages/daemon/src/woo/`)

- For `cowoo memory learn` in Woo, omitted `messageIds` refer only to the authenticated running owner turn's request. Explicit evidence is validated independently and never falls back to the current request.
- Migration 54 creates the singleton SQLite row in `woo_preferences`. On startup the daemon imports legacy `USER.md`, its fallback and draft, and the learning ledger once. Original files remain available for rollback.
- Authenticated `GET/PUT /api/woo/preferences` reads and updates the private owner profile with revision checks. The local account name is only an editable suggestion before the first save. Each owner turn for Woo receives the current preferences and the distilled USER Profile as private reference data. Local project agents and Leads receive a separate projection of selected work settings (including preferred name, never the introduction) and explicitly shared lines within 400 and 800 estimated tokens respectively. External turns and private inquiries receive none. The projected text is fingerprinted for session invalidation without granting source access.
- After import the SQLite owner profile and memory store are authoritative. Legacy profile files and the learning ledger have no live write path. Only `/api/woo/files/identity` remains in the Woo file editor.
- Sharing requires desktop approval for a specific memory revision and project or global audience. Editing invalidates grants. A global grant still permits access when a narrower grant is revoked.

### Private About me letter

The master-only GET route at `/api/owner/profile/letter?locale=...` starts a background render on demand. The isolated review model receives the UI locale, tone, filtered profile lines and confirmed global habits. It returns a single opening. A stable quarter of snapshot hashes permit a grounded personal aside. Without evidence the client displays a localized greeting and skips generation. It never receives raw thread bodies, recent titles, the structured name or the free-form introduction through this route. Three recent local tasks from the last fourteen days are selected separately. Hidden, archived, direct and connector conversations are excluded. Generated prose stays out of durable memory and agent prompts. The daemon coalesces reads, caches the current rendering in memory for up to a day, cancels obsolete work and falls back to localized text while unavailable. A sixty-second deadline and backoff bound failed attempts.

Owner-only POST `/api/owner/profile/feedback` validates a short correction against the displayed revision, stores a pinned private preference and requests an immediate distillation. The existing confirmation route also schedules a fresh profile. The owner visibility operation accepts `dismiss` only for pending habits. It deletes current evidence without a permanent suppression marker.

### User Profile distillation (migrations 63–65)

Migration 65 adds local evidence references in `profile_observations` and owner decisions in `profile_choices`. An observation contains a controlled habit, a message reference and digest, the reporting agent and evidence time. No message body is copied. Profile items carry server-computed provenance, confidence, visibility and evidence time. Legacy items default to Woo only with unknown confidence. The model cannot set sharing policy.

Local agents can submit a controlled habit through `cowoo memory observe-user --stdin` (POST `/api/memories/observe-user`). The shared operation registry supplies CLI discovery and the agent policy. Only a local human turn may report its immediately preceding owner request. The daemon checks supported English and Chinese phrases, excludes verified plain and structured recipient names from matching and deduplication, and retains a digest of the original request to detect edits. The response never reveals prior reports or owner decisions.

Woo evaluates the latest 512 eligible reports within 90 days, rejecting changed evidence. Repeated text or a repeated thread counts once. The first independent request retains project attribution within the evidence window. Visibility updates require both the profile revision and a matching sharingVersion digest to reject stale changes from another window. Three independent threads are required for automatic use. With a single project the habit stays there. Across projects the default audience is the team, except for blocker reporting which targets Leads. Conflicts and weak evidence remain suggestions. Owner choices override inference. Only controlled global summaries enter the next profile model call as separate context. The role projections are computed directly and do not require additional model calls.

Migration 63 adds the singleton `user_profile` row. Its Markdown, manifest, revision, content hash, input hash, source epoch, timestamps, debounce/force state and last error live in SQLite. The table never has more than `id=1`. Migration 64 adds `user_profile_revisions`, which stores the latest 30 saved snapshots with reason (`preferences`, `reconciled`, `distilled`) and backfills the current profile on upgrade. USER Profile is a materialized derived cache of `memories` and structured `WooPreferences`, not a new source of truth. It is never read back as distillation input.

- **Inputs and batching.** Distillation reads only user-owned `owner_id='local'`, general (`project_id IS NULL`), active, unexpired private memories. Candidate, archived, forgotten, expired and project-scoped memories, agent memories and shared grants are excluded. Existing credential, unsafe, sensitive and temporary filters apply, along with the inferred-preference freshness rule. Structured `WooPreferences` are rendered deterministically as the basic section and are never rewritten by the model. Input is partitioned into bounded batches of up to 120 entries and 12,000 characters with pinned and recent records first.
- **Model output and map-reduce.** An isolated review turn with no chat session, tools, file access, actions or messages uses the configured Woo model. Profile runs use Claude SDK empty tools, Pi no-tools mode, OpenCode deny-all permissions or ephemeral Codex with environment access, shell, web search and MCP disabled by launch overrides. Unrecognized engines fail closed. Adapter events that request tools are rejected. These settings depend on the installed CLI honoring its controls. Single-batch input produces the final JSON directly. Larger inputs run a map phase per batch and a hierarchical reduce phase that merges partial items while preserving exact source IDs; candidate items are grouped to bounded merge prompts until one final merge fits. The model receives memory IDs as untrusted evidence and returns JSON with sections `identity`, `work_style`, `communication`, `preferences`, `constraints` and `other`. Every item must cite one or more supplied memory IDs. The daemon validates each map and merge response for schema, source membership, duplicate text, content safety and final profile limits, maps citations to source revisions and content hashes, and renders Markdown deterministically. Invalid output or a changed source snapshot is rejected without writing a partial profile.
- **Structured basics.** Saving or undoing `WooPreferences` synchronously re-renders the basic section in the same singleton row, advances the revision and content hash, records a `preferences` snapshot and does not call the model. The owner preference guidance and localized labels remain in owner-only prompts.
- **Scheduling and monitoring.** Normal memory changes refresh `dirty_at` and wait for a four-hour debounce. Startup generation of an initial profile from existing active general memories, manual refresh and destructive source changes bypass debounce. One distillation job runs at a time; startup resumes persisted pending work; failures keep the last valid profile, record a fixed error code and retry with bounded backoff. A five-minute maintenance wake reconciles source expiry without model calls. Candidate confirmation, restore and runtime creation use the normal debounce. The read view exposes `runningSince` and map/reduce progress (`phase`, completed, total) for status monitoring.
- **Profile language.** Raw owner notes retain their source language. Each distillation computes one language hint from eligible private memory prose for all map and merge calls. A strict majority of Chinese, Japanese, Korean or Thai notes supplies a concrete hint. For ambiguous or shared scripts the model infers language from the evidence. The UI locale, settings enums and English prompt scaffolding do not determine profile prose. Identifiers, product names, commands and internal Markdown headings remain unchanged.
- **Synchronous source invalidation.** `MemoryStore` reports committed mutations to the profile service inside the memory transaction. Forget, content correction and archive remove manifest items citing the affected source under the same transaction, re-render Markdown and advance the revision before any model call completes. Then an immediate distillation job rebuilds the remaining profile. Normal create, restore and candidate confirmation mark the profile dirty for the normal debounce. Grant and revoke changes do not alter profile content.
- **Effective reads.** Owner turn assembly filters manifest sources against active general memories and matching content hashes, renders current structured basics, and records each cited `(id, revision)` as a native-session exposure. Removing a source or a profile line advances the profile fingerprint so old sessions invalidate. Only Woo owner turns receive the full profile. Local project turns use the role-specific projection, including eligible work habits. Collaborators, briefings, reports, patrols and private inquiries receive neither view.
- **Owner API and UI.** Master-only `GET /api/owner/profile` returns the effective read-only view with revision, timestamps, pending/running status, running start, map/reduce progress, last error, source summaries and preferences. Master-only `POST /api/owner/profile/refresh` bypasses debounce. Master-only `GET /api/owner/profile/history` lists bounded revision summaries and `GET /api/owner/profile/history/:revision` returns one snapshot for diffing. Privacy forget removes every derived item citing that source across all retained snapshots in the memory transaction. Startup also scrubs prior snapshots. Archive and correction preserve history. `memories_changed` WebSocket events contain no profile content. The Woo memory panel exposes a Profile tab with visibility controls, per-item source titles, progress, a Regenerate action and a history section that diffs any saved revision against the current Markdown. Idempotent regeneration with unchanged output updates metadata without incrementing the revision. Master-only POST `/api/owner/profile/visibility` sets visibility for settings, a verified habit or an exact generated item keyed by its text and source hashes. Sharing grants no source access. Forgetting a habit deletes its evidence links and suppresses automatic reporting. Direct editing and rollback of generated text remain disabled.

The former per-turn working portrait is removed. The profile layer contains the singleton USER Profile Markdown; pinned, task-relevant and shared memory layers continue to use recall selection. Default profile budget is raised to fit the bounded Markdown and structured preference guidance.

### Woo scheduled items (migration 56)

Private reminders, follow-ups and briefing subscriptions share a SQLite lifecycle in `woo_plans`. Each row has a stable ID, revision, occurrence anchor, time zone and optional validated project, task, agent and dispatch links. Creation is idempotent per source request and operation key. Changes and the corresponding `woo_plan_events` entry commit together. Terminal items reject stale writes. `woo_notifications` records delivered occurrences. No legacy follow-up file is imported.

Reminder timers run independently of model availability and daily review. A transaction stores each visible Woo message, delivery receipt and schedule advance. Catch-up coalesces overdue repetitions. Recurrences keep the original local calendar anchor, clamp short months and shift nonexistent DST times forward.

Scheduled briefings use a private internal turn with a bounded snapshot of visible task evidence and no Woo mutation grants. Briefing snapshots apply thread, sender and dispatch reply filters before sampling. Silent or archived subscriptions and reminders stay dormant until eligible again. Subscription edits invalidate pending output. Two retries precede a deterministic fallback. Delivery and calendar advancement share the same transaction as reminders.

The desktop owner reads scheduled items and recent message-card bindings at `GET /api/woo/items`, acknowledges exact notification IDs via `POST /api/woo/items/read` and manages records through `/api/woo/items/<domain>/<verb>`. These routes are unavailable to agent tokens. The WebSocket event `woo_plans_changed` invalidates the owner snapshot without broadcasting private item content. A delivered one-time reminder can be explicitly snoozed from its message. Cancelled items remain terminal.

### Unified memory foundation (migration 57, Woo 07-A)

Migration 57 adds empty tables. Existing Woo preferences, legacy learning data, Agent Markdown and growth revisions remain untouched. The migration requires FTS5 in the daemon's Node SQLite runtime and runs atomically. A failed creation leaves version 57 unapplied. Restore a matched database backup and application build for downgrade. Retained files will not contain future SQLite writes.

- `memories` holds a versioned JSON record per opaque ID. Generated columns support owner/status, project/status, expiry and unique live keys per owner and project. Archived keys remain reserved for restore. A user subject is always `{ownerType:"user",ownerId:"local"}`. An Agent subject carries its actual ID. A null project denotes owner-wide applicability. Project scope never grants access by itself.
- `memory_grants` links a reviewed revision to each audience (the empty target denotes global). Only a trusted desktop writer can apply grants. G supplies approval checks. Any patch, archive or forget clears grants. Readers of another subject receive only ID, revision, form, kind, title, content and expiry with the shared marker.
- `memory_evidence` deduplicates verified message references per record. E and F resolve author, scene, trust and timestamps before calling the store. `memory_tombstones` stores subject-scoped hashes for normalized text, keys and their evidence references with the latest cutoff. Forget and dismiss erase the live payload and evidence. Agent growth history remains B's responsibility.
- `memory_events` holds revision receipts and hashes of actor, operation and request for exact retries. Its sequence is a conservative invalidation epoch. `memory_imports` retains hashed source checkpoints even after forgetting. `memory_fts` indexes active titles and bodies via triggers using stable integer row IDs. Search quotes individual FTS terms and uses literal substring matching for CJK. Visibility, status and expiration constrain results before paging. Page order uses pin, recency and ID. D ranks authorized results for recall.
- A write uses one immediate transaction. The optional synchronous atomic callback participates in the same transaction and is skipped on replay. The optional `memories_changed` event is queued only after commit and contains no item data. Production wiring belongs to the integration step.

#### Interfaces for 07-B and 07-D

Import `MemoryStore` from `packages/daemon/src/memory/memory-store.ts` and `MemoryReader`, `localOwner` and `MemoryError` from the adjacent `memory-reader.ts`. Pass an authenticated server-derived actor. Never deserialize an actor or internal command from the CLI. The shared wire schemas live in `packages/shared/src/domain/memory.ts`.

- B uses `new MemoryStore(db, now?, changed?)`, `imported(subject, importKey)` and `apply({role:'desktop',subject}, operationId, command, {importKey, atomic?})`. Use stable, distinct operation and import keys per source. Skip checkpointed files even if the record has since been forgotten. An import containing credentials or exceeding the body limit must be reported for review without marking the source complete. Scope exact key lookups with `list(editor,{key,projectId})`, using null for unscoped topics. Keep ordinary deletion reversible via archive and restore. Never reuse a forgotten ID.
- D can depend on the read-only `MemoryReaderStore` interface implemented by MemoryStore. Use `get(actor,id)`, `list(actor,query)`, `search(actor,text,options?)`, `epoch()` and `stillVisible(actor,{id,revision})`. Only use active results for prompts. Construct a denied reader for unknown or untrusted audiences. The desktop role is exclusively for management. Recheck the audience, profile revision and each exposure before resume even when epoch is unchanged, because expiry and membership can change independently.

#### Recall and native session isolation (Woo 07-D)

`memory-audience.ts`, `memory-context-builder.ts` and `memory-session-policy.ts` under `packages/daemon/src/memory/` own dynamic recall and session invalidation. `deriveTurnAudience` maps trusted thread, agent, project, origin trust tier and internal task metadata to desktop owner, Woo owner, patrol, briefing, report, private inquiry, project Agent, external collaborator or unknown external. Missing origin trust fails closed; internal tasks never inherit the owner's private profile just because origin is absent.

- Context selection uses the existing reader visibility before ranking by task relevance, project applicability, pins and recency with deterministic ID ties. Default budgets are 6000 profile, 800 pinned, 1200 task-relevant and 800 shared tokens. Entries are bounded, deduplicated and marked as reference data that cannot grant capabilities. Candidates, archived, forgotten, expired and unauthorized records are never injected. Profile changes always inject the current snapshot and supersede earlier snapshots.
- Owner and project Agent turns retain their own applicable private knowledge plus authorized shared projections. External collaborators receive only shared projections, never owner profile, private user memories or Agent private knowledge. Briefing and report turns receive no private profile or memory layers; patrol receives only shared projections. Unknown external trust receives a denied reader.
- Native session state records audience key, memory epoch, profile revision, exposed `(id, revision, project context)` pairs and engine/transport per `(thread, agent, audience)`. Exposures accumulate across resumed turns and inherited fork lineages; lineages exceeding the bounded exposure cap invalidate instead of evicting evidence. Before resume, the policy validates audience membership, DB handle lineage and calls `stillVisible` with each exposure's authenticated project context, so expiry, grant revocation, project archive and membership changes invalidate even when the epoch is unchanged. Invalidation removes the affected native handle, advances a persisted replay floor and rebuilds an authorized context.
- Branch threads copy the source audience's session lineage and replay state through the injected state store; a safe fork reuses the validated checkpoint and inherits its exposures, while an invalidated or unprovable lineage blocks fork and history reconstruction without deleting user messages. Profile fingerprints store only hashes of sensitive structured fields and shared profile lines: ordinary tone edits reuse the session, while clearing `about`/`name` or removing a shared line invalidates resume and replay.
- `ThreadTurnRunnerDeps` accepts optional `memoryReader`, `memorySessionState`, `memoryClock` and `onMemoryRecall` hooks. Without injection, the daemon constructs `MemoryReaderStore` and `FileMemorySessionStateStore`; the file state stores only IDs, revisions, project contexts, audience keys, epochs, hashed profile fingerprints and lifecycle floors under `<root>/memory-session-state.json` mode `0600`. Missing, malformed or unreadable state fails closed without overwriting unrelated tracked sessions, and only legacy handles verified before migration 57 may resume without tracking. Woo owner project contexts are discovered from memories with active project scope or grants rather than the first 100 projects, with project reader searches bounded to avoid repeated base queries. Final production wiring and prompt cutover remain 07-I. Active turns already sending context and provider-side transcript copies outside Cowoo cannot be recalled; a new turn or restarted engine session enforces the new visibility.

Woo injects the persisted USER Profile Markdown as its profile layer on private owner turns instead of building a per-turn working portrait. The profile cites general private memories whose revisions and content hashes are checked again before injection. Cited source memories are tracked as session exposures, so forgetting, correcting, archiving or expiring a source invalidates the profile and any native session that relied on it. Agents can still record explicit project habits in the private `owner-preferences` topic after owner-approved sharing; those project-scoped records remain in normal recall and are not distilled into the global USER Profile. Patrols, reports, briefings and private inquiries receive no profile layer.

#### Initial Woo history review

Migration 58 adds nullable `woo_preferences.is_woo_look_back`. Null means undecided, zero means declined and one means accepted. Migration 59 preserves completed reviews and tracks progress separately in `look_back_state`. Desktop submits the choice to the owner-only `POST /api/woo/look-back` after setup. Skip declines. Previously configured workspaces with no decision opt in on launch. The daemon resumes pending or interrupted work at startup when an engine is configured. About me reads progress via GET on the same path and offers POST to its `/retry` subpath after failure. A two-minute timeout bounds each attempt. Initial review uses the same inference-only engine restrictions as profile distillation and waits for a supported engine. Invalid pattern citations discard that pattern without losing other verified suggestions.

Woo uses its configured model in separate background turns without a chat session or Cowoo tools. The model sees up to 48 active role summaries, 24 authorized shared notes and 48 task titles. It chooses up to six notes and eight threads. The daemon excludes direct, hidden, archived and connector-native threads and checks owner provenance before supplying up to five eligible messages per selected thread. With at least three independent threads the model may propose up to three private preferences. Each requires citations across three threads and owner confirmation. Evidence and the memory epoch are checked again before committing. The `woo_look_back_sources` table retains only shared note IDs and revisions. Owner recall verifies visibility and records exposures.

#### Request examples for C and H

C and H use strict request schemas. After the caller has requested a durable fact:

```json
{"operationId":"turn-7.fact-1","draft":{"title":"Work hours","content":"Starts at ten","kind":"context","form":"fact"},"messageIds":["msg-7"]}
```

A successful receipt and a subsequent project sharing request look like this. The request alone conveys no approval.

```json
{"status":"recorded","id":"memory-1","revision":1}
```

```json
{"operationId":"share-8","id":"memory-1","revision":1,"target":{"audience":"project","projectId":"project-a"}}
```

#### Woo 07-E and 07-G service handoff

These services are staged for route and startup integration. Until cutover the existing profile editor and learning handlers remain live. Use one instance per daemon. Pass trusted actors and response IDs from the authenticated server context only.

- Run `importLegacyMemories(db, store)` from `woo/import-legacy-memories.ts` after the original owner importer, with the old ledger writer and shared-notes injection disabled. Review failures before switching readers. This one-time transaction consumes the old effective notes and ledger into private review candidates, leaves onboarding and inactive drafts alone, preserves deletion hashes and records import checkpoints. It must never run concurrently with the old writer. Keep a pre-cutover backup.
- `WooMemoryLearning(db, store)` in `woo/woo-memory-learning.ts` accepts `learn(responseId, input)` and `correct(responseId, input)` for authenticated owner turns. Check result status before confirming a change. The daemon checks message provenance and literal support. Unrecognized intent needs review. `observe(input)` is for the bounded patrol worker only. It contributes verified evidence to candidates. F owns scene thresholds. `list` and `explain` are owner operations. Bind `decide` and `undo` only to authenticated desktop actions.
- `ProfileCorrections(db, now, changed)` in `woo/profile-corrections.ts` accepts a complete revisioned profile and operation ID via `update(responseId, input)`. Ambiguous changes return pending for an interactive owner edit. Refresh desktop settings on changed. Undo is desktop-only, checks the previous operation and resulting revision and is limited to the latest change per service for five minutes within one daemon lifetime.
- `MemorySharing(db, store)` in `memory/memory-sharing.ts` accepts `propose(actor, input)`. Desktop-only methods are `listPending`, `decide`, `audience`, `revoke` and `revokeAll`. Select the managed subject on the server. Show the exact current revision and target before submitting MemoryApprovalSchema. A proposal carries no body and expires after five minutes or at restart. Do not expose raw grant commands to CLI callers. Only project-local proposals are allowed from Agent turns. Project-scoped knowledge cannot be widened. A global grant still covers projects whose individual grants have been removed.
- Use `MemoryStore.transaction(write => ...)` for multiple related memory changes and synchronous SQLite work. Return synchronously, propagate failures, and use the supplied write function inside that callback. The store emits one invalidation after a successful batch. No new migration is required for these services.

### Candidate learning during patrol

The desktop integration should listen for `memories_changed` and refetch `GET /api/memories/candidates`. See `candidate-observations.test.ts` for fixtures. The daily reviewer reuses the same frozen work-change pages. Only verified, complete first-person owner statements qualify. Normalization preserves negation and conditions. One task thread counts once, while Woo uses one scene per local calendar date. Three independent scenes expose one panel suggestion per fact. Suggestions never activate or share knowledge automatically. The reviewer dismisses up to 50 candidates inactive for 90 days per batch, retaining suppression markers. A separate failed-range cursor retries at most 120 changes per tick without replaying completed notifications. No extra model invocation is scheduled.

The task reviewer and memory reviewer can recover independently. An interrupted retry that coincides with new work must preserve the updated learning cursor. The integration layer can inject CandidateObservations into FollowUpService.

### Scoped memory and profile API

Workspace registration mounts `registerMemoryRoutes`. The shared `MEMORY_OPERATIONS` table supplies input schemas, capability IDs, methods and paths for both REST and CLI. The server derives the subject from authenticated credentials and live turn state. Local human-triggered Agent turns can access their own project knowledge and visible grants. The private Woo owner turn can correct the structured profile with verified intent and request private knowledge changes. Remote, report, patrol, briefing and inquiry turns receive no memory commands. Patrol processes verified observations internally. The previous Woo learned-preference action paths are retired.

The owner can manage user records through `/api/owner/memories` and Agent records through `/api/owner/agents/:agentId/memories`. Both support GET on the base, `proposals` and `:id/audience`, plus POST for `share`, `approve`, `unshare`, `archive` and `restore`. Agent management adds GET `entries/:key` and `export`, POST `import`, `edit` and `forget`. The editor requires expectedRevision, with null for creation. Imports never imply an owner override. Owner undo uses POST `/api/owner/memories/undo` or `/api/owner/profile/undo`. Onboarding keeps the existing Woo preferences endpoint. Turn tokens cannot invoke owner routes. A sharing proposal expires after five minutes and grants no access before approval.

A native turn serializes memory reads with session initialization. Before returning memory text, the daemon adds IDs, revisions and applicable grant contexts to the current turn, persists them for initialized sessions and rechecks authorization. A failed write returns a conflict. Revoking a grant invalidates later resumes even when the engine first saw the memory through a CLI lookup. Woo owner lookup and recall use the same visibility predicate before pagination and ranking.

For the final startup cutover, pass one SQLite-backed AgentMemoryStore and its MemoryStore to both workspace and owner management routes. The interim desktop editor uses SQLite while the older workspace adapter still follows the injected startup store. Run legacy Agent import before enabling the editor in the desktop UI.

### Desktop memory cutover

The daemon prepares the shared SQLite store and imports before exposing workspace routes or starting Woo. Identity remains a Markdown file. Historical Agent index and topic files are import sources only. Legacy owner notes become private suggestions for manual review and never enter the prompt directly. The owner import report exposes rejected sources for repair and retry on startup. The repository and runner share one native session state store. Forgetting a keyed Agent record also scrubs its growth revisions in the same transaction.

Master-only memory lists support private and shared grant filters. The desktop reads the latest unexpired, revision-matched Woo change from GET `/api/owner/memories/receipt`. Undo values stay in process for five minutes. After skipped onboarding, an explicit single-field correction can initialize the profile. Undo restores the unset state and advances the revision, so stale edits still conflict. Ignored and pending requests generate no success receipt. WebSocket invalidation contains no content.

### Woo prompt and conversation boundaries

Turn assembly selects Woo guidance from the same authenticated audience as memory recall. Only owner turns read the editable identity, current preferences and local calendar reference. The command catalog and input schemas remain discoverable through scoped CLI calls. Prompt examples do not grant capabilities.

Patrol, asynchronous reports and scheduled briefings each start with fresh engine context and skip conversation replay. Two batches of the same kind may cover different projects. Patrol and report responses remain internal unless an authorized notification is published. A briefing returns Markdown from its supplied snapshot for daemon delivery. Private verification runs as the recipient and replies through the private channel. Ordinary owner conversations still resume subject to memory visibility checks.

### Lead initiative and owner attention

A local project Lead can report a new material dependency from an active task through the existing scoped `cowoo woo report` operation. Woo checks source eligibility again before review. Duplicate reports stay suppressed for seven days after handling. Reports can trigger a review only when daily review is enabled. The Lead does not wait for a response or start new work on its own.

Unsolicited patrol updates remain visible in the Woo conversation. The daemon marks the `message_updated` event with optional `quiet: true` from 22:00 to 08:00 local time and for an hour after the last audible patrol update in that daemon process. The desktop skips system notifications for these events. Requested reminders, briefings and direct replies are independent.

### Woo initiative and interruption budget

Migration 62 stores one timestamp in `woo_attention`. Private patrol and report updates share the same atomic desktop alert budget across daemon restarts. Quiet mode keeps these messages in chat. Balanced (also the default for older settings) allows one alert per hour and active allows one per half hour. All three respect local quiet hours from 22:00 to 08:00. Explicit reminder and briefing subscriptions are independent. With daily review enabled, active mode also checks the journal watermark after 30 minutes of inactivity between reviews. Empty ranges do not start an engine.

Woo patrol and report turns close a follow-up via `follow-up progress` only with a
`completionMessageId` and a verbatim `completionQuote` from the newest visible
assigned-agent result since creation or edit. A later contradiction blocks the
older result. The model evaluates the agreed conditions in the description.
The daemon verifies provenance and freshness, not the truth of the claim.
Lead reports require a visible active task at both ends. Whitespace-only
changes to facts or impact do not create another report.

Woo ranks explicit owner preferences ahead of learned patterns and shared
observations. Unpinned inferred preferences and constraints leave automatic
owner recall 90 days after the last update. Existing exposed sessions are
rechecked against the same horizon. Source records remain available to review.

Recurring briefings skip empty subsequent occurrences unless delivery is set to
always. The schedule still advances. A project filter applies before the
follow-up limit. Snoozed, silent and archived work is excluded. The private
briefing may suggest a connection between projects only with two cited threads.

Each new patrol batch freezes up to twelve Lead reports. Remaining reports
stay pending for later reviews. For delayed reports, the daemon rechecks the
linked tasks and includes up to two recent messages per distinct visible task
in the private review, independently of the incremental journal checkpoint.
This lookup neither advances the checkpoint nor sends messages to projects.

### Interactive folder resolution

The desktop and Web clients use authenticated UI-only POST routes. `/api/projects/:projectId/local-workspace/resolve` checks directory access and canonical project containment or matches first-level names within six levels (4,000 directories, 1.5 seconds). `/api/projects/resolve-folder-drop` searches project parents, the configured project directory and common development roots (3,000 directories, 1.2 seconds). Exact visible sets outrank subsets. Browser fingerprints are hints and cannot prove the source path. No file contents are uploaded. The agent CLI retains the separate subdirectories GET route.

The Web dev host handles same-origin loopback POST requests at `/__cowoo/pick-folders` with a single active OS picker. Setting `COWOO_WEB_NATIVE_PICKER=0` forces the browser fallback. Electron resolves dropped paths through the preload bridge. Neither native dialogs nor browser attachment permissions are exposed by the daemon.
