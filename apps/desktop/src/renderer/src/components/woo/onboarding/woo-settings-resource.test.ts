import { DaemonRuntimeInfoSchema } from '@cowoo/shared'
import { expect, it } from 'vitest'
import { wooSettingsResource } from './woo-settings-resource'

const daemon = DaemonRuntimeInfoSchema.parse({
  pid: 1,
  host: '127.0.0.1',
  port: 1,
  token: 'x'.repeat(16),
  startedAt: 0
})
const signal = new AbortController().signal

it('serializes rapid edits, carries the latest revision and waits before reading again', async () => {
  let stored = { name: 'Initial', revision: 2 }
  const writes: string[] = []
  const resource = wooSettingsResource(
    async () => stored,
    async (_, value, base) => {
      expect(base.revision).toBe(stored.revision)
      writes.push(value.name)
      stored = { name: value.name, revision: base.revision + 1 }
      return stored
    }
  )
  const change = resource.editor(daemon, stored)
  const first = change({ ...stored, name: 'First' })
  await Promise.resolve()
  const second = change({ ...stored, name: 'Second' })
  const third = change({ ...stored, name: 'Third' })
  expect(await resource.load(daemon, signal)).toEqual({ name: 'Third', revision: 4 })
  await Promise.all([first, second, third])
  expect(writes).toEqual(['First', 'Third'])
})

it('retains the last confirmed revision after a failed write', async () => {
  const resource = wooSettingsResource(
    async () => 1,
    async (_, value, base) => {
      if (value === 2) throw new Error('Invalid edit')
      return base + 1
    }
  )
  const change = resource.editor(daemon, 1)
  await expect(change(2)).rejects.toThrow('Invalid edit')
  expect(await change(3)).toBe(2)
})
