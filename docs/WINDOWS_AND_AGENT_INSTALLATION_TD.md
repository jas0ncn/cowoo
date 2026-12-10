# Windows Support and Agent Engine Installation

- **Status:** Implementation and independent review recorded. Windows release acceptance remains open. See the [task tracker](feature/windows-support/README.md).
- **Initial review baseline:** `origin/main` at `8c125557c05f2db2e6824e189d9e2117dd1d32f508de6c93dc6ae162afdf8a39`
- **Integrated baseline:** `origin/main` at `963407d`, merged into `codex/windows-support` in `d6ddc97`
- **Companion documents:** [Product design](./PRODUCT_DESIGN.md), [Technical architecture](./TECHNICAL_ARCHITECTURE.md), [Agent engine](./AGENT_ENGINE.md), [Style guide](./STYLEGUIDE.md)

## 1. Problem and goals

Cowoo needs a first Windows release and a way for users to install and manage supported agent CLIs from settings. The initial branch review found gaps in the Windows data location, CLI launch, and local security. The integrated results are recorded in the [independent assessment](feature/windows-support/plans/06-final-assessment.md).

The release must:

1. Support installation, use, update, and uninstall on Windows 10 and 11 x64 as a standard user.
2. Keep user data and daemon credentials in a private, writable per-user location.
3. Let users install, update, select, and uninstall supported Cowoo-managed engines on Windows and macOS, while continuing to support independently installed CLIs.
4. Preserve Cowoo's existing daemon, agent engine, security, workspace, and internationalization boundaries.
5. Publish signed Windows installers and updates using the existing public download domain and R2 distribution.

There are no production users of the previous Windows build. Migration from its experimental data directories is outside the first release. Windows ARM64 is also outside this release. macOS remains supported and must not regress.

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Integration | Integrate the latest `main` into the current branch, then reconcile the Windows and engine changes with the resulting code. Do not replace main with this branch's old tree. |
| Windows data | Suggest `D:\CowooData` for first per-user installs when D: is a ready fixed drive, with `%LOCALAPPDATA%\Cowoo` as the fallback. Let users choose a private data folder independently of the program location. Honor `COWOO_HOME` for daemon data. |
| Existing experimental data | Do not automatically migrate or delete data from `~/.cowoo` or an earlier installation-directory `data` folder. |
| Application uninstall | Preserve user data by default. Offer a separate, explicit choice to remove Cowoo data, including Cowoo-managed engines. Never delete user repositories or third-party CLI credentials. |
| Engine selection | Prefer an already detected external CLI by default. Installing or selecting a managed engine is an explicit user action. Keep configured executable overrides authoritative. |
| Install confirmation | Clicking **Install** opens a dialog that explains the download, where Cowoo will install the engine, and whether Cowoo will select it. The download begins after confirmation. |
| Background engine operations | Install and update continue in the daemon while the user works in the workspace. Returning to settings shows the current status or result. |
| Engine updates | Notify the user of updates; install an engine update only when requested. Stage and verify a new version before switching. Active turns continue with the version they started with. |
| Engine uninstall | Remove only Cowoo-managed files. Block uninstall while a turn or automation is using that engine and explain why. Do not uninstall external CLIs or remove their authentication state. |
| Windows application updates | Match the existing macOS behavior: download in the background and install on exit by default, with a setting to disable automatic updates. |
| Typography | Windows defaults are 16px interface, 16px content, and 14px code. Preserve saved preferences; other platforms retain their defaults. |

## 3. Initial branch review

This review compared the pre-merge branch with its merge base with `origin/main`, including the uncommitted installer and typography edits. The selected main snapshot had 74 commits absent from the branch. The [independent assessment](feature/windows-support/plans/06-final-assessment.md) covers the result after integration.

### Standards

1. **P1 — Protected installation directories can prevent startup.** The Windows main process creates its data directory beside the executable before startup ([index.ts](../apps/desktop/src/main/index.ts)). Installing under a protected directory such as `Program Files` can make that directory unwritable to the standard user. The same location rule ignores an explicit `COWOO_HOME` for packaged Windows builds ([daemon-lifecycle.ts](../apps/desktop/src/main/daemon-lifecycle.ts)). Use a writable per-user data root and preserve the environment override contract.
2. **P1 — A private Windows daemon token is not established.** The branch places `daemon.json` under the installation directory, while its writer relies on POSIX file mode and `chmod` ([daemon-runtime-file.ts](../packages/daemon/src/server/daemon-runtime-file.ts)). On Windows, inherited directory permissions can expose the bearer token to other local users. Establish and verify a private Windows access boundary.

