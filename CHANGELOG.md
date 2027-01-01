# Changelog

All notable changes to Cowoo are documented in this file.

## [v1.1.4] - 2027-01-01

Changes since `v1.1.3`:

### Features

- add Telegram connector and thread binding menus (eced474)

### Bug Fixes

- restrict Codex Ask to workspace reads (51ccca6)

## [v1.1.3] - 2026-12-31

Changes since `v1.1.2`:

### Features

- **desktop:** open discussion tabs and link quotes to peer messages (dd5e458)
- **desktop:** reconcile paginated discussion history with live delivery events (472854f)
- validate discussion quotes and isolate them from recipient routing (bb2e244)
- archive discussion messages and page retained history (a41d639)
- **desktop:** accept folder drops in thread and project dialogs (9fe5408)
- **desktop:** bridge native folder selection in web mode (6cc75c2)
- **daemon:** validate local workspaces and match dropped folder fingerprints (e39c776)
- **shared:** define folder resolution request and response schemas (2dfd739)
- **desktop:** support multilingual agent editing and inline mention completion (97b7750)
- **daemon:** normalize agent routing and display readable session mentions (09fdd41)
- **shared:** support multilingual agent names and mentions (6213b88)

### Documentation

- describe multilingual mentions and folder resolution (c735059)

## [v1.1.2] - 2026-12-29

Changes since `v1.1.1`:

### Features

- **desktop:** replace Woo quick prompts with attachments and session mentions (61026df)
- **daemon:** support scoped Woo session references and folder attachments (4765949)
- **daemon:** address the owner by preferred name in agent prompts (64f7a31)

### Bug Fixes

- **daemon:** tell Woo about its daily review schedule (f4c96b1)
- **daemon:** restore matching reasoning catalogs before model refresh (de3ef7e)
- **agent-engine:** validate default model reasoning against refreshed catalogs (44f9efe)
- **daemon:** resolve Feishu group mentions across bot applications (e56f5ae)
- **connector:** preserve Feishu mention identities and paragraph breaks (b655150)
- **desktop:** render file preview overflow shell actions as labeled menu rows (4971a8b)

### Refactors

- **desktop:** share composer submission and session mention handling with Woo (1890bc8)

## [v1.1.1] - 2026-12-28

Changes since `v1.1.0`:

### Bug Fixes

- **desktop:** show historical artifact participants and open matched revisions (3904b75)
- **desktop:** add historical artifact revision previews and responsive banner (a923b9f)
- **daemon:** preserve artifact lineage events across turns and participants (7cfd657)
- **shared:** expose full artifact lineage selectors and revision matching (e5ae400)

## [v1.1.0] - 2026-12-28

Changes since `v1.0.0`:

### Features

- **desktop:** add git history dual mode, commit diff tabs, and members-first changes (6e54d4c)
- **desktop:** unify workspace drawers, redesign artifacts panel, and add artifact studio (54557e9)
- **daemon:** add read-only git commit history routes and commit diff provenance (e16c0c8)
- **daemon:** add artifact revision store, cross-modal selections, and recursive watching (6996fcc)
- **shared:** add artifact studio selection, revision, and git commit history schemas (55f2b87)

### Documentation

- **desktop:** sync 9-locale catalogs and update product and architecture docs (e3a85fa)

## [v1.0.0] - 2026-12-26

Changes since `v0.17.3`:

### Features

- introduce Personal Agent Woo on website and README (c0672ac)
- give Woo a brief personal greeting and show remembered details (5ec55ee)
- **desktop:** float newly sent user bubbles into Woo chat (3e402f3)
- **desktop:** simplify About me into a personal letter from Woo (fcea7fb)
- compose private Woo letters and learn from owner corrections (27ddd9c)
- **desktop:** open About me with actionable insights and recognizable sources (da00983)
- let owners review and control profile visibility (fc08242)
- **daemon:** aggregate corroborated work habits across project boundaries (557c9f0)
- accept verified work observations from local agent turns (38daaef)
- **daemon:** project owner collaboration preferences by local team role (727fce6)
- track profile provenance and owner visibility decisions (e892dfa)
- **desktop:** add read-only user profile history and progress view (7c7eb66)
- **daemon:** distill persistent user profile from memories (2415d1a)
- **shared:** add user profile distillation schemas (b22ba16)
- prioritize today's commitments and keep Woo reviews within deadlines (fdbdcbc)
- **daemon:** retire stale Woo inferences and skip empty recurring digests (216aeaa)
- coordinate Woo initiative and persist alert limits across restarts (3077e94)
- **desktop:** guide users through permissions after Woo engine setup (206e17a)
- **desktop:** guide macOS permission setup in a single welcome view (8399b34)
- **desktop:** enable usage statistics by default when no preference exists (90ecb4f)
- **desktop:** show Woo review progress in About me (e58338a)
- **daemon:** review Woo history asynchronously with the configured model (6b59ae2)
- **desktop:** offer Woo history review during onboarding and remember opt-out (c4004dc)
- **daemon:** initialize Woo from authorized history once per workspace (a0599ba)
- **desktop:** unify Woo chat with workspace panels and simplify follow-ups and personal notes (180a7d1)
- tailor Woo advice to revocable working preferences and shared observations (fa693bc)
- escalate material Lead risks privately and quiet unsolicited Woo alerts (ad42533)
- **desktop:** personalize Woo starters, show live activity and simplify reminders (f512870)
- **desktop:** manage private memory, sharing approvals and Woo changes (4e17403)
- **daemon:** activate SQLite memory and isolate legacy profiles at startup (03e4768)
- **cli:** add scoped memory and profile commands with live schema discovery (dcf68b2)
- expose scoped memory and profile routes and retire legacy Woo learning actions (e72b5ed)
- **daemon:** aggregate verified preference candidates during daily patrol (846d8cd)
- **daemon:** integrate memory recall and session isolation (fce58e0)
- **daemon:** merge Woo learning and sharing with Agent memory storage (235e576)
- **daemon:** wire dynamic memory recall and session isolation into turns (b093bd9)
- **daemon:** preserve growth rollback across forgotten agent memory (8c3b3f0)
- **daemon:** import legacy agent memory files once (6ebd3e2)
- **daemon:** store agent memory in SQLite with markdown adapter (1542348)
- **daemon:** require owner approval for scoped memory sharing and revocation (bd78821)
- **daemon:** add native memory session invalidation policy (78e6f72)
- add scoped SQLite memory storage and shared contracts (00cb403)
- **daemon:** learn private Woo memories and apply evidence-backed profile corrections (f90f2d7)
- **daemon:** add dynamic memory context recall (3a51d00)
- show Woo follow-up cards, schedule controls and unread alerts (8ddfa97)
- schedule opt-in Woo briefings with evidence previews and retry recovery (0eca458)
- **daemon:** review structured follow-ups and restrict proactive private checks (b674be6)
- manage Woo reminders and follow-ups through scoped CLI commands (93c8dd1)
- **daemon:** deliver recurring Woo reminders independently of model and patrol (8b9a9b9)
- persist versioned Woo follow-ups and schedule history in SQLite (99117bb)
- add cross-project Woo queries, agent matching and dispatch controls (5b23216)
- expose scoped Woo operations as dedicated CLI commands and REST routes (76642e2)
- **desktop:** hide quick prompts button in Woo composer (4481035)
- **daemon:** guide Woo and private inquiries through the Cowoo CLI (bf04a68)
- **cli:** discover scoped Chief actions on demand and surface failures (4604dab)
- **desktop:** open Woo on launch and guide owners through setup (b5c198f)
- **desktop:** give Woo a jelly avatar with a floating star (92457b0)
- store Woo preferences in SQLite and inject owner context (3a58195)
- **desktop:** add Chief Agent avatar (a958fd6)
- add global chief agent (432c804)
- **desktop:** add 9-locale PDF preview strings and sync design docs (38b6170)
- **desktop:** add inline PDF reader and wire workspace, attachment, and draft entries (f98c035)
- **desktop:** add offline PDF.js asset protocol, bundling, and attachment default-app IPC (10a0296)
- **daemon:** add authenticated Range PDF streaming and CORS support (4a35362)
- **shared:** add PDF preview schema, size limit, and attachment open contract (78eeac6)

