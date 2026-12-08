import { describe, expect, it } from 'vitest'
import {
  fileTypeBadge,
  formatFileSize,
  hasDuplicateBasename,
  revealLabelKey,
  splitFileName
} from './file-attachment-meta'

describe('splitFileName', () => {
  it('keeps double extensions like .tar.gz', () => {
    expect(splitFileName('archive.tar.gz')).toEqual({ stem: 'archive', ext: '.tar.gz' })
    expect(splitFileName('backup.TAR.GZ')).toEqual({ stem: 'backup', ext: '.TAR.GZ' })
  })

  it('handles missing extensions and dotfiles', () => {
    expect(splitFileName('Makefile')).toEqual({ stem: 'Makefile', ext: '' })
    expect(splitFileName('.env')).toEqual({ stem: '.env', ext: '' })
    expect(splitFileName('notes.')).toEqual({ stem: 'notes.', ext: '' })
  })

  it('splits ordinary single extensions', () => {
    expect(splitFileName('error.log')).toEqual({ stem: 'error', ext: '.log' })
    expect(splitFileName('very-long-production-gateway-timeout.log')).toEqual({
      stem: 'very-long-production-gateway-timeout',
      ext: '.log'
    })
  })
})

describe('formatFileSize', () => {
  it('formats bytes, KB, and MB', () => {
    expect(formatFileSize(0)).toBe('0 B')
    expect(formatFileSize(512)).toBe('512 B')
    expect(formatFileSize(1536)).toBe('1.5 KB')
    expect(formatFileSize(14.2 * 1024)).toBe('14.2 KB')
    expect(formatFileSize(1.8 * 1024 * 1024)).toBe('1.8 MB')
    expect(formatFileSize(12 * 1024 * 1024)).toBe('12 MB')
  })
})

describe('fileTypeBadge / helpers', () => {
  it('uppercases extensions and falls back to TEXT/FILE', () => {
    expect(fileTypeBadge('a.log')).toBe('LOG')
    expect(fileTypeBadge('Dockerfile', 'text/plain')).toBe('TEXT')
    expect(fileTypeBadge('blob', 'application/octet-stream')).toBe('FILE')
  })

  it('detects duplicate basenames and reveal label keys', () => {
    expect(hasDuplicateBasename([{ name: 'a.json' }, { name: 'A.json' }], 'a.json')).toBe(true)
    expect(hasDuplicateBasename([{ name: 'a.json' }], 'a.json')).toBe(false)
    expect(revealLabelKey('darwin')).toBe('attachments.revealMac')
    expect(revealLabelKey('win32')).toBe('attachments.revealWindows')
    expect(revealLabelKey('linux')).toBe('attachments.revealLinux')
  })
})
