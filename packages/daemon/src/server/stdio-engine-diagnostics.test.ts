import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { createDaemonLog } from './daemon-log.js'
import { AcpEngineAdapter, CodexAppServerAdapter } from '@cowoo/agent-engine'

it.skipIf(process.platform === 'win32')(
  'exports stdio engine failures without raw output or launch settings',
  async () => {
    const root = mkdtempSync(join(tmpdir(), 'cowoo-engine-log-'))
    const log = createDaemonLog(root)

    try {
      const executable = join(root, 'private-executable')
      writeFileSync(
        executable,
        `#!/usr/bin/env node
const {createInterface} = require('node:readline');
createInterface({input: process.stdin}).on('line', (line) => {
  const {id, method, params} = JSON.parse(line);
  if (id === undefined) return;
  if (method === 'session/new') {
    console.error('private-stderr');
    console.log(JSON.stringify({jsonrpc: '2.0', id, error: {code: -32000, message: 'private-rpc-detail'}}));
    return;
  }
  const result = method === 'thread/start' ? {
    thread: {id: 'private-session-id'},
    activePermissionProfile: {id: params.permissions, extends: null},
    runtimeWorkspaceRoots: params.runtimeWorkspaceRoots,
    approvalPolicy: 'on-request',
    approvalsReviewer: 'user',
    sandbox: {type: 'readOnly', networkAccess: false}
  } : {};
  process.stdout.write(JSON.stringify({jsonrpc: '2.0', id, result}) + '\\n', () => {
    if (method === 'turn/start') process.exit(17);
  });
});
`,
        { mode: 0o700 }
      )

      const input = {
        cwd: root,
        executableOverride: executable,
        prompt: 'private-prompt',
        systemContext: 'private-context',
        signal: AbortSignal.timeout(3_000)
      }
      const codexEvents = await Array.fromAsync(
        new CodexAppServerAdapter(log.write).runTurn({
          ...input,
          engine: 'codex',
          turnKey: 'codex-turn'
        })
      )
      const acpEvents = await Array.fromAsync(
        new AcpEngineAdapter(log.write).runTurn({
          ...input,
          engine: 'custom:private-engine',
          turnKey: 'acp-turn'
        })
      )

      expect(codexEvents.at(-1)).toMatchObject({ type: 'error', recoverable: false })
      expect(acpEvents.at(-1)).toMatchObject({ type: 'error', recoverable: false })

      await log.close()
      const directory = join(root, 'logs')
      const [name] = readdirSync(directory)
      const contents = readFileSync(join(directory, name!), 'utf8')
      const events = contents
        .trimEnd()
        .split('\n')
        .map((line) => {
          const [, , event, ...fields] = line.split(' | ')
          return { ...Object.fromEntries(fields.map((field) => field.split('=', 2))), event }
        })

      expect(events).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            event: 'engine_stage',
            turnKey: 'codex-turn',
            stage: 'session_ready'
          }),
          expect.objectContaining({
            event: 'engine_failed',
            turnKey: 'codex-turn',
            stage: 'stream',
            reason: 'cli_exit',
            exitCode: '17'
          }),
          expect.objectContaining({
            event: 'engine_failed',
            turnKey: 'acp-turn',
            engine: 'custom',
            stage: 'session_open',
            reason: 'rpc_error',
            rpcCode: '-32000'
          })
        ])
      )
      expect(contents).not.toContain('private-')
      expect(contents).not.toContain('cowoo-ask-')
    } finally {
      await log.close()
      rmSync(root, { recursive: true, force: true })
    }
  }
)
