---
name: cowoo-web-dev
description: Run Cowoo with pnpm dev:web for local browser debugging, UI acceptance, and end-to-end testing against an isolated daemon. Use this skill to start, verify, hand off, or stop a Web Dev preview.
---

# Cowoo Web Dev

Use Web Dev to test the Cowoo UI in a browser with real daemon APIs, without launching Electron or granting native desktop permissions. Use the browser tool selected for the task, such as Ego Lite (`ego-browser`), Cowoo Browser (`cowoo_browser`), or Playwright MCP.

## Start from the repository root

Use Node.js 24 or later and the repository's pnpm version. Run `pnpm install` if workspace dependencies are missing.

```sh
pnpm dev:web
```

The launcher builds Shared, Connector, Agent Engine, and Daemon. It starts a separate Node.js daemon on an OS-assigned loopback port and checks its authenticated `/health` endpoint before starting the Vite renderer on `127.0.0.1`. Open the printed **UI** URL. The launcher also prints the daemon URL and PID and the effective `COWOO_HOME`.

The renderer fetches connection information from the same-origin `GET /__cowoo/daemon` endpoint with caching disabled. It sends the token in a bearer header for daemon HTTP requests and connects to `/__cowoo/ws` for events. The WebSocket proxy supplies the daemon's handshake credential server-side. Browser-facing URLs carry no token.

## Keep preview data isolated

| Setting | Behavior |
| --- | --- |
| `COWOO_HOME` | Leave unset to use a fresh temporary directory. Set it to a dedicated absolute directory to reuse preview data. |
| `COWOO_WEB_PORT` or `pnpm dev:web --port <port>` | Select the UI port. The CLI flag takes precedence. The default is `0` for an OS-assigned port. A nonzero port must be available. |
| `COWOO_WEB_KEEP_HOME=1` | Keep an automatically created temporary directory after shutdown. The launcher preserves explicitly configured homes. |
| `COWOO_WEB_ALLOW_HOST_HOME=1` | Override the guard that rejects paths resolving to `~/.cowoo` or its descendants. Leave this unset for isolated testing. |

The launcher sets `COWOO_DAEMON_PORT=0` and `COWOO_DAEMON_RUNTIME_FILE=<COWOO_HOME>/daemon-web.json` for its child. Give each concurrently running preview its own data directory. Use disposable project folders for tests that write to linked files, since a linked path still points to the real filesystem.

## Keep a preview running across an agent turn

Use a detached process with redirected stdio when someone needs the preview after the current command or turn ends. This POSIX shell example creates a fresh isolated instance and prints the wrapper PID and log path.

```sh
node --input-type=module <<'NODE'
import { spawn } from 'node:child_process'
import { closeSync, mkdtempSync, openSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const logPath = join(mkdtempSync(join(tmpdir(), 'cowoo-web-preview-')), 'preview.log')
const log = openSync(logPath, 'a', 0o600)
const env = { ...process.env }
delete env.COWOO_HOME
delete env.COWOO_WEB_PORT
delete env.COWOO_WEB_KEEP_HOME
delete env.COWOO_WEB_ALLOW_HOST_HOME

const preview = spawn('pnpm', ['dev:web'], {
  detached: true,
  env,
  stdio: ['ignore', log, log]
})
closeSync(log)
await new Promise((resolve, reject) => {
  preview.once('spawn', resolve)
  preview.once('error', reject)
})
preview.unref()
console.log({ pid: preview.pid, logPath })
NODE
```

Read the ready banner from the log. Set `ui_url` to the printed UI URL, then check both endpoints before opening or sharing it.

```sh
curl -fsS --max-time 5 -o /dev/null "$ui_url"
curl -fsS --max-time 5 -o /dev/null "${ui_url%/}/__cowoo/daemon"
```

Record the UI URL, the wrapper and daemon PIDs, the log path, and the printed data directory. For a QA handoff, state whether to keep the preview running. Close only the temporary tabs you opened when you finish testing. If an older tab shows `Failed to fetch`, check whether its URL still responds and use the currently running preview.

For foreground runs, use Ctrl+C. For detached runs, identify the `node scripts/launch-dev-web.mjs` process associated with the recorded wrapper and UI port. Check its command and parent chain with `ps`, and use the port's listener PID to confirm the match. Send `SIGINT` to that launcher PID only (for example, `kill -INT <pid>` on POSIX). The launcher handles `SIGINT` and `SIGTERM` by closing Vite and stopping its daemon child. It removes the automatically created data directory unless preservation was requested. With `SIGTERM`, Vite can exit before that removal finishes. Verify that both listeners have closed and the preview processes have exited. If the recorded auto-created directory remains after exit, verify its exact path before removing it. Never signal the host Cowoo daemon or use a broad process-name match.

## Choose the right test surface

- In the project editor, enter an absolute directory path and select **Add folder**. Cowoo validates the path using the real `POST /api/projects/inspect-paths` endpoint. The thread subdirectory picker still lists folders returned by the daemon.
- Use Electron for native folder dialogs, Reveal in Finder or File Manager, opening local HTML in the system browser, embedded `WebContentsView` and its URL bar, the Cowoo in-app tab shortcut (Cmd/Ctrl+W), Stay Awake, and other desktop integrations. Run `pnpm dev:desktop` from the repository root or `pnpm dev` from `apps/desktop`.
