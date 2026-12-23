import { expect, it, vi } from 'vitest'
import { canReadProtectedDirectories } from './check-full-disk-access.js'

vi.mock('../browser/chrome-cookie-importer.js', () => ({
  defaultChromeUserDataDir: () => '/chrome'
}))

it.each([
  ['ok', 'EPERM', false],
  ['EACCES', 'ok', false],
  ['ENOENT', 'ENOENT', false],
  ['ok', 'EIO', false],
  ['ENOENT', 'ok', true],
  ['ok', 'ENOENT', true],
  ['ok', 'ok', true]
] as const)('checks both protected directories (%s, %s)', (first, second, granted) => {
  expect(
    canReadProtectedDirectories([first, second], (code) => {
      if (code !== 'ok') throw Object.assign(new Error(), { code })
    })
  ).toBe(granted)
})