### Bug Fixes

- **daemon:** require a configured Woo engine for follow-up patrols and use local time in patrol test (d3ad70c)
- reconcile markdown image workspace, draft tabs test, and connector binding scope after rebase (8ad90ff)
- **daemon:** keep Woo patrols scheduled across edits and delayed replies (c89c14d)
- prefer review-capable Woo engines and explain background limits (70ffdec)
- **daemon:** suspend silent and archived Woo deliveries until eligible (32e8d96)
- **daemon:** scope Woo briefing evidence before applying result limits (b1afa25)
- bound Woo follow-up checks and preserve snoozes on metadata edits (f86f787)
- **daemon:** preserve the owner language across memory and profile distillation (1b51ed2)
- **desktop:** animate a single Woo star with a speed-sensitive trail (761a56a)
- **desktop:** speed up Woo’s entrance and start the flight at the window edge (8118744)
- **desktop:** keep all Woo shortcuts visible when the sidebar is collapsed (93441a2)
- honor plain Lead mentions and deduplicate observation retries through the CLI (06ab89e)
- isolate Woo history review and surface grounded suggestions for confirmation (b3d8772)
- prevent stale profile sharing and cross-project duplicate promotion (1b7db8b)
- validate addressed work preferences and verify profile revocation (b44dc06)
- cancel withdrawn profile batches and verify live engine isolation (1ff4974)
- **desktop:** keep profile navigation visible and show live localized sources (ae4aac3)
- **daemon:** preserve full owner profiles and reject stale preferences (09676cc)
- isolate profile inference and enforce per-merge citation boundaries (f23b209)
- **daemon:** bound profile jobs and schedule only relevant memory changes (80664f1)
- **daemon:** scrub forgotten profile history and validate source revisions (4989f77)
- **daemon:** deliver Woo briefing text without exposing hidden turn drafts (2635d43)
- **daemon:** ground Woo briefings and suspend archived project deliveries (97a5725)
- **daemon:** filter handled Woo checks before paging and retire stale receipts (49a0fa4)
- **daemon:** bound stalled Woo patrol and briefing turns (6d78b24)
- **daemon:** start patrol retry delays after engine failures (bd4aaac)
- **daemon:** check Woo memory eligibility before asking for approval (e21c57e)
- **daemon:** distinguish Woo evidence authors and review deadlines (dda85f9)
- **daemon:** reconcile delayed Lead reports against current task evidence (31e4d52)
- require fresh completion evidence and validate Lead report sources (8f02afc)
- **desktop:** verify protected directory access and notification status (fbffd64)
- **desktop:** guard WooPrivateInquiries reply quote and prevent duplicate action clicks (c67590d)
- **connector:** serialize WeChat poller startup and auto-recover after cooldown (359397e)
- **daemon:** validate ancestor before mkdir and pre-check memory PUT tracking (ba14f52)
- **desktop:** restore connectors-store test, fix QR ABA race, inquiry races and composer double-hydration (4ca3f73)
- **connector:** stop WeChat poller on outbound -14, recover after cooldown and tighten media URL validation (4f358eb)
- **daemon:** preserve owner handles on background turns, harden memory routes and workspace FS (d9735ea)
- **desktop:** remove duplicate inquiry metadata and fix composer/connector races (bec107a)
- **daemon:** enforce route approval, hide WeChat overview from agents and avoid sync FS (99fa1da)
- **daemon:** isolate Woo background session floors, memory read tracking and branch lineage (d8ea13a)
- **connector:** resolve WeChat poller deadlock, SSRF, re-enable drop and trust tier (8ad9f48)
- **daemon:** stabilize Woo resident sessions, abort handling and look-back cleanup (e6e2ecb)
- **daemon:** repair missing Weixin tables despite a legacy migration marker (cb19201)
- reconcile Woo with mainline engine handoffs, connectors and migrations (a415b8b)
- **daemon:** guide Leads through bundled CLI and verify private risk delivery (08c52e2)
- **daemon:** provide Woo with exact localized preference labels and readable task links (286eb6d)
- **daemon:** deliver snoozed reminders at the effective time and refine Woo guidance (8d6344f)
- **daemon:** support first Woo corrections after skipped setup and verify owner workflows (b59fe2f)
- **daemon:** scope Woo guidance and isolate background batches from chat history (2415ed4)
- **daemon:** align learning prompts and memory documentation with the CLI (d04e31b)
- **daemon:** rekey edited owner facts and verify memory across restarts (dfc9603)
- **desktop:** bind agent memory autosave to the loaded revision (9650831)
- **daemon:** preserve learning retry progress and merge independent owner evidence (5fa9b90)
- **daemon:** track memory reads during active native sessions before returning content (a40be16)
- **daemon:** filter owner recall before ranking and guard session resets (ebe5537)
- **daemon:** integrate session tracking recovery and dense project recall (3bd26c4)
- **daemon:** bound Woo owner candidate selection across dense projects (14069e8)
- **daemon:** allow fresh session tracking after state reset and block old IDs (a9321df)
- **daemon:** integrate memory session repairs and verify profile removal across turns (9b00ea6)
- **daemon:** fail closed when native session exposure tracking fails (dda8f8a)
- **daemon:** pass expected revisions through growth memory writes (d97dd6b)
- **daemon:** harden agent memory restoration, transactions and bounds (10caeb7)
- **daemon:** preserve fork lineage and memory state across branch turns (49889ed)
- **daemon:** fail closed on invalid memory session state and preserve recall context (1d74f19)
- **daemon:** bind Woo preference evidence to the active owner request (9835a67)
- **daemon:** scope Woo discovery and execution to the active turn role (91333e6)
- **cli:** fail closed on invalid turn credentials and unavailable help (15d23fe)
- **daemon:** checkpoint patrol batches and deduplicate retry notifications (83f8994)
- **desktop:** restore Woo avatar interactivity in chat (7496ec2)
- **desktop:** remove hover drop-shadow from Woo sidebar avatar (078b357)
- **desktop:** preserve the right sidebar width as a window percentage (9203d65)
- **agent-engine:** resolve OpenCode outside the shell path (d962837)

### Performance

- **daemon:** keep the local Woo engine resident between owner turns (d297190)

### Refactors

- **desktop:** share the workspace resize handle and separate Woo panel sizing (e383118)
- **daemon:** split SQLite agent memory repository and clarify control flow (e9fc2f4)
- rename Chief to Woo and migrate persisted assistant data (70d728a)

### Documentation

- document user profile distillation (f4e6be9)
- describe candidate review and memory session integration (cc05e4b)
- document memory session integrity and recall fixes (598e55a)
- document unified memory recall and session isolation (d843826)

### Styling

- **desktop:** distinguish Woo sidebar tabs with theme-aware icon colors (9ef575d)
- **desktop:** adjust WooSidebar tab bar and trigger padding (91c9aec)
- **desktop:** animate subtle focus border on Woo composer (952aca7)
- **desktop:** render Woo messages in muted bubbles (3c6dc04)

