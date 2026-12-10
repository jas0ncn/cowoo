# Cowoo Product Design Document

> **Purpose**: Defines Cowoo's product positioning, domain model, interaction patterns, and workflow guardrails.  
> **Companion Doc**: See [`docs/TECHNICAL_ARCHITECTURE.md`](./TECHNICAL_ARCHITECTURE.md) for system topology, protocols, and data modeling.

---

## 1. Product Positioning & Vision

**Cowoo**: _A team of specialist AI agents for any project._

At the foundation layer, Cowoo follows a Bring-Your-Own-Agent (BYOA) model that integrates the AI agents already installed on a user's machine (Claude Code, OpenAI Codex, Antigravity, and any custom ACP-compatible agent). At the product layer, Cowoo replaces cluttered multi-terminal cockpits and heavyweight team IM channels with a **minimalist, role-based group-chat workflow**. Software development remains a core use case, but a project can just as well be research, operations, or any other kind of work.

### Competitive Differentiation

| Dimension                      | Terminal-Centric ADEs (Orca / Conductor / Paradev) | Team Human+Agent IM (Alook / Ando / Buzz) | First-Party Apps (Codex / Claude) | **Cowoo**                                                    |
| :----------------------------- | :------------------------------------------------- | :---------------------------------------- | :-------------------------------- | :----------------------------------------------------------- |
| **Multi-Engine Mixing (BYOA)** | Strong                                             | Medium-Strong                             | Vendor-locked                     | **Strong (mix engines by role)**                             |
| **Agent Role Model**           | Ephemeral task instances                           | Persistent identity, heavy setup          | Custom agents, single-vendor      | **Lightweight `/learn` cultivation & durable memory**        |
| **Collaboration Paradigm**     | Split terminals / worktree tabs                    | Multi-user channels / IM rooms            | Single chat or hidden subagents   | **Minimalist `@mention` group-chat Threads**                 |
| **Token & Noise Control**      | Manual tab management                              | Channel chatter / broadcast risk          | Opaque background usage           | **Strict single-target `@` routing + auto-collapsed traces** |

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

Project rows offer editing, renaming, archiving, and permanent deletion. Archive hides a project from the sidebar and preserves its roster and threads. Settings lists archived projects for restoration or confirmed permanent deletion. Deletion removes the project, project-scoped agents, conversations, sessions, and handoffs from the database. Global agents, files on disk, and Git worktrees are retained. Archive and deletion require all turns and handoffs to finish.

### 2.2 Agents

Agents in Cowoo are persistent team members with clear names, roles, and accumulated project knowledge:

- **Project Agents**: Scoped to a specific Project (e.g., `@FE`, `@BE`, `@QA`). Each role can run on whichever underlying engine fits best (e.g., `@FE` on Claude Code, `@BE` on Codex, `@QA` on Antigravity).
- **Global Agents**: Project-agnostic specialists (e.g., `@PR` for pull request drafting/review) that can be attached to any Project on demand.
- **Built-in `Lead` Agent**: New Projects start with a Lead whose preset `IDENTITY.md` includes the project name. Users can mention it in any Project thread for help planning work, coordinating workspaces, or creating teammates.

### 2.3 Thread

