import { expect, it } from 'vitest'
import { withRunningDaemon } from './chief-acceptance-daemon.js'

it('preserves Chief settings when a selected engine is disabled or runtime settings are rejected', async () => {
  await withRunningDaemon(async ({ request }) => {
    const path = '/api/settings/chief'
    const enginePath = '/api/settings/engines/claude'
    const { settings } = await request(path)
    expect(settings.engine).toBe('claude')

    await request(enginePath, 'PATCH', { enabled: false })
    expect(await request(path, 'PUT', settings, 400)).toEqual({
      error: 'The selected engine is disabled or unknown.'
    })
    expect(await request(path)).toEqual({ settings })

    await request(enginePath, 'PATCH', { enabled: true })
    expect(
      await request(
        path,
        'PUT',
        {
          ...settings,
          model: 'claude-sonnet-4-6',
          reasoning: { model: 'different-model', effort: 'high' }
        },
        400
      )
    ).toMatchObject({ error: expect.any(String) })
    await request('/api/settings/engines/codex', 'PATCH', { enabled: true })
    expect(
      await request(
        path,
        'PUT',
        {
          ...settings,
          engine: 'codex',
          permissionMode: 'accept-edits'
        },
        400
      )
    ).toEqual({
      error: 'The selected engine does not support this permission mode.'
    })
    expect(await request(path)).toEqual({ settings })
  })
})