### Tests

- **daemon:** cover agent memory review regressions (a5b1fb6)
- **daemon:** cover memory recall and session isolation regressions (fa78740)

### Chores

- **website:** remove code signing policy and center footer (23cf706)

### Other Changes

- Merge pull request #21 from jas0ncn/feat/chief-agent (4294579)

## [v0.17.3] - 2026-12-24

Changes since `v0.17.2`:

### Features

- **release:** add localized post-update release notes (f68b624)
- **daemon:** support agent defaults for new CLI commands (8430dd6)
- **cli:** add automation, connector, and channel message commands (9ec8703)
- **desktop:** show a thought cloud on thinking agent avatars (428820e)

### Bug Fixes

- **desktop:** preserve and display command inputs across agent engines (4116a52)
- **desktop:** preview local file images in agent messages (f736703)
- **daemon:** align agent prompts with cowoo CLI commands (7dd01f3)

### Documentation

- document completed CLI command coverage (39dd80b)
- sync prompt and architecture docs with CLI bridge (7df094b)

### Other Changes

- Merge pull request #19 from jas0ncn/feat/post-update-release-notes (0f8c811)

## [v0.17.2] - 2026-12-22

Changes since `v0.17.1`:

### Features

- **trae:** add trae cli quota fetching and live rate-limit tracking (de09e85)
- add trae cli managed installer, reasoning ui, i18n, and docs (63648e3)
- **agent-engine:** support trae cli via app-server transport, reasoning models, releases, and auth (f485644)
- **shared:** register trae cli app-server preset and install preview source (4ca618a)
- **desktop:** support drag-and-drop and picker local folder attachments (25c5f56)
- **daemon:** validate, prompt, and deliver local folder attachments (6857d18)
- **agent-engine:** expose attached folder paths to Claude SDK (02f9b29)
- **shared:** add folder attachment schemas and inspection types (bad7743)

### Bug Fixes

- **daemon:** guide agents to emit brief non-empty native closing text (11cf2dd)
- **trae:** load out-of-the-box traecli model cache and default metadata (b2d3e11)

### Documentation

- document local folder attachments in product and architecture specs (c3d9e4b)

## [v0.17.1] - 2026-12-22

Changes since `v0.17.0`:

### Features

- **daemon:** unify agent thread creation REST route and project subdirs policy (bcbde30)
- **daemon:** support local subdirectory binding in agent thread creation (1f5da4c)
- **cli:** add thread create subdir flags, project subdirs command, and verb help (0898bf2)
- **agent-engine:** reuse Claude SDK queries with per-turn streams and approvals (0b9f3fc)
- **agent-engine:** retain Codex app-server threads and isolate turn events (ff01b32)
- **agent-engine:** reuse OpenCode ACP connections across turns (7f46f99)
- **agent-engine:** keep Pi RPC sessions alive and refresh turn context (8f3bf46)
- **daemon:** lease idle engine processes by thread and agent (bbd4062)
- **daemon:** bind session credentials to active turn grants (271dd26)
- **desktop:** add WeChat connector settings, QR onboarding, origin badge, and 9-locale i18n (3ca2ef4)
- **daemon:** add WeChat connector persistence, routing, outbound safety, and routes (15086c4)
- **connector,shared:** add WeChat iLink protocol client, QR login, media crypto, and shared schemas (b432ee2)
- hand off agent sessions across engines and show engine and model changes (c3cb192)
- add live agent eyes reaction on user messages (2059937)

### Bug Fixes

- **agent-engine:** keep Claude stream fragments bound to their originating turn (87d1043)
- **daemon:** refresh engine launch settings when acquiring a turn session (c76ee49)
- **agent-engine:** filter stale Claude frames before normalizing turn events (a12aff6)
- **daemon:** keep engine sessions warm when task titles change (953e5fc)
- **daemon:** isolate Feishu collaborator processes by stable sender identity (ac2c963)
- **agent-engine:** gate reused Codex events on the confirmed turn ID (dc1dcd6)
- **agent-engine:** ignore Claude results belonging to earlier turns (b9cd741)
- **daemon:** retire cached processes before engine updates and removal (77f06bb)
- **daemon:** acquire sessions after turn preparation and preserve ownership on abort (09cc784)
- revoke failed sessions and verify cross-turn authorization (a9ca301)
- **desktop:** hide unreplied completed turns from timeline (9831c53)

### Refactors

- separate engine launch from active turn handling (ac2e300)

### Documentation

- document agent local subdirectory thread creation and project subdirs (9433cdd)
- document WeChat remote connector protocol, persistence, and routing (4014ec3)
- list all supported locale catalogs in AGENTS.md (7fb667d)

### Tests

- wait for Lead publication and allow for CLI startup in integration tests (06deb4a)
- **daemon:** wait for async attachment cleanup in archive test (04dd702)

### Chores

- merge origin/main into engine session reuse changes (1a2ff39)

## [v0.17.0] - 2026-12-18

Changes since `v0.16.6`:

### Features

