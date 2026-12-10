# Cowoo Agent Work Awareness Design

> **Purpose**: Defines how agents inspect their own cross-thread work and how a Project Lead inspects project-wide progress without creating a second source of truth.

This document defines how agents become aware of work across all threads in a project without introducing a second source of truth. Work state is always derived on demand from existing records—thread timeline messages, handoff events, per-thread sessions, and attributed file changes. The conversation history remains the single source of truth. It defines two audiences: every agent's view of its own work, and the Project Lead's on-demand view of every agent's work.

---

## 1. Goals & Non-Goals

**Goals**

1. Let any agent, in any thread, see a bounded summary of the work it has done in other threads of the same project: last activity, latest contribution, open handoffs, and files it changed.
2. Keep that summary derived on read so it never drifts from the actual message, handoff, session, and file-change records.
3. Let an agent pull the details of its own prior work in a specific thread on demand.
4. Let the Project Lead see a bounded, derived view of every agent's work across all project threads on demand, so it can plan and route without polling transcripts.
5. Keep added context cost proportional to relevance: a small bounded index by default, full details only when requested.

**Non-Goals**

1. No maintained "progress ledger," separate Markdown progress file, or writable progress log. A writable progress artifact duplicates the timeline and drifts from it.
2. No proactive push, no cross-agent digest, and no notification-driven monitoring. Both the self view and the Lead view are pulled on demand; nothing is delivered in the background.
3. No reading of other agents' or the user's conversation content beyond the boundaries explicitly defined here: derived metrics, truncated latest-reply snippets, and the Project Lead's own-project public transcript reads.
4. No thread-scoped memory or competing store. This capability provides read-only projections over existing project records.
5. No change to per-thread session continuity. Within a thread, continuity already comes from the agent's resumed session; this design only bridges the cross-thread gap.

---

## 2. Design Principles

1. **Derive, never store.** Every field in the awareness view is computed at read time from authoritative records. There is no persisted projection to keep in sync.
2. **Chat history is authoritative.** "Progress" means the objective state inferable from records: what was published, what was handed off, and what files changed. Intent and next steps already live in the agent's latest messages and need no separate copy.
3. **Scoped reads.** An agent's own work view and detail reads are filtered strictly to the calling agent. The Lead's overview is filtered to the Lead's active project and never crosses project boundaries.
4. **Bounded by default, paged on demand.** Every overview returns the most recently active threads within a fixed field budget; details are fetched per thread with pagination.
5. **Pull over push.** Awareness is accessed on demand by the agent rather than injected into every turn, keeping base instructions stable and avoiding unnecessary context bloat.

---

## 3. Conceptual Model & Scoping

Cowoo already records every relevant fact during normal work. Work awareness is a **read-only derived view** over those records; it adds no producer and no new write path.

```mermaid
flowchart LR
  subgraph Turn["Active Agent Turn"]
    Self["Any Agent\n(Self Work Summary &\nOwn Thread Detail)"]
    Lead["Project Lead\n(Project Work Overview &\nCross-Thread Public Transcript)"]
  end

  subgraph Projection["Read-Only Derived View\n(Scoped by Agent & Project)"]
    Query["On-Demand Derivation\n(bounded & paginated)"]
  end

  subgraph Records["Authoritative Thread Records"]
    History["Public & Directed Messages"]
    Handoffs["Pending & Active Handoffs"]
    Sessions["Per-Thread Agent Sessions"]
    Changes["Attributed File Changes"]
    Meta["Thread & Project Status"]
  end

  Self --> Query
  Lead --> Query
  Query --> History
  Query --> Handoffs
  Query --> Sessions
  Query --> Changes
  Query --> Meta
```

### Authorization & Scoping Rules

* Every work-awareness request is scoped strictly to the calling agent's identity and active project established for that turn.
* Project-wide work overview and cross-thread transcript capabilities are available **only** to the project's currently designated Lead, checked on each request.
* Archived agents never run turns and cannot invoke work-awareness queries.

---

## 4. Derived Work Signals

| Fact | Authoritative Source | Rules |
| :--- | :--- | :--- |
| **Participated threads** | Thread sessions, authored or addressed messages, and incoming/outgoing handoffs | Union of all participation signals so recently dispatched turns appear immediately. |
| **Last activity in a thread** | Completed replies authored by the agent | Most recent completion timestamp (falling back to creation time if needed). |
| **Latest contribution** | Most recent message authored by the agent | Trimmed and truncated to a fixed snippet budget (~320 characters). |
| **Completed turns** | Completed replies authored by the agent | Count of successfully finished turns in that thread. |
| **Open incoming handoffs** | Handoffs addressed to the agent | Queued, pending-confirmation, or active handoffs waiting on the agent. |
| **Open outgoing handoffs** | Handoffs sent by the agent | Queued, pending-confirmation, or active handoffs waiting on a teammate. |
| **Changed files** | Attributed file edits by the agent in that thread | Total file count plus a bounded sample of changed paths. |
| **Thread metadata** | Project and thread state | Thread title, status (`idle`, `running`, `paused for guard confirmation`, `archived`), direct-chat flag, and project name. |

