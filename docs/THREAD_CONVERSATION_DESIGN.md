# Thread conversations, agent sessions, and mention routing

Implementation proposal for Cowoo task threads and direct chats. The public transcript is the conversation a user sees. A turn is one execution by one agent. A turn can publish zero or more messages, each independently readable and durable as soon as the send succeeds.

## Implementation before this change

| Area | Existing behavior | Primary implementation |
| --- | --- | --- |
| Sessions | Cowoo stores a native session handle per `(thread_id, agent_id)` and checks engine and transport compatibility on resume. | [Agent session store](../packages/daemon/src/coordinator/turns/agent-session-store.ts) |
| Context | The prompt gives the agent its identity and project roster. Multi-recipient guidance assumes the other recipients are already responding. | [Agent system context](../packages/daemon/src/coordinator/turns/agent-system-context.ts), [turn input](../packages/daemon/src/coordinator/turns/thread-turn-input.ts) |
| Human routing | The composer supports an assignee row and quick mention mode. The daemon uses supplied target IDs to start idle recipients and queue busy recipients. A message addressed only to busy recipients can be recorded later. | [Composer routing](../apps/desktop/src/renderer/src/components/thread/use-composer-routing.ts), [user message dispatch](../packages/daemon/src/chat/messages/record-user-message.ts) |
| Work history | The coordinator's `read_agent_thread_work` requires a thread and an agent. Work views can include execution step names. The desktop history loader pages forward. | [Work reader](../packages/daemon/src/coordinator/work/agent-work-reader.ts), [work tools](../packages/daemon/src/mcp/work-awareness-mcp-tools.ts) |
| Output | The executor broadcasts engine events, folds them into a message, and persists the final content, steps, usage and status. Desktop renders historical steps. | [Turn executor](../packages/daemon/src/coordinator/turns/agent-turn-executor.ts), [message renderer](../apps/desktop/src/renderer/src/components/thread/MessageItem.tsx) |
| Collaboration | `handoff_to_agent` enqueues work. The daemon handles dispatch, frequency limits and human approval. Approval currently records a synthetic user message. | [Handoff coordinator](../packages/daemon/src/coordinator/handoffs/thread-handoff-coordinator.ts) |

## Public transcript and MCP contracts

| Tool | Model-facing input | Scope and result |
| --- | --- | --- |
| `read_current_thread_messages` | `{ before?: string }` | Read the authenticated caller's current thread. Available in task threads and direct chats. |
| `read_thread_messages` | `{ thread_id: string, before?: string }` | Replace `read_agent_thread_work`. Verify the current `project.managerAgentId` on every call and scope the lookup to the caller's project. Cross-thread access covers task threads. The current-thread tool covers the Lead's own direct chat. |
| `send_message` | `{ text: string }` | Publish nonempty Markdown under the authenticated turn's identity. Return the committed message ID and the enqueue outcome for the first mentioned recipient, when present. Allow repeated calls in a turn. |
| `create_thread` | `{ title: string, opening_messages?: string[] }` | Create a task thread in the active project at the user’s explicit request. Return its ID, title, and internal link. |

Both readers share one daemon query and return `{ messages, next_before }`. The page size is fixed at **8 published records**, with fewer only when history runs out. Omit a model-configurable limit. Fetch the newest page first, present each page oldest to newest, and use `next_before` to fetch the immediately preceding page. Return `null` at the beginning of history. Use an exclusive, thread-bound cursor over a stable persisted publication order with a unique tie-breaker. Bound the SQL query before loading message bodies. New publications and equal timestamps must not cause gaps or duplicates. Preserve the existing forward desktop pagination contract where its callers require it.

Each record carries the message ID, sender type, agent ID and display name where applicable, publication time, and public text. Include human messages and each successful agent publication. An attachment-only human message should retain a readable attachment reference. Exclude execution anchors, native drafts, thinking, tool arguments/results, approval actions and synthetic routing notices. One send counts as one record even when desktop groups several sends visually. Keep `read_my_thread_work` scoped to the caller's existing work history and remove historical step summaries. Keep work discovery tools and external session lookup under their existing purposes and access rules.

### Live work in current-thread history

