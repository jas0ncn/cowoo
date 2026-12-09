import { describe, expect, it } from 'vitest'
import { isKnownMacBundleName } from './mac-package-path.js'

describe('isKnownMacBundleName', () => {
  it('detects common macOS bundle and package extensions regardless of case or trailing slashes', () => {
    for (const candidate of [
      'Cowoo.app',
      'Cowoo.APP',
      '/Applications/Cowoo.app/',
      'apps/desktop/dist/mac-arm64/Cowoo.app///',
      'Installer.pkg',
      'Core.framework',
      'App.xcodeproj',
      'Workspace.xcworkspace',
      'Notes.rtfd',
      'C:\\Users\\dev\\Cowoo.app\\'
    ]) {
      expect(isKnownMacBundleName(candidate), candidate).toBe(true)
    }
  })

  it('returns false for regular directories, hidden directories, version folders, and normal files', () => {
    for (const candidate of [
      'mac-arm64',
      '.github',
      '.app',
      'v1.0',
      'src',
      'README.md',
      'app.ts',
      'Cowoo.app.',
      '/Users/dev/project/'
    ]) {
      expect(isKnownMacBundleName(candidate), candidate).toBe(false)
    }
  })
})
