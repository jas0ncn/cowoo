# Cowoo Agent Work Awareness Design

> **Scope**: `packages/shared`, `packages/daemon`

This document defines how agents become aware of work across all threads in a project without introducing a second source of truth. Work state is always derived from the existing records—Thread timeline messages, handoff events, per-thread sessions, and Git change attributions. The chat history is the single source of truth. It defines two audiences: every agent's view of its own work, and the project coordinator's on-demand view of every agent's work.

---

## 1. Goals & Non-Goals

**Goals**

1. Let any agent, in any thread, see a bounded summary of the work it has done in other threads of the same project: last activity, latest contribution, open handoffs, and files it changed.
2. Keep that summary derived on read so it never drifts from the actual message, handoff, session, and attribution records.
3. Let an agent pull the details of its own prior work in a specific thread on demand.
4. Let the project coordinator see a bounded, derived view of every agent's work across all threads on demand, so it can plan and route without polling transcripts.
5. Keep the added context cost proportional to relevance: a small bounded index by default, full details only when requested.

**Non-Goals**

1. No maintained "progress ledger" table, Markdown progress file, or `write_thread_progress` style write tool. A writable progress artifact duplicates the timeline and drifts from it.
2. No proactive push, no cross-agent digest, and no notification-driven monitoring. Both the self view and the coordinator view are pulled on demand; nothing is delivered in the background.
3. No reading of other agents' or the user's conversation content beyond the fields explicitly defined here: derived facts, truncated latest-text snippets, and the coordinator's own-project detail reads.
4. No thread-scoped memory or competing store. This design adds only read-side projections over existing records.
5. No change to the per-thread native session continuity. Within a thread, continuity already comes from the resumed engine session; this design only fills the cross-thread gap.

---

## 2. Design Principles

1. **Derive, never store.** Every field in the awareness view is computed at read time from existing rows. There is no persisted projection to keep in sync.
2. **Chat history is authoritative.** "Progress" means the objective state inferable from records: what was said, what was handed off, what changed in Git. Intent and next steps already live in the agent's latest messages and need no separate copy.
3. **Scoped reads.** An agent's own view and detail reads are filtered to the calling agent. The coordinator's view is filtered to the coordinator's project; it does not cross project boundaries.
4. **Bounded by default, paged on demand.** Every view returns the most recently active threads with a fixed field budget; details are fetched per thread with pagination.
5. **Pull over push.** Awareness is exposed as MCP tools the agent calls, not as per-turn injected content, so the per-turn system context and its prompt cache stay stable.

---

## 3. Architecture & Layer Boundaries

The daemon already persists every relevant fact. The awareness feature is a **read-side projection** over those tables; it adds no producer and no new write path.

```mermaid
flowchart LR
  subgraph Daemon["packages/daemon (Pure Node 24)"]
    Ledger["AgentWorkLedgerService\n(derived read-only queries)"]
    MCP["Cowoo MCP tool executor\n(caller-scoped)"]
    subgraph DB["cowoo.db (node:sqlite)"]
      Msg["messages"]
      Handoff["handoff_events"]
      Sessions["thread_agent_sessions"]
      Attrib["git_change_attributions"]
      Threads["threads / projects / agents"]
    end
  end

  subgraph Engine["Agent engine turn"]
    SelfTool["MCP: list_my_work /\nread_my_thread_work"]
    CoordTool["MCP (manager): list_project_work /\nread_agent_thread_work"]
  end

  SelfTool --> MCP --> Ledger
  CoordTool --> MCP
  Ledger --> Msg
  Ledger --> Handoff
  Ledger --> Sessions
  Ledger --> Attrib
  Ledger --> Threads
```

### Hard invariant alignment (`AGENTS.md`)

* The projection lives in `packages/daemon` and never imports `electron`.
* Caller identity (`agentId`, `projectId`, `threadId`) comes from the scoped MCP caller context established at turn start, the same context used for `create_agent` authorization. The service trusts only that context for scoping.
* The coordinator tools reuse the existing `isProjectManager` gate (`projects.manager_agent_id = caller.agentId`), the same single source of truth already used to authorize `create_agent`. No second "is Lead" flag is introduced.

---

## 4. Data Sources