- Each session under a Project is a **Thread** presented as a clean group chat.
- All active Project Agents, attached Global Agents, and the built-in coordinator appear in the Thread roster, **without ever broadcasting messages to everyone**.
- **Task Thread Archiving vs. Deletion**: Task threads (`direct_agent_id IS NULL`) support reversible **Archive** in addition to irreversible confirmed **Delete** (direct chats follow Agent archiving; external sessions are read-only mirrors):
  - **Archive** is lightweight and non-destructive: clicking Archive on an idle task thread moves it immediately (confirming only when unsaved right-sidebar file tabs exist) into a project-bottom collapsed `Archived (N)` section (hidden when `N = 0`, sorted by `archivedAt DESC`), clears unread state and `pinned`, and shows a single-slot 5-second Undo toast (clicking Undo restores `pinned` and prior focus; later Unarchive clears `pinned`). Archiving preserves SQLite messages, native sessions, handoffs, attributions, attachments, notes, local drafts (including inline `@Agent` mentions), right-sidebar tabs, and Git worktrees. Opening an archived thread renders a read-only view (header badge, locked read-only Worktree popover, hidden composer, disabled file drop, and a footer bar with **Unarchive** and confirmed **Delete**), while allowing message copy, **Branch** into a new active thread, and read-only Diff/file browsing. Busy threads (`streaming`, queued turns, unresolved handoffs, pending interactions, or `paused_guard`) cannot be archived or deleted.
  - **Delete** requires confirmation and permanently removes DB rows, local drafts, right-sidebar tabs, managed symlink containers, and `attachments/` while leaving user files and Git worktrees on disk.
  - **Cross-module semantics**: Empty `@` session mention queries hide unreferenced archived Cowoo threads (retaining any already referenced in the current thread) with a search hint, while keyword searches and sidebar drag-to-mention surface archived threads with an `Archived` badge (ranking active matches ahead of archived matches on equal score) and allow full context injection; clicking historical `@` references navigates directly to the archived read-only view and auto-expands its project and `Archived (N)` section. Direct-chat Participated Threads exclude archived task threads; work-awareness MCP `list_my_work` / `list_project_work` exclude archived threads unless `include_archived: true`, while `read_*` tools remain readable. Project archive/restore preserves each child thread's active/archived state.

---

## 3. Workspace Model

Cowoo selects the working directory for each turn from the current project folders or the checkouts provisioned for that thread. Saved file references retain their mount name across workspace changes.

### 3.1 Project Symlink Workspace

- When a Project is created, Cowoo creates a unified workspace directory containing symlinks to any selected folders.
- With one mounted folder the agent starts directly inside it. With multiple folders the agent starts at their common workspace root and receives a directory map. With no mounts it starts in the empty workspace. Adding or removing project folders takes effect on the next Local turn, including `/learn`. Worktree turns follow the same rule using their own checkouts.

### 3.2 Dual Thread Modes

Each Thread supports two workspace modes. The Agent working directory and right sidebar share the same repository names, so a copied path such as `./frontend/src/app.ts` resolves directly from the Agent's shell, including in one-repository projects.

1. **Local Mode (Default)**
   - Operates directly against the Project's symlinked local directories.
   - Best for fast single-stream iteration with zero dependency reinstalls, `.env` duplication, or dev-server port conflicts.
2. **Worktree Mode (Isolated Branches)**
   - Provisions real `git worktree` checkouts on demand inside the Thread workspace, using the repository name for each subdirectory. The agent names each branch for the current work. Repositories added later can use different branch names, and existing checkouts keep their branches.
   - In a Worktree-mode Thread, the assigned agent or `Lead` can provision the repositories needed for the task. Manual provisioning from the workspace control takes an explicit branch name.
   - **Safety Rule**: Repositories without a provisioned worktree are never exposed as writable symlinks inside a Worktree-mode Thread, preventing accidental edits to the user's primary branch.

---

## 4. Agent Creation & `/learn` Lifecycle

Creating a specialized agent should require minimal ceremony—no hand-authoring massive system prompts.

In **Settings → Agent Engines**, users can install a supported engine. The engine row shows the active executable and version. The gear panel accepts an explicit path, and clearing it restores normal selection. An available version beside the current one starts an update for that installation when Cowoo can verify its source. Other installations show manual update instructions. Installation and update progress remain visible when users return to settings. The gear panel also offers uninstall for a Cowoo-installed copy. Users sign in, sign out, and refresh account status in **Settings → Agent Accounts**, alongside usage and quotas.

### 4.1 Creating an Agent

1. Choose an avatar and name in the agent dialog. Cowoo selects the first available, enabled engine, with Claude as the fallback. Cowoo opens the new direct chat and shows a welcome message asking what the agent should own and which conventions to follow. Names can include spaces, and mentions match the longest complete agent name in the project roster. The mention picker appends a comma when a selected name also starts a longer name, so subsequent text cannot change the recipient.
2. When the user sends `/learn` in chat, Cowoo launches the agent inside the project workspace with a structured learning prompt and the Cowoo MCP memory tools.
3. **Human-Readable Artifacts**: Through Cowoo MCP, the agent writes editable Markdown artifacts:
   - **Identity (`IDENTITY.md` + one-line `scope_summary`)**: Defines responsibilities and boundaries. Updating `scope_summary` automatically refreshes the Project Roster visible to every teammate.
   - **Structured Memory (`memory/MEMORY.md` + topic notes)**: `MEMORY.md` stays concise as an always-injected index; detailed topic files are loaded on demand via MCP to avoid context bloat.
