import {
  File,
  FileArchive,
  FileCode2,
  FileJson,
  FileSpreadsheet,
  FileText,
  type LucideIcon
} from 'lucide-react'

const DOUBLE_EXTS = new Set(['tar.gz', 'tar.bz2', 'tar.xz', 'tar.zst'])

const CODE_EXTS = new Set([
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'py',
  'go',
  'rs',
  'java',
  'c',
  'cpp',
  'h',
  'hpp',
  'rb',
  'sh',
  'bash',
  'zsh',
  'sql',
  'html',
  'htm',
  'css',
  'scss',
  'less',
  'vue',
  'svelte',
  'kt',
  'swift',
  'php'
])
const JSON_EXTS = new Set(['json', 'yaml', 'yml', 'toml', 'xml'])
const SHEET_EXTS = new Set(['csv', 'tsv', 'xls', 'xlsx'])
const TEXT_EXTS = new Set(['txt', 'md', 'markdown', 'log', 'pdf', 'doc', 'docx', 'ppt', 'pptx'])
const ARCHIVE_EXTS = new Set(['zip', 'tar', 'gz', 'tgz', '7z', 'rar', 'bz2', 'xz'])

export function splitFileName(name: string): { stem: string; ext: string } {
  const base = name.trim() || 'file'
  const lower = base.toLowerCase()
  for (const double of DOUBLE_EXTS) {
    const suffix = `.${double}`
    if (lower.endsWith(suffix) && base.length > suffix.length) {
      return { stem: base.slice(0, -suffix.length), ext: base.slice(-suffix.length) }
    }
  }
  if (base.startsWith('.') && !base.slice(1).includes('.')) {
    return { stem: base, ext: '' }
  }
  const idx = base.lastIndexOf('.')
  if (idx <= 0 || idx === base.length - 1) return { stem: base, ext: '' }
  return { stem: base.slice(0, idx), ext: base.slice(idx) }
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) {
    const kb = Math.round((bytes / 1024) * 10) / 10
    return `${kb} KB`
  }
  const mb = Math.round((bytes / (1024 * 1024)) * 10) / 10
  return `${mb} MB`
}

export function fileExtensionKey(name: string): string {
  const { ext } = splitFileName(name)
  return ext.replace(/^\./, '').toLowerCase()
}

export function fileAttachmentIcon(name: string): LucideIcon {
  const key = fileExtensionKey(name)
  if (CODE_EXTS.has(key)) return FileCode2
  if (JSON_EXTS.has(key)) return FileJson
  if (SHEET_EXTS.has(key)) return FileSpreadsheet
  if (TEXT_EXTS.has(key)) return FileText
  if (ARCHIVE_EXTS.has(key)) return FileArchive
  return File
}

export function fileTypeBadge(name: string, mimeType?: string): string {
  const key = fileExtensionKey(name)
  if (key) return key.toUpperCase()
  if (mimeType?.startsWith('text/')) return 'TEXT'
  return 'FILE'
}

export function revealLabelKey(platform: string | undefined): string {
  if (platform === 'darwin') return 'attachments.revealMac'
  if (platform === 'win32') return 'attachments.revealWindows'
  return 'attachments.revealLinux'
}

export function hasDuplicateBasename(
  items: readonly { readonly name: string }[],
  name: string
): boolean {
  const target = name.toLowerCase()
  let count = 0
  for (const item of items) {
    if (item.name.toLowerCase() === target) count += 1
    if (count > 1) return true
  }
  return false
}
