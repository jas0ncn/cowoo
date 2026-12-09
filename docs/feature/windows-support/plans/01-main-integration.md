# 01. Integrate main

Integrate current `origin/main` into `codex/windows-support`. Preserve the existing installer and typography edits and keep the branch history. Keep the integration commit focused on the merge. Record the selected baseline and the resolved conflicts.

**Acceptance:** `origin/main` is an ancestor of the integration result. The merge keeps upstream features and the Windows and engine work required by the TD. The original local edits are accounted for. Report checks and any remaining integration issues.

**Progress:** Accepted by the coordinator.

- `integration` merged `origin/main` at `963407d` in `d6ddc97`. Seven conflicts were resolved across desktop file actions, ACP, daemon file routes, and the lockfile.
- The coordinator verified that `963407d` is an ancestor of `d6ddc97`. The installer include fix, Windows typography, style guide, and draft TD were preserved. The agent ran formatting and a staged diff check. Full compilation and runtime checks belong to the integrated verification.
- `pnpm install --frozen-lockfile` succeeded. All 13 file manager and HTML preview tests passed outside the restricted sandbox. The sandboxed run could not create the temporary symbolic links used by five of those tests.
