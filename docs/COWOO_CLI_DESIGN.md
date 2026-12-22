# Cowoo CLI & Isomorphic First-Class REST Architecture Design

> **Status**: Implemented (Phases 1–3 complete; Desktop UI button for `/api/settings/cli/install` can be wired in a follow-up PR)
> **Target Stage**: Phase 1 — Agent-Turn Token Reduction & First-Class REST Convergence
> **Base Commit**: `main` (`2cd5bbc4`)

---

## 1. Purpose & Executive Summary

### 1.1 Problem Statement

On `main`, Cowoo injects tool schemas and descriptions into every agent turn via the MCP stdio shim (`packages/daemon/src/mcp/cowoo-mcp-stdio-shim.ts`). A single coordinator turn in a task thread already injects **~40–47 MCP tools** across two MCP servers (`cowoo` and `cowoo_browser`):

- `BASE_COWOO_MCP_TOOLS` (14 tools: thread title, identity, memory, domain map, agent skills, thread creation, messaging, current-thread reading)
- `AUTOMATION_MCP_TOOLS` (4 tools)
- `CONNECTOR_MCP_TOOLS` (up to 7 tools)
- `WORKTREE_COWOO_MCP_TOOL` (1 tool) + `DISCUSSION_MCP_TOOLS` (4 tools)
- `SELF_WORK_AWARENESS_MCP_TOOLS` (2 tools) + `COORDINATOR_WORK_AWARENESS_MCP_TOOLS` (2 tools)
- Conditional tools: `SESSION_CONTEXT_COWOO_MCP_TOOLS` (2), `THREAD_ATTACHMENT_MCP_TOOLS` (3), `CREATE_AGENT_COWOO_MCP_TOOL` (1), `NATIVE_GROUP_HISTORY_MCP_TOOLS` (3)
- `cowoo_browser` (`BROWSER_MCP_TOOL_NAMES`, 7 tools)

Every tool definition carries verbose JSON Schemas and prose descriptions (~6,000–12,000+ prompt tokens per turn), and future capabilities (such as Woo Agent workflows) continue expanding this surface linearly. Simultaneously, `cowoo-daemon` maintains two parallel HTTP surfaces—Desktop REST routes (`/api/*`) and turn-scoped MCP RPC routes (`/api/mcp/*`)—which have begun to drift in lock discipline, audit hooks, and payload naming (`camelCase` vs `snake_case`).

### 1.2 Design Goals

1. **O(1) Constant MCP Token Budget Forever**: Shrink the injected MCP surface to **strictly 2 tools** (`send_message` + `cowoo`), costing ~300–400 tokens total regardless of how many capabilities Cowoo adds in the future.
2. **First-Class REST Isomorphism**: Eliminate the parallel `/api/mcp/*` RPC universe by promoting every Agent Action into a first-class Hono REST endpoint on `cowoo-daemon`. Desktop UI, Human Operator CLI, Agent Shell CLI, and the `cowoo` MCP bridge all share one HTTP API surface, unified auth/policy middleware, Zod contracts, domain services, mutation locks, approval flows, and WebSocket `broadcast()` events.
3. **Pure Thin CLI (`@cowoo/cli`)**: Build `packages/cli` as pure Node.js (`>= 24`) with zero SQLite access, zero C++ native addons, and zero duplicated business logic.
4. **Cross-Engine Safety & Sandbox Compatibility**: Work identically across `claude-sdk`, `codex-app-server` (including `workspace-write` and `read-only` OS sandboxes that block loopback `127.0.0.1` inside Bash), `acp`, and `pi-rpc`.

### 1.3 Phase 1 Scope & Non-Goals

- **Phase 1 Focus**: Agent-turn token reduction, unified principal authentication, first-class REST convergence for all agent capabilities, `@cowoo/cli` implementation, and foundational operator commands (`status`, `whoami`, `project`, `thread`).
- **Explicit Non-Goals for Phase 1** (deferred to Phase 3):
  - Full interactive terminal chat TUI or live WebSocket streaming turn watcher (`cowoo thread watch`).
  - Desktop UI settings helper for installing/linking `cowoo` into the user's global shell `PATH`.

---

## 2. System Topology & Isomorphic Request Flow

All four clients—Desktop Renderer, Human Operator Terminal, Agent Shell `cowoo`, and the 2-tool MCP Stdio Shim—converge onto the same `cowoo-daemon` first-class REST API:

```mermaid
flowchart TB
  Desktop["Desktop Renderer\n(Master Token)"] --> DaemonHttp
  OpCli["Human Operator Terminal\n`cowoo ...` (Master Token)"] --> CliCore
  AgentCli["Agent Shell Subprocess\n`cowoo ...` (COWOO_TURN_TOKEN)"] --> CliCore
  McpShim["MCP Stdio Shim\n`send_message` + `cowoo({ args, stdin })`\n(COWOO_TURN_TOKEN)"] -->|send_message| DaemonHttp
  McpShim -->|cowoo tool| CliCore

  CliCore["@cowoo/cli Core Runner\n`runCowooCli(argv, io, transport)`\n(Parse, Zod Validate, --help, Format)"] --> DaemonHttp

  DaemonHttp["cowoo-daemon Hono HTTP Server\n127.0.0.1:&lt;port&gt;"] --> PrincipalMw["Unified Principal & Policy Middleware\n(Master vs Agent-Turn, Caller Derivation,\nHidden Thread, Trust Tier, Approval)"]
  PrincipalMw --> RestRoutes["First-Class REST Routes (/api/*)"]
  RestRoutes --> DomainSvc["Shared Daemon Domain Services\n(withAssetMutation, withGitMutation,\nIdempotency, Approval Registry)"]
  DomainSvc --> Storage["node:sqlite + ~/.cowoo Filesystem + WS Broadcast"]
```

