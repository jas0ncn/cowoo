# 02. Windows runtime and workspaces

Use a per-user Windows data root independent of the program directory. Honor `COWOO_HOME` for daemon data. Validate the Windows access boundary for daemon credentials and fail safely when the data root is unsuitable. Support repository mounts for a standard user and preserve workspace and worktree path safety. Retain native window controls and the Windows typography defaults.

**Acceptance:** The packaged app starts as a standard user with its executable under a protected directory. The data root and token meet the access requirements in the TD. Projects and worktrees can use repository mounts without Developer Mode. Removing a mount leaves the repository intact. Windows defaults to 16/16/14 and retains custom settings.

**Progress:** Implementation delivered by `runtime`. Coordinator acceptance is partial until packaged platform verification.

- Windows per-user setup suggests `D:\CowooData` on a ready fixed D: drive and `%LOCALAPPDATA%\Cowoo` otherwise. The installer saves the chosen root and leaves it in place on upgrades. Existing installations without a selection retain their Local AppData root. The desktop and daemon use separate subdirectories, and `COWOO_HOME` overrides only the daemon directory. The data validator rejects broad ACLs, reparse points, and unsafe known daemon files. Daemon connection files use atomic replacement.
- The coordinator reran 18 tests covering the Windows ACL helper, local thread mounts, worktree management, and repository setup. All passed on Windows 11. The agent also passed shared compilation and daemon and desktop main typechecks.
- The coordinator launched the packaged Windows executable with an isolated `%LOCALAPPDATA%`. It created both ownership markers, started the embedded loopback daemon, and returned the Codex install preview from the new managed engine directory.
- After independent review, the runtime agent added a private IPC shutdown handshake for the Windows daemon. Quit waits for cleanup with a bounded termination fallback. The updater requires a clean shutdown and defers while an attached daemon is running. The supervisor retains a prior unclean exit across update retries until a subsequent owned daemon shuts down cleanly.
- All 13 focused shutdown, supervisor, and updater tests passed after the retry fix. The independent reviewer verified the fix and its regression test.
- The final packaged build passed a Windows 11 smoke check with an isolated data root. Closing its native window exited cleanly and removed the daemon connection file. A separate test of the embedded daemon verified a zero exit status and cleanup after its private IPC channel disconnected.
- Packaged launch from a protected directory under a separate standard user and Windows 10 remain unverified.