- **cli:** add version command synced with app release version (86a9869)
- add @cowoo/cli, first-class agent REST routes, and O(1) MCP bridge (PR #16) (b2444f1)
- **daemon:** add optional global CLI path installer and sync architecture docs (75f3973)
- **daemon:** switch MCP shim to constant 2-tool CLI bridge (f6d335f)
- **daemon:** add cowoo CLI launcher shim, staging, and turn env injection (9073e9f)
- **cli:** add @cowoo/cli package and first-class agent REST routes (a19d420)
- **daemon:** add turn credentials and default-deny agent route policy (150d5eb)
- **daemon:** steer busy agents on agent-to-agent messages (369c64c)
- **daemon:** nudge agents that finish without communicating (e7bc804)

### Bug Fixes

- **docs:** crop GitHub cover images to 2:1 before resizing (ffb1fe2)
- **desktop:** polish models dialog, remove settings flash, anchor modals top (12f993a)
- **agent-engine:** fall back to ~/.opencode/bin/opencode when not on PATH (65db6c6)
- **daemon:** retire idle session workers and discard stale provider paths (2cd5bbc)
- **daemon:** release file watchers across subscription and shutdown races (99d077f)
- **daemon:** bound MCP and WebSocket input and reuse verified requests (9e88c4e)
- **daemon:** guard agent memory against linked paths and index collisions (e6779f1)
- **desktop:** release snap windows before update quit (ca0e579)
- **desktop:** route close shortcuts to the focused desktop window (7fb0a03)
- **desktop:** close one workspace layer per shortcut (9d21487)
- **desktop:** keep Escape and dismissal actions within the top dialog (770f5ec)

### Performance

- **daemon:** parse external transcripts directly into bounded pages (81f7077)
- **daemon:** index visible messages and bound SQLite transcript pages (fc05b34)
- **daemon:** stream JSONL input and resolve session projects asynchronously (b034161)

### Refactors

- **agent-engine:** simplify resolveCliExecutable control flow (1b7aa09)
- **daemon:** retire legacy /api/mcp routes after REST convergence (3a68b16)

### Documentation

- add light and dark GitHub cover images to README (5d2bc0f)
- **desktop:** describe the close order for desktop shortcuts (a4809fc)

### Tests

- **daemon:** update connector security test for 2-tool MCP bridge (a374dea)

## [v0.16.6] - 2026-12-18

Changes since `v0.16.5`:

### Features

- **agent-engine:** support OpenCode ACP steering (6013a47)
- give Screen Snap its own Integrations page and update its Chinese name (dfac404)
- **agent-engine:** add thinking levels for Antigravity, Cursor, and DeepSeek Harness (892c7bc)
- **desktop:** show thinking levels for engines that advertise them (ea277d4)
- **agent-engine:** expose thinking levels for Pi and OpenCode (4396a74)
- **agent-engine:** unify engine config defaults for model and permission (a5e52f5)
- **agent-engine:** sync default permission mode from engine config (63b195d)
- **desktop:** add model picker refresh and live catalog sync (9d5d45a)
- **daemon:** persist and auto-sync engine model catalogs (08e6954)
- **desktop:** collapse long chat code blocks after 10 lines (79714bf)

### Bug Fixes

- **desktop:** keep agent header pinned in activity dock (b69ceb2)
- **daemon:** reset discussion guard budget after approval (ec3644d)
- **desktop:** label active discussions as working (1531442)
- **daemon:** raise discussion message and rate limits (b554dde)
- **desktop:** cancel screen selection when macOS Spaces change (43916e0)
- **desktop:** verify Screen Snap windows on the active macOS Space (21b9bdb)
- **desktop:** keep floating chats open when returning to a Space (bc4e7db)
- suppress screen selection previews and clicks beneath the floating panel (e9af16e)
- **desktop:** wait for the UI language before showing shortcut conflicts (440e3cf)

### Documentation

- use English hero screenshot in README (d7aa437)
- refresh README hero screenshot (9e68246)

## [v0.16.5] - 2026-12-17

Changes since `v0.16.4`:

### Features

- **website:** show latest release versions and fix downloads deploy (7e793c0)
- **release:** unify artifact names and update feeds (cf122eb)
- **website:** demonstrate Screen Snap and explain permissions in nine locales (a945120)

### Documentation

- **readme:** describe Screen Snap for macOS (72f1f9f)

## [v0.16.4] - 2026-12-17

Changes since `v0.16.3`:

### Features

- **desktop:** show the macOS Screen Snap guide and one-time introduction (d63c56f)
- **desktop:** localize and document the Screen Snap guide (cd12c7e)
- persist Screen Snap onboarding state and allow idle picker requests (8805c2f)
- **desktop:** add screen questions, floating chats and shortcut recording (9fae9b8)
- **desktop:** manage screen picking windows, permissions and configurable global shortcuts (cbf6c83)
- **desktop:** fuse macOS accessibility and visual selection with scroll capture (d6d512d)
- persist screen context and include it in agent turns (38a975d)

### Bug Fixes

- **ci:** skip Windows release signing while the certificate is pending (d5cfeb5)
- **desktop:** label the Quick Ask recall action as View chat (6733ff3)
- **desktop:** remove duplicate reply avatars in Quick Ask (a8918bb)
- **desktop:** sync Quick Ask history across windows (d22ac4e)
- **desktop:** explain what screen snap permissions enable (06cd019)
- keep the screen snap panel usable after sending (307aa30)
- **desktop:** refresh stale turn history after settlement and Stop (8a4bff3)
- **daemon:** recover orphaned turns when Stop finds no local owner (105e5d8)
- **daemon:** retain active turns while retrying SQLite settlement (9b59163)
- **daemon:** isolate connector and WebSocket broadcast failures (27304fd)
- **daemon:** group Feishu shared cards with follow-ups and restore quotes (d0b0a1e)
- **connector:** preserve Feishu shared group IDs in events and history (b580153)
- **artifacts:** keep git sync files off turn artifact cards (16c8c90)
- **daemon:** preserve Feishu mention routing (24de51f)
- **connector:** preserve Feishu inbound mentions (ca09a41)
- **desktop:** scroll expanded trace in activity dock (993bbea)
- **desktop:** hide aborted turn anchors from timeline (6520226)

### Documentation

- describe screen selection, shortcut settings and capture privacy (6a94f31)

## [v0.16.3] - 2026-12-16

Changes since `v0.16.2`:

### Features

- **agent-engine:** switch OpenCode integration to v2 APIs (bfbb7b1)

### Bug Fixes

- **daemon:** search nested git repos in workspace mentions (26641bc)
- **desktop:** align mention picker avatars with text (0530af8)

## [v0.16.2] - 2026-12-16

Changes since `v0.16.1`:

### Features

- finalize thread discussion notices, wait_for_human flag, and UI polish (0a80cf5)
- add discussion HTTP routes, desktop DiscussionCard UI, and i18n (6764738)
- implement thread discussion core, MCP tools, and stall heartbeat (2e9fc04)
- **desktop:** scroll messages beneath the translucent composer and preserve read positions (c72860b)
- **desktop:** show agent activity and anchor contact cards to timeline avatars (6fd35ca)
- **desktop:** add the thread artifacts drawer and previews (c095418)
- **desktop:** open workspace documents in the default app (3d1cc3f)
- **daemon:** track thread artifacts and stream scoped video (0507f6a)
- **agent-engine:** resolve thread workspace file mentions (d29a11f)
- **shared:** define thread artifact contracts (a2ba3d0)
- **desktop:** adapt workspace controls for web mode (412b724)
- **desktop:** bridge the web renderer to the isolated daemon (d41cb26)
- **desktop:** launch web development with an isolated daemon (41c05df)

### Bug Fixes

- lower discussion threshold to 2+ agents and increase message spacing (d05fe92)
- **agent-engine,desktop:** use stable Pi MCP server names and center discussion notices (d069df5)
- **desktop:** add spacing above agent messages so avatars clear the previous message (e4d8a51)
- stop unarchive from firing archive callback and surface archive undo errors (0a3eb6f)
- **desktop:** align workspace count badges (cd63fc0)
- **desktop:** use Git Changes across workspace entry points (c0228c9)
- **desktop:** enable mouse input in the artifacts drawer (6b32cb1)

### Refactors

- **desktop:** remove CompletedTurnSummary from assistant messages (5130bcf)

### Documentation

- update README logo and add hero screenshot (b09641f)
- add thread discussion product design (27b20cf)
- describe thread artifacts and preview boundaries (ba5cc68)
- **skills:** add cowoo-web-dev skill (f44d50e)

### Styling

- update default brand blue to vibrant royal blue (44a715e)
- **website:** align UI mockups with desktop, add interactive avatars and transparent favicon (637a692)
- **desktop:** unify workspace panels, settings and royal blue controls (62d5af1)
- **desktop:** refine theme colors, typography, spacing and elevation (5c306a0)
- **desktop:** enlarge the jelly logo and refresh loading and empty states (245e640)

### Other Changes

- Merge branch 'feat/thread-discussion' (da1a6ac)

## [v0.16.1] - 2026-12-15

Changes since `v0.16.0`:

- Maintenance and internal updates.

## [v0.16.0] - 2026-12-15

Changes since `v0.15.1`:

### Features

- refresh agent avatars with twelve app icon inspired colors (f857cfe)
- replace agent initials with customizable jelly avatars and typing states (d52611c)
- **mcp:** support fixed thread automations (1088635)
- **desktop:** preview SVG, Mermaid, tables, and structured files (296ad48)
- **daemon:** support editable SVG previews (ec01d42)
- **shared:** define artifact preview kinds and usage events (0608e78)

### Bug Fixes

- **automations:** validate fixed thread targets (2fb9782)
- **connector:** render Feishu Markdown in version 2 cards (9e0b9f2)
- **daemon:** repair missing thread creation schema (79e9fa5)
- recover orphaned turns after daemon restart (98e1d72)
- **desktop:** standardize tooltip delay at 200 ms (94262dc)
- **desktop:** remove traffic light spacing in macOS fullscreen (e7a2770)
- **desktop:** refine message bubbles and action bar spacing (a185cf4)

### Documentation

- **automations:** describe MCP thread bindings (8fbe51f)
- describe workspace artifact previews (128ead1)
- describe daemon turn ownership and recovery (7e7cec2)

### Styling

- use the transparent jelly logo in desktop and website views (0bd28b2)
- **website:** enlarge the transparent jelly logo (8b0d87d)
- **desktop:** enlarge sidebar avatars and highlight selection with a subtle background (f350ecc)
- **desktop:** enlarge sidebar agent avatars to 36px (6028ed8)
- replace Cowoo app and website icons with the jelly trio (a832b60)
- **desktop:** keep daemon IPC registration within lint limit (d696e8a)

### Tests

- **daemon:** cover Feishu card updates and attachments (e2adad3)

## [v0.15.1] - 2026-12-13

Changes since `v0.15.0`:

### Tests

- **daemon:** verify duplicate publications queue only one handoff (64c9aa9)

## [v0.15.0] - 2026-12-13

Changes since `v0.14.2`:

### Features

- **website:** match chat previews to desktop replies and the activity dock (eab18de)
- **desktop:** group active agents above the composer and smooth quote navigation (9260415)
- **daemon:** guide agents to answer distinct requests and skip redundant reports (a278553)
- publish busy chat messages immediately and steer in order (d702725)
- separate chat publications and keep live activity below messages (d1a8a1c)
- link agent publications to public messages in the destination thread (b6ee497)
- **desktop:** close the active workspace tab with a shortcut (036c6f0)
- **desktop:** manage native Feishu group access (2a006a8)
- **daemon:** route native Feishu group collaboration (500b477)
- **connector:** add native Feishu group history support (5f56eae)
- **desktop:** streamline Feishu connector setup and group controls (e0ff877)
- **daemon:** route Chief Bot messages and refresh bot identities (786fd23)
- expose Feishu bot identities (9c501dc)

### Bug Fixes

- suppress repeated replies and share headers across adjacent agent messages (8ded8a5)
- **desktop:** highlight reply targets and order standalone activity by completion (3992736)
- **daemon:** enforce workspace boundaries and reduce blocking scans (b08047a)
- protect engine quota requests and retries (7780851)
- **desktop:** keep force reload in packaged builds (f2be156)
- **agent-engine:** kill the CLI when a sign-in status probe is aborted (ff9a4da)
- **desktop:** place message source beside timestamp (323908f)

### Performance

- **desktop:** load settings on demand and improve checks (0896cca)
- bound streaming queues and protect slow clients (085a4de)
- **daemon:** serialize settings writes asynchronously (c761015)

### Refactors

- **daemon:** split agent growth storage by responsibility (aa89570)

### Documentation

- describe message replies, automatic steering and group collaboration (1596f9d)
- describe the workspace tab close shortcut (c869c42)
- describe native Feishu group collaboration (6484f65)
- describe Feishu bot and group setup (1eced9e)

### Styling

- **desktop:** align image thumbnails, error bubbles and chat footers (c9e46fc)
- **desktop:** align activity with timestamps and tighten chat markdown spacing (e979d35)

## [v0.14.2] - 2026-12-11

Changes since `v0.14.1`:

### Features

- **desktop:** quote timeline messages from selection and hover actions (28f3967)
- persist message quotes and pass them as turn context (fc18a5a)
- **desktop:** anchor diff questions beneath selected lines (65b90eb)
- **desktop:** display sent markdown comments as reference chips (aa5b51c)
- **desktop:** navigate and comment on rendered markdown selections (216372b)
- prune R2 release artifacts older than the newest three versions (88489cb)
- **daemon:** serialize Feishu inbound routing with forward buffer and identity cache (0d2e839)
- **connector:** expand Feishu merge_forward messages and improve inbound parsing (6228b75)

### Bug Fixes

- **desktop:** replace daemons left behind by another app version (d97ad78)
- **desktop:** buffer thread status updates during daemon sync (9fb8262)
- **daemon:** settle thread status on shutdown and reconcile stale running state (ac948af)

### Refactors

- **desktop:** share selection action styling and positioning (d8c50fb)

### Styling

- **desktop:** separate main process setup blocks (d746f3b)

## [v0.14.1] - 2026-12-11

Changes since `v0.14.0`:

### Bug Fixes

- **desktop:** invoke standalone pnpm directly when staging daemon (831c694)

## [v0.14.0] - 2026-12-11

Changes since `v0.13.3`:

### Features

- **daemon:** support cross-thread agent messages (d3f403f)
- remove distillation quiet window setting (478320c)
- **daemon:** batch distillation per agent every 6 hours with pipeline logs (64101f7)
- **daemon:** merge in-turn memory writes into one growth event (fe3a7fe)
- **daemon:** tighten agent memory write policy (3ecf652)
- **desktop:** add live markdown editor to agent profile (d746e1a)
- **website:** add persistent theme switching (d6a2ae7)
- **website:** unify platform downloads (21fb253)
- add agent compounding growth (MR #6) (c55443c)
- **website:** publish the Windows preview download (7df1aab)
- **desktop:** add skills tab, project domain map, growth notifications, and settings (86e7bdd)
- **daemon:** wire sleep-time distillation, growth MCP tools, and HTTP routes (d748d07)
- **daemon:** add growth persistence, skill store, freshness checks, and model selector (33c9c2d)
- **shared:** add agent compounding growth schemas and websocket events (4448132)
- **desktop:** manage automations in agent profiles (a46db05)
- **daemon:** route automations through agent threads (9324a76)
- **desktop:** simplify new thread menu and show subfolder indicator inline (e7f3a15)

### Bug Fixes

- **desktop:** hide thread drawers while editing an agent (2202da5)
- **daemon:** use readJsonBody result in file browser routes (c2cc0c0)
- **website:** align window preview with agent handoffs (e867ed6)
- **desktop:** distinguish engine version check failures (d2b9fa4)
- preserve agent growth changes and recovery (1d22ea1)
- **desktop:** preserve memory drafts when switching files (1eb4647)
- **desktop:** align unread counts, divider, and read tracker to visible turn anchors (a5661cf)
- **daemon:** count only visible turn-anchor agent completions for unread summaries (994021c)

### Refactors

- **daemon:** keep Domain Map project-level only (636c694)
- **desktop:** move Prevent System Sleep toggle from status bar to Settings (482ff9d)

### Documentation

- clarify product and feature designs (3205f60)
- add phase 1 agent compounding growth technical design (8e3d346)

### Styling

- **desktop:** move memory line meter below the editor (f079c34)
- **desktop:** polish live markdown editor rendering (25cf7e9)
- **desktop:** refine agent profile tab spacing and tabs (de5c03c)
- **website:** simplify navigation and download section (5323b06)
- **website:** move Windows download and signing details off the homepage (156a429)

### Tests

- **daemon:** normalize automation scheduler fixture (f20f9af)
- **daemon:** resolve temporary paths in installer tests (af2e264)

### Chores

- **ci:** align Windows release workflow filename (3e477cb)
- **ci:** rename Windows release workflow (aeee267)
- resolve lint warnings (673245d)

### Other Changes

- run checks on pushes and pull requests (a83cc86)

## [v0.13.3] - 2026-12-10

Changes since `v0.13.2`:

### Features

- **desktop:** edit agents in right sidebar tabs (8572f81)
- complete Windows data setup and engine management (8eb97e8)
- support Windows and managed agent engines (2d92c59)
- provision desktop engine installs and model discovery (c884a84)
- add Windows desktop support (77fc72c)
- **desktop:** persist Stay Awake preference and refine system-sleep copy (0372112)
- create task threads on first message submission (0915591)
- **desktop:** add Stay Awake status bar toggle with Electron powerSaveBlocker (6760663)
- **desktop:** add standalone Project/Agent connector dialogs and sidebar agent context menu (23b6311)
- **desktop:** open Feishu group or bot chat when clicking connector name (7cfedb0)
- use native steering for queued chat messages (bcaacd6)
- **desktop:** add copy buttons to Markdown code blocks (ca0b95a)
- **connector:** use Feishu message reactions instead of Thinking placeholder cards (cc885c6)
- **connector:** send via agent bot directly with fallback and drop im:chat:readonly requirement (7bb6878)
- **desktop:** add unread counts, entry anchor positioning, and sidebar waiting indicators (49caf3e)
- **daemon:** add global thread status summary endpoint and pending handoff index (beb1e20)
- **shared:** add thread status summary schemas and completion cap (32915a8)
- add Connectors Platform and Feishu Connector (93b825e)

### Bug Fixes

- **desktop:** keep automatic sidebar reveals temporary (9b9d86a)
- retain main compatibility after Windows cherry-picks (dea4648)
- **desktop:** center the project thread list toggle (14201f7)
- clarify async handoffs and hide silent turns (3aca9e4)
- **connector:** support open_id fallback for group creation and upgrade allowlist after auth (7fdc416)
- **daemon:** filter retired Feishu scopes from persisted bot summaries (b6ccf35)
- **connector:** only treat topic-linked threads as synced via project topic group (3d05c12)
- **desktop:** prevent Agent dialog connector QR clipping and watch connector in dev (4c9af1f)
- **connector:** use granular Feishu chat scopes, external URL bridge, and connectors error state (b72e91b)

### Refactors

- **daemon:** separate agents, chat, and turn coordination (c6d168c)

### Documentation

- consolidate Windows release guidance (30c01ac)
- document unread message counts, entry anchoring, and waiting indicators (1cc0df1)

### Styling

- **desktop:** reveal the add-agent button on row hover (2c8e400)
- **desktop:** tighten project connector card with tooltip on Feishu glyph (0b1ce7c)
- **desktop:** align Feishu origin badge inline with user message timestamp (53430da)
- **desktop:** simplify project topic-group sync note in connector popover (530f523)
- **desktop:** remove redundant Feishu icon from sidebar thread rows (679eed4)

### Chores

- merge origin/main (14201f7) into feat-feishu-connector (a2e9d9a)
- merge origin/main (v0.13.2) into feat-feishu-connector (b468a5a)

### Other Changes

- Merge pull request #5 from jas0ncn/windows-support-rebase (7ccb118)

## [v0.13.2] - 2026-12-09

Changes since `v0.13.1`:

### Features

- **desktop:** normalize mentions and workspace links when copying message markdown (4e20e32)
- **desktop:** tile multi-agent option menus in composer action bar (a41f053)
- scope composer agent model and permission overrides per thread (f71cc7f)
- **desktop:** support sandboxed HTML preview and system browser launch (f3cf28b)
- **shared:** add local HTML preview schemas and usage event type (107464a)

### Bug Fixes

- **website:** sync BrowserScene composer to inline mention layout (ad75b73)
- use closing </mention> tag while remaining compatible with legacy mentions (80daded)
- **desktop:** treat composer mention tags as atomic units on delete and click (963407d)
- **desktop:** keep message timeline pinned to bottom when composer grows (7b7e7f4)

### Documentation

- document local HTML inline preview and browser open contract (8c12555)

### Styling

- **website:** refine hero mock window proportions and sync composer UI (9c335bd)
- **desktop:** refine git blame hover card spacing and alignment (0416874)
- **desktop:** align dark mode status bar and code editor backgrounds (a8f9020)
- **desktop:** bold agent mentions in composer editor (4c182a9)

### Chores

- **website:** migrate apps/website into root pnpm workspace and use port 4322 (0774d1e)

## [v0.13.1] - 2026-12-09

Changes since `v0.13.0`:

### Features

- **desktop:** add thread archive UI, readonly view, undo toast, and 9-locale copy (cdbddd7)
- **daemon:** add thread archive lifecycle, busy guard, write protection, and mention ranking (a441b39)
- **shared:** add thread archive schemas and archived session mention fields (36455c8)
- refresh the AI team tagline across locales (881c265)

### Bug Fixes

- fork agent sessions at completed turn checkpoints (4b82674)
- **website:** render inline mentions in chat previews (253bf05)

### Documentation

- document task thread archiving semantics and daemon contract (b21ffda)

## [v0.13.0] - 2026-12-09

Changes since `v0.12.0`:

### Features

- implement thread conversations and agent routing (a26d8d0)
- **desktop:** support drag-and-drop sorting for project agents (f7dac8b)
- **daemon:** persist project agent order and expose reorder API (3019e36)
- **shared:** add project agent order schemas and reorder event protocol (b46bf3b)
- align desktop UI, copy, and docs with any-project positioning (eb06b60)
- **desktop:** show loading and unread count bubbles on sidebar direct chats (55d877f)
- **daemon:** expose direct thread status summaries and emit thread kind on turn updates (1646ac5)
- **shared:** add direct thread status summary schemas and thread kind on turn events (2d83add)
- **website:** rebuild the landing site as a multilingual Astro app (f1ce395)
- **desktop:** support revealing and opening workspace files in file manager (c39db04)
- **daemon:** expose resolved path in workspace file browser responses (c9f6899)
- **shared:** add file manager open schemas and macOS package path detection (6be01c0)
- **desktop:** support drag-drop file attachments in the composer (aa2c4f5)
- **agent-engine:** add read-only thread attachment directory support (c14e82f)
- **daemon:** inject attachment context and scoped MCP readers (a341d96)
- **daemon:** host thread attachments with HTTP lifecycle cleanup (9527b7f)
- **shared:** add unified message attachment schemas and quotas (9b248d1)
- **desktop:** add i18n translations for local thread working directory (19f34be)
- **desktop:** add hover new-thread folder menu, picker dialogs, and readonly badge (01370b3)
- **daemon:** scope git review status and diffs to thread local subdirectory (84dcd3c)
- **daemon:** support per-thread local symlink workspaces and ancestor rules (6beb795)
- **shared:** add local thread workspace schemas and subdirectory types (23c017a)
- **desktop:** merge composer stop and send buttons (ec303a0)
- order sidebar threads by the latest user message (f39aaca)
- **desktop:** refactor direct chat right sidebar home and participated threads (3f17f7b)
- **desktop:** focus direct chat git changes by agent attribution and origin (017a64f)

### Bug Fixes

- **desktop:** load startup logo through vite (af0ab63)
- **agent-engine,daemon:** pre-authorize read-only thread attachment tools in ask mode (035969e)

### Documentation

- document project agent drag-and-drop sorting contract and behavior (0abcff6)
- document sidebar direct thread loading and unread status bubbles (a76e162)
- broaden the README pitch and download notes (8ff15e8)
- document workspace reveal-in-file-manager behavior and IPC contract (69819a4)
- document unified thread file attachments (f605a40)
- sync i18n catalogs and product design for direct chat right sidebar (353e9c1)

### Tests

- **daemon:** clear host runtime file env in dual-daemon test (d05d73e)

### Other Changes

- Merge remote-tracking branch 'origin/main' (6d752c4)
- **website:** build the Astro site and deploy dist (62fcf35)
- Merge branch 'cowoo/refine-right-sidebar-agents' into main (effe9fd)

## [v0.12.0] - 2026-12-08

Changes since `v0.11.0`:

### Features

- add explicit assignee routing for the thread composer (838597f)
- **desktop:** label status bar quota as used or available (b570821)
- **daemon:** add agent work awareness MCP tools (c581d61)
- **desktop:** add file viewer search, selection matching, and mermaid (aac550d)
- refresh right sidebar files when they change on disk (10a68a8)
- add configurable desktop notification system (3568ee5)
- **desktop:** show agent model in message action bar (3414213)
- **desktop:** render LaTeX math in markdown (a441c96)
- add Cursor engine quota tracking and usage display (c8372ca)
- **desktop:** move engine model refresh into the dialog header (5f53de5)
- **desktop:** collapse long thread lists and add compact sidebar (4971145)
- **agent-engine:** stream ACP tool input after a call starts (375f6a5)
- add multi-scope diff Q&A and remove manual git staging/commit UI (50af0d0)
- **desktop:** show available engine updates (fe297cb)
- integrate native pi engine and release checks (bbff808)
- refresh and select engine models (06887a0)
- add agent code attribution, by-agent diff view, and diff line Q&A (80a96ba)

### Bug Fixes

- **desktop:** stop auto-opening the changes drawer from pinned preference (f876c48)
- **desktop:** consume timeline jump requests once (b853450)
- **desktop:** align queued composer dock with card styling (41f463a)
- **desktop:** make composer word selection follow textarea semantics (f82e4db)
- **desktop:** lock the composer while a message is being sent (0ce9b73)
- **daemon:** serialize workspace mutations within a thread (d3a2b0b)
- **daemon:** run Git status queries asynchronously (0424b54)
- **desktop:** fix multi-select visual order, folder/drag selection, and individual file chips (10e7c45)
- **desktop:** build agent-engine during dev launch (417819c)
- display available engine quotas and codex enterprise usage (a7d6064)
- **desktop:** defer initial chat scroll by one frame (c05af05)
- **desktop:** remove focus outline on diff tab panel when pressing Shift (5bb2625)
- **desktop:** bind Tailwind dark variant to root dark class for diff readability (96a54f9)

### Performance

- paginate thread message history (dc2e794)
- **daemon:** write logs and access agent memory asynchronously (96208e2)
- **daemon:** isolate external session reads in workers (52ad75c)
- **daemon:** move workspace Git operations off the event loop (7680309)
- **desktop:** bound chat history cache and open at latest message (a4ebce2)

### Refactors

- **desktop:** align by-agent changes tree with repo view and simplify clean repo headers (692b182)

### Documentation

- document assignee routing and work awareness views (2b323b6)
- **daemon:** prefer asynchronous I/O on runtime paths (d4d9582)
- describe design without implementation status (a1f3d45)

### Styling

- **desktop:** align status icons with line height (190805e)
- **desktop:** refine diff line selection highlight and bottom floating dock (2f17c2b)

### Tests

- scope the desktop path alias to a desktop vitest project (c030db1)

### Chores

- satisfy lint checks for daemon performance changes (b2bf771)
- optimize VS Code workspace settings (1dab79d)
- merge origin/main into feat/agent-diff-attribution-qa (537c1d0)

### Other Changes

- Merge remote-tracking branch 'origin/main' into feat/agent-diff-attribution-qa (a95c689)

## [v0.11.0] - 2026-12-07

Changes since `v0.10.1`:

### Features

- **desktop:** open agent chats from project sidebar (ba585d1)
- **desktop:** restore and reorder project navigation (2ed00d3)
- **desktop:** scope workspace sidebar tabs to threads (b221442)
- add multi-repo git review and inline editor blame (2e1fcef)
- add markdown support to chat composer (886de9e)
- **desktop:** add quota status bar, usage popover, and agent accounts settings (42e01e5)
- **daemon:** implement engine quota fetchers, service, and routes (387684a)
- **shared:** add engine quota schema and daemon ws event (e89543d)

### Bug Fixes

- **desktop:** share CodeMirror runtime in development (155afee)
- **desktop:** improve chat rendering and history scrolling (2aa06af)
- separate development daemon discovery (3646042)

### Performance

- **desktop:** load file panels on demand and expire browser views (7a4979c)
- **desktop:** isolate streaming message updates and reuse thread history (0264dc9)

## [v0.10.1] - 2026-12-04

Changes since `v0.10.0`:

### Features

- **desktop:** log lifecycle and connection diagnostics (8a3a5c4)
- **daemon:** log operational failures and lifecycle events (d7b81e4)
- **daemon:** log engine and turn activity as pipe-delimited text (0560a6a)
- **desktop:** add update preferences and a restart button (22514e7)

### Bug Fixes

- **daemon:** roll back partial worktree setup (e221490)
- **daemon:** start a new reply after steering (34665e1)
- **desktop:** inherit the Claude profile from the login shell (3b8c534)
- **desktop:** improve dark editor colors and keep automation dialogs open (bbf9498)

## [v0.10.0] - 2026-12-04

Changes since `v0.9.5`:

### Features

- **desktop:** introduce the project Lead in a welcome dialog (1d80927)
- require project agents for automations (dda3f1a)
- **website:** add Cowoo pronunciation audio (8cae17a)
- redesign left sidebar with segmented tabs and flat external sessions (049b540)

### Bug Fixes

- **website:** center Intel downloads below the primary button (d9f2111)
- **desktop:** label the per-message stop button (0092a70)
- **daemon:** exclude Codex subagents from external sessions (95d43ea)
- **desktop:** prefetch external sessions and show loading feedback (3d5ce17)
- **desktop:** refine project sidebar layout and actions (fd3adb5)
- **desktop:** exclude archived agents from empty thread quick mentions (bbb00f9)

### Documentation

- highlight project agent expertise (53b1ad4)
- refresh the README and add a contribution guide (014781e)

### Chores

- adopt the Apache-2.0 license (89c742e)

### Other Changes

- Merge remote-tracking branch 'origin/main' (ba63cc7)

## [v0.9.5] - 2026-12-04

Changes since `v0.9.4`:

### Features

- **website:** offer Apple Silicon and Intel downloads from R2 (2ea3be7)
- **release:** support signed local builds and publish macOS assets to R2 (791189a)

### Bug Fixes

- **desktop:** direct manual updates to the public download page (6e8a035)
- **desktop:** align model selector heights with adjacent controls (f28d607)
- **desktop:** hide composer agent controls without mentions (a8ee86f)

## [v0.9.4] - 2026-12-04

Changes since `v0.9.3`:

### Features

- **desktop:** offer optional usage statistics during onboarding (3bce3f1)
- capture and export local daemon diagnostics (7a6612a)
- add opt-in Aptabase usage statistics (daaa48a)
- confirm lead setup after project creation (461ba26)
- **desktop:** highlight lines opened from file links (92b5ed3)
- **desktop:** show link destinations in Markdown previews (dee0e4a)
- show recent activity in task thread rows (49bdd2c)
- add live read-only external sessions and session references (61fc55f)

### Bug Fixes

- **daemon:** match session paths below symlinked directories (bbc6515)
- **desktop:** use compact link tooltips in chat and previews (b274710)
- **daemon:** guide agents to store repository-relative memory paths (a6c0d95)
- **desktop:** select the effective composer permission mode (daac55d)
- name worktree branches after the current task (0f2aa3b)
- **desktop:** sync composer mention query with live caret and document (36357f7)
- **daemon:** pass workspace mount paths to Claude SDK (dd2e068)
- protect drafts and active turns during workspace changes (7b0d0f3)
- align file browser paths with the agent working directory (e36a60e)
- **desktop:** show reasoning level next to the model name (aefb727)
- **desktop:** open settings on appearance by default (fe43acc)
- improve external session settings and scan feedback (c85b44c)

### Refactors

- decouple top-level external sessions, use lobehub logos, and align chat UI (ee88996)

### Other Changes

- Merge remote-tracking branch 'origin/main' (099487d)

## [v0.9.3] - 2026-12-04

Changes since `v0.9.2`:

### Features

- **desktop:** show agent engine icons and details (3852de9)
- **desktop:** add searchable model picker and thinking level selection (342956e)
- **daemon:** rename default manager to Lead and default direct chats to local mode (c7e8994, d4520c8)
- **workspace:** enforce single-folder local mode, git-only worktree mode, and `workspace-0` layout (4395d63, deda7f8)

### Bug Fixes

- **desktop:** distinguish unread thread icon from active selection (41b1fc3)
- **desktop:** vertically center select item and trigger content (3d4cde3)
- **desktop:** omit agent mentions in direct chats (23ad73d)
- **desktop:** preserve streaming state and trace folds across thread switches (82262f7)
- **desktop:** position sidebar agent popovers to the right (844197e)
- **shared:** fall back to `full-access` when `autoApprove` is enabled without `auto` mode (183285b)

### Performance & Refactoring

- **desktop:** coalesce timeline scroll frames and memoize message text renderer (b7cc4be)
- **desktop:** isolate composer mention picker state from caret updates (03005ae)
- **desktop:** consolidate state with `useReducer` and memoization across `useAgentProfile`, `AutomationEditorDialog`, `BrowserPanel`, settings, and dialogs (84a42f2..997464e)

### Styling

- **desktop:** simplify inline agent mention styling (18a8db3)
- **desktop:** redesign approval card with destructive deny and localized labels (96efe90, 8e0e43e)
- **desktop:** soften markdown `hr` border and stop linking bare filenames (d2811c2)

## [v0.9.2] - 2026-12-03

Changes since `v0.9.1`:

### Features

- **desktop:** reorder active engines and group inactive engines separately (71e653b)
- **daemon:** persist priority for enabled and installed engines (1329819)
- **desktop:** show project agents in a collapsible avatar row (57f36d9)
- **desktop:** highlight thread activity and unread replies in the sidebar (30f7720)
- **daemon:** expose thread completion and handoff dispatch times (400b2a0)

### Bug Fixes

- **desktop:** reserve space for macOS controls in the automations header (0d83433)
- **desktop:** align settings headers across sections (ccd8de0)
- **desktop:** address the receiving agent after a handoff (6371a89)
- **desktop:** preserve the active conversation when toggling projects (c1ed432)

### Styling

- **desktop:** default the interface font size to 13px (ddd957a)
- **desktop:** increase navigation text contrast across sidebars (a7d52c6)
- **desktop:** use the configured UI font size for sidebar navigation (da178dc)
- **desktop:** use text color for composer mentions (ed9a772)

## [v0.9.1] - 2026-12-03

Changes since `v0.9.0`:

### Features

- retry or fork saved agent sessions without losing context (363cdff)
- register multiple ACP engines with independent launch settings (3063d73)
- assign project managers and prefill composer mentions (63a8bed)
- **desktop:** open web links in the alternate browser with Shift (6cd28ea)

### Bug Fixes

- **daemon:** browse linked directories and preserve workspace paths (140747e)
- **desktop:** keep the workspace file tree entry visible (217de36)
- **daemon:** route manager requests to specialist teammates first (1b18b60)
- **desktop:** set consistent spacing below dialog headers (14fc89b)
- **desktop:** keep three-character avatar labels on one line (2da8d32)
- **desktop:** show engine and model choices when creating agents (815e31d)
- **desktop:** limit automation engine choices to enabled CLIs (5dda4f8)
- **desktop:** wrap longer avatar labels across two lines (4f342e8)

### Styling

- **desktop:** separate top-level navigation from projects (1ca7c2d)

## [v0.9.0] - 2026-12-03

Changes since `v0.8.2`:

### Features

- **desktop:** add a time picker for automation schedules (0df35ed)
- **desktop:** edit automation schedules by frequency and local time (cc43d48)
- select and enforce permission modes per agent (a294444)
- stop an individual agent response from its message header (69d170e)
- **desktop:** add Automations sidebar entry, list workspace, and editor dialog (d72baed)
- **daemon:** add cron automation scheduler, HTTP routes, and MCP tools (da65d19)
- **shared:** add automation domain schemas and daemon events (6e48b7f)
- **daemon:** create project teammates in atomic batches (e14827c)
- manage project archiving and deletion from the desktop (9560558)
- **desktop:** improve agent messages and localize tool traces (0e80b9f)
- **website:** add product landing page (3273cf7)

### Bug Fixes

- **desktop:** clear thread highlights in the automations view (69090a5)
- **desktop:** constrain dropdown height to available space (3eec280)
- **daemon:** isolate child agent output from parent turns (129a0e4)
- **daemon:** clarify ownership of task-level delegation (fd317f1)
- **daemon:** enable scoped writes in Codex workspaces (9098e10)
- resolve agent working directories from current mounts (5ac3a47)
- report context usage across agent engines (a215c3a)
- **desktop:** build and watch daemon dependencies during development (67b8747)

### Styling

- **desktop:** separate the automation title from its form (25d6ee5)
- **desktop:** add icons to agent permission choices (a85bda0)

## [v0.8.2] - 2026-12-03

Changes since `v0.8.1`:

### Features

- **desktop:** open manager chat after project creation (9280609)
- provision project managers and support agent creation (a9acf59)

## [v0.8.1] - 2026-12-02

Changes since `v0.8.0`:

### Features

- **desktop:** append @agent mention to composer when clicking empty thread chips (55aec1b)
- **desktop:** replace empty thread engine probe with welcome placeholder (19c46c8)

### Bug Fixes

- **ci:** create GitHub Release with changelog notes before electron-builder upload (c91ca8a)
- **ci:** patch release body via gh api to avoid 422 tag_name conflict (fba2630)
- **desktop:** disable DevTools and reload menu items in packaged builds (5913a29)

## [v0.8.0] - 2026-12-02

Changes since `v0.7.0`:

### Features

- **desktop:** show build metadata in Settings About and route About menu item (f46493a)
- **desktop:** add hover message action bar with copy, branch, and smart timestamp (7039904)
- **daemon:** add thread branching preserving all agent sessions (d09751e)
- **shared:** add thread branch input schema (91512c7)
- **desktop:** add composer queue dock and multi-mention dispatch (804baf5)
- **daemon:** support concurrent turns, queueing, steering, and prompt refinements (5da388d)
- **shared:** add multi-target message schema and thread queue events (b905368)
- add cowoo_browser MCP server and browser tab mentions (4cc5a96)

### Bug Fixes

- **desktop:** avoid auto-linking model and version slugs as file paths (d198666)

### Performance

- **daemon:** stabilize system prompt and MCP tools for KV cache and refine multi-agent notes (6c06523)

### Styling

- **desktop:** use the macOS icon on loading screens (2faeab1)
- **desktop:** refine message bubble padding and attachment thumbnail radius (ef0a758)
