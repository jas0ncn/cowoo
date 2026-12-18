# Thread Conversations, Agent Sessions, and Mention Routing

> **Purpose**: Defines the product model and behavioral contracts for Cowoo task threads, direct chats, public transcripts, mention routing, asynchronous relay, and agent-created threads.

The **public transcript** is the shared conversation visible to the user and readable across teammates. A **turn** is one execution by one agent, during which the agent may publish zero or more public messages—each independently readable and durable as soon as published. Each agent maintains its own **isolated session** per thread so teammates never leak raw internal reasoning or unaddressed chatter to one another.

```mermaid
flowchart LR
  User["User Message\n(Task Thread)"] --> Route["First Addressed @Agent\n(Body Order)"]
  Route -->|"1 Mention"| Single["Agent Executes Turn\n& Publishes Public Reply"]
  Route -->|"2+ Distinct Mentions"| Relay["First Agent Relays Each\nTeammate's Task Separately"]
  Relay --> Teammates["Each Mentioned Teammate\nWakes Asynchronously"]
  Relay --> OwnWork["First Agent Proceeds\nWithout Waiting"]
  Single --> Transcript["Public Transcript\n(8 Messages / Page)"]
  Teammates --> Transcript
  OwnWork --> Transcript
```

---

## 1. Public Transcript & Live Work Visibility

### 1.1 Transcript Access & Pagination

* **Current-Thread Transcript**: Available to every agent in both task threads and direct chats to inspect earlier conversation it did not see in its own session.
* **Cross-Thread Transcript (Project Lead Only)**: Allows the Project Lead to read the public conversation of any task thread within the same project (verified against the active Lead role and project on every call). Teammates' direct chats remain strictly private.
* **Fixed 8-Record Pagination**:
  * Both readers return up to **8 published messages per page** (fewer only when reaching the start of history).
  * Fetches the newest page first, presents each page chronologically (oldest to newest), and supports stable backward paging to the start of history with no gaps or duplicates—even across concurrent publications or equal timestamps.
* **Included vs. Excluded Content**:
  * Includes human messages (preserving readable attachment references for attachment-only messages) and every successfully published agent message, each carrying sender identity, publication time, and Markdown body.
  * Excludes internal thinking, raw tool arguments/results, intermediate native drafts, approval prompts, and synthetic routing notices.
  * Each publication counts as one record and may carry a `reply_to` ID pointing to a public message in this thread.

### 1.2 Live Working Indicators in Current-Thread History

* When an agent reads the current thread's history, Cowoo inserts ephemeral **agent working** markers indicating which teammates are actively running turns right now (showing the working agent and the exact triggering message ID).
* Each marker appears immediately after the public message that actually triggered its turn (whether a human message, a teammate publication, or a thread opening message), preserving that link even if the turn waited in a busy queue or retried.
* If an active agent's triggering message is older than the latest 8-message page, its working marker appears on the latest page referencing that trigger; on older pages, working markers appear beside their triggers.
* Markers are computed live per read, exclude the calling agent itself, exclude queued turns that have not started, and exclude finished or cancelled turns. They are never saved to permanent history and never appear in the Lead's cross-thread transcript view.

---

## 2. Composer & Human Mention Routing

1. **Structured & Prose Mentions**:
   * Selecting an agent from the composer `@` picker inserts a structured `@Agent Name` mention (supporting names with spaces and matching the longest complete name in the project roster).
   * Typing a known `@Name` anywhere in prose also addresses that agent and renders in the agent's color with an interactive contact card in both live and historical messages.
   * Both structured and prose mentions count in body order across human messages, agent publications, and opening messages. Mention examples inside inline code or fenced code blocks are ignored, and unknown names retain normal formatting.
2. **First-Recipient Rule**:
   * In a task thread, Cowoo routes a human message strictly to the **first addressed mention in body order**, validated against the active routable project roster (rejecting unknown, ambiguous, or archived targets with an actionable error).
   * Repeated mentions of the same agent count once when determining distinct recipients.
3. **Default Recipient & Direct Chats**:
   * For a follow-up without an explicit mention, the composer proposes the current default recipient as an editable structured mention before submission (requiring a selection when no default exists).
   * Prose such as `ask @Bob about it` addresses Bob directly.
   * A **direct chat** always routes to its fixed agent, accepts ordinary messages without a mention, and cannot wake third-party agents.