`read_current_thread_messages` inserts ephemeral `agent_working` items into `messages`. Include `agent_id`, `agent_name`, and `trigger_message_id`. Public messages carry `kind: "message"`. Insert each working item immediately after the public message that actually started its turn. The trigger can be a human message, a publication, or an opening message. Preserve that ID through busy queues and resume retries.

Select the eight public records and compute `next_before` before adding working items. If a working agent's trigger is outside the latest page, append its item to the latest page with the trigger ID. On older pages show working items only beside their triggers. Check current active turns on each request. Exclude the caller, queued turns, and finished or cancelled turns. Keep these markers out of SQLite and the coordinator's cross-thread reader. The markers contain no progress events.

## Composer and human dispatch

1. Selecting an agent from the composer picker inserts a structured mention. Show `@Agent Name` in the editor and timeline. Serialize it as `<mention>@Agent Name</mention>` (the shared parser also accepts legacy unclosed `<mention>@Agent Name<mention>` for backwards compatibility). A known plain `@Name` anywhere in prose also addresses an agent. Both forms count in body order for user messages, agent publications and opening messages. Support names with spaces. Use a shared parser for the editor, daemon and renderer. Ignore mention examples inside Markdown inline code and fenced blocks. Render structured mentions safely within Markdown. In user and agent messages, also match plain `@Name` references in prose against the roster and reuse the existing [agent mention renderer](../apps/desktop/src/renderer/src/components/thread/AgentMentionText.tsx) to display the matched text in that agent's color with its contact popover. Apply this display rule to live and historical messages. Unknown names and code spans retain their usual formatting. This rendering leaves stored text and dispatch inputs intact.
2. For a task thread, derive the recipient on the daemon from the **first addressed mention in body order**. Validate the targets against the active routable roster and resolve names to stable agent IDs at acceptance. Reject unknown, ambiguous or archived targets with an actionable error. Repeated mentions of the same agent count once when determining distinct agents. Legacy target arrays must never cause extra dispatches.
3. For a follow-up without an addressed mention, let the composer propose its current default recipient as a visible structured mention before submission. Users can change or remove it. Require a selected recipient when no default exists. Text such as `ask @Bob about it` addresses Bob. A direct chat always addresses its fixed agent and accepts ordinary messages without a mention. It cannot wake a third party.
4. Persist the complete user message once when accepted, including when the first recipient is busy. Start or queue exactly one turn referencing that message. Preserve the resolved first recipient, ordered distinct additional mentions, attachments, and turn options through queueing and resume retry. Reloading or reading history never replays routing.
5. Use `@` mentions as the composer routing mechanism in task threads. Remove the assignee row, its add/remove controls and draft recipient selection state from the [thread composer](../apps/desktop/src/renderer/src/components/thread/ThreadComposer.tsx). Remove the entire dispatch-mode selector from Chat settings and retire `composerDispatchMode` and its persisted preference in the [UI store](../apps/desktop/src/renderer/src/state/ui-shell-store.ts). Existing installations follow the same mention rules on upgrade regardless of their saved mode. Remove the user-message “Assigned to” line. Render historical messages without inferring or reinserting mentions from old recipient arrays. Keep those IDs where needed for historical attribution.

## Session context and first-recipient instruction

Keep native sessions isolated by thread and agent. Build fresh context on every turn, including resumed sessions. Supply the agent's identity, current thread title and ID, and currently contactable agents. Use a readable placeholder for an unnamed thread. Describe a project roster as contactable teammates rather than implying persisted thread membership. Adapt the roster and routing instructions for a direct chat with no routable peers.

Suggested task-thread system context:

```text
You are "{agent_name}" in the Cowoo thread "{thread_name}" (ID: {thread_id}).
Teammates you can contact in this thread: {agent_list}.

Each agent has a separate session. If the user's request refers to earlier
conversation you cannot see or understand, use read_current_thread_messages for context.

The user sees only the messages you publish with send_message. Cowoo does
not deliver your native assistant text or final answer to the user. Whenever
you owe the user a reply, call send_message with the complete user-facing
answer before ending your turn. You may send multiple messages. If you have
already sent the complete answer, you can end your turn without repeating it.
To wake a teammate, put their <mention>@Agent Name</mention> first and explain
their assignment. Send a separate message for each teammate you need to wake.
Delivery is asynchronous. Continue without waiting. To wake the sender with
a reply, explicitly mention them first in your own send_message.
Use create_thread only when the user explicitly asks to create a Cowoo thread.
```

