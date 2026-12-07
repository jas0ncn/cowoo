# AgentEngine Package and Pi RPC Integration

**Status — Implemented in the workspace.** `packages/agent-engine` owns engine definitions and protocols, and native Pi RPC is the sole transport for the built-in Pi engine. The upgrade archives incompatible settings and session handles and preserves conversation history. The test cases below define the verification scope.

## 1. Package boundaries

| Layer | Responsibilities |
| --- | --- |
| `@cowoo/shared` | Own cross-process Zod schemas for engine and transport identifiers, model catalogs, permission modes, unified events, and interaction responses. |
| `@cowoo/agent-engine` | Private Node.js workspace package that owns engine definitions, model discovery, reasoning policies, adapter factories, CLI launch behavior, and wire protocols. |
| `@cowoo/daemon` | Own configuration, threads, automations, SQLite, workspaces, Cowoo MCP authorization, quota snapshots, and log persistence. Supply adapters with per-turn input and necessary callbacks. Coordinate cancellation and daemon shutdown. |
| `apps/desktop` | Consume daemon APIs to show availability, model and permission options, streamed output, and interactions. |

Dependencies flow from `daemon` to `agent-engine` to `shared`. Adapters receive plain data and narrow callbacks. The daemon assembles scoped MCP launch specifications and persists quota or diagnostic updates. Adapters deliver those specifications through each engine's protocol and emit normalized updates through the callbacks. This boundary lets package tests use fake subprocesses and daemon tests exercise the normal dispatch paths with injected adapters.

## 2. Structure and contracts

```text
packages/agent-engine/src/
  index.ts                 # Public package entry point
  engine-registry.ts       # Built-in definitions, capabilities, and custom ACP fallback
  engine-adapter-contract.ts # Turn inputs, session handles, and interaction contract
  transport-registry.ts    # Adapter factories keyed by transport
  async-event-channel.ts   # Shared event delivery
  jsonrpc-stdio-client.ts  # JSON-RPC 2.0 framing for Codex and ACP
  codex/                   # App-server, discovery, reasoning, and event mapping
  claude-code/             # SDK, discovery, and event mapping
  pi-rpc/                  # Pi JSONL, models, sessions, events, and MCP bridge
  acp/                     # Generic ACP and engine-specific dialects
```

An engine definition gives the default executable and transport, model discovery hooks, reasoning policy, and capabilities. The initial capabilities cover model discovery, image input, session resume and fork, and enforceable permission modes. Capability resolution can depend on the installed version, configuration, or model. CLI probing reports the executable and version independently of authentication and model discovery.

`AgentEngineAdapter` keeps `runTurn(input)` and `respondInteraction(requestId, response)` as its primary interface and emits `UnifiedAgentEvent`. Threads and automations use the same adapter factory and route by the agent's stored transport. The originating adapter receives each interaction response. The daemon retains the current queue behavior of cancelling the active turn and starting the promoted item.

Keep `GET /api/models` for initial catalogs and `POST /api/models/:engine/refresh` for explicit discovery. The extraction preserves the existing discovery sources, defaults, and model identifiers for Claude Code, Codex, Antigravity, and OpenCode. Codex retains its reasoning precedence and validation. Custom ACP engines retain their configured commands, arguments, and environment.

## 3. Pi RPC cutover and data migration

Keep the existing `pi` engine ID and the **Pi** display name. Set its sole transport to `pi-rpc` and its default executable to the installed `pi`. Remove `pi-acp` from built-in launch presets, discovery, and desktop settings. Generic ACP remains available for other engines. Pi turns always route to the native RPC adapter after cutover.

Before routing existing Pi agents to RPC, migrate `engine = 'pi'` records whose stored transport is `acp`, including archived and global agents. Preserve agent IDs and messages. Keep an archive of the previous Pi CLI settings, agent model and permission choices, and ACP session handles. Make the migration idempotent and recoverable across the database and settings store. Apply clean RPC defaults for the migrated engine. Ask users to review incompatible overrides and explicit choices before running the affected agents. Existing ACP arguments, executable overrides, and model settings require explicit reconfiguration for RPC.

When a thread has a legacy Pi session handle, keep its history readable and require the user to confirm a fresh RPC session before that agent resumes work in the thread. A verified RPC handle becomes active only after the new session exists. Preserve the archived handle until the underlying thread or agent is deleted. Automations assigned to agents with unresolved settings or permissions should report an actionable setup error. Document how to back up and restore both the database and engine settings before downgrade, since older builds may reject `pi-rpc`.

CLI version reporting is informational. Each operation checks the RPC responses and events it consumes. Model refresh requires a model catalog; prompt execution requires a recognized disposition and settlement for started runs. The installed Pi `1.8.0` returned 23 provider-qualified models. Authenticated tests through the staged daemon verified model discovery, a streamed Cowoo `list_memories` call, session resume after daemon restart, and a handoff to another Pi agent. The browser MCP test used a simulated desktop response for `browser_list_tabs`.

## 4. Pi RPC execution

### Process and events

