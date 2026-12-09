# Windows Support and Agent Engine Installation

The [technical design](../../WINDOWS_AND_AGENT_INSTALLATION_TD.md) defines the accepted scope. The [plans directory](plans/) contains implementation tasks, verification results, and the independent assessment. Use the [issues directory](issues/) to record defects and follow-up work.

| Task | Scope | Owner | Depends on | Status |
| --- | --- | --- | --- | --- |
| [01](plans/01-main-integration.md) | Integrate `main` into `codex/windows-support` | `integration` | — | Accepted |
| [02](plans/02-windows-runtime.md) | Private Windows data, native window, workspace mounts | `runtime` | 01 | Partial: platform verification pending |
| [03](plans/03-engine-lifecycle.md) | CLI compatibility and managed engine operations | `engine` | 01 | Accepted in code and automated checks |
| [04](plans/04-engine-settings.md) | Confirmation, background status, and settings actions | `settings` | 01, 03 API contract | Accepted in code and automated checks |
| [05](plans/05-windows-release.md) | Installer lifecycle, signing, R2 distribution and updates | `integration` (release assignment) | 01 | Partial: interruption recovery and release verification pending |
| [06](plans/06-final-assessment.md) | Independent assessment of the integrated result | `final_assessment` | Coordinator verdicts on 01–05 | Delivered and recorded |

Task statuses progress from **Ready** to **In progress**, **Ready for acceptance**, and **Accepted**. Use **Partial** for a delivered change with unmet criteria and **Blocked** for an external dependency. The coordinator reviews each result and records a verdict. Release outcomes require actual signed artifacts and platform checks.

## Open issues

Implementation starts after explicit approval.

| Issue | Status |
| --- | --- |
| [Hide Install for detected engines](issues/01-hide-install-for-detected-engines.md) | Open |
| [Remove duplicate Claude Code display](issues/02-claude-code-duplicate-display.md) | Open |
| [Add provider sign-in actions](issues/03-engine-sign-in.md) | Open |
| [Remove the managed version installed notice](issues/04-remove-managed-install-success-notice.md) | Open |