4. **Single-Commit Persistence & Queueing**:
   * Cowoo saves each desktop message once on acceptance. If the recipient is busy, Cowoo attempts native steering in send order, including OpenCode v2 ACP `_session/steering` when advertised. Accepted follow-ups share the current turn. Rejected input waits for a new turn. The original trigger remains stable across follow-ups.
   * The resolved first recipient, ordered distinct additional mentions, attachments, and turn options are preserved through queueing, retries, and agent renames after acceptance. Reloading or browsing history never replays routing.
   * Mention-based routing is the sole dispatch mechanism in task threads (with no separate assignee bar or legacy dispatch-mode setting).

---

## 3. Session Context & Multi-Recipient Relay

### 3.1 Per-Turn Orientation & User-Visible Output Rule

* Each agent keeps an isolated session per thread and receives fresh orientation on every turn (including resumed sessions): its own identity, the thread's title and identifier, and currently contactable teammates (adapted in direct chats where no routable peers exist).
* **Strict User-Visible Output Rule**: Only messages explicitly published by the agent reach the user and the public transcript. Internal assistant reasoning or unshared final answers are never delivered to the user. An agent publishes any outstanding user-facing result before finishing. When another agent has already answered and no further work remains, the recipient may finish silently. If a user-triggered turn finishes without calling `send_message`, `send_to_peer`, or `close_discussion`, Cowoo starts one non-recursive completion-check turn for the same agent so a forgotten plain-text answer can be published; the agent may still choose to end without sending if no reply is needed.
* **Replies and follow-ups**. Group publications link to the original trigger by default. Agents can set `send_message.reply_to` to a different public message in the destination thread. A link carries no routing effect. Incorporate clarifications into the relevant deliverable and send a separate linked response for each independent request or progress question. Mention a teammate only when the result requires further action.

### 3.2 Multi-Recipient Relay Instruction

When an original human message in a task thread addresses **two or more distinct agents**, Cowoo wakes **only the first mentioned agent** and gives that recipient explicit relay guidance for that turn (preserving this condition through queueing and retries, while never applying it to single-target messages, repeated mentions of one agent, or agent-originated relays):

* First identify the work the user assigned to each other mentioned teammate.
* Relay each teammate's assignment in a **separate published message** placing only that teammate's structured `@Agent Name` first, including the specific task, constraints, dependencies, and expected result while omitting unrelated parts of the request.
* Mention people referenced merely as background context without `@` so they are not accidentally woken.
* Send all teammate assignments before starting its own work, then begin its own part immediately without waiting for their replies.

**Example**: Suppose the user asks `@Alice` to implement pagination, `@Bob` to test timestamp ties, and `@Carol` to review Bob's previous test notes. Only Alice starts. Alice publishes:
1. `@Bob Test older-page retrieval when messages share a timestamp. Check for omissions and duplicates.` (wakes Bob)
2. `@Carol Check whether Bob's previous pagination test notes still apply and identify any updates.` (wakes Carol alone)

After sending both relays, Alice immediately begins implementing pagination while Bob and Carol work asynchronously in parallel. Each recipient receives the sender identity, source message link, and full relay body, and can read the public thread if broader context is needed.

---

## 4. Publishing & Asynchronous Delivery Guardrails

* **Multiple Publications & Idempotency**: During a turn, an agent may publish multiple nonempty Markdown messages. Each publication is immediately visible and durable upon commit; retries return the original message ID. In the current thread, consecutive identical sends from the same agent, turn and reply target reuse the first publication and its deliveries, even across different tool call IDs.
* **Single-Wake Rule per Agent Publication**: In a task thread, an agent publication inspects only the **first agent mention in body order** and enqueues at most **one** teammate wake-up. Invalid or self-directed first mentions are rejected before publishing. Any later mentions in the same message remain visible prose references with no routing effect.
* **Asynchronous Non-Blocking Delivery**: Teammate wake-ups are queued asynchronously so the sender receives immediate confirmation and continues or finishes its turn without blocking. When the recipient already has an active turn, Cowoo attempts native steering into that turn; an accepted injection consumes the queued handoff, while a rejected or incompatible delivery waits for the recipient's next turn. Committed pending deliveries resume automatically after app restarts, even if the sending agent later fails or cancels.
* **Consecutive Handoff Frequency Guard**: For any unordered pair of agents `(A, B)` since the most recent human message, automatic handoffs are bounded by a sliding-window guard:
  * **1 minute**: maximum **4**
  * **10 minutes**: maximum **8**
  * **1 hour**: maximum **16**
  When a publication hits this guard, the published message remains visible in the transcript while delivery pauses for **human confirmation**. Inline **Approve** and **Cancel** controls appear directly on the affected mention; human approval resumes delivery cleanly without generating synthetic chat messages.
