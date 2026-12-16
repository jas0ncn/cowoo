import { expect, it } from 'vitest'
import { resolveMacAppBundlePath } from './mac-app-bundle-path.js'

it('resolves the actual host bundle without replacing its name', () => {
  expect(resolveMacAppBundlePath('/Applications/Cowoo.app/Contents/MacOS/Cowoo', true)).toEqual({
    bundlePath: '/Applications/Cowoo.app',
    displayName: 'Cowoo.app',
    isDevHost: false
  })
  expect(resolveMacAppBundlePath('/dev/Cowoo Dev.app/Contents/MacOS/Electron', false)).toEqual({
    bundlePath: '/dev/Cowoo Dev.app',
    displayName: 'Cowoo Dev.app',
    isDevHost: true
  })
  expect(
    resolveMacAppBundlePath('/dev/Electron.app/Contents/MacOS/Electron', false)?.displayName
  ).toBe('Electron.app')
  expect(resolveMacAppBundlePath('/usr/local/bin/node', false)).toBeNull()
})
