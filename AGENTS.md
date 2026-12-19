# AGENTS.md — Cowoo Engineering & Collaboration Rules

This document is for Coding Agents working on the Cowoo repository. Read these rules before modifying any files, and consult [`docs/PRODUCT_DESIGN.md`](./docs/PRODUCT_DESIGN.md), [`docs/TECHNICAL_ARCHITECTURE.md`](./docs/TECHNICAL_ARCHITECTURE.md), and [`docs/STYLEGUIDE.md`](./docs/STYLEGUIDE.md) when touching core architecture, UI, or domain contracts.

---

## 1. Repository Context & Reference Boundary

* **Current Stage**: **Phase 1 (MVP Skeleton & Core Implementation)**.
* **Read-Only Reference**: `.tmp/orca` is a local read-only checkout of `stablyai/orca` (gitignored). You may inspect it for engineering patterns, but **never modify any file under `.tmp/`**, and **never copy Orca's heavy modules** (`node-pty`, `xterm.js`, SSH/WSL remote hosts, Mobile companion, Rust daemon, embedded browser) into Cowoo.

---

## 2. Hard Invariants (Non-Negotiable)

1. **Strict English-Only Repository Policy**
   * **All code, comments, UI source strings, documentation, test names, and git commit messages MUST be written in English.**
   * Use Conventional Commits for Git subjects: `type(scope): summary`. Omit `(scope)` for cross-package changes. Use a lowercase type such as `feat`, `fix`, `perf`, `refactor`, `style`, `test`, `docs`, or `chore`. Choose a concrete scope such as `desktop`, `daemon`, or `shared`, and write a concise English summary starting with an imperative verb. Example: `fix(desktop): preserve drafts when switching threads`.
   * Localized UI strings live in dedicated `i18n/locales/*.json` catalogs (`apps/desktop/src/shared/i18n/locales/` and `apps/website/src/i18n/locales/`). Every user-facing UI string added or changed in Electron Main, Renderer, or Website must update all 9 supported locale files in the same change — `en.json`, `es.json`, `id.json`, `ja.json`, `ko.json`, `ru.json`, `th.json`, `zh-CN.json`, and `zh-TW.json` — using matching keys and interpolation placeholders (keeping appropriate i18next plural variants where needed, e.g., `es.json` and `ru.json`).
2. **Strict Daemon & Electron Decoupling**
   * `packages/daemon` must remain a **pure Node.js (`>= 24`) process**. **Never `import 'electron'`** inside `packages/daemon` or `packages/shared`.
   * `packages/daemon` owns business state, engine process lifetime, SQLite access, Cowoo MCP Server, workspace/worktree operations, and handoff orchestration. `packages/agent-engine` owns Node.js launchers, protocol adapters, model discovery, and engine capabilities. `apps/desktop` (Electron Main + Renderer) is strictly a thin shell and UI layer.
   * Use asynchronous I/O APIs in the daemon whenever possible. Avoid synchronous filesystem and subprocess calls on request, streaming, and background-job paths because they block the daemon event loop. Keep synchronous `node:sqlite` work bounded, and run expensive operations off the event loop.
3. **Zero C++ Native Addons**
   * Use Node's built-in `node:sqlite` (`DatabaseSync` + WAL mode). **Never introduce `better-sqlite3`, `sqlite3`, `node-pty`, or any dependency requiring `node-gyp` / `electron-rebuild`.**
   * When using `@anthropic-ai/claude-agent-sdk`, keep its platform binaries excluded via `ignoredOptionalDependencies` in `pnpm-workspace.yaml` and always pass `pathToClaudeCodeExecutable` pointing to the user's installed `claude` CLI.
4. **Non-Invasive Agents & Native Auto-Memory Isolation**
   * Never hard-bind an Agent to fixed repository write permissions. The Project defines the workspace boundary; each Agent develops its scope and memory organically via `/learn` and Cowoo MCP.
   * When spawning underlying engine subprocesses, **always disable engine-native auto-memory per subprocess** without modifying the user's global CLI config files:
     * Claude Code: inject `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` into subprocess env.
     * Codex: pass `-c features.memories=false` on launch.
     * Preserve repository-level `CLAUDE.md` / `AGENTS.md` files (shared project conventions).
5. **Structured Mention Routing & Async Relay**
   * In a task thread, a human message wakes the first recipient in body order. Both a structured `<mention>@Agent Name</mention>` (plus legacy `<mention>@Agent Name<mention>`) and a known `@Agent Name` anywhere in prose can address an agent. The same rule applies to agent publications and opening messages. Send separate messages for separate assignments. Direct chats keep a fixed recipient.
   * Inter-agent handoffs must use **Async Relay** (enqueue handoff, return confirmation immediately so the caller finishes its turn cleanly). Never block an active agent waiting for another agent to finish.
   * Automatic handoffs must pass the **sliding-window consecutive handoff guard** for any unordered agent pair `(A, B)` since the most recent human message (`1m <= 4`, `10m <= 8`, `1h <= 16`). When tripped, pause and surface a human confirmation card—never silently drop or bypass the guard.