### 2.1 Shared `@cowoo/cli` Core Engine

`packages/cli` exports both:
1. **Executable CLI Entry (`dist/bin.js`)**: Invoked from terminal or agent Bash subshells, reading credentials from environment variables or `~/.cowoo/daemon.json` and writing to `process.stdout` / `process.stderr`.
2. **Embeddable Runner (`runCowooCli(argv, io, transport)`)**: A pure library entrypoint imported directly by `cowoo-mcp-stdio-shim.ts`.

Because the MCP `cowoo` tool executes `runCowooCli` in the stdio shim process (outside Codex's Bash OS sandbox), shell `cowoo ...` and MCP `cowoo({ args })` share **100% identical** command grammar, flag parsing, Zod input validation, REST calls, error mapping, and output formatting.

---

## 3. Unified Authentication, Principal Model & Security Boundaries

### 3.1 Dual-Principal Model (`TurnCredentials`)

Evolve `TurnMcpCredentials` (`packages/daemon/src/mcp/turn-mcp-credentials.ts`) into `TurnCredentials` (`packages/daemon/src/auth/turn-credentials.ts`) and attach a typed `DaemonPrincipal` onto Hono `Context` (`c.get('principal')`) inside `configureDaemonMiddleware` (`packages/daemon/src/server/daemon-route-helpers.ts`):

```ts
export type DaemonPrincipal =
  | { readonly kind: 'master' }
  | {
      readonly kind: 'agent_turn'
      readonly caller: {
        readonly projectId: string
        readonly threadId: string
        readonly agentId: string
        readonly sourceMessageId: string
      }
      readonly permissionMode: AgentPermissionMode
      readonly browserEnabled: boolean
      readonly origin?: MessageOrigin
    }
```

1. **`master` Principal**:
   - Authenticated via the high-entropy local daemon token stored in `~/.cowoo/daemon.json` (or `daemon-dev.json`, mode `0600`).
   - Used by Desktop Renderer, Human Operator Terminal CLI, and local automation scripts.
2. **`agent_turn` Principal (`COWOO_TURN_TOKEN` + `COWOO_DAEMON_URL`)**:
   - The daemon creates a bearer per engine session with `TurnCredentials.createSession(...)`. Only an active turn can authenticate. The grant carries the current message, permissions and connector origin. A completed or aborted turn loses its grant immediately. Session disposal permanently revokes the bearer.
   - The CLI receives the session bearer in `COWOO_TURN_TOKEN` for compatibility. The stdio shim receives the same bearer in `COWOO_DAEMON_TOKEN`. A child process retaining this bearer can act during later turns in the same session.
   - **Never receives the daemon master token**.

### 3.2 Hard Security Invariants

1. **Server-Derived Caller Identity (Anti-Spoofing)**:
   - Under `agent_turn`, routes MUST derive or strictly validate caller identity from `principal.caller`.
   - Path segments `:projectId`, `:threadId`, and `:agentId` accept literal IDs matching `principal.caller` **or** convenience aliases (`current` for `:projectId` / `:threadId`, `me` for `:agentId`), which are resolved server-side from `principal.caller`. Any mismatch returns `403 Forbidden`.
   - Exceptions where cross-thread read/write is explicitly allowed (coordinator `GET /api/threads/:threadId/publications`, coordinator `GET /api/threads/:threadId/agents/:agentId/work`, or `POST /api/threads/:threadId/publications` cross-thread send within the same project) validate project membership, direct-chat privacy, and `isProjectManager` server-side.
2. **Strict No-Fallback Credential Rule**:
   - When `COWOO_TURN_TOKEN` is present in the environment, `@cowoo/cli` MUST exclusively use `COWOO_TURN_TOKEN` + `COWOO_DAEMON_URL` and **MUST NEVER** fall back to reading `~/.cowoo/daemon.json` / `daemon-dev.json`.
   - This guarantees an agent subprocess can never escalate to `master` privileges even if a turn token expires or fails validation.
3. **Hidden Feishu Native-Group Thread Middleware Fix**:
   - On `main`, `packages/daemon/src/server/daemon-http-server.ts` applies a blanket middleware on `/api/threads/:threadId/*` that returns `404 Thread not found` whenever `isHiddenThread(db, threadId)` is true.
   - Under unified REST, update this guard:
     - `master` continues receiving `404` on `/api/threads/:threadId/*` for hidden threads (preserving Desktop UI isolation).
     - `agent_turn` whose `principal.caller.threadId === threadId` is allowed onto the native-group allowlisted thread routes (`/publications`, `/attachments/*`, `/channel-history/*`), and receives `403` on routes in the native-group blocklist (`/worktrees`, `/discussions/*`, `PATCH /api/threads/:threadId`, `/session-context/*`, `/work`).
4. **Trust-Tier & Permission Enforcement in Daemon**:
   - **`collaborator` trust tier**: `origin?.senderTrustTier === 'collaborator'` receives `403 Forbidden` on all mutating identity, memory, domain-map, skill, automation, connector, and browser routes (matching `collaboratorBlockedTools`).
   - **`privateInquiry` isolation**: Private inquiry turns only access their scoped inquiry routes (`reply_to_woo`, `read_source_thread` equivalents) and are denied general workspace/browser/connector mutations.
   - **`ask` permission mode**: Mutating `agent_turn` REST endpoints (excluding mandatory `POST /api/threads/:threadId/publications` and read-only endpoints) invoke `requestLocalApproval(...)` server-side when `principal.permissionMode === 'ask'` (or when the action always requires local approval, such as connector pairing/channel creation or unpermitted browser navigation). Desktop surfaces the standard approval card uniformly regardless of whether the agent used Shell CLI or the `cowoo` MCP bridge.
   - **Remote-origin & active-turn guards**: Sensitive connector routes (`auth-sessions`, `pairing`, `connect`, `bindings`) and `agent_turn` agent/thread creation verify an active human-triggered streaming turn (`turn_anchor = 1`, `status = 'streaming'`) and block remote origins where applicable.
5. **Standard HTTP Idempotency (`Idempotency-Key`)**:
   - Replace MCP-specific `invocationId` with the standard `Idempotency-Key` request header on `POST /api/threads/:threadId/publications` and `POST /api/projects/:projectId/threads`, preserving exact duplicate-suppression semantics across retries.

### 3.3 Two-Layer Default-Deny Policy Engine

To prevent any Desktop-only management route (such as `POST /api/interactions/:requestId/respond`, `POST /api/handoffs/:id/approve`, `PATCH /api/settings/*`, or `PATCH /api/agents/:id/archive`) from ever being reachable by an `agent_turn` token, authorization uses a three-part defense:

1. **Layer 1 — Default-Deny Route Allowlist (`packages/daemon/src/auth/agent-route-policy.ts`)**:
   - Every endpoint accessible to an `agent_turn` MUST be explicitly registered in `AGENT_ROUTE_POLICIES` keyed by `${METHOD} ${routePath}`. Unregistered `/api/*` endpoints return `403 Forbidden` by default.
   - Each policy declares 7 orthogonal dimensions:
     - **Scope & Effect**: `scope` (`none | project | thread | self_agent | project_thread`) and `effect` (`read | mutate`), validating/resolving `:projectId`, `:threadId`, and `:agentId` (plus `current` / `me` aliases) against `principal.caller`.
     - **Role**: `requireManager` (Project Lead only).
     - **Thread Kind**: `disallowDirect`, `disallowHidden`, `requireNativeGroupBot`.
     - **Trust Tier**: `disallowCollaborator` (blocks external collaborators from persistent mutations & browser access).
     - **Origin & Liveness**: `disallowRemoteOrigin`, `requireActiveTurn`, `requireHumanTriggered`.
     - **Feature & Approval**: `requireBrowserEnabled`, `approval` (`none | in_ask_mode | always`), and `visibleWhen` (contextual visibility for `GET /api/cli/context`, e.g., `hasAttachments` / `hasAuthorizedSessions`).
   - `GET /api/cli/context` evaluates the exact same `AGENT_ROUTE_POLICIES` table so `--help` capability filtering and server enforcement never drift.
2. **Layer 2 — Handler-Level ABAC Guards**:
   - Routes whose access depends on request payload or target resource ownership perform fine-grained checks inside the handler:
     - `POST /api/connectors/:provider/auth-sessions`: `scope === 'global'` or configuring another agent requires `isProjectManager`.
     - `GET /api/threads/:threadId/publications` & `GET /api/threads/:threadId/agents/:agentId/work`: cross-thread access requires `isProjectManager`, same `projectId`, non-direct, and non-hidden target.
     - `POST /api/threads/:threadId/publications`: cross-thread posting requires same `projectId`, non-direct, non-hidden target, and non-hidden source thread.
     - `PATCH` / `DELETE /api/connectors/bindings/:bindingId` and `/api/automations/:automationId`: validate `projectId === caller.projectId`.
     - `POST /api/browser/open`: evaluates `resolveBrowserSitePermission(url)` before invoking `requestLocalApproval`.
3. **Layer 3 — Automated Route-Coverage Contract Test**:
   - A Vitest contract suite verifies that any unallowlisted management/admin route returns `403` under an `agent_turn` token, preventing future endpoints from accidentally exposing agent access.

---

## 4. First-Class REST API Specification

Every capability below is categorized against `main` as:
- **`[Reuse]`**: Existing REST endpoint already matches requirements; wire principal policy/scoping only.
- **`[Extend]`**: Existing REST endpoint is extended with missing fields, unified locks/audit hooks, or `agent_turn` support so Desktop, Operator CLI, and Agent Turns share one path.
- **`[New]`**: New first-class REST endpoint replacing a legacy `/api/mcp/*`-only capability.

### 4.1 Complete Domain & Route Matrix

| Domain | Status | Method & Path | CLI Command (`cowoo ...`) | `agent_turn` Policy & Notes |
| --- | --- | --- | --- | --- |
| **Discovery** | `[Reuse]` | `GET /health` | `cowoo status` | Allowed for both principals. |
| **Discovery** | `[New]` | `GET /api/cli/context` | `cowoo whoami` / `--help` | Returns principal kind, resolved IDs, role flags (`isLead`, `isDirect`, `isHidden`), and permitted capability IDs for dynamic `--help`. |
| **Project** | `[Reuse]` | `GET /api/projects` | `cowoo project list` | `master` lists all; `agent_turn` scoped to `caller.projectId`. |
| **Project** | `[Reuse]` | `GET /api/projects/:projectId/subdirectories` | `cowoo project subdirs [--query <q>]` | Read-only local subdirectory discovery (`project.subdirs`, `disallowHidden: true`, no ask-mode prompt); resolves `current` for `agent_turn`. |
| **Thread** | `[Reuse]` | `GET /api/projects/:projectId/threads` | `cowoo thread list` | `master` or `agent_turn` scoped to active project (excludes hidden threads). |
| **Thread** | `[Extend]` | `POST /api/projects/:projectId/threads` | `cowoo thread create --title <title> [--subdir <path>] [--create-subdir] [--opening-message <text>...]` | Unified `createAgentThread` path for `agent_turn` (resolves `current`, optional local-mode `localWorkspace`/`subdir`, `openingMessages`, `Idempotency-Key`, managed symlink mount, and `{ thread_id, title, link, local_workspace_subpath? }` HTTP `201`); `master` retains `{ thread }` and broadcasts `thread_updated` when `title` is provided. |
| **Thread** | `[Extend]` | `PATCH /api/threads/:threadId` | `cowoo thread title <title>` | `agent_turn` restricted to `{ title }` via `applyThreadTitle`; disallowed in direct/hidden threads. |
| **Thread** | `[New]` | `GET /api/threads/:threadId/publications` | `cowoo thread messages` | Bounded up to 8 published messages (`?before=`), attachment names, and `workingAgents`. Cross-thread requires `master` or coordinator (`isProjectManager`). |
| **Thread** | `[New]` | `POST /api/threads/:threadId/publications` | `cowoo thread send` / MCP `send_message` | Validates active `turn_anchor` (`agent_turn`), supports `replyTo`, `waitForHuman`, `Idempotency-Key`, async relay handoff, and `onTurnAction`. |
| **Worktree** | `[Reuse]` | `POST /api/threads/:threadId/worktrees` | `cowoo worktree setup` | Already uses `withGitMutation`; allow `agent_turn` in non-direct, non-hidden worktree threads. |
| **Agent** | `[Reuse]` | `GET /api/projects/:projectId/agents` | `cowoo agent list` | Scoped to `caller.projectId` for `agent_turn`. |
| **Agent** | `[Extend]` | `POST /api/projects/:projectId/agents` | `cowoo agent create` | Extend to accept single or `{ agents: [...] }` batch; `agent_turn` requires coordinator + active human-triggered streaming turn. |
| **Agent** | `[Extend]` | `PUT /api/agents/:agentId/identity` | `cowoo agent update-identity` | Unify `withAssetMutation`, `recordHotPathAssetRevision`, and `agent_updated` WS broadcast across REST and `agent_turn`. |
| **Memory** | `[Reuse]` | `GET /api/agents/:agentId/memory` | `cowoo memory topics` / `cowoo memory read index` | `agent_turn` restricted to `:agentId === me` (`caller.agentId`). |
| **Memory** | `[Extend]` | `PUT /api/agents/:agentId/memory` | `cowoo memory write index` | Writes the SQLite index under the asset mutation lock. Blocked for `collaborator`. |
| **Memory** | `[Reuse]` | `GET /api/agents/:agentId/memory/topics/:topic` | `cowoo memory read <topic>` | `agent_turn` restricted to `:agentId === me`. |
| **Memory** | `[Extend]` | `PUT /api/agents/:agentId/memory/topics/:topic` | `cowoo memory write <topic>` | Updates a SQLite topic under the asset mutation lock. Blocked for `collaborator`. |
| **Memory** | `[New]` | `DELETE /api/agents/:agentId/memory/topics/:topic` | `cowoo memory delete <topic>` | Archives a SQLite topic under the asset mutation lock. Blocked for `collaborator`. |
| **Growth** | `[Reuse]` | `GET /api/projects/:projectId/domain-map` | `cowoo domain-map read` | Scoped to `caller.projectId` for `agent_turn`. |
| **Growth** | `[Extend]` | `PUT /api/projects/:projectId/domain-map` | `cowoo domain-map write` | Trigger audited growth revision recording for `agent_turn`; blocked for `collaborator`. |
| **Growth** | `[Reuse]` | `GET /api/agents/:agentId/skills` | `cowoo skill list` | `agent_turn` restricted to `me`. |
| **Growth** | `[Reuse]` | `GET /api/agents/:agentId/skills/:slug` | `cowoo skill read <slug>` | `agent_turn` restricted to `me`. |
| **Growth** | `[Extend]` | `PUT /api/agents/:agentId/skills/:slug` | `cowoo skill write <slug>` | Trigger audited growth revision recording for `agent_turn`; blocked for `collaborator`. |
| **Growth** | `[Extend]` | `DELETE /api/agents/:agentId/skills/:slug` | `cowoo skill delete <slug>` | Trigger audited growth revision recording for `agent_turn`; blocked for `collaborator`. |
| **Discussion** | `[New]` | `POST /api/threads/:threadId/discussions` | `cowoo discussion start` | Idempotent open/join active discussion; disallowed in direct/hidden threads. |
| **Discussion** | `[New]` | `GET /api/threads/:threadId/discussions/active` | `cowoo discussion read` | Returns active discussion, paged P2P messages (`?before=&limit=`), participants, and working agents. |
| **Discussion** | `[New]` | `POST /api/threads/:threadId/discussions/active/messages` | `cowoo discussion send` | P2P message (`toAgent`, `message`), auto-joins recipient, handles steering and guardrails. |
| **Discussion** | `[New]` | `POST /api/threads/:threadId/discussions/active/close` | `cowoo discussion close` | Atomic first-caller-wins summary publication and P2P message purge. |
| **Work** | `[New]` | `GET /api/projects/:projectId/agents/:agentId/work` | `cowoo work mine` | Derived work summary across project threads (`?limit=&includeArchived=`). |
| **Work** | `[New]` | `GET /api/threads/:threadId/agents/:agentId/work` | `cowoo work thread <threadId>` | Paged messages/steps for the caller in a thread (`?mode=&startMessage=&limit=`). |
| **Work** | `[New]` | `GET /api/projects/:projectId/work` | `cowoo work project` | Project-wide work summary (`?limit=&agentId=&includeArchived=`); coordinator or `master` only. |
| **Attachment** | `[New]` | `GET /api/threads/:threadId/attachments` | `cowoo attachment list` | Lists attachment metadata (`id`, `name`, `kind`, `mimeType`, `size`, `path`, `messageId`) in thread. |
| **Attachment** | `[New]` | `GET /api/threads/:threadId/attachments/:attachmentId/lines` | `cowoo attachment read <id>` | Paginated UTF-8 line reader (`?startLine=&maxLines=`), hard-capped at 32 KB per response. |
| **Attachment** | `[New]` | `GET /api/threads/:threadId/attachments/:attachmentId/search` | `cowoo attachment search <id> <query>` | Literal substring search (`?query=&caseSensitive=&maxMatches=`), hard-capped at 16 KB. |
| **Session** | `[New]` | `GET /api/threads/:threadId/session-context` | `cowoo session read <ref>` | Reads authorized referenced session (`?sessionRef=&mode=&startTurn=&limit=&includeToolOutput=`). |
| **Session** | `[New]` | `GET /api/threads/:threadId/session-context/search` | `cowoo session search <ref> <query>` | Searches authorized referenced session (`?sessionRef=&query=&limit=`). |
| **Automation** | `[Reuse]` | `GET /api/automations` | `cowoo automation list` | `agent_turn` defaults to `caller.projectId` unless `--all-projects` is passed. |
| **Automation** | `[Extend]` | `POST /api/automations` | `cowoo automation create` | Enforce `caller.projectId` ownership, `fixed_thread` binding validation, and block `collaborator`. For `agent_turn`, an omitted `threadId` on `fixed_thread` binds the caller's current thread. |
| **Automation** | `[Extend]` | `PATCH /api/automations/:automationId` | `cowoo automation update <id>` | Enforce project scoping and rebind rules for `agent_turn`; block `collaborator`. For `agent_turn`, `fixed_thread` keeps an existing binding or binds the caller's current thread. |
| **Automation** | `[Extend]` | `DELETE /api/automations/:automationId` | `cowoo automation delete <id>` | Enforce project scoping for `agent_turn`; block `collaborator`. |
| **Automation** | `[Reuse]` | `POST /api/automations/:automationId/run` | `cowoo automation run <id>` | Operator or authorized non-collaborator trigger (`master` or project-scoped `agent_turn`). |
| **Connector** | `[Reuse]` | `GET /api/connectors` | `cowoo connector list` | Read-only summary; never returns secrets. |
| **Connector** | `[New]` | `GET /api/connectors/:provider/setup-guide` | `cowoo connector guide` | Returns provider setup instructions, permissions, and Batch Import JSON. |
| **Connector** | `[Extend]` | `POST /api/connectors/:provider/auth-sessions` | `cowoo connector configure-bot` | `agent_turn` requires local (non-remote) active human turn and opens a QR card without `app_secret` through the shared connector tool path. |
| **Connector** | `[Extend]` | `POST /api/connectors/:provider/pairing` | `cowoo connector pair` | `agent_turn` requires local active human turn + `requestLocalApproval`. |
| **Connector** | `[Extend]` | `POST /api/connectors/:provider/projects/:projectId/connect` | `cowoo connector connect-project` | Coordinator + local active human turn + `requestLocalApproval` for `agent_turn`. |
| **Connector** | `[Extend]` | `POST /api/connectors/:provider/threads/:threadId/connect` | `cowoo connector connect-thread` | Local active human turn + `requestLocalApproval` for `agent_turn`. |
| **Connector** | `[Extend]` | `PATCH /api/connectors/bindings/:bindingId`, `DELETE /api/connectors/bindings/:bindingId` | `cowoo connector manage <pause\|resume\|disconnect> --binding <id>` | Supports pause/resume/disconnect with project scoping + local approval for `agent_turn`. |
| **Channel** | `[New]` | `GET /api/threads/:threadId/channel-history` | `cowoo channel history` | Native group turns with `origin.nativeGroupBotId` only. |
| **Channel** | `[New]` | `GET /api/threads/:threadId/channel-history/messages/:messageId` | `cowoo channel message <id>` | Native group turns with `origin.nativeGroupBotId` only. |
| **Channel** | `[New]` | `GET /api/threads/:threadId/channel-history/search` | `cowoo channel search <query>` | Native group turns with `origin.nativeGroupBotId` only. |
| **Browser** | `[New]` | `GET /api/browser/tabs` | `cowoo browser tabs` | Dispatches via `BrowserCommandBridge`; blocked if `!principal.browserEnabled` or `collaborator`. |
| **Browser** | `[New]` | `POST /api/browser/open` | `cowoo browser open <url>` | Enforces `resolveBrowserSitePermission` + `requestLocalApproval` for `agent_turn`. |
| **Browser** | `[New]` | `GET /api/browser/page` | `cowoo browser read` | Reads title, URL, text excerpt, and interactive elements (`?tabId=`). |
| **Browser** | `[New]` | `POST /api/browser/click` | `cowoo browser click <selector>` | Clicks CSS selector (`{ selector, tabId? }`). |
| **Browser** | `[New]` | `POST /api/browser/fill` | `cowoo browser fill <selector> <value>` | Fills input (`{ selector, value, tabId? }`). |
| **Browser** | `[New]` | `POST /api/browser/screenshot` | `cowoo browser screenshot` | Captures PNG; writes a file under thread temp/notes and returns path for CLI, or inline base64 when `?format=mcp` is requested by the MCP bridge. |
| **Browser** | `[New]` | `GET /api/browser/console-logs` | `cowoo browser console` | Reads console logs (`?tabId=`). |

### 4.2 Forward Extensibility

Adding future capabilities (for example, Woo Agent workflows or new project subsystems) requires:
1. Defining the Zod input/output schema in `packages/shared`,
2. Adding the first-class REST endpoint in `packages/daemon/src/server/`, and
3. Registering a subcommand spec in `packages/cli/src/commands/`.

**Zero new MCP tools are added.** Both Shell CLI users and sandboxed MCP-bridged agents immediately gain the new command via `cowoo <domain> --help`.

---

## 5. CLI Package Design (`packages/cli`, `@cowoo/cli`)

### 5.1 Module Layout

Following Cowoo's concrete domain naming rules (no generic `utils.ts` or `helpers.ts`):

- `packages/cli/package.json` — `@cowoo/cli`, pure ESM, Node `>= 24`, dependencies limited to `@cowoo/shared` and `zod` (using Node's built-in `node:util` `parseArgs` and global `fetch`).
- `packages/cli/src/bin.ts` — executable CLI entrypoint (`#!/usr/bin/env node`), invokes `runCowooCli` with `process.argv.slice(2)`.
- `packages/cli/src/cli-runner.ts` — exported `runCowooCli(argv, io, options)` shared between the CLI binary and `cowoo-mcp-stdio-shim.ts`.
- `packages/cli/src/daemon-connection.ts` — resolves Daemon URL & bearer token (`COWOO_TURN_TOKEN` + `COWOO_DAEMON_URL`, or `~/.cowoo/daemon.json` / `daemon-dev.json` when no turn token is present).
- `packages/cli/src/command-registry.ts` — declarative command tree mapping `<domain> <verb>` + flags/positionals → Zod validation → REST method/path/query/body.
- `packages/cli/src/help-renderer.ts` — progressive `--help` renderer; fetches `GET /api/cli/context` when connected to filter commands by caller permissions, with static registry fallback when offline.
- `packages/cli/src/output-formatter.ts` — clean human-readable output vs `--json` output and structured error formatting.
- `packages/cli/src/commands/` — one module per domain (`status.ts`, `project.ts`, `thread.ts`, `agent.ts`, `memory.ts`, `growth.ts`, `discussion.ts`, `worktree.ts`, `work.ts`, `attachment.ts`, `session.ts`, `automation.ts`, `connector.ts`, `channel.ts`, `browser.ts`).

### 5.2 Content Ergonomics & Global Flags

- `--stdin`: Reads primary text/Markdown body from `stdin` (avoids all shell quoting issues for multi-line content, code blocks, or `identity_md` / `SKILL.md`).
- `-f, --file <path>`: Reads primary text/Markdown body from a UTF-8 file.
- `--json`: Outputs raw structured JSON response to `stdout` (ideal for scripts and programmatic agent parsing).
- `--idempotency-key <key>`: Sets `Idempotency-Key` header on retryable write endpoints (auto-generated UUID if omitted on retry).
- `--project <id>`, `--thread <id>`, `--agent <id>`: Target selectors for `master` operator mode; rejected with exit code `2`/`3` if supplied under `agent_turn` with a conflicting ID.

### 5.3 Structured Exit Codes

| Exit Code | Meaning | Typical Cause |
| --- | --- | --- |
| `0` | Success | Command completed and REST response was 2xx. |
| `1` | Domain / Server Error | Business rule conflict, missing entity (`404`/`409`/`422`), or server error (`5xx`). |
| `2` | Usage / Validation Error | Unknown command/flag or Zod validation failure (prints concise fix + `--help` hint). |
| `3` | Auth / Permission Denied | Missing/expired token (`401`), trust-tier/role block (`403`), or user denied local approval. |
| `4` | Daemon Unreachable | `ECONNREFUSED`, timeout, or missing `~/.cowoo/daemon.json` in operator mode. |

---

## 6. O(1) MCP Bridge & Multi-Engine Integration

### 6.1 Strictly Constant 2-Tool MCP Surface

`cowoo-mcp-stdio-shim.ts` exposes **exactly two MCP tools**:

1. **`send_message`** (dedicated hot-path tool):
   - Arguments: `{ text, reply_to?, thread_id?, wait_for_human? }`
   - Calls `POST /api/threads/:threadId/publications` with `Idempotency-Key`.
   - Guarantees zero shell-quoting hazards for rich Markdown, code blocks, and `<mention>@Agent Name</mention>` handoffs, and always works in `ask`, `collaborator`, and Codex sandboxed turns.
2. **`cowoo`** (single universal CLI bridge):
   - Arguments: `{ args: string[], stdin?: string }`
   - Executes `runCowooCli(args, { stdin }, connection)` directly inside the MCP shim process against the Daemon REST API.
   - When `args` invokes `browser screenshot`, requests `?format=mcp` so the MCP tool returns `{ type: 'image', data, mimeType }` natively, while Shell CLI saves and prints a PNG file path.

#### Woo and private inquiries

Use the active turn's CLI environment. These commands require a scoped turn and cannot be run as the desktop operator. Woo answers ordinary questions directly. To check project progress, discover actions and retrieve evidence before summarizing:

```sh
cowoo woo list --brief
cowoo work overview --status running --limit 10
cowoo agent match --project "<project-id>" --query "release testing"
cowoo woo dispatches --status queued --limit 10
cowoo woo list work search
cowoo work search --query Release --limit 5
cowoo woo list work evidence
printf '%s' '{"link":"<returned-thread-link>"}' | cowoo work evidence --stdin
```

The sandbox equivalent is `{"args":["work","search","--query","Release","--limit","5"]}` on the existing `cowoo` MCP tool. For complex arguments use `--stdin` and pass a serialized JSON object in `stdin`. Inspect the destination with `cowoo woo inspect`, then use `cowoo woo dispatch` with the revision and a stable operation key. Check `cowoo woo receipt` before retrying. Provision missing resources with `cowoo project create`, `cowoo agent ensure-team` and `cowoo woo create-thread`.

Use `nextOffset` as `--offset` on the next page of overview, match or dispatches. Pages reflect live state. Overview counts active task threads across the entire filter. Use `--since` with Unix milliseconds to select recently updated threads. Agent matching uses names and declared scopes. Inspect the target before dispatch even when only one candidate matches.

On explicit owner request, locate the original dispatch with `cowoo woo dispatches` (filter by `--request`, `--project`, `--thread`, `--agent` or `--status`). Clarify ambiguous targets. Use `cowoo woo cancel --message "<dispatch-message-id>"` for a single queued or confirmation-pending handoff. Check the receipt for prior group delivery. Cancellation leaves published messages intact and does not interrupt active turns.

Private recipients use `cowoo woo source` and `cowoo woo reply`. Internal reports can notify the owner through `cowoo woo notify`. Project managers use `cowoo woo report`. The daemon derives visibility from the active turn. Never retry a denied action with operator credentials.

### 6.2 Auto-Approval & Engine Matrix

Because `send_message` and `cowoo` (via MCP) are both executed by `cowoo-daemon` over authenticated REST rather than arbitrary shell scripts:
- At the **engine transport layer** (`claude-sdk`, `codex-app-server`, `acp`, `pi-rpc`), both MCP tools are listed in `alwaysAutoApproveTools`, eliminating brittle `Bash(cowoo *)` whitelist rules that risk shell chaining (`&&`, `;`, `$(...)`).
- At the **daemon REST layer**, `ask` permission mode and sensitive operations still trigger `requestLocalApproval(...)` uniformly for both Shell CLI and MCP `cowoo` invocations.

| Engine / Mode | `send_message` | `cowoo` MCP Bridge | Native Shell `cowoo` CLI |
| --- | --- | --- | --- |
| `claude-sdk` (all modes) | Always works | Always works | Works (respects `Bash` permission mode) |
| `codex-app-server` (`ask` / `auto` sandbox) | Always works | **Always works** (runs outside Bash sandbox) | Blocked from `127.0.0.1` by OS sandbox; `cowoo` MCP bridge handles seamlessly |
| `codex-app-server` (`full-access`) | Always works | Always works | Always works |
| `acp` (Agy / Cursor / etc.) | Always works | Always works | Works |
| `pi-rpc` | Always works | Always works | Works |
| Human Terminal | N/A | N/A | Always works via `~/.cowoo/daemon.json` |

### 6.3 System Prompt Slimming (`agent-system-context.ts`)

Replace verbose per-tool MCP instructions in `packages/daemon/src/coordinator/turns/agent-system-context.ts` with a compact, prompt-cache-friendly **~150–200 token domain index**:
- Keep explicit mandatory delivery guidance for `send_message` (including `<mention>@Agent Name</mention>` and `wait_for_human`).
- List available `cowoo` domains (`thread`, `discussion`, `worktree`, `memory`, `domain-map`, `skill`, `work`, `attachment`, `session`, `automation`, `connector`, `browser`, `agent`) and instruct the agent to run `cowoo <domain> --help` (either in shell or via the `cowoo` tool) on demand before first use.
- Keep the domain index static across turns within a thread so LLM KV prompt caches remain warm.

---

## 7. Packaging, Distribution & Environment Injection

1. **Workspace & Build**:
   - `packages/cli` lives under `packages/*` (automatically included in `pnpm-workspace.yaml`).
   - Add `@cowoo/cli` to root `package.json` `build:libs` / `build` scripts.
   - Update `apps/desktop/scripts/stage-daemon-bundle.mjs` to copy `@cowoo/cli`'s `dist/` alongside `@cowoo/daemon` and verify `dist/bin.js` exists in the staged bundle.
2. **Launcher Shims (`~/.cowoo/bin/`)**:
   - On daemon startup (or via `cowoo-cli-launcher.ts`), ensure executable shims exist at:
     - macOS / Linux: `~/.cowoo/bin/cowoo` (`#!/bin/sh` invoking `ELECTRON_RUN_AS_NODE=1 "<node-or-electron-execPath>" "<staged-cli-bin.js>" "$@"`)
     - Windows: `~/.cowoo/bin/cowoo.cmd`
3. **Turn Subprocess Environment (`thread-turn-input.ts`)**:
   - Prepend `~/.cowoo/bin` to `PATH`.
   - Inject `COWOO_DAEMON_URL` and `COWOO_TURN_TOKEN` (never the master token).
   - Inject non-authoritative hint variables (`COWOO_PROJECT_ID`, `COWOO_THREAD_ID`, `COWOO_AGENT_ID`) for inspection convenience only—authorization always comes from `COWOO_TURN_TOKEN` on the server.

---

## 8. Phased Implementation & Verification Plan

### Phase 1: Foundation & First-Class REST Convergence (Next Step)
1. Implement `TurnCredentials` + `DaemonPrincipal` middleware in `packages/daemon`, including the hidden-thread `agent_turn` allowlist/blocklist and `GET /api/cli/context`.
2. Implement missing first-class REST routes and converge shared domain services so REST and `agent_turn` execute identical mutations, locks, audits, and broadcasts.
3. Create `packages/cli` (`@cowoo/cli`) with `runCowooCli`, Zod-backed command specs, `--help` capability filtering, `--stdin`/`--file`/`--json`, and structured exit codes.
4. Wire `~/.cowoo/bin/cowoo` launcher generation and `stage-daemon-bundle.mjs` bundling.
5. Add comprehensive Vitest unit and HTTP integration tests before modifying engine MCP delivery.

### Phase 2: O(1) MCP Bridge Cutover & Prompt Slimming
1. Switch `cowoo-mcp-stdio-shim.ts` and `cowoo-mcp-launcher.ts` to expose strictly `send_message` + `cowoo` backed by REST and `runCowooCli`.
2. Slim `agent-system-context.ts` and `thread-turn-input.ts` to progressive `--help` discovery; retire legacy `/api/mcp/*` routes and redundant `mcp/*-tools.ts` dispatchers once parity tests pass.
3. Verify across `claude-sdk`, `codex-app-server` (`ask` / `auto` / `full-access`), `acp`, and `pi-rpc`, measuring before/after prompt token savings.

### Phase 3: Operator Polish & Documentation Sync
1. Expand operator-focused CLI ergonomics (`cowoo project`, `cowoo thread`, `cowoo daemon`, optional streaming watch).
2. Add optional Desktop UI action to link `cowoo` into the user's global shell `PATH`.
3. Update `docs/TECHNICAL_ARCHITECTURE.md` and `docs/PRODUCT_DESIGN.md` to reflect the unified REST + CLI architecture.

### Verification Matrix (Vitest High-Signal Suites)
- **Principal & Scope Isolation**: Spoofed `:projectId` / `:threadId` / `:agentId` under `agent_turn` returns `403`; `COWOO_TURN_TOKEN` never falls back to `daemon.json`; the active grant auto-revokes on `AbortSignal`.
- **Hidden Feishu Thread Guard**: `master` receives `404` on `/api/threads/:threadId/*`; scoped `agent_turn` can call allowlisted routes (`/publications`, `/channel-history/*`, `/attachments/*`) and gets `403` on blocked routes (`/worktrees`, `/discussions/*`, `PATCH /api/threads/:threadId`).
- **Trust-Tier & `ask` Approval Parity**: `collaborator` gets `403` on mutating endpoints; `ask` mode triggers `requestLocalApproval` server-side for mutating endpoints except `POST /api/threads/:threadId/publications`.
- **Domain Parity**: Idempotency via `Idempotency-Key`, atomic `cowoo discussion close`, `withAssetMutation` + `recordHotPathAssetRevision` on memory/growth writes, attachment 32 KB / 16 KB byte caps, and remote-origin block on sensitive connector mutations.
- **CLI & MCP Parity**: Same `args` / `stdin` executed via CLI binary and via MCP `cowoo({ args, stdin })` produce identical HTTP requests, exit codes, and outputs.

### Private schedules

In an active owner Woo turn use `cowoo reminder create --stdin` with `{"title":"Review release","operationKey":"release","dueAt":1893492000000,"timeZone":"UTC"}`. Use `cowoo follow-up create --stdin` for progress tracking. Both domains support list, get, history, update, pause, resume, cancel, complete and snooze. Example: `cowoo reminder snooze <id> --revision 1 --until 1893495600000`. Updates accept a partial `changes` object. Inspect schemas with `cowoo woo list reminder create`. Each action uses its own POST route under `/api/woo/plans/<domain>/<verb>`.

Briefings are opt-in. Use `cowoo briefing create --stdin` with the same time fields, an optional projectId and a description specifying audience-private focus. `cowoo briefing preview <id>` returns the live evidence snapshot without sending anything. `cowoo patrol status`, `patrol history` and `patrol run` inspect or request incremental review. Patrol-only `follow-up inquire` accepts an item ID and revision, never arbitrary text or recipients.

### Memory and profile commands

Use `cowoo memory --help` and `cowoo profile --help` to discover commands. Inspect an input with `cowoo memory schema learn` or `cowoo profile schema update`. Discovery uses GET `/api/cli/context?schema=memory.learn` and checks the same live route policy as execution. Turn commands cannot select a different owner or project. An Agent's project is implicit. The desktop operator uses a master credential for owner decisions.

| Command after cowoo | Method and path under /api | Caller |
| --- | --- | --- |
| memory list | GET /memories | Woo owner, Agent, desktop |
| memory search --query TEXT | GET /memories/search | Woo owner, Agent, desktop |
| memory get ID | GET /memories/:id | Woo owner, Agent, desktop |
| memory explain ID | GET /memories/:id/evidence | Author or owner only |
| memory learn | POST /memories | Woo owner, Agent, desktop |
| memory correct, forget, share | POST /memories/:id/{correct,forget,share} | Woo owner, Agent, desktop |
| memory candidates | GET /memories/candidates | Woo owner, desktop |
| memory confirm, dismiss, unshare | POST /memories/:id/{confirm,dismiss,unshare} | Desktop only |
| profile get | GET /profile | Woo owner, desktop |
| profile update | PUT /profile | Woo owner with a matching instruction |

List, search and candidates accept `--limit` and `--offset`. Writes use `--stdin` or `--file PATH` with JSON. Supply operationId in the object or via `--idempotency-key`. A record mutation takes id as a positional argument or JSON field and revision in JSON. Use `--json` and check the returned status. Pending and ignored outcomes are successful requests without activation. Sharing returns a proposal for desktop review. Forgotten history cannot be used to relearn the same preference.

The former Woo learning verbs are retired. The Agent index and topic adapter remains available through `memory topics`, `memory read`, `memory write` and `memory delete`. The original two-tool MCP bridge runs these commands unchanged. See `daemon-memory-routes.test.ts` for scoped CLI fixtures and `woo-learning-and-redirection.test.ts` for a running daemon with engine turns.

The Agent Markdown adapter addresses the SQLite index as `index`. Inspect `cowoo memory topics`, read with `cowoo memory read <topic>` and supply the complete replacement Markdown with `cowoo memory write <topic> --stdin`. Woo uses the record commands. Use the returned revision for corrections. Sharing proposals require separate owner approval. Only the desktop can approve, import bundles or undo a recent change. These actions add no injected MCP tools.