4. **Summary Confirmation**: The agent replies with a concise summary of its role and findings for the developer to review or refine.

### 4.2 Incremental Evolution & Portability

- **In-Flow Learning**: When corrected during normal work (e.g., _"Always use React Query instead of raw fetch"_), an agent can update its own memory via Cowoo MCP. The UI shows an `Updated memory (api-client)` line inside the turn’s collapsed execution trace when memory changes.
- **Everyday learning**: Agents maintain their identity when ongoing responsibilities become clear and merge verified, reusable knowledge into their own notes during regular turns. Notes use repository-relative paths so they remain valid when an agent switches thread workspaces. Notes distinguish confirmed decisions awaiting release from deployed behavior. An agent without an identity can ask the user to clarify ownership while continuing clear work.
- **Re-Learning**: After major refactors, users can invoke `/learn <focus>` on any agent for an incremental refresh.
- **Engine Portability**: Because Cowoo owns the memory store and disables engine-native auto-memory per subprocess, switching an agent's underlying engine (e.g., Claude Code to Codex) retains 100% of its learned project knowledge.

---

### Agent Archiving

Archiving removes the agent from workspace rosters, mentions, and handoff targets. Messages still show the agent's name and avatar, and opening the contact card shows its archived status. A direct chat remains readable and cannot receive new messages while the agent is archived. Settings groups archived agents under Global and project tabs and offers restoration. A running turn or unresolved handoff must finish before the agent can be archived.

## 5. Group-Chat Routing & Context Handoff

### 5.1 Structured Agent Mentions

The task-thread composer uses `@` to select an agent. The first addressed mention in body order receives the human message. Users can address an agent through the picker or by typing a known `@Name` anywhere in prose. Plain mentions in prose retain their agent color. Direct chats have a fixed recipient. A message for a busy recipient stays in the composer queue until dispatch. The user can steer it into the active turn or let it start when the recipient becomes available.

### 5.2 Agent Publications and Activity

Agents publish user-visible Markdown with `send_message`. Users see assignments and teammate replies in the thread, so follow-ups add new information, a decision, or a concise synthesis. Consecutive messages from one turn share an avatar and name. While a turn is active, its summary shows the current activity and elapsed time, and its header offers Stop. A finished summary retains counts and duration after detailed tool activity expires. Successful turns with no publication, activity, or pending handoff confirmation are hidden when the row would contain only the agent and elapsed time.

### 5.3 Asynchronous Collaboration

The first recipient of a human message with at least two distinct agent mentions relays each other agent's assignment before beginning its own work. Each relay is a visible `send_message` publication. Agents decide whether they need a result and can ask the teammate to report back with an `@` mention. After sending the assignment, the sender continues any independent work or ends the turn. A report addressed to the sender can start a new turn. Mentions that trip the frequency guard offer inline confirmation. Each agent has its own thread session and can retrieve eight messages at a time from the shared conversation.

### 5.4 Creating threads from a conversation

Opening a new task thread from the project sidebar shows a local draft for the chosen workspace. Cowoo creates the thread when the user submits the first message and lists it after that message is accepted. The draft keeps the working folder and per-agent model and permission choices until submission.

A user can ask an agent in a task thread or direct chat to open a new task thread. The agent can carry over several opening messages in order. Each message can wake the first mentioned recipient. The new thread links back to its origin and the agent can share the new thread's link in the source conversation. Current-thread history marks which public messages other agents are actively working on.

See [Thread Conversation Design](THREAD_CONVERSATION_DESIGN.md) for contracts, access rules and compatibility.

## 6. UI Layout Principles

