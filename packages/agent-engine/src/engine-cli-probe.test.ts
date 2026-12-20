import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDefaultEngineCliSettings } from '@cowoo/shared'
import { expect, it } from 'vitest'
import { probeInstalledEngine } from './engine-cli-probe.js'

async function probeOpenCodeVersion(version: string) {
  const directory = await mkdtemp(join(tmpdir(), 'cowoo-opencode-probe-'))
  const executable = join(directory, 'opencode')
  try {
    await writeFile(executable, `#!/bin/sh\necho ${version}\n`)
    await chmod(executable, 0o755)
    return await probeInstalledEngine('opencode', {
      ...createDefaultEngineCliSettings().opencode,
      executableOverride: executable
    })
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

it('flags OpenCode v1 and disables v2-only model discovery', async () => {
  const probe = await probeOpenCodeVersion('1.19.6')
  expect(probe).toMatchObject({
    engine: 'opencode',
    available: true,
    compatibilityIssue: 'opencode-v1',
    supportsModelDiscovery: false,
    version: '1.19.6'
  })
})

it('accepts OpenCode v2 without a compatibility issue', async () => {
  const probe = await probeOpenCodeVersion('2.5.1')
  expect(probe).toMatchObject({
    engine: 'opencode',
    available: true,
    supportsModelDiscovery: true,
    version: '2.5.1'
  })
  expect(probe.compatibilityIssue).toBeUndefined()
})

it('reads the first version line for TRAE CLI and advertises codex-app-server discovery', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cowoo-trae-probe-'))
  const executable = join(directory, 'traecli')
  try {
    await writeFile(executable, '#!/bin/sh\nprintf "traecli 0.225.0\\ninstallation: public\\n"\n')
    await chmod(executable, 0o755)
    const probe = await probeInstalledEngine('trae', {
      ...createDefaultEngineCliSettings().trae,
      executableOverride: executable
    })
    expect(probe).toMatchObject({
      engine: 'trae',
      transport: 'codex-app-server',
      available: true,
      supportsModelDiscovery: true,
      version: 'traecli 0.225.0'
    })
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
