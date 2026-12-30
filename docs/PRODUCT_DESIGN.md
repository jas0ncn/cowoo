# Cowoo Product Design Document

> **Purpose**: Defines Cowoo's product positioning, domain model, interaction patterns, and workflow guardrails.  
> **Companion Doc**: See [`docs/TECHNICAL_ARCHITECTURE.md`](./TECHNICAL_ARCHITECTURE.md) for system topology, protocols, and data modeling.

---

## 1. Product Positioning & Vision

**Cowoo**: _A team of specialist AI agents for any project._

At the foundation layer, Cowoo follows a Bring-Your-Own-Agent (BYOA) model that integrates the AI agents already installed on a user's machine (Claude Code, OpenAI Codex, Antigravity, and any custom ACP-compatible agent). At the product layer, Cowoo replaces cluttered multi-terminal cockpits and heavyweight team IM channels with a **minimalist, role-based group-chat workflow**. Software development remains a core use case, but a project can just as well be research, operations, or any other kind of work.

### Competitive Differentiation

| Dimension                      | Terminal-Centric ADEs (Conductor / Paradev) | Team Human+Agent IM (Alook / Ando / Buzz) | First-Party Apps (Codex / Claude) | **Cowoo**                                                    |
| :----------------------------- | :------------------------------------------ | :---------------------------------------- | :-------------------------------- | :----------------------------------------------------------- |
| **Multi-Engine Mixing (BYOA)** | Strong                                      | Medium-Strong                             | Vendor-locked                     | **Strong (mix engines by role)**                             |
| **Agent Role Model**           | Ephemeral task instances                    | Persistent identity, heavy setup          | Custom agents, single-vendor      | **Lightweight `/learn` cultivation & durable memory**        |
| **Collaboration Paradigm**     | Split terminals / worktree tabs             | Multi-user channels / IM rooms            | Single chat or hidden subagents   | **Minimalist `@mention` group-chat Threads**                 |
| **Token & Noise Control**      | Manual tab management                       | Channel chatter / broadcast risk          | Opaque background usage           | **Strict single-target `@` routing + auto-collapsed traces** |

---

## 2. Core Domain Model

Cowoo keeps its top-level mental model intentionally small—four core primitives:

```text
Global Agents (reusable cross-project roles, e.g. @PR, @Security)
                    │  (attachable to any Project)
                    ▼
Project (mounts zero or more local folders or Git repositories)
 ├── Built-in Agent: @Lead (project planning, teammate setup & workspace coordination)
 ├── Project Agents (project-specific roles trained via /learn, e.g. @FE, @BE, @QA)
 └── Threads (group-chat sessions—one per feature, bug, or investigation)
      ├── Workspace Mode: Local (default) | Worktree (isolated branches)
      ├── Roster: all Project Agents + attached Global Agents + @Lead
      └── Timeline: structured @mentions, live execution activity, lasting turn summaries
```

### 2.1 Project

- Mirrors the standard project concept developers already expect.
- **Native Multi-Repo Support**: A Project can start without linked folders, or mount one or more local folders or Git repositories (e.g., `shop-fe` + `shop-be`). Folders can be linked later in project settings.
- **Project Onboarding**: After choosing the name, workspace mode, and optional folders, the user opens a direct chat with `Lead`. The welcome message explains how to mention Lead. With an empty workspace it immediately asks what the user wants to do. With existing content Lead reviews the workspace, shares a brief overview, and proposes a starter team with names and responsibilities based on the project. Lead asks whether to create the team or adjust the plan and waits for approval. Specialist agents handle implementation and testing.
- **Non-Invasive Boundary**: The Project defines the shared workspace boundary without hard-binding individual agents to rigid repository write locks. Specialization emerges naturally from user prompts and `/learn`.

Project rows offer editing, renaming, archiving, and permanent deletion. Archiving hides a project from the sidebar while preserving its roster and threads. Settings lists archived projects for restoration or confirmed permanent deletion. Deletion permanently removes the project, project-scoped agents, conversations, sessions, and handoffs, while retaining global agents, files on disk, and Git worktrees. Archiving and deletion require all active turns and pending handoffs to finish first.

### 2.2 Agents

Agents in Cowoo are persistent team members with clear names, roles, and accumulated project knowledge:

- **Project Agents**: Scoped to a specific Project (e.g., `@FE`, `@BE`, `@QA`). Each role can run on whichever underlying engine fits best (e.g., `@FE` on Claude Code, `@BE` on Codex, `@QA` on Antigravity).
- **Global Agents**: Project-agnostic specialists (e.g., `@PR` for pull request drafting/review) that can be attached to any Project on demand.
- **Built-in `Lead` Agent**: New Projects start with a Lead whose initial identity includes the project name. Users can mention Lead in any Project thread for help planning work, coordinating workspaces, or creating teammates.

### 2.3 Thread