Cowoo stays visually calm and focused with a three-region desktop layout:
- **Left Sidebar**: Below `Automations` sits a two-segment tab switcher (`Projects | External Sessions`) that switches the sidebar list without disturbing the active center thread or composer. In the **Projects** tab, each project uses a left-aligned chevron, an always-visible new-thread icon, and a hover edit action, and expands into a compact horizontal strip of agent avatars (ending with a dashed `+` add-agent button and inline overflow toggle) directly above task threads with no redundant section sub-headers. Active agents in projects with two or more members can be reordered within their project by dragging (1D horizontal when collapsed, 2D wrapped grid when expanded, with hover-over-`+N` auto-expand) or with `ArrowLeft`/`ArrowRight` keys; the trailing `+N`/`^` and `+` buttons stay pinned, and reordering changes display order only without affecting `managerAgentId`, default routing, or cross-project boundaries. Project rows can be reordered by dragging or with the keyboard. Project order, expanded rows, and the selected conversation are restored after restart. Projects with more than six active task threads show the first six by default (`Archived (N)` sits below the expand/collapse button and collapses independently on restart unless the restored active thread is archived). Each project's thread list can be expanded or collapsed independently, and its setting is restored after restart. Task threads are ordered with pinned threads first, then by the time the user last sent a message in each thread, newest first, and fall back to the thread's creation time when it has no user messages; sending a message moves that thread to the top. Task rows show the latest text preview with a compact stack of participating agent avatars leading on the left of row 2 (`gap-1`) so preview metadata stays visually separated from the top-right unread badge. The Compact sidebar switch under Settings → Appearance → Interface hides row 2 while preserving the left status icon and right cobalt unread count at narrow (`220px`) widths. Color and semantics are strictly decoupled across the sidebar: cobalt blue (`--brand`) exclusively denotes unread counts (`1–99` / `99+`, hidden at `0`, counting terminal `done`/`error` agent replies newer than the persisted read cursor while excluding welcome, user, system, handoff, streaming, and aborted turns), and amber (`--status-attention` / `--status-attention-solid`) exclusively denotes `waiting` for confirmation (active `PendingInteraction`, `pending_confirm` handoff, or `paused_guard`). Task thread rows never change row background; left icons follow `waiting (CircleAlert) > running (LoaderCircle) > pinned (Pin) > unread (MessageSquareDot) > idle (MessageSquare)`, `waiting` shows an amber row-2 subtitle in standard mode, and the top-right title slot renders only the cobalt unread count (including active rows, running + unread in parallel, and waiting + unread). When a project has more than six active task threads and is collapsed, the `Show all threads` trigger aggregates only hidden active threads (`7+`) with an amber `!` badge and/or soft cobalt unread badge side-by-side and clears upon expansion. Clicking an agent opens the project-specific direct conversation. Each agent avatar in the project strip displays mutually exclusive 4-level direct-message status overlays strictly isolated to that `(project, agent)` direct thread (`waiting` 15px cutout solid amber `!` > `loading` pulsing thinking bubble > `unread` 15px cobalt count > `idle`, never mixing task thread activity or cross-project global agent chats). When the agent strip overflows, the `+N` button aggregates only hidden agents under the same 4-level priority and clears upon expansion; collapsed project rows aggregate both active task and direct threads under `waiting (!) > loading (•••) > unread (solid cobalt total)` with a detailed breakdown tooltip and hide once expanded. Compact sidebar mode does not hide direct-message bubbles or unread badges. In the **External Sessions** tab (decoupled from Cowoo Projects), a top search bar and horizontal source filter pills (`All`, `Codex`, `Cursor`, `Antigravity`, `Claude Code`) filter a single flat chronological list (`updatedAt` descending) where each row displays the official `@lobehub/icons-static-svg` logo, pure title, and compact relative timestamp, with bottom pagination. Clicking an external session opens a live read-only view in the center pane aligned with Cowoo's native chat message list and trace fold UI, with a read-only footer and live source sync. Both task threads and external sessions can be dragged directly from the left sidebar into the center composer to insert `@` session references.
- **Unified Session `@` Mentions**: The vertical `@` picker includes a divider-separated **Sessions** group covering both Cowoo internal threads and external read-only sessions (excluding the active thread itself), ranked with already-referenced sessions first and falling back to cross-project matches on keyword search. Up to 5 sessions can be referenced per message, with live two-tier context injection (inline under 4K chars, or summary + on-demand MCP reading) and strict Depth = 1 non-recursive loading. Settings exposes per-source toggles and an agent context access policy (`referenced_only` by default).
- **File previews**: The folder button in the right toolbar opens a floating workspace tree. File tabs share one italicized preview tab for single-click navigation. Double-clicking the file or its tab keeps it open, and editing also keeps the tab open. File tabs display workspace-relative paths or full external paths and provide an editable CodeMirror view with explicit save. Markdown opens rendered, resolves local images relative to its source, and offers a source toggle. Local `.html`/`.htm` files follow the same rendered-by-default workflow inside a strictly sandboxed inline preview (`<Code />` / `<Eye />` source toggle, instant unsaved-draft preview, clean-state live watch reload, dirty-state draft preservation, and an optional dismissible sandbox notice banner when printing, popups, or restricted local resources are requested), while line-anchored links (`:N`, `#LN`) jump directly to source mode. Desktop mode adds system default browser launch (bypassing editor associations for `.html`) via `Shift+click` on non-line-anchored HTML chat/Markdown/`@` links (preserving `?query` and non-line `#hash`), a `Globe` address bar button (showing an amber dot and non-blocking saved-version toast without saving when dirty, disabled when missing, and brief destructive ring on launch failure), a top file-tree context menu action, and a primary `Open in browser` button on unpreviewable (`> 2 MB` or non-UTF-8) existing HTML files; Web debug mode keeps inline HTML preview and source toggling while hiding desktop-only browser launch controls. Image tabs render common image formats. The tree supports resizing and a pinned column. Fenced code blocks with recognized language tags load highlighting on approach to the viewport. Images open in a centered, inset viewer over the workspace with zoom, rotation, and download controls. The address bar offers browsable workspace breadcrumbs, a desktop file manager action button next to Copy path (disabled with a reason tooltip when the file is missing), and copies the displayed path, including the `./` prefix and mount name for workspace files. Unpreviewable existing items (such as `.app` bundles or binary artifacts) also show an inline button to reveal or open them in the OS file manager, and workspace file tree rows (floating, pinned, and breadcrumb popovers) provide a context menu with file manager reveal/open and Copy path. Regular files and macOS bundles reveal in their parent directory without launching, while ordinary folders open directly against the real local repository, subpath, or isolated worktree path; failures surface a non-blocking auto-dismissing error toast. Chat file links open a file tab, including external files without a tree. HTTP and HTTPS links open according to the configured browser routing target (`webUrlOpenTarget` / `localUrlOpenTarget`).
- **Right Sidebar**: For task threads (and no-project or external session views), the sidebar home offers the URL address bar, three quick-entry cards (`Changes`, `Files`, and `New Agent`), and the current project's agents roster, which opens a creation dialog for new agents and an editor tab for existing agents (retaining avatar, name, engine, model, scope, identity, and memory). The roster supports vertical drag-and-drop exclusively via a hover-revealed left grip handle (showing the grab cursor and initiating drag only on the handle while keeping default card body interactions, with edge auto-scroll) plus `ArrowUp`/`ArrowDown` keyboard reordering synchronized in real time with the left sidebar, linked pickers, and daemon persistence. For direct chats (both persisted and pending before the first message), the sidebar home keeps the URL address bar, narrows quick entries to two cards (`Changes` with an uncommitted file counter badge, disabled with an explanatory tooltip before the first message; and `Files`), and replaces the project agents roster with a live-updating **Participated Threads** list scoped to the current project's task threads (`pinned DESC, updatedAt DESC`). Participated thread rows share the global `waiting` and unread status store: waiting rows show a left amber `CircleAlert`, right amber `Waiting` pill, and amber waiting subtitle; running rows show a `Running` pill; idle rows show relative time paired with the cobalt unread badge when unread > 0; clicking any row uses the same P1/P2/P3 timeline entry positioning. In direct chats, the Changes panel retains the full workspace uncommitted Git diff scope while defaulting to `By Agent` on first open when the active direct-chat agent has attributed changes—pinning and highlighting that agent's group with a `Current` badge, surfacing per-file origin labels (`This direct chat` vs. source task thread title), and preserving manual `By Repo / By Agent` toggles within the session. The top-right sidebar toggle saves the open or collapsed preference across restarts. Opening a tool while the sidebar is collapsed temporarily reveals it for that conversation. Closing the last tool that temporarily revealed it collapses the sidebar again. Each thread owns its file previews, Git diffs, browser tabs, and selected tab. Agent editor tabs stay open for the current app session. Switching threads restores the selected tab and preserves unsaved file edits. File panels load on selection and stay mounted while they have unsaved edits. A browser tab releases its native view after ten continuous minutes in the background. Selecting it again reloads its last URL. The file tree and Git status use the selected thread's project and workspace mode. External sessions have their own browser tabs. Browser MCP commands operate on the calling thread's tabs. A direct message can become an editable project task draft.
- **Agent contact**: Selecting a mention, sender name, or sender avatar opens a compact profile with the agent's responsibilities and actions for direct chat and configuration. Unnamed task threads receive a short summary of the opening request in its language.
- **Composer file attachments**: Users can drag local files onto the conversation main pane, paste Finder/Explorer files or screenshots, or use **Attach files**. Images and other files share one pending strip (images above, files below) with partial-accept notices for folders, empty files, duplicates, and quota limits (10 total, 8 images, 8 MB/image, 20 MB/file, 50 MB total). Attachment-only messages are allowed. Sent bubbles keep the same image-then-file order; text files up to 2 MB open a right-sidebar preview (with `.html`/`.htm` rendering inline by default, offering `Shift+click` and a hover `Globe` action to launch the system default browser alongside `FolderOpen`), HTML attachments over 2 MB launch directly in the system default browser with a hover `FolderOpen` reveal action, and other large or binary files reveal in the OS file manager. Queued turns show compact attachment pills. The first addressed agent receives the attachment context.
- **Center Main Pane**: Task threads provide workspace controls, live activity, reading-driven unread tracking, and a composer with structured `@` selection and `/learn`. Entering any task thread or direct chat (via sidebar, right panel, desktop notification, or cold-start restore) captures a one-time entry unread snapshot once history finishes loading and positions the viewport strictly by priority: **P1** explicit message jump (diff quote), **P2** first unread message anchored with a `20px` top breathing gap and a persistent new-messages divider directly above it (clamping naturally to the bottom when unread fits within one screen, with resize-observer anti-drift pinning while Markdown/code/Mermaid/images measure), or **P3** instant scroll to bottom when unread is `0`. Read watermarks advance monotonically per terminal agent message only when all five focus-guard conditions hold (`activeThreadId` match, `chat` view, Settings closed, no external session open, visible and focused window) and the message's real rendered bottom edge enters the viewport (or container distance-to-bottom `<= 80px`), preserving partial read progress across switches. Staying at the bottom (`<= 80px`) while focused auto-follows and clears arriving replies with zero badge flash; scrolling up (`> 80px`) never forces a jump to bottom and surfaces a three-state floating Jump Pill (`↓ N new` above first unread, `↓ N unread` within the unread zone to jump to bottom and clear, or circular `↓` when unread is `0`, honoring `prefers-reduced-motion`). Desktop attention notifications (`approval_required`, `question_asked`, `handoff_confirmation`) keep their `when_unfocused` default. The composer proposes the most recently addressed agent or the project Lead and stores unsent text per thread. The selected recipient's model picker exposes the engine's supported reasoning and permission options. Direct chats use their fixed agent and retain a project-and-agent draft key.
- **Connectors (Remote Chat Channels)**: Under **Settings → Integrations → Connectors**, Cowoo provides a provider-agnostic remote chat framework starting with **Feishu / Lark** (see [`docs/CONNECTOR.md`](./CONNECTOR.md)). Users onboard via one-scan official SDK QR registration (with collapsed manual `App ID` / `App Secret` fallback), pair their cross-app `union_id` into a Fail-Closed Owner Allowlist, and optionally connect dedicated Agent Bots, Project Topic-Message Groups, or standalone Task Thread groups via standalone dialogs or bottom collapsed disclosures. Bound threads show a compact clickable header pill and Feishu-origin user messages carry an inline `Feishu` micro-badge; Settings also provides a persistent Prevent System Sleep toggle (`prevent-app-suspension`) so background tasks and remote connectors remain reachable while the screen is locked. Agents can also assist via read-only and locally approval-gated Cowoo MCP connector tools while keeping credentials strictly local to Desktop and Daemon.
- **Right Collapsible Drawer (Hidden by Default)**: On-demand repository-grouped Git Diff summary and pending permission approvals for the active Thread.

---

## 7. Non-Goals

- Embedded PTY terminal emulators (`xterm.js`).
- Remote SSH / WSL / cloud VM execution hosts and multi-tenant team accounts.
- Public plugin marketplaces.
