# 05. Windows installer and release

Support Windows 10/11 x64 install, update, and uninstall. Default to preserving per-user data and confine any explicit cleanup to Cowoo-owned data. Add Windows signing, update metadata, and R2 publication tooling using the existing distribution conventions. Preserve macOS release behavior. Treat configured signing credentials, R2 access, and the two Windows environments as prerequisites for release verification.

**Acceptance:** The unsigned internal installer can be built, and a release run requires and verifies signatures before publish. Windows update artifacts are available before the feed is written. Retrying an older version cannot replace a newer feed. Validate install, update and uninstall in an isolated standard-user environment and record the outcome.

**Progress:** Delivered by `integration`. Coordinator acceptance is partial pending release verification.

- The release flow verifies Authenticode and the signed payload hash, publishes immutable artifacts, and uses conditional writes so an older job cannot replace a newer feed. Cached and newly downloaded installers pass the same signature gate. See the [Windows release guide](../../../WINDOWS_RELEASE.md).
- Isolated checks passed for the NSIS include, PowerShell parsing, six updater tests, cleanup ownership and junction safety, nested worktree rejection, and R2 conditional publication logic with mock responses.
- The final unsigned `0.13.1` installer built with the independent review corrections in `apps/desktop/dist/verified/`. The coordinator verified that its SHA-512 matched the update manifest and that the block map was present. The unpacked application passed the isolated Windows 11 launch and quit smoke checks.
- Selective cleanup now preserves repository and worktree subtrees and removes the remaining Cowoo-owned data. A PowerShell 5 fixture verified both retained repositories and deleted managed files, and the updated NSIS macro compiled. Signature failure messages now have matching keys in all nine catalogs.
- The current NSIS template removes the prior application payload before extracting the new one. Signing and download verification protect the transfer. Recovering from an interruption during replacement remains a release blocker. Windows 10/11 standard-user install, upgrade, and uninstall verification and a signed R2 run are pending.

## Remaining release work

- [ ] As the installer owner, `integration` scoped a transactional replacement design. Stage the signed payload on the same volume, keep a stable signed launcher, and record the active and previous versions with an atomic switch and recoverable state. Retain the prior payload until replacement is confirmed. The pinned NSIS hooks run the old uninstaller before extraction and cannot provide this recovery in the current layout.
- [ ] Exercise interruption during extraction, immediately before and after the version switch, and after commit before cleanup. Test disk-full, locked-file, and invalid-payload cases. Each case must leave a launchable version, preserve user data, and allow a retry.
- [ ] Run a signed staging release with configured signing and R2 credentials. Verify download, signature, application update, update opt-out, and feed publication order from the public-facing endpoints.
- [ ] Exercise install, upgrade, default uninstall, and explicit data removal on disposable Windows 10 and 11 x64 systems as a standard user. Verify workspace data and Git repositories survive the intended paths.

The development host has no disposable Windows VM. Running the installer with another target directory on this host can still affect the existing Cowoo installation through its shared installer identity.

Implementation references: [electron-builder 26 Windows signing](https://www.electron.build/v26/docs/features/code-signing/code-signing-win/), [NSIS hooks](https://www.electron.build/docs/nsis/), [R2 conditional writes](https://developers.cloudflare.com/r2/api/s3/conditional-operations/).
