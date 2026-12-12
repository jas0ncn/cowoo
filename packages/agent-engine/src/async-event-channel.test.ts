import { expect, it } from 'vitest'
import { AsyncEventChannel } from './async-event-channel.js'

it('drains buffered events in order across compaction, reuse, and close', async () => {
  const channel = new AsyncEventChannel<number>()
  const reader = channel[Symbol.asyncIterator]()
  const first = reader.next()
  for (let i = 0; i < 4096; i++) channel.push(i)
  expect(await first).toEqual({ value: 0, done: false })
  const values = []
  for (let i = 1; i < 4096; i++) values.push((await reader.next()).value)
  expect(values).toEqual(Array.from({ length: 4095 }, (_, i) => i + 1))
  channel.push(4096)
  channel.close()
  channel.push(4097)
  expect(await reader.next()).toEqual({ value: 4096, done: false })
  expect((await reader.next()).done).toBe(true)
})
