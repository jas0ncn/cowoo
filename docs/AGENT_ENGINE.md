# Cowoo Agent Engine Design

Cowoo follows a **Bring-Your-Own-Agent (BYOA)** model that connects local AI coding and reasoning engines into a single collaborative workspace while keeping credentials, memories, and execution boundaries under the user's control.

---

## 1. Product Goals & Capabilities

* **Mix Engines by Role**: Each agent in a Project can run on the engine that fits its role best (for example, one role on Claude Code and another on Codex or Pi).
* **Zero Vendor Lock-In**: Cowoo owns each agent's identity, durable project memory, and thread history, so switching an agent's underlying engine preserves its accumulated knowledge.
* **Unified Experience**: Regardless of which engine powers an agent, users get consistent streaming replies, collapsed execution traces, permission cards, clarifying questions, model/effort selectors, and session continuity.

---

## 2. Supported Engines & Discovery

Cowoo supports major local AI engines alongside extensible custom engines:

* **Built-in Engines**: **Claude Code**, **OpenAI Codex**, **Antigravity**, **OpenCode**, and **Pi**.
* **Custom Engines**: Any user-configured ACP-compatible agent with custom launch commands and environment settings.

### Managed Engines & Version Resolution

In **Settings → Agent Engines**, users can inspect each engine's availability, active executable, and version independently of sign-in status:

* **Managed Installation & Updates**: Users can install, update (when Cowoo can verify the source; otherwise manual update instructions are shown), or uninstall Cowoo-managed engine copies. Installation and update progress remains visible across settings visits, and updates preserve active files while running tasks finish.
* **Custom Path Override**: Users can point any engine to a specific local executable path; clearing the override restores normal discovery.
* **Selection Precedence**: Health checks, model discovery, quota checks, and agent turns resolve the engine executable in order: **Custom Path Override → Selected Managed Version → Standard Local Discovery**.

---

## 3. Authentication & Quota Visibility

* **Local CLI Auth Only**: Cowoo never stores, manages, or proxies third-party LLM API keys or OAuth tokens. Each engine relies solely on the user's existing local authentication state.
* **Account & Usage Management**: In **Settings → Agent Accounts**, users can sign in, sign out, refresh account status, and view usage and quota snapshots per engine.

---

## 4. Model Discovery & Reasoning Effort

* **Capability-Aware Controls**: Engines report their supported capabilities—including model discovery, image attachments, session resume/branching, and enforceable permission modes—which may vary by installed engine version, configuration, or selected model.
* **On-Demand Refresh**: Users can refresh an engine's model catalog explicitly. If a refresh fails, Cowoo keeps the last known catalog and surfaces an actionable error.
* **Provider-Scoped Models**: When an engine (such as Pi) exposes identically named models across multiple providers, Cowoo preserves each provider/model distinction.
* **Reasoning Effort Validation**: When a user selects a reasoning or thinking effort, Cowoo validates it against the selected model's supported levels. If no model is explicitly selected, the engine's default applies; if an explicit choice is no longer valid, the turn stops cleanly and prompts the user to re-select.

---

## 5. Turn Execution, Continuity & Branching

```mermaid
flowchart LR
  Prompt["User Message or @Mention"] --> Context["Assemble Identity, Memory & Workspace Map"]
  Context --> Session{"Existing Agent Session?"}
  Session -->|Yes| Resume["Resume Native Session"]
  Session -->|No / Branch| Seed["Start Fresh Session (Seeded if Branched)"]
  Resume --> Run["Stream Output & Tool Trace"]
  Seed --> Run
  Run --> Pause{"Approval or Question?"}
  Pause -->|Yes| Card["Pause & Show Inline Interaction Card"]
  Card -->|User Responds| Run
  Pause -->|No| Done["Turn Complete"]
```

### Key Behavioral Rules

* **Session Continuity**: Each `(Thread, Agent)` pair retains its own persistent session across turns so agents remember prior work without re-reading the entire history. If a session becomes missing, incompatible, or busy, Cowoo surfaces a recoverable failure flow rather than silently losing context.
* **Thread Branching**: Branching a thread starts a fresh session for the agent, seeded only with completed conversation text up to the selected message (user messages addressed to that agent and its completed replies—excluding tool traces, images, and unfinished messages).
* **Automations**: Scheduled or background automations run in temporary isolated sessions without access to interactive Cowoo chat tools.
* **Queueing & Cancellation**: Promoting a queued turn cancels the active turn and starts the promoted item immediately. Cancelling an active turn stops the running engine cleanly.

---

## 6. Workspace Context & Auto-Memory Isolation

* **Turn Context**: On each turn, Cowoo supplies the agent with its identity, durable memory index, project roster, explicit workspace folder mounts (important for multi-repository projects), and instructions.
* **Shared Conventions Preserved**: Repository-level instruction files (`CLAUDE.md`, `AGENTS.md`) remain active for every agent working in the repository.
* **Native Auto-Memory Isolation**: Whenever Cowoo runs an engine, it disables that engine's built-in automatic memory for that run without modifying the user's global CLI configuration. All learned knowledge is stored in Cowoo's own per-agent Markdown memory so agents stay portable across engines.

---

## 7. Permissions & Scoped Cowoo Tools

* **Ask by Default**: Agents default to an ask-first permission posture. Allowing broad or full access requires explicit user selection.
* **Structured Interactions**: Tool approval requests and agent questions (choices, confirmations, and text inputs) pause the turn and surface inline cards in the Thread (or in connected remote channels). Unsupported rich editor prompts are cancelled cleanly rather than leaving a turn stuck, and unattended automations exit cleanly with an input-required status if human input is needed.
* **Turn-Scoped Credentials & Readiness**: Interactive turns receive a short-lived, turn-scoped authorization limited to Cowoo's memory, work-awareness, and (when enabled) browser tools. Credentials are never exposed to child commands launched by tools or saved into session history, and if required Cowoo or browser tools fail readiness checks, the turn stops early with an actionable message.