Start one Pi process per active turn in the daemon-resolved workspace. Launch `pi --mode rpc` with an argument array. A dedicated JSONL client splits UTF-8 records on LF, matches command responses by string ID, and subscribes to events before sending `prompt`. Bound record size, outstanding requests, and command wait times. Honor stdin backpressure, keep draining stdout, and use stderr for diagnostics. Report protocol, exit, and timeout failures without exposing raw records or configuration values.

A successful `prompt` response acknowledges acceptance, queuing, or extension handling. Finish a `handled` prompt directly and wait for `agent_settled` for a started run. `agent_end` may precede automatic recovery. Normalize text, thinking, and tool updates in order, correlate tool results by `toolCallId`, reconcile streamed and final message content, and surface the final provider error. Send `abort` on cancellation, close stdin, and escalate termination within a fixed bound. Reap all active Pi processes on daemon shutdown. Reuse existing image validation and size limits before encoding the supported MIME type and Base64 data for Pi.

### Models and sessions

Use a short-lived RPC process for `get_available_models` on explicit refresh. Encode each model as reversible `provider/modelId`, splitting at the first slash and preserving models with identical IDs across providers. The initial catalog may be empty and the UI should indicate how to refresh it. Keep the last successful in-memory result when a refresh fails and return the error. Apply the selected model before querying `get_available_thinking_levels` to validate an explicit effort. A missing model choice can use Pi's selection. An invalid explicit choice ends the turn with a message that identifies what the user needs to select again.

Store persistent Pi sessions under a Cowoo-managed thread directory scoped by agent. Use a versioned handle with the Pi session ID and a path relative to that directory. Check directory ownership, file existence, and the session header before resume, then verify what Pi opened through `get_state`. Persist a new handle only once the file is usable and its identity is confirmed. Route missing, incompatible, or busy sessions through the existing recoverable failure flow. A Pi branch opens its own native session and seeds the first prompt with completed Cowoo text through the selected message. The agent receives its replies and user messages addressed to it. The same mechanism restores recent ACP conversation text after consent. Tool steps, images, and unfinished messages stay out of the seed. Use temporary sessions for automations.

Assemble current identity, memory index, roster, workspace mounts, and instructions on each turn. Prefer a restricted context file passed through `--append-system-prompt`. Verify that updated context reaches a resumed session and that repository instructions still load. Test Pi's built-in behavior, auto-loaded extensions, and project configuration against per-agent memory isolation. Limit the initial configuration to verified extension behavior.

### Cowoo MCP and permissions

Verify an explicitly loaded Cowoo extension can register the current turn's stdio shim through `registerMcpServer`. Prevent collisions with user-configured servers and verify the expected tools are callable through the intended registration before sending the user prompt. Apply the same readiness check to browser tools when enabled. End setup with an actionable error if required tools are unavailable. Automations run without Cowoo chat MCP.

The existing shim uses the daemon bearer token and sends caller fields in the request body. Give the Pi path a turn-scoped credential limited to MCP routes. The daemon binds the credential to the project, thread, agent, and source message and revokes it when the turn ends. Keep credentials out of command arguments, session files, and diagnostics. Test that child processes launched by model tools cannot inherit the shim credentials. Existing engines can continue their current authentication path during the extraction.

Map extension `select`, `confirm`, and `input` dialogs to Cowoo interactions. Cancel `editor` requests because the current interaction schema does not preserve the editor behavior. Preserve request IDs and resolve or cancel pending dialogs on timeout, cancellation, or exit. Automations end with `human_input_required` when an interaction is needed. Ask is the default. A Cowoo extension intercepts Pi `tool_call` before execution, requests a separate approval per call, and permits execution only on Allow once. Full access requires explicit selection.

## 5. Test cases by engine

Use table-driven registry and launch tests for every entry below. Assert the engine ID, transport, executable, exact argument order, the precedence of executable overrides, and environment forwarding. Use fake SDKs or subprocesses for deterministic execution tests. Use protocol fixtures to exercise routing and behavior at the adapter boundary.