Include the user-visible output rule in both task-thread and direct-chat system context, including on resume. A progress update or a relay to a teammate does not fulfill an outstanding request for a result. Publish that result with `send_message` before finishing. If the tool reports a failure, treat the reply as undelivered.

Append the following instruction to **the first recipient's current turn input only** when the original human message in a task thread contains at least two distinct addressed agents. Apply the same condition on dequeue and retry. Do not append it for a single target, repetitions of one target, or an agent-originated relay. Replace the existing “other agents are already responding” guidance and update the Manager's routing prompt.

```text
Cowoo delivered this user message only to you, the first mentioned agent.
The other mentioned agents ({other_agent_names}) have not received it.

First identify the work the user assigned to each teammate. As soon as you
understand an assignment, relay it with a separate send_message naming only
that recipient with a structured mention. Include the specific task,
constraints, dependencies and expected result. A reference to a person alone
does not give them an assignment. Use names without @ for people mentioned as
context and leave the rest of the request out of each relay.

Send all assigned teammates their tasks before starting your own work.
Then begin your part immediately without waiting for their replies.
```

For example, the user asks Alice to implement pagination, Bob to test timestamp ties, and Carol to check Bob's previous test notes. Only Alice starts. Alice sends `<mention>@Bob</mention> Test older-page retrieval when messages share a timestamp. Check for omissions and duplicates.` She separately sends `<mention>@Carol</mention> Check whether @Bob's previous pagination test notes still apply and identify any updates.` The second send wakes Carol alone. After both sends, Alice starts implementing pagination while Bob and Carol handle their assignments. Each recipient gets the sender, source message ID and that send's complete body. They can read the public thread if more context is needed.

## Publishing and asynchronous delivery

- Authorize `send_message` against the active turn's existing caller scope. The model supplies only `text`. For an agent publication in a task thread, resolve only the first agent mention in body order and enqueue at most one wake-up. Reject an invalid or self-directed first mention before committing. Later mentions remain visible and have no routing effect.
- Commit the public message and its optional delivery record in one SQLite transaction. Link deliveries to the publication ID. Broadcast after commit and acknowledge without waiting for a recipient. Use a stable invocation ID across bridge retries so a lost response cannot publish or enqueue twice. Two intentional calls with identical text remain distinct. Reuse the durable relay queue and busy-target scheduling. Resume committed pending deliveries after restart, including when the sender subsequently fails or cancels.
- Retire `handoff_to_agent` from the MCP contract, tool registration, engine configuration and prompts. The published text contains the assignment. Keep the existing unordered-pair guard since the latest human message (maximum 4 in one minute, 8 in ten minutes, 16 in one hour). A blocked delivery becomes pending confirmation while its message stays visible. Show approval and cancellation inline at the affected mention. Record human intervention explicitly so approval can resume delivery without manufacturing a chat message.
- Native assistant output, including an engine's final reply, stays off the public transcript. A successful turn with no send can show a lightweight completion status. Report operational failures through the existing error/retry UI. Measure first visible reply latency at the first committed send.

## Agent-created threads

Expose `create_thread` in task threads and direct chats. The system prompt requires an explicit user request to create a new Cowoo thread. Casual suggestions, prior permission in the transcript, and requests relayed by other agents do not authorize creation. The daemon checks the active caller and the user origin of the current turn. The agent determines whether the user's wording explicitly authorizes creation.

Accept a nonempty `title` of up to 120 characters and optional `opening_messages`, an ordered array of up to 20 nonempty Markdown strings. Derive the project, source thread, source user message and creating agent from the authenticated turn. Create a task thread under the project's workspace defaults with fresh native sessions. The creating agent authors each opening message. Omitting the array creates a thread with only the provenance notice.

Apply the `send_message` routing rule independently to each opening message in the new thread. **Only the first agent mention in each message can wake an agent.** Both forms count in body order. Later mentions remain visible references. The daemon does not split a message into multiple assignments, fall through to a later mention or accept a separate list of recipients. To start work by several teammates at the user's request, the creating agent writes a separate opening message for each assignment. A teammate receiving an opening message does not receive the multi-recipient instruction reserved for original human messages.

```json
{
  "title": "Validate thread pagination",
  "opening_messages": [
    "Each history page contains up to eight records.",
    "<mention>@Bob</mention> Verify pagination when several messages share a timestamp.",
    "<mention>@Carol</mention> Review coverage for reloads and page boundaries."
  ]
}
```

Commit creation, provenance, opening messages, and their optional per-message deliveries in one transaction. Validate each message's first mention before committing. Preserve array order in the transcript and start dispatch after commit. Retrying the same invocation returns the original thread and link without republishing or waking agents again.

Render a Cowoo-authored system notice at the top of the new thread, such as “Created from a direct chat with Lead.” Persist the source thread ID, triggering user message ID, and creating agent ID. The notice links back to the source thread, including a direct chat, and stays at the top after reload. It does not occupy a slot in the eight-record transcript. The notice carries navigation metadata without copying the source conversation.

Return a Cowoo-generated internal link for the new thread. The creating agent shares it as `[thread title](link)` in the source conversation using `send_message`. A bare internal link in message prose also opens the thread and displays its title when available. Render clickable internal links in both task threads and direct chats and resolve them within the desktop app. Creating a thread leaves the user's current view in place.

## Storage, live activity and desktop rendering

Retain the existing agent message ID as the turn anchor for cancellation, permissions, usage, Git attribution and resume retry. Distinguish anchors from publications explicitly in the shared schema. Store each new publication separately with its own ID, stable order and originating turn ID. Source public desktop history, thread previews, transcript readers and conversation-derived summaries from the same publication selection. Preserve the meaning of existing message references during migration.

Keep live thinking, tool activity and native output in bounded daemon memory per active turn. Cap the cache by count and bytes. Allow a reconnecting renderer to obtain an active-turn snapshot. Clear it immediately on completion, failure or cancellation, and periodically evict orphaned entries. Drop late activity for terminal turns on the client. Persist operational status, usage, retry metadata and actionable approval state independently. Cowoo's cleanup applies to its own trace cache and historical `steps_json`; the CLI's native session files retain their engine-managed lifecycle.

Render adjacent publications from the same turn under one avatar and name, each as a separate Markdown block. Preserve global publication order. For `Alice A1 → Bob B1 → Alice A2`, show three groups. Use the same grouping on live updates, reload and across page boundaries. Remove the standalone handoff timeline cards, including legacy cards. Preserve access to pending guard decisions even for legacy deliveries without a linked publication. Completed turns have no historical execution-trace panel.

## Turn activity summary and Stop control

Keep one localized activity summary for a turn with public replies or visible activity. While loading, show the current activity or thinking label and elapsed time from the first paint (for example, `Thinking · 0s`). Update it every second from the turn's start timestamp, including after reconnect. On completion, failure or cancellation, freeze the duration at the terminal timestamp. Hide standalone successful turn rows that would show only the agent and elapsed time. Keep errors, cancellations, and pending handoff confirmations visible. Apply this rule to live updates and stored history while preserving the underlying turn record.

Preserve the existing [activity summary categories and counting rules](../apps/desktop/src/renderer/src/components/thread/step-summary-formatter.ts), including edits, commands, and successful or failed memory updates. A completed line can read `Edited 3 files · Ran 2 commands · Updated memory · 12s`. Maintain compact per-turn counters and flags independently of trace eviction. Persist them with the terminal state so the summary survives reload and renders in the current locale. Backfill available summaries from legacy steps before clearing them. The summary is desktop metadata outside the eight-record transcript and has no expandable historical trace.

In the [agent message header](../apps/desktop/src/renderer/src/components/thread/MessageTurnStatus.tsx), show only the accessible Stop button while the turn is active. Keep abort failure feedback available. Remove the separate header timer, animated dots and completion check/duration. Hide Stop once the turn ends.

## Rollout and compatibility

1. Introduce shared publication types, stable pagination and the two reader contracts. Map legacy user messages and completed agent final text to public records once, preserving IDs. Keep errors, empty anchors and identifiable synthetic approval notices out of the transcript. Preserve legacy handoff details for outstanding dispatch and confirmation.
2. Switch the daemon user-message entry point, composer, queue and retry paths together. Replace obsolete routing rules in `AGENTS.md`, the product design, technical architecture, work-awareness design and style guide in the implementation change. Update all three desktop locale catalogs for changed UI strings.
3. Switch publication handling, prompts and tool discovery together across Claude SDK, Codex app-server, ACP and Pi RPC. Verify fresh and resumed sessions can call `send_message` before enabling tool-only publication. Stop accepting new legacy handoffs and drain existing queued or pending ones. Historical migration must never create new wake-ups.
4. Switch desktop history, live state and derived readers to the public view. Stop writing steps, then clear old stored steps in resumable bounded batches after validating legacy final-text mapping. Preserve native sessions and operational metadata throughout.

## Acceptance scenarios

- Open a task thread on a fresh install and on an upgraded profile with the old explicit-assignee preference. Verify both show the same mention picker, no assignee row and no dispatch selector in Chat settings. Submit a message and verify only its first addressed mention receives the user turn.
- A busy Alice is mentioned first in a human message naming Bob and Carol. The message appears in the composer queue. It joins published history on dispatch, and only Alice receives it. On dequeue she receives the multi-agent instruction once for that input. Verify that Alice sends Bob's and Carol's assignments before her first pagination work, and that she can begin that work while both replies are still pending. Each teammate is woken once. Neither receives the original routing instruction.
- For a human message with structured Alice and plain `@Bob` within prose, verify that both names appear in their agent colors live and after reload. Only Alice receives a turn, with instructions to relay any assignment for Bob. For an agent publication containing only plain `@Bob`, verify the same coloring and one wake-up for Bob. Repeated structured mentions of one agent and tagged examples in code never activate the multi-agent instruction. Choosing Alice at the start of a draft after choosing Bob at the end makes Alice the first recipient. Renaming an agent after enqueue leaves the accepted target intact.
- Send a human message with `@Skill Module Expert` anywhere in prose and structured `@ADK-Runtime` later. Verify the composer and daemon both select Skill Module Expert, ADK-Runtime starts only after a separate agent publication, and the first recipient gets the relay instruction.
- Publish one agent message with structured Bob followed by structured Carol and verify that it wakes Bob alone. Send separate messages naming Bob and Carol and verify each routes to its first mention.
- From a direct chat, explicitly request a thread with three opening messages, one for context and one assignment each for Bob and Carol. Verify opening message order, exactly one delivery per assignment, and clickable navigation in both directions after reload. Verify provenance stays outside transcript pagination and retries reuse the thread without duplicate publications. Check that an invalid first mention rejects creation, an omitted array produces only the source notice, and a request relayed by another agent cannot authorize creation.
- Read current history while a teammate works on a human message, a relay publication or a new thread's opening message. Verify that the marker is attached to the exact trigger and disappears after the turn ends. Page back to an older active trigger and verify that the eight-record cursor is unchanged. Verify that queued recipients and cross-thread reads have no working markers.
- Alice sends two messages and then cancels. Both remain visible. A daemon restart after commit and before broadcast restores the conversation and pending delivery. Retrying one invocation is idempotent. A second intentional invocation with identical text publishes again.
- Exercise empty, 8-record and 9-record histories, timestamp ties and concurrent publications. Both readers give stable pages, enforce thread and project scope, and omit runtime steps. A non-Lead cannot invoke the cross-thread tool. The Lead cannot read a teammate's direct chat through it.
- Exercise an approval at the guard threshold, cancellation, and a pending legacy handoff. Confirmation remains actionable without a standalone handoff card or synthetic user message.
- Compare live, refreshed and paginated views for adjacent and interleaved sends. Reconnect during a turn to see recent activity, then finish or abort it and verify the trace disappears. Check copy/rendering of separate Markdown blocks and retained error/retry controls.
- Start a turn without tool activity and check the summary shows `0s` immediately, then ticks while loading. Verify Stop is the only header control for turn status. Complete a turn with edits, commands, a memory update and multiple sends. After reload, verify one localized summary with the frozen duration last, no duplicate header duration, and no expandable trace. Repeat the duration check after cancellation and failure.
- Run the publication path in all four transports, including resume with an older native session and a turn that emits a native final reply without publishing. Check that only successful sends enter public history.

## Size boundary

Eight records bounds the number of messages in a page. A single Markdown publication can still be large. This proposal returns full published text. A total-character budget would require an explicit continuation contract so agents could retrieve the remainder of a long message.
