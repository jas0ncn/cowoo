# Remove duplicate Claude Code display

Claude Code was reported as appearing twice. The screenshot shows the managed source label with version text `2.1.337 (Claude Code)` embedded in the selector. Check the engine list and source selector for redundant Claude Code labels.

## Acceptance criteria

- Show one Claude Code row. When both an external and a managed installation are available, represent them as sources within that row.
- Show the managed source and version concisely, for example `Cowoo managed (2.1.337)` for the version in the screenshot.