| Fact | Source | Notes |
| :--- | :--- | :--- |
| Threads an agent participated in | `thread_agent_sessions`, `messages.sender_agent_id`, `messages.target_agent_id`, `handoff_events.from_agent_id`, `handoff_events.to_agent_id` | Union of all participation signals; `thread_agent_sessions` alone is insufficient because a turn can be dispatched before a session row is written. |
| My last activity in a thread | `messages` where `sender_agent_id = me` | `MAX(completed_at)` with `created_at` fallback. |
| My latest contribution | `messages` where `sender_agent_id = me` | Trimmed, truncated text of the most recent authored message. |
| My contribution count | `messages` where `sender_agent_id = me AND sender_type = 'agent' AND status = 'done'` | Covered by the existing partial index `idx_messages_agent_completion`. |
| Open incoming handoffs | `handoff_events` where `to_agent_id = me` | `status IN ('queued', 'pending_confirm', 'dispatched')`. |
| Open outgoing handoffs | `handoff_events` where `from_agent_id = me` | Same status filter; indicates the agent is waiting on a teammate. |
| Files I changed | `git_change_attributions` where `agent_id = me AND thread_id = thread` | Count and distinct `file_path` values; line ranges available for detail. |
| Thread metadata | `threads` joined to `projects` | Title, thread `status`, `direct_agent_id`, project name. |

Archived projects and archived threads are excluded from the index. Archived agents are never callers.

---

## 5. MCP Tool Contracts

Four tools are defined. The two self tools are registered for every agent on task threads and direct threads. The two coordinator tools are additionally registered only when `listCowooMcpToolsForCaller` resolves `isProjectManager`, matching the existing `create_agent` gating. All schemas are stable across turns so task-thread prompt caches remain intact.

### 5.1 `list_my_work`

Returns a bounded, derived summary of the caller's work across threads in the active project.

Input schema:

```jsonc
{
  "type": "object",
  "properties": {
    "limit": { "type": "integer", "minimum": 1, "maximum": 30 },
    "include_archived": { "type": "boolean" }
  },
  "required": []
}
```

Output (JSON text):

```jsonc
{
  "total_threads": 7,          // all threads the caller participated in
  "returned_threads": 5,       // bounded by `limit` (default 10)
  "threads": [
    {
      "thread_id": "…",
      "title": "Fix login redirect",
      "project": "Cowoo",
      "thread_status": "idle",          // idle | running | paused_guard | archived
      "direct": false,
      "my_last_activity_at": 1733600000000,
      "my_completed_turns": 4,
      "my_latest_text": "Pushed the redirect fix; tests pass.",  // truncated
      "open_incoming_handoffs": 0,      // tasks waiting on me
      "open_outgoing_handoffs": 1,      // tasks I am waiting on
      "my_changed_files": { "count": 3, "sample": ["src/auth.ts", "src/router.ts"] }
    }
  ]
}
```

Rules:

1. Threads are ordered by `my_last_activity_at` descending; the caller's current thread is included but flagged by `thread_id` equality with the caller context so the agent can recognize it.
2. `limit` defaults to `10`; `total_threads` and `returned_threads` are always present so truncation is explicit.
3. Text fields are trimmed and truncated to a fixed budget (for example 320 characters, matching `THREAD_PREVIEW_LENGTH`).
4. The response is JSON so engines can reason over fields without prose parsing.

### 5.2 `read_my_thread_work`

Returns the caller's own history inside one thread, paged.

Input schema:

```jsonc
{
  "type": "object",
  "properties": {
    "thread_id": { "type": "string" },
    "mode": { "type": "string", "enum": ["outline", "recent", "range"] },
    "start_message": { "type": "integer", "minimum": 1 },
    "limit": { "type": "integer", "minimum": 1, "maximum": 40 }
  },
  "required": ["thread_id"]
}
```

Rules:

1. Results are filtered to `sender_agent_id = me OR target_agent_id = me`; content authored by other agents or sent to them is not returned.
2. `outline` returns one line per own message: turn index, role, status, and a truncated text preview plus tool step names.
3. `recent` returns the latest `limit` own messages; `range` returns from `start_message` (1-based over the caller's own ordered messages).
4. Tool-step detail (names, status, truncated input/output) is included only for the caller's own messages.
5. Output mirrors the existing session-context dialogue formatting so agents see a familiar shape, and it never recursively expands nested session references.

### 5.3 `list_project_work` (coordinator only)

Returns a bounded, derived view of every agent's work across all threads in the coordinator's project, so the coordinator can see progress without reading transcripts.

Input schema:

```jsonc
{
  "type": "object",
  "properties": {
    "limit": { "type": "integer", "minimum": 1, "maximum": 50 },
    "agent_id": { "type": "string" },
    "include_archived": { "type": "boolean" }
  },
  "required": []
}
```

Output (JSON text):

```jsonc
{
  "total_threads": 12,
  "returned_threads": 8,
  "threads": [
    {
      "thread_id": "…",
      "title": "Fix login redirect",
      "thread_status": "running",
      "participants": [
        {
          "agent_id": "…",
          "agent_name": "FE",
          "last_activity_at": 1733600000000,
          "completed_turns": 3,
          "latest_text": "Pushed the redirect fix; tests pass.",  // truncated
          "open_incoming_handoffs": 0,
          "open_outgoing_handoffs": 1,
          "changed_files": { "count": 3, "sample": ["src/auth.ts"] }
        }
      ]
    }
  ]
}
```

Rules:

1. Threads are ordered by their latest participant activity descending; participants within a thread follow the same order.
2. Optional `agent_id` narrows the result to one agent; `limit` defaults to `10` and `total_threads` / `returned_threads` make truncation explicit.
3. Fields match `list_my_work` but are computed per participant instead of for the caller; text fields share the same truncation budget.
4. Archived projects and archived threads are excluded unless `include_archived` is set.

### 5.4 `read_agent_thread_work` (coordinator only)

Returns one agent's authored messages inside a thread in the coordinator's project, paged, so the coordinator can inspect how a task progressed when the derived index is not enough.

Input schema:

```jsonc
{
  "type": "object",
  "properties": {
    "thread_id": { "type": "string" },
    "agent_id": { "type": "string" },
    "mode": { "type": "string", "enum": ["outline", "recent", "range"] },
    "start_message": { "type": "integer", "minimum": 1 },
    "limit": { "type": "integer", "minimum": 1, "maximum": 40 }
  },
  "required": ["thread_id", "agent_id"]
}
```

Rules:

1. Results are filtered to `sender_agent_id = agent_id` within the given thread; the agent must be a participant of that thread and both must belong to the coordinator's project.
2. Output formatting mirrors `read_my_thread_work`; the coordinator sees the target agent's messages and tool steps, not other threads' content.
3. This is the one place where an agent's authored content is exposed to another agent. It is limited to the current project's coordinator, over the same timeline the human user already sees, and is gated by `isProjectManager`.

### 5.5 Authorization and scoping

* Self tools: `thread_id` must be a thread in the caller's project and one the caller participated in; otherwise the tool returns a scoped error such as `Thread is not part of your work history.`
* Coordinator tools: require `isProjectManager`; all rows are scoped to the coordinator's `projectId`. A non-manager caller receives `Only the current project coordinator may inspect project-wide work.`
* No cross-project reads. No reads of session references or external sessions through these tools; `read_session_context` and `search_session_context` retain their own authorization policy.
* The self tools never return the user's messages addressed to other agents nor other agents' replies. The coordinator tools intentionally expose per-agent authored content for coordination, bounded to the project as described above.

---

## 6. Token & Prompt-Cache Considerations

1. **Tool registration, not context injection.** Awareness is delivered through tool results so `buildAgentSystemContext` output does not change every turn. This preserves the prompt-cache stability the executor already maintains for task-thread tool schemas.
2. **Bounded index.** `list_my_work` and `list_project_work` return fixed field sets with truncated text and an explicit limit, so cost is predictable regardless of project size.
3. **Paged detail.** `read_my_thread_work` and `read_agent_thread_work` cap `limit` and require specific ids, so full history is never loaded implicitly.
4. **Optional single-line hint.** When the caller has actionable cross-thread items—an open incoming handoff, or another thread it is waiting on—the turn system notes may append one short line inviting a `list_my_work` call. The coordinator may receive a one-line count of active threads and open handoffs inviting `list_project_work`. Hints carry counts only, never transcript content, and are added by the existing `appendTurnSystemNotes` path outside the stable system context block.
5. **No background cost.** Neither view is polled or pushed by the daemon. The coordinator pays tokens only when it chooses to inspect; the human user can always ask it to.

---

## 7. Boundaries and Relationship to Existing Tools

* **`read_session_context` / `search_session_context`** remain the mechanism for reading explicitly referenced sessions under their own access policy. They are not reused for self-awareness because they reject the active thread and authorize by reference or `project_search`, which would either block self-reads or expose other content. `read_my_thread_work` is deliberately narrower: self-authored or self-addressed only.
* **Per-thread native sessions** already provide in-thread conversational continuity. This design only bridges the cross-thread gap.
* **Agent memory** stays agent-global (`IDENTITY.md`, `MEMORY.md`). Work awareness is a derived read view and does not introduce thread-scoped memory or a competing store.
* **Coordinator distinction is capability-only.** The self tools are identical for every agent. The coordinator additionally receives the two project-scoped read tools, gated by the existing `manager_agent_id` check. There is no separate Lead identity, no per-turn coordinator context injection, and no push channel.

---

## 8. Extension Points (out of scope here)

The same derived projection can later feed proactive digests, notifications, or a rendered dashboard, but those require their own design documents because they change the delivery model, token budget, and authorization. This document intentionally excludes them; every capability here is pull-based and read-only.
