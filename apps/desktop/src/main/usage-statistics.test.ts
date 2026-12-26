import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { UsageStatistics } from './usage-statistics.js'

const systemProps = { appVersion: '1.0.0', osName: 'darwin', osVersion: '26', isDebug: true }
const dirs: string[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

it('defaults to enabled, keeps the startup ID across launches, and rotates it after opt-out', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cowoo-usage-'))
  dirs.push(dir)
  const settingsFile = join(dir, 'settings.json')
  const send = vi.fn<typeof fetch>(() => new Promise(() => {}))
  const make = (key = 'A-US-00000000') => new UsageStatistics(key, settingsFile, systemProps, send)
  const app = make()
  const sample = { name: 'project_created', workspace_mode: 'local', repository_count: 'one' }
  app.markReady(250)
  expect(app.getSettings()).toEqual({ available: true, enabled: true })
  const payload = (index: number) => JSON.parse(String(send.mock.calls[index]?.[1]?.body))
  const id = payload(0).props.anonymous_user_id
  expect(id).toMatch(/^[\da-f-]{36}$/)
  expect(send.mock.calls[0]?.[0]).toBe('https://us.aptabase.com/api/v0/event')
  expect(payload(0)).toMatchObject({
    eventName: 'app_started',
    systemProps: { ...systemProps, sdkVersion: 'cowoo-desktop@1.0.0' },
    props: { anonymous_user_id: id }
  })
  app.record({ ...sample, path: '/private' })
  expect(send).toHaveBeenCalledTimes(1)
  app.record(sample)
  expect(payload(1).props).toEqual({ workspace_mode: 'local', repository_count: 'one' })

  app.cancelPending()
  const restarted = make()
  restarted.markReady(250)
  expect(payload(2).props).toEqual({ anonymous_user_id: id, startup_time: 'under_1s' })
  const request = send.mock.calls[2]?.[1]?.signal
  restarted.setEnabled(false)
  expect(request?.aborted).toBe(true)
  restarted.record(sample)
  expect(send).toHaveBeenCalledTimes(3)
  expect(make().getSettings().enabled).toBe(false)
  restarted.setEnabled(true)
  expect(payload(3).props.anonymous_user_id).not.toBe(id)
  restarted.cancelPending()

  const noKey = make('')
  noKey.markReady(100)
  expect(noKey.setEnabled(true)).toEqual({ available: false, enabled: false })
  expect(send).toHaveBeenCalledTimes(4)
})

it('reports HTTP acceptance and rejection in development without logging payloads', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cowoo-usage-'))
  dirs.push(dir)
  const info = vi.spyOn(console, 'info').mockImplementation(() => {})
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 200 }))
    .mockResolvedValueOnce(new Response('Invalid event', { status: 400 }))
  const app = new UsageStatistics('A-US-00000000', join(dir, 'settings.json'), systemProps, send)
  app.setEnabled(true)
  app.markReady(250)
  app.record({ name: 'project_created', workspace_mode: 'local', repository_count: 'one' })
  await vi.waitFor(() => {
    expect(info).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining(' | usage | accepted | name=app_started | status=200')
    )
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining(' | usage | rejected | name=project_created | status=400')
    )
  })
})

it('does not overwrite malformed preferences or report when storage is unavailable', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cowoo-usage-'))
  dirs.push(dir)
  const file = join(dir, 'settings.json')
  writeFileSync(file, '{')
  const send = vi.fn<typeof fetch>()
  for (const path of [file, join(file, 'settings.json')]) {
    const app = new UsageStatistics('A-US-00000000', path, systemProps, send)
    app.markReady(250)
    expect(app.getSettings().enabled).toBe(false)
  }
  expect(send).not.toHaveBeenCalled()
})
