import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AcpEngineAdapter } from '@cowoo/agent-engine'

const FAKE_ACP = `#!/usr/bin/env node
const fs = require('node:fs');
const readline = require('node:readline');
const send = (message) => process.stdout.write(JSON.stringify(message) + '\\n');
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line);
  if (!('id' in message) || !message.method) return;
  const respond = (result) => send({ jsonrpc: '2.0', id: message.id, result });
  if (message.method === 'initialize') {
    return respond({ agentCapabilities: { loadSession: true } });
  }
  if (message.method === 'session/new') {
    return respond({ sessionId: 'session-1' });
  }
  if (message.method === 'session/load') {
    return respond({ sessionId: 'session-1' });
  }
  if (message.method === 'session/prompt') {
    fs.writeFileSync(process.env.ACP_PROMPT_FILE, JSON.stringify(message.params.prompt));
    return respond({});
  }
  return respond({});
});
`

const roots: string[] = []

afterEach(async () => {
  while (roots.length > 0) {
    await rm(roots.pop()!, { recursive: true, force: true })
  }
})

describe.skipIf(process.platform === 'win32')('ACP system context delivery', () => {
  it('concatenates the authorized system context with the prompt before session/prompt', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'cowoo-acp-prompt-'))
    roots.push(cwd)
    const executable = join(cwd, 'fake-acp.cjs')
    const promptFile = join(cwd, 'prompt.json')
    await writeFile(executable, FAKE_ACP)
    await chmod(executable, 0o700)

    const events = await Array.fromAsync(
      new AcpEngineAdapter().runTurn({
        engine: 'cursor',
        cwd,
        executableOverride: executable,
        prompt: 'Review the release checklist',
        systemContext: 'Unified Memory Context: PRIVATE_SENTINEL is reference data only.',
        env: { ACP_PROMPT_FILE: promptFile },
        signal: new AbortController().signal
      })
    )

    expect(events.some((event) => event.type === 'session_init')).toBe(true)
    expect(events.at(-1)?.type).toBe('turn_complete')
    const blocks = JSON.parse(await readFile(promptFile, 'utf8')) as Array<{
      type: string
      text?: string
    }>
    const promptText = blocks.map((block) => block.text ?? '').join('')
    expect(promptText).toContain('PRIVATE_SENTINEL')
    expect(promptText).toContain('---')
    expect(promptText).toContain('Review the release checklist')
  })
})