* **Native Output & Failure Visibility**: Native assistant text never leaks onto the public transcript. Operational failures and cancellations remain visible with retry controls, and time-to-first-reply is measured at the first committed publication.

---

## 5. Agent-Created Threads

Agents can create a new task thread from within either a task thread or a direct chat—subject to strict authorization and routing rules:

* **Explicit User Authorization**: The user must explicitly ask to create a new Cowoo thread. Casual suggestions, prior permission earlier in the transcript, or requests relayed by another agent never authorize thread creation.
* **Inputs & Defaults**: Accepts a nonempty title (up to **120 characters**) and an optional ordered list of up to **20 opening messages**. The new thread inherits the active project's workspace defaults with fresh agent sessions.
* **Independent Opening-Message Routing**:
  * Each opening message independently applies the **first-mention-only wake rule** (using both structured and prose mentions in body order).
  * Cowoo never splits one message into multiple dispatches or falls through to later mentions, and opening messages do not receive the multi-recipient relay instruction reserved for human messages.
  * To launch work by multiple teammates, the creating agent supplies one opening message per assignment (plus optional context-only messages without `@` mentions).
  * Omitting opening messages creates a thread containing only the origin notice.
* **Provenance Notice & Bidirectional Links**:
  * A permanent Cowoo system notice appears at the top of the new thread (e.g., _"Created from a direct chat with Lead"_), linking directly back to the source thread without copying source conversation history and without consuming a slot in the 8-record transcript.
  * Thread creation returns an internal thread link so the creating agent can share `[thread title](link)` in the source conversation. Both formatted links and bare internal links resolve cleanly for one-click navigation inside the app.
  * Creating a thread leaves the user's current view undisturbed, and retrying an interrupted creation returns the existing thread without duplicate messages or wake-ups.

---

## 6. Visual Grouping, Activity Summaries & Stop Control

* **Publication order**. Adjacent replies from the same agent share one avatar and name, with a separate bubble and actions per message. The unread divider starts a fresh header. Historical exact duplicates are folded unless needed for a reply, quote or pending confirmation. Reply previews link back to the source without nesting earlier previews. Pending guard approvals stay accessible on the affected publication. The live activity rows sit after all publications. The first publication of a successful turn carries its completion summary and unread checkpoint. A standalone failure or cancellation uses completion time.
* **Turn Activity Summary**:
  * Every turn with public replies or visible activity displays one localized summary line.
  * **While active**: Shows the current activity or thinking label alongside a live elapsed timer starting from `0s` (e.g., `Thinking · 0s`).
  * **When finished, failed, or cancelled**: Freezes the duration and shows compact activity counts—covering file edits, commands run, and memory updates (e.g., `Edited 3 files · Ran 2 commands · Updated memory · 12s`).
  * Completed turns have no expandable historical execution-trace panel; detailed live activity clears once the turn ends.
  * Successful turns that produce no public message, no visible activity, and no pending confirmation are hidden; errors, cancellations, and pending guard confirmations always remain visible.
* **Stop Control**: While a turn is active, the agent message header displays only the accessible **Stop** button (preserving cancellation failure feedback if stopping fails) and hides it once the turn ends—with no duplicate header timer or completion badge.

---

## 7. Size Boundary

The **8-record page limit** bounds the number of messages returned per page, while returning each message's complete published Markdown text. Bounding total character count per page would require an explicit continuation mechanism so agents can retrieve the remainder of very long publications.