### Spec and behavior

1. **P1 — Existing npm CLI shims can be detected but cannot be launched.** Windows discovery can return a `.cmd` path ([resolve-cli-executable.ts](../packages/agent-engine/src/resolve-cli-executable.ts)). The command builder handles JavaScript entry points but otherwise passes that path to shell-free process creation ([engine-executable-command.ts](../packages/agent-engine/src/engine-executable-command.ts)). A failed version probe still leaves the engine marked available ([engine-cli-probe.ts](../packages/agent-engine/src/engine-cli-probe.ts)), hiding the install action and leaving turns or model discovery unable to start. Discovery and launch must agree on whether an executable is usable.
2. **P1 — A normal Windows user can be blocked when mounting a project.** Workspace provisioning creates directory symbolic links ([workspace-provisioner.ts](../packages/daemon/src/workspace/workspace-provisioner.ts)); Windows may require Developer Mode or elevated privileges for those links. This pre-existing code becomes a release blocker when Windows is a supported platform. Provide a standard-user-compatible mount strategy while retaining worktree and path safety.
3. **P2 — Managed engine update and uninstall are missing.** The settings UI offers installation for an unavailable engine ([EngineCliRow.tsx](../apps/desktop/src/renderer/src/components/settings/EngineCliRow.tsx)), and the daemon exposes an installation operation ([daemon-settings-routes.ts](../packages/daemon/src/server/daemon-settings-routes.ts)). The agreed lifecycle also requires explicit update and uninstall operations, safe version switching, and in-use protection.
4. **P2 — Installation status cannot be recovered independently of the original request.** In the reviewed snapshot, the daemon continues installing when the user navigates away. The install request waits for completion, and `EngineInstallButton.tsx` owns progress and failure state. When the button is remounted, the UI cannot recover the operation's status from the daemon.
5. **P2 — Clicking Install starts the request immediately.** In the reviewed snapshot, `EngineInstallButton.tsx` gives the user no chance to review what Cowoo will download or how the installation will affect engine selection. Add a confirmation before the request.

The earlier experimental build changed data locations without migration. That is not a release finding under the agreed first-release scope, but experimental users must not have their existing directories silently deleted.

## 4. Architecture

```mermaid
flowchart LR
  UI[Desktop settings] -->|authenticated local API| Daemon[Node.js daemon]
  Daemon --> Store[Per-user settings and engine versions]
  Daemon --> Installer[Engine installer]
  Installer --> Vendor[Official vendor release source]
  Daemon --> Engine[Agent engine adapters]
  Engine --> CLI[Selected local or managed CLI]
  Desktop[Windows desktop] --> Data[Private per-user application data]
  Release[Signed Windows build] --> R2[Public download and update feed]
```

The daemon owns installation state, downloads, staging, version selection, and task coordination. `packages/agent-engine` owns CLI discovery, executable invocation, protocol adapters, and model discovery. `packages/shared` owns shared Zod contracts. Electron remains a thin desktop shell. Neither the daemon nor shared package imports Electron; no native C++ addon is introduced into Cowoo.

## 5. Windows application lifecycle

### Installation and data

- Provide an x64 NSIS installer with native minimize, maximize, close, and resize behavior. The installation directory may be chosen independently of user data; using a protected application directory must not require elevated privileges at each launch.
- Resolve per-user desktop and daemon data paths before Electron creates sessions or the daemon starts. The per-user setup wizard saves the selected data directory in `HKCU\Software\Cowoo` as `DataDirectory`. The application keeps the previous Local AppData root when no selection was saved. An explicit `COWOO_HOME` overrides the daemon subdirectory.
- Create data, logs, engine storage, SQLite files, and the daemon connection file with access limited to the current user and required system administrators. Enforce and verify the Windows ACL rather than treating POSIX `0600` as sufficient. If the requested data root cannot meet the security or write requirements, report an actionable startup error and do not expose an unauthenticated or publicly readable daemon endpoint.
- Continue binding the daemon to loopback or a local socket and require its high-entropy token on every HTTP, WebSocket, and MCP request. Never log the token.
- Use a standard-user-compatible workspace mount implementation, such as directory junctions where appropriate. Resolve and validate reparse points and target paths, retain the project workspace and agent-memory separation, and never expose non-worktree repositories as writable mounts in worktree mode.
- On uninstall, preserve user data by default. An explicit data-removal option must identify its scope and remove only Cowoo-owned data. It must not recursively follow junctions into user repositories or touch separately installed CLIs and their credentials.

