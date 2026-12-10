# AgentEngine Package and Pi RPC Integration

`packages/agent-engine` owns engine definitions and protocols, and native Pi RPC is the transport for the built-in Pi engine.

## 1. Package boundaries

| Layer | Responsibilities |
| --- | --- |
| `@cowoo/shared` | Own cross-process Zod schemas for engine and transport identifiers, model catalogs, permission modes, unified events, and interaction responses. |
| `@cowoo/agent-engine` | Private Node.js workspace package that owns engine definitions, model discovery, reasoning policies, adapter factories, CLI launch behavior, and wire protocols. |
| `@cowoo/daemon` | Own configuration, threads, automations, SQLite, workspaces, Cowoo MCP authorization, quota snapshots, and log persistence. Supply adapters with per-turn input and necessary callbacks. Coordinate cancellation and daemon shutdown. |
| `apps/desktop` | Consume daemon APIs to show availability, model and permission options, streamed output, and interactions. |

Dependencies flow from `daemon` to `agent-engine` to `shared`. Adapters receive plain data and narrow callbacks. The daemon assembles scoped MCP launch specifications and persists quota or diagnostic updates. Adapters deliver those specifications through each engine's protocol and emit normalized updates through the callbacks.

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

An engine definition gives the default executable and transport, model discovery hooks, reasoning policy, and capabilities. Capabilities cover model discovery, image input, session resume and fork, and enforceable permission modes. Capability resolution can depend on the installed version, configuration, or model. CLI probing reports the executable and version independently of authentication and model discovery.

`AgentEngineAdapter` keeps `runTurn(input)` and `respondInteraction(requestId, response)` as its primary interface and emits `UnifiedAgentEvent`. Threads and automations use the same adapter factory and route by the agent's stored transport. The originating adapter receives each interaction response. Promoting a queued turn cancels the active turn and starts the promoted item.

`GET /api/models` serves initial catalogs and `POST /api/models/:engine/refresh` performs explicit discovery. Discovery uses the per-engine sources, defaults, and model identifiers for Claude Code, Codex, Antigravity, and OpenCode. Codex applies its reasoning precedence and validation. Custom ACP engines use their configured commands, arguments, and environment.

The Pi engine keeps the `pi` engine ID and **Pi** display name, uses the `pi-rpc` transport, and defaults to the installed `pi` executable. Generic ACP remains available for other engines.

### Managed engine selection

The daemon's settings store records the installed managed version independently of any executable override. Probes, model refresh, quota requests and turn input use the configured override first, then the selected managed version, then normal engine discovery. On Windows, supported npm shims resolve to a package-declared entry point. The shell never interprets the engine's launch arguments. Installing a missing engine can select its managed version if the user has no explicit override. Updates keep the previous files while tasks can still use them. See [technical architecture](./TECHNICAL_ARCHITECTURE.md) for the operation API and lifecycle.

## 3. Pi RPC execution

### Process and events

Start one Pi process per active turn in the daemon-resolved workspace. Launch `pi --mode rpc` with an argument array. A dedicated JSONL client splits UTF-8 records on LF, matches command responses by string ID, and subscribes to events before sending `prompt`. Bound record size, outstanding requests, and command wait times. Honor stdin backpressure, keep draining stdout, and use stderr for diagnostics. Report protocol, exit, and timeout failures without exposing raw records or configuration values.

A successful `prompt` response acknowledges acceptance, queuing, or extension handling. Finish a `handled` prompt directly and wait for `agent_settled` for a started run. `agent_end` may precede automatic recovery. Normalize text, thinking, and tool updates in order, correlate tool results by `toolCallId`, reconcile streamed and final message content, and surface the final provider error. Send `abort` on cancellation, close stdin, and escalate termination within a fixed bound. Reap all active Pi processes on daemon shutdown. Reuse existing image validation and size limits before encoding the supported MIME type and Base64 data for Pi.

### Models and sessions

Use a short-lived RPC process for `get_available_models` on explicit refresh. Encode each model as reversible `provider/modelId`, splitting at the first slash and preserving models with identical IDs across providers. The initial catalog may be empty and the UI should indicate how to refresh it. Keep the last successful in-memory result when a refresh fails and return the error. Apply the selected model before querying `get_available_thinking_levels` to validate an explicit effort. A missing model choice can use Pi's selection. An invalid explicit choice ends the turn with a message that identifies what the user needs to select again.

Store persistent Pi sessions under a Cowoo-managed thread directory scoped by agent. Use a versioned handle with the Pi session ID and a path relative to that directory. Check directory ownership, file existence, and the session header before resume, then verify what Pi opened through `get_state`. Persist a new handle only once the file is usable and its identity is confirmed. Route missing, incompatible, or busy sessions through the recoverable failure flow. A Pi branch opens its own native session and seeds the first prompt with completed Cowoo text through the selected message. The agent receives its replies and user messages addressed to it. Tool steps, images, and unfinished messages stay out of the seed. Use temporary sessions for automations.

### Context

Assemble identity, memory index, roster, workspace mounts, and instructions on each turn. Prefer a restricted context file passed through `--append-system-prompt`. Native auto-memory stays isolated per agent while repository instructions still load.

### Cowoo MCP and permissions

An explicitly loaded Cowoo extension registers the turn's stdio shim through `registerMcpServer`. Prevent collisions with user-configured servers and verify the expected tools are callable through the intended registration before sending the user prompt. Apply the same readiness check to browser tools when enabled. End setup with an actionable error if required tools are unavailable. Automations run without Cowoo chat MCP.

The stdio shim uses the daemon bearer token and sends caller fields in the request body. Pi uses a turn-scoped credential limited to MCP routes. The daemon binds the credential to the project, thread, agent, and source message and revokes it when the turn ends. Keep credentials out of command arguments, session files, and diagnostics, and prevent child processes launched by model tools from inheriting them.

Map extension `select`, `confirm`, and `input` dialogs to Cowoo interactions. Cancel `editor` requests because the interaction schema does not preserve editor behavior. Preserve request IDs and resolve or cancel pending dialogs on timeout, cancellation, or exit. Automations end with `human_input_required` when an interaction is needed. Ask is the default. A Cowoo extension intercepts Pi `tool_call` before execution, requests a separate approval per call, and permits execution only on Allow once. Full access requires explicit selection.

## References

- [Pi RPC protocol](https://github.com/badlogic/pi-mono/blob/main/packages/coding-agent/docs/rpc.md)
- [Pi RPC commands](https://github.com/badlogic/pi-mono/blob/main/packages/coding-agent/docs/rpc-commands.md)
- [Pi MCP integration](https://github.com/badlogic/pi-mono/blob/main/packages/coding-agent/docs/mcp.md)
