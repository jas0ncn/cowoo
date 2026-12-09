# Cowoo Product Design Document

> **Purpose**: Defines Cowoo's product positioning, domain model, interaction patterns, and workflow guardrails.  
> **Companion Doc**: See [`docs/TECHNICAL_ARCHITECTURE.md`](./TECHNICAL_ARCHITECTURE.md) for system topology, protocols, and data modeling.

---

## 1. Product Positioning & Vision

**Cowoo**: *A team of specialist AI agents for any project.*

At the foundation layer, Cowoo follows a Bring-Your-Own-Agent (BYOA) model that integrates the AI agents already installed on a user's machine (Claude Code, OpenAI Codex, Antigravity, and any custom ACP-compatible agent). At the product layer, Cowoo replaces cluttered multi-terminal cockpits and heavyweight team IM channels with a **minimalist, role-based group-chat workflow**. Software development remains a core use case, but a project can just as well be research, operations, or any other kind of work.

### Competitive Differentiation

| Dimension | Terminal-Centric ADEs (Orca / Conductor / Paradev) | Team Human+Agent IM (Alook / Ando / Buzz) | First-Party Apps (Codex / Claude) | **Cowoo** |
| :--- | :--- | :--- | :--- | :--- |
| **Multi-Engine Mixing (BYOA)** | Strong | Medium-Strong | Vendor-locked | **Strong (mix engines by role)** |
| **Agent Role Model** | Ephemeral task instances | Persistent identity, heavy setup | Custom agents, single-vendor | **Lightweight `/learn` cultivation & durable memory** |
| **Collaboration Paradigm** | Split terminals / worktree tabs | Multi-user channels / IM rooms | Single chat or hidden subagents | **Minimalist `@mention` group-chat Threads** |
| **Token & Noise Control** | Manual tab management | Channel chatter / broadcast risk | Opaque background usage | **Strict single-target `@` routing + auto-collapsed traces** |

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
      └── Timeline: explicit @mentions, auto-collapsed execution traces, collapsed handoff entries
