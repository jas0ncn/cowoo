# Thread Discussions (Discuss)

> **Purpose**: Defines the product model, behavioral contracts, guardrails, and timeline UX for internal multi-agent discussions inside a Cowoo task thread.

A **thread discussion** lets teammates collaborate privately behind a single timeline card before surfacing one clear conclusion to the user. Instead of flooding the public transcript with dozens of intermediate back-and-forth handoffs, agents coordinate asynchronously via peer-to-peer messages inside the discussion, remain inspectable on demand while active, and atomically publish a single final summary when the discussion closes.

```mermaid
flowchart LR
  Trigger["Multi-Agent Task\n(2+ Teammates)"] --> Start["cowoo discussion start\n(Open Single Active Group)"]
  Start --> Peer["cowoo discussion send\n(Async P2P & Auto-Join)"]
  Peer -->|"Need User Input"| UserMsg["send_message\n(Pauses Heartbeat)"]
  UserMsg -->|"User Replies"| Peer
  Peer -->|"All Idle & Not Waiting"| Heartbeat["Stall Heartbeat\n(Wakes Initiator)"]
  Heartbeat --> Peer
  Peer -->|"Work Complete"| Close["cowoo discussion close\n(Atomic Close + Purge P2P)"]
  Close --> Timeline["Single Final Summary\non Public Transcript"]
```

---

## 1. Motivation & Core Product Model

1. **Solving Timeline Noise Without Splitting Context**:
   * In a busy task thread with three or more active agents, public handoffs quickly overwhelm the conversation timeline, burying questions that need human input and obscuring the final answer.
   * A thread discussion folds intermediate teammate coordination into a dedicated **Discussion Card** on the timeline while preserving the user's shared thread workspace and each agent's existing thread session.
2. **Task-Thread Scoped & Single Active Group**:
   * Discussions are available only in active **task threads** (never in direct chats, hidden threads, or archived threads).
   * At most **one non-closed discussion** may exist in a thread at any given time. Because only one discussion can be active per thread, discussion commands operate implicitly on the thread's active discussion without juggling discussion identifiers.
3. **Shared Sessions (No Session Isolation)**:
   * Participation in a discussion does not fork or isolate an agent's underlying engine session. Each teammate continues using its existing per-`(thread, agent)` session so it retains full context of the thread, files, and earlier user instructions.
4. **Dynamic Membership & Lightweight Initiator**:
   * Any agent in a task thread may start a discussion (recommended whenever **2 or more agents**, including the initiator, need to collaborate).
   * Sending a peer message to any project teammate outside the current group automatically brings that teammate into the discussion.
   * The agent that opens the discussion is recorded as the **initiator** without privileged permissions: any participant may invite teammates or close the discussion. The initiator role exists solely as the default target for stall-recovery heartbeats.

---

## 2. Discussion Lifecycle & Agent Commands

When inside an active task thread turn, agents use four `cowoo discussion` CLI commands through the `cowoo` CLI (shell or MCP bridge) alongside `send_message`:

1. **`cowoo discussion start --topic "<topic>" [--participants "<Name1>,<Name2>"]`**:
   * Opens a discussion in the current thread with a short topic and optional initial teammate names, returning the active discussion metadata.
   * Idempotent: if an active discussion already exists in the thread, calling `start` joins the caller and returns the existing discussion without creating a duplicate.
   * Opening a discussion does not automatically wake listed teammates; work begins when messages are sent via `cowoo discussion send`.
2. **`cowoo discussion send --to "<Agent Name>" "<message>"`**:
   * Sends an asynchronous peer-to-peer message to another active teammate in the same project. Use `--stdin` or `--file` for multiline messages. Self-directed or unknown targets are rejected.
   * Automatically adds both sender and recipient to the discussion roster if not already present, immediately returns delivery confirmation without blocking the sender's turn, and attempts native steering into the recipient's active turn when it is steerable; rejected or incompatible deliveries wait for the recipient's next turn.
   * Internal P2P messages never appear as top-level public messages in the thread timeline.
3. **`cowoo discussion read [--before <cursor>] [--limit <n>]`**:
   * Reads recent internal P2P messages and current live working teammates for the active (non-closed) discussion.
   * Enables newly added teammates and heartbeat-resumed agents to catch up on internal context before replying or closing.
4. **`cowoo discussion close "<final summary>"`** *(Atomic Close & Single Summary)*:
   * Any participant may run `cowoo discussion close` with the final user-facing summary once the group's work is complete. Use `--stdin` or `--file` for multiline summaries.
   * Closing and publishing are **atomic and first-caller-wins**: the first member to close transitions the discussion to `closed`, publishes its `summary` once as a formal public message on the thread timeline, cancels remaining queued P2P deliveries and heartbeat timers, and purges internal P2P records.
   * Any concurrent or subsequent `close` call by another teammate receives an `already_closed` confirmation without publishing a duplicate summary.