- Each session under a Project is a **Thread** presented as a clean group chat.
- All active Project Agents, attached Global Agents, and the built-in coordinator appear in the Thread roster, **without ever broadcasting messages to everyone**.
- **Task Thread Archiving vs. Deletion**: Task threads support reversible **Archive** in addition to irreversible confirmed **Delete** (direct chats follow Agent archiving; external sessions are read-only mirrors):
  - **Archive** is lightweight and non-destructive: archiving an idle task thread moves it immediately (confirming only when unsaved right-sidebar file tabs exist) into a collapsed `Archived (N)` section at the bottom of the project (hidden when `N = 0`, sorted most recently archived first), clears unread state and pinned status, and shows a single-slot 5-second Undo toast (clicking Undo restores pinned status and prior focus; unarchiving later clears pinned status). Archiving preserves conversation history, agent sessions, handoffs, change attributions, attachments, notes, local drafts (including inline `@Agent` mentions), right-sidebar tabs, and Git worktrees. Opening an archived thread renders a read-only view (header badge, locked read-only Worktree control, hidden composer, disabled file drop, and a footer bar with **Unarchive** and confirmed **Delete**), while allowing message copying, **Branch** into a new active thread, and read-only Git Changes and file browsing. Busy threads (active runs, queued turns, unresolved handoffs, pending approvals/questions, or guard-paused threads) cannot be archived or deleted.
  - **Delete** requires confirmation and permanently removes thread records, local drafts, right-sidebar tabs, managed workspace links, and uploaded attachments while leaving user files and Git worktrees on disk.
  - **Engine and model switch notices**: When an Agent starts a turn on a different engine in a thread, the timeline shows a centered system line such as “Lead's engine switched from Claude Code to Codex” before that turn's output. A model change in the same engine shows a centered model line; simultaneous engine and model changes merge into one line. Notices are informational only: they do not create unread activity, push notifications, or a searchable message. Direct chats omit the Agent name. Switching engines starts a fresh native session seeded with relevant Cowoo thread history and read-only references to recent previous sessions, so continuing in the same thread works while old execution details remain inspectable on demand.
  - **Cross-module behavior**: Empty `@` session mention queries hide unreferenced archived Cowoo threads (retaining any already referenced in the current thread) with a search hint, while keyword searches and sidebar drag-to-mention surface archived threads with an `Archived` badge (ranking active matches ahead of archived matches on equal score) and allow full context injection. Clicking historical `@` references navigates directly to the archived read-only view and auto-expands its project and `Archived (N)` section. Direct-chat Participated Threads exclude archived task threads; work-awareness views exclude archived threads by default unless archived items are explicitly requested, while reading a known archived thread remains available. Archiving or restoring a project preserves each child thread's active or archived state.

---

## 3. Workspace Model

Cowoo selects the working directory for each turn from the current project folders or the checkouts provisioned for that thread. Saved file references retain their mount name across workspace changes.

### 3.1 Project Unified Workspace

- When a Project is created, Cowoo establishes a unified workspace root linking any selected folders.
- With one mounted folder, the agent starts directly inside it. With multiple folders, the agent starts at their common workspace root and receives a directory map. With no mounts, it starts in an empty workspace. Adding or removing project folders takes effect on the next Local turn, including `/learn`. Worktree turns follow the same rule using their own checkouts.

### 3.2 Dual Thread Modes

Each Thread supports two workspace modes. The agent's working directory and the right sidebar share the same repository names, so a copied path such as `./frontend/src/app.ts` resolves directly from the agent's workspace, including in single-repository projects.

1. **Local Mode (Default)**
   - Operates directly against the Project's linked local directories.
   - Best for fast single-stream iteration with zero dependency reinstalls, environment file duplication, or dev-server port conflicts.
2. **Worktree Mode (Isolated Branches)**
   - Provisions isolated Git worktree checkouts on demand inside the Thread workspace, using the repository name for each subdirectory. The agent names each branch for the current work. Repositories added later can use different branch names, and existing checkouts keep their branches.
   - In a Worktree-mode Thread, the assigned agent or `Lead` can provision the repositories needed for the task. Manual provisioning from the workspace control takes an explicit branch name.
   - **Safety Rule**: Repositories without a provisioned worktree are never exposed as writable links inside a Worktree-mode Thread, preventing accidental edits to the user's primary branch.

---

### 3.3 Thread Artifacts

Each thread tracks deliverables created or changed since its filesystem baseline. The six categories are documents, web pages, images, videos, charts, and data. Cache and temporary files are ignored. Scripts and other non-deliverable files remain in the Files tree. Files shows the thread workspace beside linked repositories, and relative paths check the thread root before falling back to a single linked folder. Direct chats show files attributed to their own agent turns. The Artifacts entry becomes available after the first user message. Agent messages show up to three artifact chips, with folder paths for matching filenames. The overflow count opens the Artifacts drawer.

## 4. Agent Creation & `/learn` Lifecycle

Creating a specialized agent requires minimal ceremony—no hand-authoring massive system prompts.

In **Settings → Agent Engines**, users can install a supported engine. Each engine row shows the active executable and version. Its configuration panel accepts an explicit path, and clearing it restores normal selection. When an update is available from a verifiable source, the user can start an update directly; other installations display manual update instructions. Installation and update progress remain visible when returning to settings. The configuration panel also offers uninstall for a Cowoo-installed copy. Users sign in, sign out, and refresh account status in **Settings → Agent Accounts**, alongside usage and quotas.

### 4.1 Creating an Agent