```

### 2.1 Project
* Mirrors the standard project concept developers already expect.
* **Native Multi-Repo Support**: A Project can start without linked folders, or mount one or more local folders or Git repositories (e.g., `shop-fe` + `shop-be`). Folders can be linked later in project settings.
* **Project Onboarding**: After choosing the name, workspace mode, and optional folders, the user opens a direct chat with `Lead`. The welcome message explains how to mention Lead. With an empty workspace it immediately asks what the user wants to do. With existing content Lead reviews the workspace, shares a brief overview, and proposes a starter team with names and responsibilities based on the project. Lead asks whether to create the team or adjust the plan and waits for approval. Specialist agents handle implementation and testing.
* **Non-Invasive Boundary**: The Project defines the shared workspace boundary without hard-binding individual agents to rigid repository write locks. Specialization emerges naturally from user prompts and `/learn`.

Project rows offer editing, renaming, archiving, and permanent deletion. Archive hides a project from the sidebar and preserves its roster and threads. Settings lists archived projects for restoration or confirmed permanent deletion. Deletion removes the project, project-scoped agents, conversations, sessions, and handoffs from the database. Global agents, files on disk, and Git worktrees are retained. Archive and deletion require all turns and handoffs to finish.

### 2.2 Agents
Agents in Cowoo are persistent team members with clear names, roles, and accumulated project knowledge:

* **Project Agents**: Scoped to a specific Project (e.g., `@FE`, `@BE`, `@QA`). Each role can run on whichever underlying engine fits best (e.g., `@FE` on Claude Code, `@BE` on Codex, `@QA` on Antigravity).
* **Global Agents**: Project-agnostic specialists (e.g., `@PR` for pull request drafting/review) that can be attached to any Project on demand.
* **Built-in `Lead` Agent**: New Projects start with a Lead whose preset `IDENTITY.md` includes the project name. Users can mention it in any Project thread for help planning work, coordinating workspaces, or creating teammates.

### 2.3 Thread
* Each session under a Project is a **Thread** presented as a clean group chat.
* All active Project Agents, attached Global Agents, and the built-in coordinator appear in the Thread roster, **without ever broadcasting messages to everyone**.

---

## 3. Workspace Model

Cowoo selects the working directory for each turn from the current project folders or the checkouts provisioned for that thread. Saved file references retain their mount name across workspace changes.

### 3.1 Project Symlink Workspace
* When a Project is created, Cowoo creates a unified workspace directory containing symlinks to any selected folders.
* With one mounted folder the agent starts directly inside it. With multiple folders the agent starts at their common workspace root and receives a directory map. With no mounts it starts in the empty workspace. Adding or removing project folders takes effect on the next Local turn, including `/learn`. Worktree turns follow the same rule using their own checkouts.

### 3.2 Dual Thread Modes
Each Thread supports two workspace modes. The Agent working directory and right sidebar share the same repository names, so a copied path such as `./frontend/src/app.ts` resolves directly from the Agent's shell, including in one-repository projects.

1. **Local Mode (Default)**
   * Operates directly against the Project's symlinked local directories.
   * Best for fast single-stream iteration with zero dependency reinstalls, `.env` duplication, or dev-server port conflicts.
2. **Worktree Mode (Isolated Branches)**
   * Provisions real `git worktree` checkouts on demand inside the Thread workspace, using the repository name for each subdirectory. The agent names each branch for the current work. Repositories added later can use different branch names, and existing checkouts keep their branches.
   * In a Worktree-mode Thread, the assigned agent or `Lead` can provision the repositories needed for the task. Manual provisioning from the workspace control takes an explicit branch name.
   * **Safety Rule**: Repositories without a provisioned worktree are never exposed as writable symlinks inside a Worktree-mode Thread, preventing accidental edits to the user's primary branch.

---

## 4. Agent Creation & `/learn` Lifecycle

Creating a specialized agent should require minimal ceremony—no hand-authoring massive system prompts.

### 4.1 Creating an Agent

1. Choose an avatar and name in the agent dialog. Cowoo selects the first available, enabled engine, with Claude as the fallback. Cowoo opens the new direct chat and shows a welcome message asking what the agent should own and which conventions to follow. Names can include spaces, and mentions match the longest complete agent name in the project roster. The mention picker appends a comma when a selected name also starts a longer name, so subsequent text cannot change the recipient.
2. When the user sends `/learn` in chat, Cowoo launches the agent inside the project workspace with a structured learning prompt and the Cowoo MCP memory tools.
3. **Human-Readable Artifacts**: Through Cowoo MCP, the agent writes editable Markdown artifacts:
   * **Identity (`IDENTITY.md` + one-line `scope_summary`)**: Defines responsibilities and boundaries. Updating `scope_summary` automatically refreshes the Project Roster visible to every teammate.
   * **Structured Memory (`memory/MEMORY.md` + topic notes)**: `MEMORY.md` stays concise as an always-injected index; detailed topic files are loaded on demand via MCP to avoid context bloat.
4. **Summary Confirmation**: The agent replies with a concise summary of its role and findings for the developer to review or refine.

### 4.2 Incremental Evolution & Portability
* **In-Flow Learning**: When corrected during normal work (e.g., *"Always use React Query instead of raw fetch"*), an agent can update its own memory via Cowoo MCP. The UI shows an `Updated memory (api-client)` line inside the turn’s collapsed execution trace when memory changes.
* **Everyday learning**: Agents maintain their identity when ongoing responsibilities become clear and merge verified, reusable knowledge into their own notes during regular turns. Notes use repository-relative paths so they remain valid when an agent switches thread workspaces. Notes distinguish confirmed decisions awaiting release from deployed behavior. An agent without an identity can ask the user to clarify ownership while continuing clear work.
* **Re-Learning**: After major refactors, users can invoke `/learn <focus>` on any agent for an incremental refresh.
* **Engine Portability**: Because Cowoo owns the memory store and disables engine-native auto-memory per subprocess, switching an agent's underlying engine (e.g., Claude Code to Codex) retains 100% of its learned project knowledge.

---

### Agent Archiving

Archiving removes the agent from workspace rosters, mentions, and handoff targets. Messages still show the agent's name and avatar, and opening the contact card shows its archived status. A direct chat remains readable and cannot receive new messages while the agent is archived. Settings groups archived agents under Global and project tabs and offers restoration. A running turn or unresolved handoff must finish before the agent can be archived.

## 5. Group-Chat Routing & Context Handoff

### 5.1 Explicit Assignee Routing
* The composer has an **Assign to** row above the editor (`Assign to: [Agent A ×] [Agent B ×] [+ Add]`). The agents listed there are the message's recipients — **only those explicit assignees receive the message and wake up**.
* **Body `@` is a reference, not a dispatch.** An agent mentioned inside the message text (for example, asking another agent "why isn't `@Tool Module Expert` handling this?") is rendered as a reference and never wakes that agent. Recipients are always chosen from the assignee row, never inferred from prose.
* **Multiple assignees run in parallel.** Selecting several agents produces one turn per idle recipient (busy recipients queue their turn), so parallel work no longer depends on how many `@` mentions appear in the text.
* **Dispatch mode setting.** Settings → Chat → Composer exposes a **Composer dispatch** choice: **Explicit assignee** (default, the row above) or **Quick @ mention** (legacy: recipients are parsed from `@` mentions in the message and the row is hidden). The choice persists locally and applies to every task thread.
* Direct chats hide the assignee row and keep a fixed single recipient.
* Non-recipient agents never pay tokens to read another agent's prompts or intermediate tool logs.
* Within a Thread, each `(Thread, Agent)` pair maintains its own persistent native session (`resume`), preserving continuity for that agent's work while staying insulated from teammates' noisy intermediate execution traces.

### 5.2 Live Execution Trace → Auto-Collapsed Summary
Each agent turn in the Thread renders in three structured parts:
1. **Header**: Agent name, status, duration, and changed-file count.
2. **Execution Trace (Auto-Collapsible)**:
   * **While running**: Streams reasoning snippets, file operations, command runs, and permission prompts live.
   * **Upon completion**: Automatically collapses into a single compact line (e.g., `▸ 7 steps · 3 files modified`), expandable anytime.
3. **Final Reply & Handoff**: The latest assistant text stays visible. Earlier text and tool calls appear in order in the execution trace. Each handoff appears once as a collapsed system entry at its creation time, with its current status and confirmation actions inside.

### 5.3 Teammate Awareness & Async Relay Handoffs
* **Roster Injection**: Every agent turn receives a compact Project Roster (`@name: scope_summary`) in system context so teammates know who owns what without wasting extra tool calls.
* **Async Relay (Non-Blocking)**:
  * Example: `@QA` discovers a frontend bug and calls Cowoo MCP's `handoff_to_agent` targeting `FE`.
  * After a successful handoff, the sender tells the user who received the task in one short sentence. The recipient receives a self-contained brief covering the user's goal, the requested work and deliverable, relevant findings and constraints, and any supporting file references. The sender's conversation history and tool results are private to its session.
  * Cowoo immediately enqueues the handoff and returns confirmation so `@QA` concludes its turn cleanly—preventing suspended processes and nested deadlocks.
  * Cowoo inserts a collapsed timeline entry (`QA → FE`) and dispatches `@FE` next.
* **Unified Context Passing (3 Modes in One Tool)**:
  1. **Inline Markdown Query (Default)**: Pass structured Markdown directly in `content`; Cowoo delivers it as the receiving agent's next prompt without dirtying the user's Git tree.
  2. **Workspace File References (`refs`)**: Point to existing code paths, line ranges, or repo docs so the receiver reads source directly instead of duplicating tokens.
  3. **External Thread Notes**: For large specs, API contracts, or QA reports, write Markdown into `~/.cowoo/threads/{thread_id}/notes/` (outside user Git repos) and reference it via `refs`.

### 5.4 Automatic Relay & Sliding-Window Consecutive Handoff Guard
* **Async Relay** automatically dispatches queued handoffs after a successful turn in a task thread.
* **Sliding-Window Guard** (evaluated per unordered agent pair `(A, B)` since the most recent human message):
  * `1 minute`: max **4** consecutive handoffs
  * `10 minutes`: max **8** consecutive handoffs
  * `1 hour`: max **16** consecutive handoffs
* **Human Reset**: Any user message in the Thread resets the consecutive baseline.
* **Tripped Behavior**: Reaching any window limit pauses the handoff and displays an interactive confirmation card (`Continue`, `Edit & Send`, or `Cancel`).

---

## 6. UI Layout Principles

Cowoo stays visually calm and focused with a three-region desktop layout:
* **Left Sidebar**: Below `Automations` sits a two-segment tab switcher (`Projects | External Sessions`) that switches the sidebar list without disturbing the active center thread or composer. In the **Projects** tab, each project uses a left-aligned chevron, an always-visible new-thread icon, and a hover edit action, and expands into a compact horizontal strip of agent avatars (ending with a dashed `+` add-agent button and inline overflow toggle) directly above task threads with no redundant section sub-headers. Active agents in projects with two or more members can be reordered within their project by dragging (1D horizontal when collapsed, 2D wrapped grid when expanded, with hover-over-`+N` auto-expand) or with `ArrowLeft`/`ArrowRight` keys; the trailing `+N`/`^` and `+` buttons stay pinned, and reordering changes display order only without affecting `managerAgentId`, default routing, or cross-project boundaries. Project rows can be reordered by dragging or with the keyboard. Project order, expanded rows, and the selected conversation are restored after restart. Projects with more than six task threads show the first six by default. Each project's thread list can be expanded or collapsed independently, and its setting is restored after restart. Task threads are ordered with pinned threads first, then by the time the user last sent a message in each thread, newest first, and fall back to the thread's creation time when it has no user messages; sending a message moves that thread to the top. Task rows show the latest text preview and a compact stack of participating agent avatars by default. The Compact sidebar switch under Settings → Appearance → Interface hides both. Clicking an agent opens the project-specific direct conversation. Each agent avatar in the project strip displays mutually exclusive direct-message status overlays strictly isolated to that `(project, agent)` direct thread (never mixing task thread activity or cross-project global agent chats): a top-right pulsing thinking bubble while the direct thread is running (coexisting with the active ring and freezing to static dots under `prefers-reduced-motion`), or a right-anchored unread count badge (`1–99` and `99+`, counting terminal `done`/`error` agent replies newer than the persisted read watermark while excluding welcome messages and user-aborted turns). Unread counts clear synchronously when the user is actively viewing the direct chat in the focused window (`chat` view, Settings closed, no external session open). When the agent strip overflows, the `+N` button aggregates only hidden agents (`loading` taking priority over summed unread counts) and clears upon expansion; collapsed project rows show a lightweight project-wide thinking pill or summed unread count before the hover actions and hide it once expanded. Compact sidebar mode does not hide direct-message bubbles. In the **External Sessions** tab (decoupled from Cowoo Projects), a top search bar and horizontal source filter pills (`All`, `Codex`, `Cursor`, `Antigravity`, `Claude Code`) filter a single flat chronological list (`updatedAt` descending) where each row displays the official `@lobehub/icons-static-svg` logo, pure title, and compact relative timestamp, with bottom pagination. Clicking an external session opens a live read-only view in the center pane aligned with Cowoo's native chat message list and trace fold UI, with a read-only footer and live source sync. Both task threads and external sessions can be dragged directly from the left sidebar into the center composer to insert `@` session references.
* **Unified Session `@` Mentions**: The vertical `@` picker includes a divider-separated **Sessions** group covering both Cowoo internal threads and external read-only sessions (excluding the active thread itself), ranked with already-referenced sessions first and falling back to cross-project matches on keyword search. Up to 5 sessions can be referenced per message, with live two-tier context injection (inline under 4K chars, or summary + on-demand MCP reading) and strict Depth = 1 non-recursive loading. Settings exposes per-source toggles and an agent context access policy (`referenced_only` by default).
* **File previews**: The folder button in the right toolbar opens a floating workspace tree. File tabs share one italicized preview tab for single-click navigation. Double-clicking the file or its tab keeps it open, and editing also keeps the tab open. File tabs display workspace-relative paths or full external paths and provide an editable CodeMirror view with explicit save. Markdown opens rendered, resolves local images relative to its source, and offers a source toggle. Image tabs render common image formats. The tree supports resizing and a pinned column. Fenced code blocks with recognized language tags load highlighting on approach to the viewport. Images open in a centered, inset viewer over the workspace with zoom, rotation, and download controls. The address bar offers browsable workspace breadcrumbs, a desktop file manager action button next to Copy path (disabled with a reason tooltip when the file is missing), and copies the displayed path, including the `./` prefix and mount name for workspace files. Unpreviewable existing items (such as `.app` bundles or binary artifacts) also show an inline button to reveal or open them in the OS file manager, and workspace file tree rows (floating, pinned, and breadcrumb popovers) provide a context menu with file manager reveal/open and Copy path. Regular files and macOS bundles reveal in their parent directory without launching, while ordinary folders open directly against the real local repository, subpath, or isolated worktree path; failures surface a non-blocking auto-dismissing error toast. Chat file links open a file tab, including external files without a tree. HTTP and HTTPS links open in the default browser.
* **Right Sidebar**: For task threads (and no-project or external session views), the sidebar home offers the URL address bar, three quick-entry cards (`Changes`, `Files`, and `New Agent`), and the current project's agents roster, which opens the agent dialog for creation or editing (retaining avatar, name, engine, model, scope, identity, and memory) and supports vertical drag-and-drop exclusively via a hover-revealed left grip handle (showing the grab cursor and initiating drag only on the handle while keeping default card body interactions, with edge auto-scroll) plus `ArrowUp`/`ArrowDown` keyboard reordering synchronized in real time with the left sidebar, linked pickers, and daemon persistence. For direct chats (both persisted and pending before the first message), the sidebar home keeps the URL address bar, narrows quick entries to two cards (`Changes` with an uncommitted file counter badge, disabled with an explanatory tooltip before the first message; and `Files`), and replaces the project agents roster with a live-updating **Participated Threads** list scoped to the current project's task threads (`pinned DESC, updatedAt DESC`). In direct chats, the Changes panel retains the full workspace uncommitted Git diff scope while defaulting to `By Agent` on first open when the active direct-chat agent has attributed changes—pinning and highlighting that agent's group with a `Current` badge, surfacing per-file origin labels (`This direct chat` vs. source task thread title), and preserving manual `By Repo / By Agent` toggles within the session. Each thread owns its file previews, Git diffs, browser tabs, and selected tab. Switching threads restores the selected tab and preserves unsaved file edits. File panels load on selection and stay mounted while they have unsaved edits. A browser tab releases its native view after ten continuous minutes in the background. Selecting it again reloads its last URL. The file tree and Git status use the selected thread's project and workspace mode. External sessions have their own browser tabs. Browser MCP commands operate on the calling thread's tabs. A direct message can become an editable project task draft.
* **Agent contact**: Selecting a mention, sender name, or sender avatar opens a compact profile with the agent's responsibilities and actions for direct chat and configuration. Unnamed task threads receive a short summary of the opening request in its language.
* **Composer file attachments**: Users can drag local files onto the conversation main pane, paste Finder/Explorer files or screenshots, or use **Attach files**. Images and other files share one pending strip (images above, files below) with partial-accept notices for folders, empty files, duplicates, and quota limits (10 total, 8 images, 8 MB/image, 20 MB/file, 50 MB total). Attachment-only messages are allowed. Sent bubbles keep the same image-then-file order; text files up to 2 MB open a read-only right-sidebar preview, while larger or binary files reveal in the OS file manager. Queued turns show compact attachment pills. Only the explicit assignees receive the attachment context.
* **Center Main Pane**: Minimalist group-chat Thread with workspace mode control (`Local` / `Worktree (N)`), auto-collapsing execution blocks, and a bottom composer supporting an **Assign to** row, `@` references, and `/learn`. The composer prefills the assignee row with the most recently addressed agent in that task thread, or the assigned project manager in a new thread. Direct chats keep a fixed recipient and hide the assignee row. The assignee list is persisted with unsent drafts so switching threads restores it. Saved drafts, including an explicitly cleared input, take precedence. Agent profiles allow a user to transfer the project manager role. Unsent text is stored locally per thread. A direct chat uses its project and agent as its draft key even before its first message. In task threads the model picker lists each assignee once, in assignee order. With multiple assignees, opening the picker shows an agent menu. Each agent has a Permissions submenu for its supported approval modes. The menu marks the effective mode. A mode different from the engine default persists across conversations as an override. Selecting the engine’s current default mode restores inheritance. Direct chats display the effective permission mode beside the model. Each agent's model choices use a searchable picker that marks the selected option. For a single agent, the same picker contains the supported reasoning levels; the multi-agent menu retains its separate Reasoning submenu. The assignee row determines the message recipients; body `@` mentions never change routing. Each user message stores its recipient list and shows it as an assignee chip row above the bubble. Direct chats always show the recipient's model picker. The model picker offers the reasoning levels advertised by the selected Codex model. An explicit choice applies to subsequent sends in that conversation for that agent and model during the desktop session.
* **Right Collapsible Drawer (Hidden by Default)**: On-demand repository-grouped Git Diff summary and pending permission approvals for the active Thread.

---

## 7. Non-Goals

* Embedded PTY terminal emulators (`xterm.js`).
* Remote SSH / WSL / cloud VM execution hosts and mobile companion apps.
* External chat/issue bots (Slack, Discord, Linear, GitHub webhooks) and multi-user accounts.
* Plugin marketplaces.