### Distribution and updates

- Build Windows x64 on Windows in CI, create the installer and update metadata, and sign the executable and installer with the configured release certificate. Signing secrets stay in CI or the approved signing service.
- Publish immutable versioned artifacts, the Windows update feed, and a stable download link through the existing R2 domain. Publish the feed after its referenced artifacts are available. Retrying a release must not replace a newer release with an older one.
- Verify signatures and artifact availability before release. Keep the existing macOS artifacts and update feeds unchanged.
- Follow the existing update preference: background download and installation on exit by default; support opting out and a manual update flow with release notes. Failed or interrupted updates must leave a usable installation and preserve user data.

## 6. Agent engine lifecycle

### Scope and selection

Cover the existing built-in engines: Claude Code, Codex, Antigravity, Pi, OpenCode, Cursor CLI, DeepSeek Harness, and CodeBuddy Code. Support Windows x64 and the existing macOS architectures where each vendor publishes a compatible distribution. Custom ACP engines remain user-supplied and are not automatically installed. Expose unsupported combinations clearly rather than advertising an install action that cannot succeed.

Discovery, version probing, model refresh, quotas, turns, and automations must use the same selected executable and environment. Windows discovery must support existing native executables, installed desktop distributions, and common npm `.cmd` entry points. A discovered path is not sufficient evidence of a usable engine: report unavailable or an actionable error when it cannot be launched. Any Windows command-shim handling must preserve argument boundaries and avoid shell injection.

An explicit user-configured path takes precedence. Clearing it restores the persisted installation selection or PATH discovery. Display the active path, version, and availability in Agent Engines. Agent Accounts groups the sign-in, sign-out, status refresh, and quota for each engine. The provider CLI retains responsibility for authentication and credential storage.

The engine probe reports sign-in and sign-out modes for usable CLI installations. Codex, Claude Code, and Cursor CLI can start native browser sign-in in the background. On macOS and Windows, users can explicitly select terminal sign-in where available. The provider handles browser authorization, callbacks, and credential storage. Use `GET /api/settings/engines/:engine/sign-in` to read the provider's state. **Sign out** runs supported background logout commands immediately and returns the observed status. For Antigravity, both sign-in and sign-out ask the user to confirm opening the native `agy` terminal. Follow the CLI sign-in prompts, entering any Google authorization code in the same terminal, or enter `/logout` to sign out. Cancel dismisses the prompt. Settings can then refresh the provider status. The [sign-in issue](feature/windows-support/issues/03-engine-sign-in.md) lists the provider-specific flows.

### Install, update, and uninstall

Clicking **Install** in Agent Engines opens a confirmation dialog with **Install** and **Cancel**. Name the engine and its download source, and mention any required runtime that Cowoo will also download. Explain that the files go into Cowoo's data for the current user. State whether the managed version will be selected for new tasks after verification or the user's configured executable will continue to be used. When the provider requires sign-in, explain that the user signs in separately. Let the user know they can return to the workspace while installation continues.

The desktop submits the install request after confirmation. Cancelling or dismissing the dialog before confirmation leaves downloads, files, and engine selection untouched.

1. An available version beside the active executable starts an update for the identified installation. The daemon rechecks the update target before starting and serializes operations for the same engine. The first external sources are the macOS Claude Code native launcher and the Codex Volta shim. Update them through their original installers and keep the executable setting. Show manual instructions for pinned, unrecognized, or conflicting sources.
2. Fetch only approved vendor sources over HTTPS. Verify each artifact against a trusted published checksum or integrity value and verify archive paths before extraction. Use versioned staging directories under the private Cowoo data root. Never execute package lifecycle scripts during npm installation.
3. Verify the staged executable and its required runtime before activation. Launch JavaScript entry points with an appropriate Node runtime; honor the engine-specific runtime requirements. Keep Claude's bundled platform binaries excluded from Cowoo dependencies and point the SDK to the selected local CLI.
4. Atomically activate the verified version and persist its selection. On download, verification, or activation failure, retain the previous working version and report a useful error. Clean up incomplete staging directories without deleting user-controlled paths.
5. A turn or automation pins the selected engine version for its lifetime. Report the engine as busy when an update conflicts with an active lease. Check the active executable's version after the operation before reporting success.
6. The engine gear panel offers uninstall for a Cowoo-managed installation. Refuse while it is in use, then remove only Cowoo-owned engine files and update the selection and availability state. Preserve external installations, provider authentication, agent identity, and memory.