| Engine | Cases and expected results |
| --- | --- |
| Claude Code (`claude`) | Launch the SDK with the configured local `claude` executable and `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`. Preserve settings-file model loading and SDK refresh results. Resume the saved SDK session, persist a verified fork ID, and surface a resume failure without replacing the handle. Exercise permission approval and denial, image input, and filtering of child frames. |
| Codex (`codex`) | Launch `codex app-server` with `features.memories=false`. Read initial models from config, then refresh through paginated `model/list` while preserving visible IDs and default effort. Verify message-level, agent-level, and engine-level reasoning precedence and rejection of a stale explicit effort. Exercise native permission behavior, resume retry, and fork handle replacement only after `thread/fork` succeeds. |
| Antigravity (`antigravity`) | Launch `agy acp` with `AGY_CLI_DISABLE_AUTO_UPDATE=true`. Parse initial and refreshed `agy models` output while retaining model IDs and the existing default. Resolve the requested permission mode through the native ACP handshake. Treat an unconfirmed mode as a turn error before prompting. |
| OpenCode (`opencode`) | Launch `opencode acp`, request child-session updates, and verify child output stays out of the parent transcript. Refresh via `opencode models --verbose --refresh`. Preserve provider-qualified IDs, model variants, and context-window metadata. |
| Cursor CLI (`cursor`) | Launch `agent acp` and complete initialize, session creation, one prompt, and event streaming. Resume only when the server advertises an applicable method. Return the existing unsupported result from model refresh. |
| DeepSeek Harness (`deepseek_harness`) | Launch `dsh --profile acp` with user arguments following the preset, and assert the JSON-RPC handshake completes. Exercise permission request approval and denial through the generic ACP route, and confirm stop and child exit clear outstanding work. |
| CodeBuddy Code (`codebuddy`) | Launch `codebuddy --acp`. Exercise advertised native mode changes and confirm the server acknowledges the requested mode before prompt submission. Verify an unconfirmed mode stops the turn. |
| Custom ACP (`acp_custom`, `custom:<name>`) | Launch the legacy custom entry with the existing ACP preset arguments. Launch two named custom entries with distinct commands, arguments, and environments and verify they resolve independently through the ACP fallback. Exercise a server with no resume or fork support and verify a saved handle remains available for recovery. |
| Pi (`pi`) | Verify the registry resolves only `pi-rpc` and defaults to `pi`. Verify compatible custom builds, rejected incompatible prompt responses, provider-qualified discovery with duplicate bare IDs, cache preservation on failed refresh, and thinking-level validation after model selection. Verify text, tool, and image records, persistent session creation, valid resume, and recoverable failure for a missing file or foreign handle. Run the protocol and integration suites below. |

### Cross-engine integration and Pi RPC protocol tests

- Exercise thread and automation dispatch with injected adapters. Assert both use the persisted transport, thread interactions return to the originating adapter, and automation stops on human input. Verify existing model endpoint response shapes and unsupported discovery behavior.
- Upgrade a profile with active, archived, and global Pi agents, saved ACP sessions, custom launch settings, and unrelated ACP agents. Verify repeatable migration and recovery after interruption. Assert Pi launches only through RPC, old arguments are never passed to it, history remains readable, and the first RPC turn in a thread with an old session requires fresh-session consent. Verify the old handle remains archived after a successful RPC turn, a failed setup preserves it, and unrelated ACP agents keep their configuration and dispatch path.
- Run a fake Pi process with LF and CRLF, Unicode separators in quoted strings, split UTF-8 chunks, response interleaving, early settlement, a handled prompt, and retry between `agent_end` and `agent_settled`. Assert one terminal event and no duplicate output. Exercise malformed and oversized records, stdin backpressure, stderr output, missing responses, unexpected exit, and abort during an interaction.
- Run two Pi turns concurrently. Verify stdout and dialog responses remain isolated, a second writer receives a busy failure, and no branch can write to the parent's session file. Verify daemon restart reopens the expected file and delivers refreshed context. Exercise resume with a missing file, mismatched session header, and changed workspace.
- Verify scoped MCP with an authenticated daemon. Exercise memory, task handoff, browser tools when enabled, rejection of a mismatched or expired caller, and startup failure on a conflicting registration. Verify automation gets no Cowoo chat MCP and unsupported permission requests fail before a prompt is sent.

## 6. Delivery and release gates

1. **Extract the package.** Add characterization tests for the existing engines before moving protocol code. Update workspace dependencies and TypeScript references, preserve the Claude SDK binary exclusion, and verify production deployment includes the new compiled package. Start the staged daemon via the path used by the desktop bundle so workspace links cannot hide missing files. See [daemon staging script](../apps/desktop/scripts/stage-daemon-bundle.mjs).
2. **Implement Pi RPC.** Pass the fake protocol and dispatch suites, then verify model selection, thinking levels, images, persistent sessions, context refresh, and cancellation on a supported installed Pi version.
3. **Cut over Pi to RPC.** Complete the migration, scoped MCP, permission and interaction controls, and translations across all three desktop catalogs. Run an authenticated end-to-end smoke test on the packaged build covering agent creation, model refresh and selection, text and tool streaming, Cowoo memory, task handoff, browser MCP, cancellation, restart, and resume. Upgrade a profile with legacy Pi data and verify the migration cases above. Verify automation terminates if human input is required.

Run repository typecheck, lint, tests, and daemon staging before merging. Update the transport rules in `AGENTS.md` and the package, transport, and session descriptions in the technical architecture as the implementation lands. Release the cutover after the migration suite and authenticated packaged smoke test pass. [Cowoo technical architecture](./TECHNICAL_ARCHITECTURE.md)

## References

- [Pi RPC protocol](https://github.com/badlogic/pi-mono/blob/main/packages/coding-agent/docs/rpc.md)
- [Pi RPC commands](https://github.com/badlogic/pi-mono/blob/main/packages/coding-agent/docs/rpc-commands.md)
- [Pi MCP integration](https://github.com/badlogic/pi-mono/blob/main/packages/coding-agent/docs/mcp.md)