6. **Workspace & Git Safety Boundaries**
   * Keep `~/.cowoo/projects/{project_id}/workspace/` (repo symlinks) and `agents/` (agent memories) as sibling directories so code searches never scan or mutate other agents' memory files.
   * In Worktree mode, **never mount non-worktree repositories as writable symlinks inside a Thread workspace** to prevent accidental edits to the user's main branch.
   * Persist large thread handoff notes and temporary artifacts under `~/.cowoo/threads/{thread_id}/notes/`, **never inside user Git repositories**.
7. **Local Security & Credential Boundary**
   * Bind `cowoo-daemon` strictly to `127.0.0.1` (or a local Unix domain socket) and authenticate every HTTP, WebSocket, and MCP request with a high-entropy local token (`~/.cowoo/daemon.json` mode `0600`).
   * Never store or proxy third-party LLM API keys or OAuth tokens; rely solely on each local CLI's own authentication state.
8. **Isomorphic CLI / First-Class REST & O(1) MCP Surface** (see [`docs/COWOO_CLI_DESIGN.md`](./docs/COWOO_CLI_DESIGN.md))
   * Add new agent capabilities as **first-class Hono REST routes** in `packages/daemon`, explicitly register them in the **default-deny `AGENT_ROUTE_POLICIES` allowlist** (`packages/daemon/src/auth/`), and expose them under `packages/cli/src/commands/<domain>.ts`. **Do not grow the injected MCP tool catalog** beyond the constant 2-tool surface (`send_message` + `cowoo`).
   * Keep `packages/cli` (`@cowoo/cli`) a pure Node.js (`>= 24`) thin HTTP client with zero SQLite access, zero duplicated business logic, and zero C++ native addons. When `COWOO_TURN_TOKEN` is present, `@cowoo/cli` must **never** fall back to `~/.cowoo/daemon.json`.
   * Under `agent_turn` principals, derive caller identity strictly from the server-issued `TurnCredentials` token; unregistered `/api/*` routes must default to `403 Forbidden`.

---

## 3. Multi-Engine Adapter Rules

* Upper layers interact solely with `AgentEngineAdapter` and `UnifiedAgentEvent` (`session_init`, `thinking_delta`, `message_delta`, `tool_start`, `tool_end`, `permission_request`, `turn_complete`, `error`).
* Converge all engines onto four underlying transports:
  1. `claude-sdk` (`@anthropic-ai/claude-agent-sdk` + user's local `claude` binary)
  2. `codex-app-server` (`codex app-server` JSON-RPC 2.0 over stdio)
  3. `acp` (generic ACP JSON-RPC 2.0 over stdio + lightweight `dialect`, covering `agy acp` and custom ACP agents)
  4. `pi-rpc` (installed Pi CLI in native `--mode rpc`, using JSONL over stdio)
* Persist per-`(thread_id, agent_id)` `native_session_id` in SQLite and prefer native `resume` / `session/load` on subsequent turns.
* Account for multi-repo symlink roots by listing top-level directory names explicitly in system context (since `rg`/`glob` skip symlinks by default) and passing root git-check bypass flags where required (e.g., Codex `--skip-git-repo-check`).

---

## 4. Code Style, Naming & Verification

* **Formatting**: Run `pnpm format` before committing code changes and review the resulting diff before staging.
* **CLI Control-Flow Readability**: Inside `packages/cli`, always wrap `if` bodies in braces (no single-line `if () throw`, enforced by `oxlint` `curly: ["error", "all"]`), and leave a blank line between distinct logical branch blocks.

* **Concrete Domain Naming**: Never create generic dumping-ground files such as `utils.ts`, `helpers.ts`, `common.ts`, or `misc.ts`. Name modules after their concrete domain concept (e.g., `handoff-rate-limiter.ts`, `workspace-provisioner.ts`, `agent-memory-store.ts`).
* **Frontend Modularity & Primitives**: Follow [`docs/STYLEGUIDE.md`](./docs/STYLEGUIDE.md) strictly—keep every renderer file under `220` non-blank lines (enforced by `oxlint` `max-lines`), split UI by feature folder (`sidebar/`, `thread/`, `settings/`, `app-shell/`), and reuse CVA primitives from `apps/desktop/src/renderer/src/components/ui/` with `cn()`. Never build monolithic `App.tsx` components.
* **Single Source of Truth**: Define shared domain models, API payloads, and event schemas once in `packages/shared` using Zod. Never duplicate types across `daemon` and `desktop`.
* **Concise Comments**: Avoid obvious narration; write short 1-line comments only to explain non-obvious *why* decisions or edge-case traps.
* **High-Signal Tests**: Prioritize Vitest unit tests for stateful invariants and security/data boundaries (sliding-window rate limiter, async relay queue, MCP memory sandboxing, SQLite migrations, event normalization, worktree path safety). Avoid low-value tests for static UI copy or glue code.
* **Documentation Sync**: Any change to domain schemas, SQLite tables, MCP tool contracts, or handoff guardrails must update [`docs/PRODUCT_DESIGN.md`](./docs/PRODUCT_DESIGN.md) or [`docs/TECHNICAL_ARCHITECTURE.md`](./docs/TECHNICAL_ARCHITECTURE.md).