Archived projects and archived threads are excluded from default summaries unless archived threads are explicitly requested.

---

## 5. Work Awareness Capabilities

Four read-only capabilities are exposed. Self-work capabilities are available to every agent in both task threads and direct chats. Project-wide coordinator capabilities are available only when the caller is the project's designated Lead.

### 5.1 Self Work Summary (All Agents)

Returns a bounded, derived summary of the calling agent's work across threads in the active project.

* **Ordering**: Threads are ordered by the caller's most recent activity descending. The caller's current thread is included and identifiable so the agent can distinguish current work from other threads.
* **Bounds**: Defaults to **10 threads** (configurable up to **30**). Both total participated threads and returned thread count are always reported so truncation is explicit.
* **Archiving**: Excludes archived threads by default, with an option to include archived threads when needed.
* **Per-Thread Fields**: Thread ID, title, project name, thread status, direct-chat indicator, caller's last activity timestamp, completed turn count, truncated latest reply (~320 characters), open incoming handoff count, open outgoing handoff count, and changed file count with sample paths.

### 5.2 Own Thread Detail (All Agents)

Returns the calling agent's own history inside one participated thread, paged on demand.

* **Strict Self-Scoping**: Filtered exclusively to messages authored by or addressed to the calling agent; messages authored by or sent to other teammates are never exposed.
* **Reading Modes**:
  * **Outline**: One-line summary per own message showing turn index, role, status, and a truncated text preview.
  * **Recent**: Returns the latest `N` own messages.
  * **Range**: Returns own messages starting from a 1-based message offset.
* **Bounds**: Capped at **40 messages** per request, and never recursively expands nested referenced sessions.

### 5.3 Project Work Overview (Project Lead Only)

Returns a bounded, derived view of every participant's work across all threads in the Lead's project, enabling the Lead to coordinate and route without reading full transcripts.

* **Ordering**: Threads are ordered by latest participant activity descending; participants within each thread follow the same order.
* **Filtering & Bounds**: Can optionally filter to a single agent; defaults to **10 threads** (configurable up to **50**), always reporting total vs. returned thread counts.
* **Archiving**: Excludes archived projects and archived threads by default, with an option to include archived threads.
* **Per-Participant Fields**: Mirrors the self-work metrics computed per participant: agent ID and name, last activity timestamp, completed turns, truncated latest reply (~320 characters), open incoming/outgoing handoff counts, and changed file count with sample paths.

### 5.4 Cross-Thread Public Transcript (Project Lead Only)

Allows the Project Lead to read the public conversation (human messages and published agent replies) of any task thread in the current project.

* **Pagination**: Fixed at **8 published messages** per page, fetching the newest page first and paging backward chronologically.
* **Privacy Boundary**: Cross-thread reading covers task threads in the Lead's project only—never other agents' direct chats. Current-thread history remains readable to all participants in that thread (including the Lead's own direct chat). See [Thread Conversations, Agent Sessions, and Mention Routing](THREAD_CONVERSATION_DESIGN.md).

### 5.5 Authorization and Scoping

* Self-work detail requires that the calling agent actually participated in the requested thread.
* Coordinator capabilities verify the caller's current Lead role and active project on every request.
* Public transcript reading strictly honors the active turn's project scope and keeps teammates' direct chats private.
* Explicit referenced-session reads retain their own access policies.

---

## 6. Context Budget & Efficiency

1. **Pull-based, not upfront injection.** Awareness is delivered only through explicit on-demand inspection so base turn instructions remain lean and consistent.
2. **Bounded overview.** Both self and project overviews return fixed fields with ~320-character text caps and explicit thread limits, keeping cost predictable regardless of project size.
3. **Paged detail.** Own-thread detail caps at 40 messages; public transcript reads always return at most 8 messages per page.
4. **Optional single-line cue.** When an agent has actionable cross-thread items (such as an open incoming handoff or a thread waiting on a teammate), or when the Lead has active threads and open handoffs in the project, turn notes may include one brief line inviting a summary check—carrying counts only, never transcript content.
5. **No background cost.** Neither view is polled or pushed proactively. Tokens are spent only when an agent or Lead chooses to inspect.

---

## 7. Boundaries and Relationship to Other Capabilities

* **Explicitly Referenced Sessions** remain the mechanism for reading other threads or external sessions referenced by `@` in a message under their own access policy. Own-thread detail is intentionally narrower (self-authored or self-addressed only) and works inside any participated thread.
* **Per-Thread Native Sessions** already provide in-thread conversational continuity. Work awareness strictly bridges the cross-thread gap.
* **Agent Memory (`IDENTITY.md`, `MEMORY.md`)** remains agent-global. Work awareness is a derived read view and never introduces thread-scoped memory or a competing store.
* **Lead Distinction Is Capability-Only.** Self-awareness capabilities are identical for every agent. The Project Lead additionally receives the two project-scoped inspection capabilities—with no separate Lead context bloat and no background push channel.

---

## 8. Out of Scope (Future Extensions)

The same derived view can later support proactive digests, scheduled summaries, or dedicated progress dashboards, but those require separate product designs because they alter the delivery model, token budget, and notification behavior. Every capability defined here is strictly pull-based and read-only.
