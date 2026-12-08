import { basename } from 'node:path'
import { MessageImageMimeTypeSchema, type MessageImageMimeType } from '@cowoo/shared'

export const MIME_TO_EXT: Record<MessageImageMimeType, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif'
}

export const EXT_TO_IMAGE_MIME: Record<string, MessageImageMimeType> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif'
}

export const BINARY_EXTENSIONS = new Set([
  'pdf',
  'docx',
  'xlsx',
  'pptx',
  'zip',
  'gz',
  'tgz',
  'tar',
  '7z',
  'rar',
  'exe',
  'dmg',
  'wasm',
  'sqlite',
  'db',
  'mp3',
  'mp4',
  'mov',
  'woff',
  'woff2',
  'ttf',
  'otf',
  'ico',
  'bmp',
  'avif',
  'heic'
])

export const EXT_TO_MIME: Record<string, string> = {
  md: 'text/markdown',
  markdown: 'text/markdown',
  txt: 'text/plain',
  log: 'text/plain',
  json: 'application/json',
  yaml: 'text/yaml',
  yml: 'text/yaml',
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  xml: 'application/xml',
  html: 'text/html',
  htm: 'text/html',
  css: 'text/css',
  js: 'text/javascript',
  mjs: 'text/javascript',
  cjs: 'text/javascript',
  ts: 'text/typescript',
  tsx: 'text/tsx',
  jsx: 'text/jsx',
  py: 'text/x-python',
  rb: 'text/x-ruby',
  go: 'text/x-go',
  rs: 'text/x-rust',
  java: 'text/x-java-source',
  kt: 'text/x-kotlin',
  c: 'text/x-c',
  h: 'text/x-c',
  cpp: 'text/x-c++',
  hpp: 'text/x-c++',
  sh: 'text/x-shellscript',
  bash: 'text/x-shellscript',
  zsh: 'text/x-shellscript',
  sql: 'application/sql',
  toml: 'application/toml',
  ini: 'text/plain',
  env: 'text/plain',
  svg: 'image/svg+xml',
  pdf: 'application/pdf',
  zip: 'application/zip',
  gz: 'application/gzip',
  tar: 'application/x-tar',
  wasm: 'application/wasm'
}

export function stripControlChars(input: string): string {
  let out = ''
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) continue
    out += input[i]!
  }
  return out
}

export function normalizeImageMimeType(raw: string): MessageImageMimeType | null {
  const base = raw.split(';')[0]?.trim().toLowerCase() ?? ''
  const normalized = base === 'image/jpg' ? 'image/jpeg' : base
  const parsed = MessageImageMimeTypeSchema.safeParse(normalized)
  return parsed.success ? parsed.data : null
}

export function normalizeContentType(raw: string): string {
  return raw.split(';')[0]?.trim().toLowerCase() ?? ''
}

export function cleanAttachmentName(raw: string | undefined, fallback: string): string {
  const replaced = (raw ?? '').replaceAll('\\', '/')
  let name = stripControlChars(basename(replaced))
  if (!name) name = fallback
  if (name.length <= 120) return name
  const lastDot = name.lastIndexOf('.')
  if (lastDot > 0 && name.length - lastDot <= 17) {
    const ext = name.slice(lastDot)
    return `${name.slice(0, Math.max(1, 120 - ext.length))}${ext}`
  }
  return name.slice(0, 120)
}

export function cleanSourceHint(raw: string | undefined): string | undefined {
  if (raw == null) return undefined
  const cleaned = stripControlChars(raw).trim().slice(0, 120)
  return cleaned.length > 0 ? cleaned : undefined
}

export function extensionOf(name: string): string | null {
  const match = /\.([a-z0-9]{1,16})$/i.exec(name)
  return match?.[1]?.toLowerCase() ?? null
}

export function detectImageMimeFromMagic(bytes: Uint8Array): MessageImageMimeType | null {
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png'
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg'
  }
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x39 || bytes[4] === 0x37) &&
    bytes[5] === 0x61
  ) {
    return 'image/gif'
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp'
  }
  return null
}

function trimUtf8SampleBoundary(sample: Uint8Array): Uint8Array {
  if (sample.length === 0) return sample
  let end = sample.length
  // Drop trailing continuation bytes (0x80..0xBF) that may be cut mid-sequence.
  while (end > 0 && end > sample.length - 3 && (sample[end - 1]! & 0xc0) === 0x80) {
    end -= 1
  }
  if (end === 0) return sample.subarray(0, 0)
  const lead = sample[end - 1]!
  if ((lead & 0xe0) === 0xc0 || (lead & 0xf0) === 0xe0 || (lead & 0xf8) === 0xf0) {
    end -= 1
  }
  return sample.subarray(0, end)
}

export function detectUtf8Text(bytes: Uint8Array, cleanName: string): boolean {
  const ext = extensionOf(cleanName)
  if (ext && BINARY_EXTENSIONS.has(ext)) return false

  const scanLimit = bytes.byteLength <= 256 * 1024 ? bytes.byteLength : 64 * 1024
  const sample = bytes.subarray(0, scanLimit)
  for (let i = 0; i < sample.length; i += 1) {
    if (sample[i] === 0) return false
  }

  const bounded = bytes.byteLength > scanLimit ? trimUtf8SampleBoundary(sample) : sample
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bounded)
    return true
  } catch {
    return false
  }
}

export function inferMimeType(cleanName: string, contentType: string, isText: boolean): string {
  const normalized = normalizeContentType(contentType)
  if (normalized && normalized !== 'application/octet-stream') return normalized
  const ext = extensionOf(cleanName)
  if (ext && EXT_TO_MIME[ext]) return EXT_TO_MIME[ext]!
  return isText ? 'text/plain' : 'application/octet-stream'
}