5. **Preserving `send_message` for Human Communication**:
   * Whenever an agent needs to ask the user a question, request clarification, or share an urgent user-facing update during an open discussion, it continues to use `send_message` directly.

---

## 3. Ephemeral Storage & Live Peek Visibility

* **Inspectable While Active**:
  * While a discussion is open, internal P2P messages are held transiently so teammates can catch up, daemon restarts can resume queued deliveries, and the user can click the Discussion Card to **peek** at the live read-only peer conversation (`Sender → Recipient`).
* **Purged Upon Close**:
  * As soon as `cowoo discussion close` completes (or the user force-closes the discussion), all internal P2P message bodies are permanently deleted from Cowoo storage and cleared from the client peek drawer.
  * Only lightweight card metadata (topic, participating agents, duration, internal message count, and the link to the final public summary message) remains on the timeline.

---

## 4. Stall-Recovery Heartbeat & Human-Waiting Semantics

To prevent an unfinished discussion from stalling silently when an agent crashes, aborts, or forgets to pass the baton:

* **Stall Detection**:
  * Whenever a turn finishes in a thread with an open discussion, Cowoo checks whether all teammates are idle, no P2P or handoff deliveries are queued, no permission or guard prompt is pending, and the discussion is not waiting for the user.
  * After a short debounce delay (20 seconds), Cowoo triggers a **stall heartbeat** that wakes the discussion initiator (falling back to the most recently active participant if the initiator is archived or unavailable) with instructions to inspect `cowoo discussion read` and either continue delegating via `cowoo discussion send`, ask the user via `send_message`, or wrap up via `cowoo discussion close`.
* **Human-Waiting Pause**:
  * If a participant uses `send_message` to address the user directly (without handing off to another agent), or if an execution pauses on a pending permission or guard confirmation, the discussion transitions to a **waiting for you** state and suspends heartbeat wake-ups until the user responds.
* **Bounded Retries & Restart Recovery**:
  * Stall heartbeats are capped (maximum **5** consecutive automated nudges) to avoid runaway token spend; if the group still stalls afterward, Cowoo pauses automatic wake-ups and surfaces the status for user intervention.
  * When a discussion-woken turn finishes successfully without sending a peer message (`cowoo discussion send`), calling `send_message`, or closing the discussion (`cowoo discussion close`), Cowoo automatically triggers one completion-check turn for the same agent to publish any missing response or explicitly decide no message is needed. The fallback does not recurse if that turn also ends without a tool call.
  * On daemon restart, any active discussions automatically drain pending queued P2P messages or resume stall-heartbeat scheduling.

---

## 5. Safety Guardrails & User Controls

* **Anti-Loop Rate Guardrails**:
  * Internal `cowoo discussion send` exchanges are guarded per unordered agent pair by `1m <= 10`, `10m <= 20`, and `1h <= 60` combined peer-message and public-handoff exchanges since the last human message or guard approval, plus a per-discussion P2P message cap (**100** messages per approval cycle).
  * When a guardrail triggers, P2P delivery pauses (`paused_guard`) and the Discussion Card surfaces inline controls allowing the user to **Approve & Continue** or **Request Summary**. Approval starts a fresh guard cycle so subsequent messages do not require approving one by one.
* **User Intervention at Any Time**:
  * **Peek**: Expand or collapse the live read-only peer feed while the discussion is active.
  * **Interject**: Send a normal message in the thread composer (resetting wait/heartbeat counters).
  * **Request Summary**: Ask an active teammate to wrap up immediately via `cowoo discussion close`.
  * **Stop / Force Close**: Abort active discussion turns, close the discussion, and purge internal P2P messages without waiting for a summary.

---

## 6. Timeline Presentation

* **Active Discussion Card**:
  * Displays the discussion topic, status indicator (working / waiting for you / paused by guard), elapsed duration, internal message count, and a row of live `AgentAvatar` characters for all participants reflecting each agent's real-time state (`thinking`, `working`, `waiting`, or `idle`) alongside the latest brief activity line.
  * Provides an expandable read-only peek drawer and quick actions (Peek, Request Summary, Stop).
* **Closed Discussion Card**:
  * Collapses into a compact completion bar showing the topic, stacked participant avatars, total duration, and internal exchange count, paired immediately below with the single public summary message delivered by the closing representative.