The daemon owns each install and update from acceptance through completion. The API returns an operation ID after accepting the request and exposes its current status and final result. Leaving settings, remounting an engine row, or disconnecting the initiating request does not cancel the operation while the daemon is running. The desktop can return to settings and read the operation status from the daemon. A duplicate request for the same operation returns the existing operation so repeated clicks cannot start another download.

Represent operation status and user-visible errors through shared Zod schemas and authenticated daemon APIs. Add or revise locale keys together for all supported desktop languages. Do not return raw credentials or sensitive paths in diagnostic logs.

## 7. Integration and delivery plan

1. Preserve the existing uncommitted changes, integrate current `main` into `codex/windows-support`, resolve conflicts, and repeat the review against the new main baseline. The current histories have diverged; avoid replaying duplicate fork changes as unrelated work.
2. Implement the Windows per-user data root, ACL handling, standard-user workspace mounts, installer lifecycle, typography defaults, and explicit data-removal flow.
3. Consolidate engine discovery and invocation, then implement managed engine operation state, version switching, and uninstall. Preserve existing adapters, native auto-memory isolation, and engine-specific authentication.
4. Add Windows signing, artifact publication, and update feed handling without changing macOS release behavior. Update the product, architecture, engine, and user-facing documentation as contracts settle.
5. Verify and review the integrated result before publishing. Release credentials, certificate provisioning, and R2 configuration remain deployment prerequisites.

## 8. Acceptance and verification

- A standard user can install and launch on Windows 10 and 11 x64, including when the program is installed under a protected directory. User data is private, writable, and outside the program directory; an explicit `COWOO_HOME` is honored.
- Creating a project with one or multiple repositories, opening local and worktree conversations, and closing or reopening the app work without Administrator rights or Developer Mode. Workspace cleanup never removes the mounted repository or agent memories.
- A user can discover and launch an existing supported CLI, including an npm shim, and refresh its models. A missing built-in engine can be installed and selected on each supported platform; user-provided executables and credentials are not modified.
- Clicking **Install** shows the engine, download source, any runtime to be downloaded, installation location, effect on engine selection, and background behavior before any install request. When sign-in is required, the dialog explains how it is handled. Confirming starts one install operation. Cancelling or dismissing the dialog starts none and leaves engine selection unchanged.
- Start an engine install or update, then switch to the workspace while it is downloading. The workspace remains usable and the operation continues. On returning to settings, show the same operation as running, completed, or failed, even if the engine row was remounted or the initial request disconnected after acceptance. A repeated request starts no additional download.
- A failed install or update retains the previous usable engine. An active turn completes on its original version; new turns use the selected version. Uninstall is blocked while the managed engine is active and never removes an external CLI.
- Windows uninstall preserves user data by default; the explicit removal path deletes only Cowoo-owned data. The previous experimental data directories remain untouched.
- A signed Windows build can be downloaded and updated through the public R2 feed. Update opt-out, release notes, interrupted updates, and rollback behavior are exercised; macOS release and update behavior remain intact.
- Add focused automated coverage for data-root selection and ACL failures, workspace path and junction safety, CLI resolution and argument handling, engine staging and rollback, concurrent lifecycle operations, schemas and localization. Run packaged Windows smoke checks for install, launch, project creation, upgrade, and uninstall using isolated disposable data and a standard user. Verify behavior on both Windows 10 and 11, and retain relevant macOS checks.
- Run the repository's formatter, typecheck, relevant tests, lint, and production build before submitting the implementation. Record any unavailable environment or release-signing checks instead of claiming they passed.

## 9. Implementation and release tracking

- Windows initializes and validates the private data roots using the current Windows user SID, SYSTEM, and Administrators. The exact data paths and validation evidence are recorded in [Windows runtime and workspaces](feature/windows-support/plans/02-windows-runtime.md).
- The [shared engine operation schemas](../packages/shared/src/domain/engine-operation-schema.ts) define the preview, operation, and status payloads. The [engine lifecycle task](feature/windows-support/plans/03-engine-lifecycle.md) records vendor metadata and launch coverage.
- Release artifact paths, signing configuration, and publication verification are tracked in [Windows installer and release](feature/windows-support/plans/05-windows-release.md). A production release still needs a trusted certificate, R2 access, and checks in the supported Windows environments.
