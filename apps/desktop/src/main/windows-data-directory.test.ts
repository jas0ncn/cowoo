import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readWindowsDataDirectory } from './windows-data-directory.js'

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }))

describe('readWindowsDataDirectory', () => {
  const localAppData = 'C:\\Users\\test\\AppData\\Local'
  const readRegistry = vi.mocked(execFileSync)

  beforeEach(() => {
    readRegistry.mockReset()
  })

  it('uses a .cowoo folder when the installer has no selection or previous data', () => {
    readRegistry.mockReturnValue('')
    expect(readWindowsDataDirectory(localAppData)).toBe(join(localAppData, '.cowoo'))
  })

  it('keeps the previous data location when no selection was recorded', () => {
    const fixture = mkdtempSync(join(tmpdir(), 'cowoo-data-directory-'))
    try {
      readRegistry.mockReturnValue('')
      mkdirSync(join(fixture, 'Cowoo', 'daemon'), { recursive: true })
      expect(readWindowsDataDirectory(fixture)).toBe(join(fixture, 'Cowoo'))
    } finally {
      rmSync(fixture, { recursive: true, force: true })
    }
  })

  it.each(['D:\\.cowoo', 'E:\\Cowoo data\\测试\\.cowoo', 'D:\\CowooData'])(
    'keeps the selected local folder %s',
    (selected) => {
      readRegistry.mockReturnValue(selected)
      expect(readWindowsDataDirectory(localAppData)).toBe(selected)
      expect(readRegistry).toHaveBeenCalledWith(
        expect.stringContaining('powershell.exe'),
        expect.arrayContaining(['-NoProfile', '-NonInteractive', '-EncodedCommand']),
        expect.objectContaining({ encoding: 'utf8', windowsHide: true })
      )
    }
  )

  it.each(['D:\\', 'D:\\.', 'D:relative', 'D:\\data\\..', '\\\\host\\share', 'D:\\data:file'])(
    'rejects unsafe registry value %s without switching data roots',
    (selected) => {
      readRegistry.mockReturnValue(selected)
      expect(() => readWindowsDataDirectory(localAppData)).toThrow(/private, writable/)
    }
  )

  it('does not open a new data root when reading the selection fails', () => {
    readRegistry.mockImplementation(() => {
      throw new Error('Registry query failed')
    })
    expect(() => readWindowsDataDirectory(localAppData)).toThrow(/private, writable/)
  })
})