1. Choose an avatar shape, color and name in the agent dialog. Cowoo selects the first available enabled engine (with Claude as the fallback), opens the new direct chat, and shows a welcome message asking what the agent should own and which conventions to follow. Names can include spaces, and mentions match the longest complete agent name in the project roster. The mention picker appends a comma when a selected name also starts a longer name so subsequent text cannot accidentally change the recipient.
2. When the user sends `/learn` in chat, Cowoo launches the agent inside the project workspace with a structured learning prompt and Cowoo's memory tools.
3. **Human-Readable Artifacts**: The agent writes editable Markdown artifacts stored outside user Git repositories:
   - **Identity (`IDENTITY.md` + one-line responsibility summary)**: Defines responsibilities and boundaries. Updating the summary automatically refreshes the Project Roster visible to every teammate.
   - **Structured memory** uses a pinned SQLite index and Markdown topics. Agents receive authorized excerpts and can request more detail on demand.
4. **Summary Confirmation**: The agent replies with a concise summary of its role and findings for the user to review or refine.

### 4.2 Incremental Evolution & Portability

- **In-Flow Learning**: When corrected during normal work (e.g., _"Always use React Query instead of raw fetch"_), an agent can update its own memory. The UI shows an `Updated memory (api-client)` line inside the turn's activity summary when memory changes.
- **Everyday Learning**: Agents refine their identity when ongoing responsibilities become clear and merge verified, reusable knowledge into their own notes during regular turns. Notes use repository-relative paths so they remain valid when switching thread workspaces, and distinguish confirmed decisions awaiting release from deployed behavior. An agent without an established identity can ask the user to clarify ownership while continuing clear work.
- **Re-Learning**: After major refactors, users can invoke `/learn <focus>` on any agent for an incremental refresh.
- **Engine Portability**: Because Cowoo owns the agent memory store and isolates each engine's native auto-memory, switching an agent's underlying engine (e.g., Claude Code to Codex) retains 100% of its learned project knowledge.

### 4.3 Agent Archiving

Archiving removes the agent from workspace rosters, mention pickers, and handoff targets. Historical messages still show the agent's name and avatar, and opening the contact card shows its archived status. A direct chat remains readable and cannot receive new messages while the agent is archived. Settings groups archived agents under Global and Project tabs and offers restoration. Any running turn or unresolved handoff must finish before the agent can be archived.

---

## 5. Group-Chat Routing & Context Handoff

### 5.1 Structured Agent Mentions

Users can quote a single public message or select text within it. The composer snapshots the selected body or excerpt and links it to its source. Each user message may carry one quote. The agent receives that text as context. Only the user's new text participates in recipient selection.

The task-thread composer uses `@` to select an agent. The first addressed mention in message order receives the human message. Users can address an agent through the picker or by typing a known `@Name` anywhere in prose; plain mentions in prose retain their agent color. Direct chats have a fixed recipient. Desktop messages appear immediately. Cowoo automatically sends follow-ups to the active agent in order. If the engine cannot accept a follow-up, it waits for the current work to finish. The message shows pending, cancelled or uncertain delivery inline. Cowoo never automatically resends an unconfirmed delivery.

### 5.2 Agent Publications and Activity

Each agent publication gets its own bubble, timestamp, copy action and quote action. Group replies show a compact preview of the original triggering message by default. Selecting the preview jumps to and highlights the source. Direct chats use explicit reply links when needed. A reply link supplies context. Only a mention in the new body can wake a teammate.

One turn may handle several requests. Agents fold corrections and extra information into the relevant task. They answer independent tasks and progress questions separately, linking each answer to the corresponding request. For example, adding dark mode to a login page changes the original deliverable. A separate request to inspect the home page gets its own linked response.

The timeline keeps publications in order. Live activity follows all messages with an elapsed timer and Stop control for each working agent. Reading older history preserves the user's scroll position. Completed turns keep no separate activity summary. A successful turn with no published message and no pending confirmation disappears, even when it ran tools; failed work and published messages remain visible.

### 5.3 Asynchronous Collaboration

The first recipient of a human message with at least two distinct agent mentions relays each teammate's assignment in a separate published message before beginning its own work. The recipient publishes results directly to the group and mentions the sender only when a further action is needed. The sender continues independent work or ends its turn. A teammate whose result already answers the user needs no acknowledgment. An agent may finish silently or contribute new findings, verification, a decision or a requested synthesis. Normal assignments appear as public messages with no separate dispatch record in the timeline. Mentions that trip the consecutive handoff frequency guard offer inline human confirmation. Each agent maintains its own thread session and can read the shared public conversation eight messages at a time.

### 5.4 Creating Threads from a Conversation

Opening a new task thread from the project sidebar shows a local draft for the chosen workspace. Cowoo creates the thread when the user submits the first message and lists it once accepted, preserving the working folder and per-agent model and permission choices until submission.

A user can also ask an agent in a task thread or direct chat to open a new task thread. The agent can carry over several opening messages in order, where each message can wake its first mentioned recipient. The new thread links back to its origin, and the agent can share the new thread's link in the source conversation. Current-thread history marks which public messages other agents are actively working on.

See [Thread Conversations, Agent Sessions, and Mention Routing](THREAD_CONVERSATION_DESIGN.md) for public conversation rules, routing contracts, and collaboration behavior.

---

## 6. UI Layout Principles

Cowoo stays visually calm and focused with a three-region desktop layout:

- **Left Sidebar**: Below the Woo entry sits a two-segment tab switcher (`Projects | External Sessions`) that switches the sidebar list without disturbing the active center thread or composer.
  - **Projects Tab**: Each project uses a left-aligned chevron, an always-visible new-thread button, and a hover edit action, expanding into a compact horizontal strip of agent avatars (ending with a dashed `+` add-agent button and inline overflow toggle) directly above task threads with no redundant section sub-headers. Active agents in projects with two or more members can be reordered within their project by dragging (horizontally when collapsed, wrapped grid when expanded, with hover-over-`+N` auto-expand) or with `ArrowLeft`/`ArrowRight` keys; the trailing `+N`/`^` and `+` buttons stay pinned, and reordering changes display order only without affecting the designated Lead, default routing, or cross-project boundaries. Project rows can be reordered by dragging or with the keyboard. Project order and expanded rows are restored after restart.
  - **Woo**: Each launch opens the personal assistant conversation. First launch and incomplete setup show a skippable introduction. Woo asks for a name, work preferences and reply preferences on three pages, then suggests an available engine and model, favoring DeepSeek Flash for routine work. Woo settings automatically persist preference and runtime changes. The sidebar shows Woo’s activity and unread count above the project tabs. The welcome view offers editable prompts for project summaries, decisions, and delegation. Existing conversations open directly to their history with the same prompts available from the composer.
  - **Woo sidebar**: The conversation and the right sidebar use the same raised panels as task threads. Follow-ups groups reminders, ongoing work, briefings and private progress checks. About me shows private notes, sharing, proposed memories and archives. Role instructions live in Woo settings. Woo remembers its sidebar width separately as a percentage of the window.
  - **Task Thread List**: Projects with more than six active task threads show the first six by default (`Archived (N)` sits below the expand/collapse toggle and collapses independently on restart when the desktop opens Woo). Each project's thread list expands or collapses independently and restores across restarts. Task threads are ordered with pinned threads first, then by the time the user last sent a message in each thread (newest first), falling back to creation time when no user messages exist; sending a message moves that thread to the top. Task rows show the latest text preview with a compact stack of participating agent avatars leading row 2, keeping preview metadata visually separated from the top-right unread badge. A Compact sidebar toggle under **Settings → Appearance → Interface** hides row 2 while preserving the left status icon and right cobalt unread count at narrow widths.
  - **Strict Color & Status Semantics**: Cobalt blue exclusively denotes unread counts (`1–99` / `99+`, hidden at `0`, counting completed or errored agent replies newer than the user's read cursor while excluding welcome, user, system, handoff, streaming, and aborted turns). Amber exclusively denotes `waiting` for human confirmation (active approval/question prompt, pending handoff confirmation, or frequency-guard pause). Task thread rows never change row background; left icons follow `waiting > running > pinned > unread > idle`, `waiting` shows an amber row-2 subtitle in standard mode, and the top-right slot renders only the cobalt unread count (including on active, running + unread, and waiting + unread rows). When a project with more than six active task threads is collapsed, the `Show all threads` trigger aggregates only hidden active threads (`7+`) with an amber `!` badge and/or soft cobalt unread badge side-by-side and clears upon expansion.
  - **Agent Strip & Direct-Message Badges**: Clicking an agent opens the project-specific direct conversation. Each agent avatar displays mutually exclusive 4-level direct-message status overlays strictly isolated to that project's direct thread (`waiting` solid amber `!` > `loading` typing avatar with a keyboard > `unread` cobalt count > `idle`, never mixing task-thread activity or cross-project global agent chats). When the agent strip overflows, the `+N` button aggregates only hidden agents under the same 4-level priority and clears upon expansion; collapsed project rows aggregate both active task and direct threads under `waiting (!) > loading (keyboard) > unread (solid cobalt total)` with a breakdown tooltip and hide once expanded. Compact mode preserves typing avatars and unread badges. The composer activity list uses the same typing pose during tool execution, a thinking pose between tools, and a waiting pose for pending interactions. Typing agents look at the keyboard and ignore pointer motion.
  - **External Sessions Tab**: Decoupled from Cowoo Projects, a top search bar and source filter pills (`All`, `Codex`, `Cursor`, `Antigravity`, `Claude Code`) filter a single flat chronological list (most recently updated first), showing each session's source logo, title, and relative timestamp with pagination. Clicking an external session opens a live read-only view in the center pane matching Cowoo's native chat message list and activity fold UI, with a read-only footer and live source sync. Both task threads and external sessions can be dragged from the left sidebar into the center composer to insert `@` session references.
- **Unified Session `@` Mentions**: Woo searches across projects. Local Woo owner turns can read and search only sessions explicitly referenced in the Woo conversation, even under the project search policy. Remote turns and internal Woo tasks have no session access. The vertical `@` picker includes a divider-separated **Sessions** group covering both Cowoo internal threads and external read-only sessions (excluding the active thread itself), ranked with already-referenced sessions first and falling back to cross-project matches on keyword search. Up to 5 sessions can be referenced per message, with bounded two-tier context delivery (short sessions included inline; longer sessions summarized with on-demand reading) and single-level non-recursive loading. Settings exposes per-source toggles and an agent context access policy (referenced sessions only by default).
- **File Previews**: The folder button in the right toolbar opens a floating workspace tree. File tabs share one italicized preview tab for single-click navigation; double-clicking or editing keeps the tab open. File tabs show workspace-relative paths or full external paths and provide an editable code view with explicit save. Markdown opens rendered, resolves local images relative to its source, and offers a source toggle. Local `.html`/`.htm` files render inline inside a strictly sandboxed preview with a rendered/source toggle, instant unsaved-draft preview, live reload when clean, draft preservation when dirty, and a dismissible notice when restricted capabilities (printing, popups, restricted local resources) are requested; line-anchored links jump directly to source mode. On desktop, users can also launch existing HTML files in the system default browser (`Shift+click` on non-line-anchored HTML links, address-bar launch button, file-tree context menu, or primary `Open in browser` button on files too large or binary to preview inline). Image tabs render common formats, and clicking images opens an inset viewer with zoom, rotation, and download controls. PDF files up to **50 MB** (across workspace files, artifacts, chat file links including external paths, sent message attachments, and composer draft cards) render inline via a lazy-loaded PDF.js reader with continuous scrolling, page jump, Fit Width / Fit Page / preset zoom, 90° clockwise rotation, text selection, in-document search (`⌘F`/`Ctrl+F`, with scanned-PDF hint), a collapsible Outline/Thumbnails sidebar (floating overlay below `520px`), session-scoped tab view-state retention, live reload preserving the active page, password unlock, and desktop-only **Open in default app** / **Reveal in Finder** handoffs (with >50 MB fallback cards). The tree supports resizing and a pinned column, and fenced code blocks load syntax highlighting on approach. The address bar offers browsable workspace breadcrumbs, a file-manager reveal/open button, and path copying (including `./` prefix and mount name for workspace files). Unpreviewable items (such as `.app` bundles or binary artifacts) offer an inline OS file-manager reveal/open action, and workspace file-tree rows offer reveal/open and Copy path context actions. Chat file links open a file tab, including external files outside the tree, and web links open according to configured link-opening preferences.
  - SVG and standalone Mermaid files open in a canvas with pan, zoom, fit, actual size, background controls, and SVG/2× PNG export. SVG renders as an isolated image. SVG files over 2 MB and up to 16 MB open in a read-only canvas. Markdown retains its inline SVG images and embedded Mermaid diagrams.
  - CSV and TSV open as tables with row filtering, optional headers, column sorting, and cell copying. Wide tables show up to 100 columns with an option to open the source. JSON and YAML open in the source editor and offer a tree view with key/value search, branch controls, and JSONPath and value copying. YAML tree view supports multiple documents.
  - Editable artifacts preview unsaved drafts, refresh when the file changes on disk and the editor is clean, and retain local drafts when the disk version changes. Line links open artifact source at the requested line. Preview errors link back to source and jump to the relevant line when available.
- **Right Sidebar**:
  - **Task Threads (and No-Project / External Session Views)**: Shows the URL address bar, three quick-entry cards (`Git Changes`, `Files`, and `New Agent`), and the project's agent roster (opening a creation dialog for new agents and an editor tab for existing agents). The agent editor header holds the title, Project Lead toggle, and archive menu; basic details show avatar (text, color, or image), name, responsibility summary, engine, model, and permission mode. Below sit tabs for Identity (`IDENTITY.md`), Memory (SQLite index and Markdown topics), Skills, Automations (scheduled Markdown instructions with enable toggle and independent- or fixed-thread run context), and Connectors. Agents can use MCP to create and update automations that run in a fresh thread or continue in a fixed thread. Memory, skills, automations, and connectors apply immediately (memory autosaves with conflict detection if an agent modified the file concurrently), while basic info, runtime, Lead, and identity require an explicit save with a dirty-state confirmation on close. The roster supports vertical drag-and-drop via a hover grip handle and `ArrowUp`/`ArrowDown` keyboard reordering synchronized across the left sidebar and pickers.
  - **Direct Chats**: Shows the URL address bar, narrows quick entries to `Git Changes` (with uncommitted file counter, disabled before the first message) and `Files`, and replaces the project roster with a live **Participated Threads** list scoped to the current project's task threads (pinned first, then most recently updated), sharing the global waiting, running, and unread indicators and timeline entry positioning. In direct chats, the Git Changes panel retains the full workspace uncommitted diff scope while defaulting to `By Agent` on first open when the active agent has attributed changes—pinning and highlighting that agent's group with a `Current` badge and per-file origin labels (`This direct chat` vs. source task thread title).
  - **Sidebar & Tab Persistence**: The sidebar open/collapsed state persists across restarts; opening a tool while collapsed temporarily reveals it and collapses again when its last temporary tab closes. Each thread owns its file previews, Git diffs, browser tabs, and active tab selection across switches (preserving unsaved edits). Background browser tabs release their view after 10 continuous minutes of inactivity and reload their last URL when revisited. A direct message can also be turned into an editable project task draft.
  - **Desktop close shortcut**. Each press of `Cmd+W` (macOS) or `Ctrl+W` (Windows/Linux) targets one layer in the focused window. The top dialog, popover or image preview takes priority, followed by full-screen Settings, a floating Artifacts, Git Changes or Files drawer, and the active visible tool tab. Docked drawers stay open. A blocked close or cancelled confirmation leaves every lower layer intact. With no target the main window stays open. In the screen selection panel, close the image preview before the panel. The focused permission guide closes through its usual dismissal action.
- **Agent Contact**: Selecting a mention, sender name, or sender avatar opens a compact profile with the agent's responsibilities and quick actions for direct chat and configuration. Unnamed task threads receive a short generated title from the opening request in its language.
- **Composer File & Folder Attachments**: Users can drag local files or folders onto the conversation pane, paste files or screenshots, or use the **Attach** paperclip control (on desktop, a compact **Choose files / Choose folders** menu; in Web Mode, direct file selection). Images, files, and local folder references share one pending strip (images above; files and folders below at matching height) with clear partial-accept notices for empty files, unreadable paths, duplicates, Web Mode folder fallback, and quota limits (**10 items total across images, files, and folders; 8 images max; 8 MB per image; 20 MB per file; 50 MB total upload size; folders do not consume image or byte quotas and allow empty directories**). Attachment-only messages—including folder-only messages—are allowed. Folders are attached as zero-copy local path references with bounded shallow entry counts and parent-directory disambiguation when basenames collide; deleting a thread or removing a draft never touches the user's directory on disk. Sent messages preserve image-then-file/folder order: desktop folder cards open in the OS file manager (automatically downgrading macOS bundles such as `.app` to reveal-only), offer hover **Copy path** and **Reveal** actions, and gracefully switch to an unavailable state with **Copy path** retained if the directory disappears later (in Web Mode, clicking copies the path). Text files up to **2 MB** and PDF attachments up to **20 MB** open in a right-sidebar preview (HTML files render inline with browser launch or folder reveal; PDF attachments hide internal storage paths and offer hover **Open in default app** and **Reveal** actions on desktop while hiding desktop shell actions in Web Mode; composer draft PDF cards can also be clicked to preview before sending and close automatically when removed or sent), HTML attachments over 2 MB launch in the system default browser, and other large or binary files reveal in the OS file manager. Queued turns display compact attachment pills, and the first addressed agent receives the attachment context.
- **Center Main Pane**: Task threads provide workspace controls, live activity, reading-driven unread tracking, and a composer with structured `@` selection and `/learn`. Entering any conversation captures an entry unread snapshot once history loads and positions the viewport strictly by priority: **explicit message jump** (e.g., diff quote), **first unread message** (anchored near the top with a persistent new-messages divider directly above it, or clamped cleanly to the bottom if unread fits on one screen), or **bottom** when unread is `0`. Read watermarks advance monotonically per completed agent reply only when the user is actively viewing and focused on that thread and the reply's bottom edge enters view (or while staying near the bottom), preserving partial progress across switches. Staying near the bottom auto-follows incoming replies with zero badge flash; scrolling up never forces a jump and surfaces a three-state floating **Jump Pill** (`↓ N new` above the first unread, `↓ N unread` within the unread zone to jump to bottom and clear, or `↓` when unread is `0`). Desktop attention notifications (for approval prompts, agent questions, and handoff confirmations) fire when the app is unfocused by default. The composer proposes the most recently addressed agent or Project Lead and preserves unsent drafts per thread. The recipient's model picker exposes the engine's supported reasoning and permission options. Direct chats use their fixed agent and keep a project-and-agent draft.
- **Connectors (Remote Chat Channels)**: **Settings → Integrations → Connectors** offers Feishu / Lark QR and manual credentials, the Owner Allowlist, and management for the Woo Bot, Agent Bots, and Project Topic Groups (see [Connector guide](./CONNECTOR.md)). A two-step **Setup Guide** covers Woo Bot creation and optional setup for project topic groups, Agent Bots, and standalone thread groups. Scan progress and the connected bot’s Feishu name appear in the same first step. The second step enables group actions after the Woo Bot connects and lets users add an Agent Bot as soon as the agent directory loads. The guide remembers dismissal locally and opens again when connecting a new Woo Bot or disconnecting it. Groups are created on demand. Bot rows show the Feishu display name and a localized role badge. Feishu mention instructions use the connected Woo Bot’s current display name, refreshed in the background on daemon startup and when opening Connector settings. Woo Bot routes project topics to the project Lead and guides authorized users to groups or Agent Bots from direct messages. Agent Bots support direct chat and dedicated group replies. Project settings and the project sidebar context menu can create and manage the project topic group, where one Feishu topic maps to one Cowoo Thread. The project menu shows **Create Feishu Topic Group** before binding and **Feishu Topic Group** after binding. The agent avatar context menu shows **Create Feishu Bot** for an agent without a bot and **Feishu Bot** after binding. Both actions open the agent’s Feishu Bot dialog. Unlinked task threads can create a standalone Feishu group from the thread menu or sidebar context menu. Linked threads show a compact header pill and a **Feishu Group** sidebar action. Remote-origin messages carry a source micro-badge. Credentials remain local, and **Prevent System Sleep** keeps background tasks and remote connectors reachable when the screen is locked.
  - **Native Feishu groups**: An explicit mention of a dedicated Agent Bot starts a hidden local conversation keyed by bot, group, topic, and sender trust tier. Owner only is the default. Approve per request lets the Owner grant temporary or group access privately in the bot DM or Desktop Connector settings. Collaborator tool approvals stay private, and the group sees the turn's waiting status. Enhanced Group Context shows whether each bot can read earlier group messages through Feishu's optional tenant permission.
- **Right workspace**. Artifacts, Files, and Git Changes share the right workspace with preview tabs. Git Changes appears when the thread has Git repositories and offers a top-level dual mode (`Changes` and `History`). `Changes` groups working-tree edits by `Members` or `Repos` (defaulting to `Members`), hides clean repositories, and offers a direct `View history` entry when the working tree is clean. `History` provides read-only commit review across single or multi-repo workspaces (with a searchable repository picker grouping `Active / Ahead` repositories ahead of `All repositories`), a top branch bar showing the active repository and branch above a flat chronological commit list, commit search and pagination, and a commit drill-down view with prev/next commit stepping, copyable short SHA, expandable commit body, file tree/list toggle, and whole-commit or file-level `Add to composer` and `Ask` actions. Opening a file from a commit launches a read-only Commit Diff tab tagged with its monospace short SHA (distinct from working-tree diff tabs for the same path), disables `Open source` if the file no longer exists on disk, and uses pure-text `Ask | Add to composer | ×` line selection bars that preserve `@shortSha` provenance in composer pills, sent message cards, and agent prompts. Artifacts opens on `Members` by default (`Members | Files | Timeline`) and tracks all non-garbage workspace changes (deliverables and code) with unified counts, collapsible `Members` groups, `Files` nested tree or flat natural-sorted list, latest-owner `Timeline` with zero empty turns/tombstones, resting actor attribution, and `@member` + keyword smart search. Artifact Studio provides minimal, pure-text cross-modal refinement: direct multi-rect selection on images (`#1`, `#2`, ...), time-and-frame video annotation (moment pins, multi-clip swimlane, direct frame box selection, and topbar `Save frame`), two-step inline selection bars and ask cards for code (gutter click/drag + text selection), Markdown, CSV/TSV, HTML element picking, and charts, plus Before/After revision compare and non-destructive restore. Floating and pinned modes share a persistent width. Archived threads support browsing, previews, and revision comparison.

---

## 7. Non-Goals

- Embedded terminal emulators.
- Remote SSH / WSL / cloud VM execution hosts and multi-tenant team accounts.
- Public plugin marketplaces.

## Screen Snap & Ask

Woo setup opens Permissions & Privacy after saving the engine and look-back choice.
Users can continue without granting access and revisit the controls under Settings
→ Privacy & Diagnostics. The permission list is shared with the welcome tour.

On macOS Desktop, the fifth page of the welcome tour demonstrates Screen Snap with the
configured shortcut. It shows a user selecting an error card, asking a question
and reading the reply in a mini window. The sixth page offers optional
Full Disk Access, Accessibility and Screen Recording permissions. Each opens
the matching System Settings pane alongside a floating guide. The user can drag
the app into the permission list and enable it there. Skipping or finishing onboarding also dismisses the
introduction permanently.

Existing users who have never tried Screen Snap see the same demonstration
once, after the workspace has been clear of dialogs for 800 ms. They can try
the picker immediately, grant missing permissions or jump to the shortcut
setting. Closing the introduction or opening the picker prevents future prompts.
With reduced motion, the demonstration shows the completed reply.
Windows, Linux and standard Web Mode keep the five-page welcome flow.

On macOS, press Option–Space from any app to open the Cowoo question capsule.
Hover to preview a block such as a conversation row, paragraph, or control.
For actions that appear only on hover, point at the visible button before
pressing the shortcut. The picker previews it without requiring a mouse move.
On a compact accessible toolbar, the button is the first choice and the
toolbar is the next level.
Scroll up or down to adjust the selection level, or drag to select a region.
On macOS 14 and later, a short pause over a canvas or image can reveal visual
blocks when Screen Recording is available. Clicking locks the visible range
and places the capsule nearby. A solid blue outline marks the current selection.
Hovering over a different block adds a lighter dashed preview. Click it to
replace the attachment, or drag to draw a new region. A capsule with a typed
draft stays in place unless it covers the new selection. You can also send
a text question without selecting anything.
Cowoo windows show a prompt to select from another app. Clicking or dragging
over Cowoo leaves the question capsule focused.

Switching macOS Spaces during selection closes the capsule and discards the
selection, including any unfinished region or scrolling capture. The next
shortcut opens a fresh picker in the active Space. Switching apps within the
same Space keeps the selection. An existing floating conversation stays open.
When selecting a new attachment from that conversation, switching Spaces
cancels just the selection and preserves the prior attachment and draft.

With Accessibility enabled, moving the pointer keeps hover controls visible
in the underlying app. The picker prioritizes buttons, links, input fields and
independent images. For text and decoration it prefers the closest meaningful
block. It can detect a canvas or a chat pane even when other parts of the
window expose accessible controls.

Change the global shortcut in Settings → Integrations → Screen Snap & Ask. Click
the current shortcut, then press a modifier and a key. Escape cancels recording.
The introduction and startup conflict notification open this page and highlight
the shortcut row. A shortcut conflict leaves the previous binding active. Reset restores
Option–Space.

Sending opens a floating view of an existing agent direct chat or active project
group chat. The centered conversation switcher changes the live conversation
while preserving the question draft and staged attachment. The close control
is on the left and Open in Main Window is on the right. The latter closes the
floating view and shows the selected conversation at its latest message.

If the focused main window is on the same display, opening the capsule reveals
an application behind it when available. Each successful send synchronizes
the conversation in the background. Activating the main window takes over
the conversation on the same display. On different displays both views stay
open. A text-only question started and sent inside Cowoo's full-screen Space
opens directly in that conversation in the full-screen window.

Clicks in another application keep a floating conversation available for
reference. Clicking empty wallpaper closes the picker or conversation unless
there is a typed draft, an active manual selection, a capture or a pending
send. Closing either window leaves running replies and approvals intact.

The configured shortcut closes the capsule, picker, or conversation from any open state.
Replies continue in the background. The next opening offers Expand Window below
the capsule for the most recent Quick Ask from the past 30 minutes. Picking
screen content dismisses the recall strip.

Smart Snap and Manual Capture sit next to the conversation input. Release a
drawn box to move it or resize it from any edge or corner, then confirm with
Enter, a double-click, or the toolbar. On macOS 14 and later with Screen
Recording, Scroll Capture lets the underlying window scroll normally while
Cowoo stitches the selected area. A small preview shows the entire stitched
image as it grows. It sits to the right of the selection when space allows,
moves to a clear side near screen edges, and uses a compact inset for large
selections. If scrolling skips content, the preview holds the last aligned
image until the user scrolls back. Finish adds one image with a screen count
and a full preview. The toolbar shows live progress, a pause hint, and capture
limits. Escape cancels selection even when the window has lost focus. A capture
started from a conversation returns to that conversation with the attachment.

Settings → Integrations → Screen Snap & Ask offers the enable switch, shortcut
recorder, default agent, and macOS permission status. The floating permission
guide opens System Settings and lets users drag the actual Cowoo app bundle
or reveal it in Finder. Screen Recording alone supports windows and drawn
regions. With Accessibility alone, questions can include visible element text.
Plain text questions work without either permission.

### Starting and following a Woo conversation

The empty chat uses the saved name and keeps free-form profile text private. With no projects, the starter actions offer project creation, planning and conversation. In an existing workspace they offer progress, decisions and delegation. Selecting a starter fills the composer for review.

During an owner turn, Woo shows a localized activity label derived from tool events. Unknown operations get a generic label. Tool arguments, command lines and intermediate results stay out of the activity header. The final response reports the outcome.

Changing a reminder schedule updates its due time. Snoozing defers a single delivery and preserves the recurring calendar anchor. Reminder cards show the effective delivery time and retain distinct owner notes.

### Reviewing Woo memory

About me opens with a short greeting from Woo. A brief personal reaction is optional when supported by a specific experience. Up to three recent local tasks reopen their conversations. Up to five remembered details come from the profile and confirmed global habits. A single optional observation asks for feedback without sending a chat notification. Confirming a habit here keeps it private to Woo. Rejecting an unconfirmed habit clears the current observation without disabling future learning. The list offers a hover or keyboard correction that creates a private pinned preference. The footer opens memory management, where sources, visibility, history, regeneration and permanent deletion remain available. The Woo sidebar separates private entries, shared entries, suggestions, archives, the generated Profile and identity. It links to personal preferences in settings. Suggestions require confirmation before recall. A user can inspect sources, edit an entry, pin it or set an expiry. Sharing previews the audience before approval. Saving an edit withdraws existing grants. Archiving allows restoration. Forgetting removes the stored memory and prevents its automatic recreation. Original conversations and historical source files remain separate.

The generated Profile is a single private, owner-only summary maintained in SQLite from general private memories and structured Woo preferences. It refreshes after a four-hour quiet period, on manual Regenerate, or immediately after a cited memory is forgotten, corrected or archived. Large memory sets are distilled in batches and merged automatically. Generated text is corrected through its source memories. The Profile tab shows the Markdown, revision, update state including map/reduce progress, last error, source titles per entry, and a history list that diffs any saved revision against the current summary. Structured preferences stay editable in settings. The preferred name and structured working preferences default to team visibility. The introduction stays private. The owner can narrow visibility to Leads or Woo, share an exact generated line without granting the source, inspect supporting conversations and confirm or forget observed work habits. A confirmed habit applies across projects in the selected audience. Forgetting suppresses future automatic reports for that habit.

A successful Woo correction or explicit save can show a short-lived undo action in chat. Pending and ignored requests do not generate success messages. Agent owners can manage sharing or transfer Markdown entries in a JSON bundle from the Agent editor.

### Woo today

The Today tab separates overdue deadlines, items due before the next local
midnight, and work Woo will check on the owner's behalf. A missed automated
check is not a missed user deadline. The first page of `GET /api/woo/items`
includes up to twelve prioritized entries selected independently of pagination.
Snoozed, paused and silent items stay out of this view. All follow-ups remain
accessible from the neighboring tab.

### Multilingual names and folder selection

Agent names accept 1–40 Unicode code points after trimming and NFC normalization. Letters, digits, combining marks, spaces, hyphens and underscores are supported. Combining marks cannot start a name or follow a space. Mention completion and routing recognize adjacent East Asian and Thai text and prefer the longest matching name. Composition keystrokes never confirm a suggestion or submit a name.

Local threads can start in one existing project folder. Click or drop a folder, check the selected path and confirm. Selecting the project root leaves the default workspace unchanged. Project creation and editing accept a single replacement in Local mode or multiple Git repositories in Worktree mode. Changes stay in the dialog until saved. Web users can disambiguate matches or supply a missing project path manually.

## Task discussion history

The workspace home lists active discussions first and archives newest first, initially showing three. Peek opens a dedicated tab. Timeline notices and the compact composer preview also lead there. Hover a working member to see the current thinking excerpt, recent tools and elapsed time. Filter by participant, read older pages and follow new exchanges without losing a reading position.

Closing retains a read-only archive outside the public timeline. Older versions may have removed details. Only an explicit whole-message or single-message text selection quote enters the composer. Clicking the saved quote locates its source or keeps the snapshot readable if the source is unavailable. Archived tasks allow copying only. Deleting the task or project removes its discussion history.
