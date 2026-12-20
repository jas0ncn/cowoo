import { createHash } from 'node:crypto'

export interface MemoryProfileFingerprint {
  readonly structuredSensitiveHash: string | null
  readonly sharedLineHashes: readonly string[]
}

function hashValue(namespace: string, value: string): string {
  return createHash('sha256').update(`${namespace}\u0000${value}`).digest('hex')
}

function normalizedLineHash(line: string): string {
  return hashValue('profile-line', line.replace(/\s+/g, ' ').trim())
}

export function buildMemoryProfileFingerprint(input: {
  readonly structured?: { readonly name: string; readonly about: string } | null
  readonly sharedProfile?: string | null
}): MemoryProfileFingerprint {
  const sensitive = input.structured
    ? `${input.structured.name.trim()}\n${input.structured.about.trim()}`.trim()
    : ''
  const structuredSensitiveHash = sensitive ? hashValue('structured-profile', sensitive) : null
  const sharedLineHashes = [
    ...new Set(
      (input.sharedProfile ?? '')
        .split(/\r?\n/)
        .map((line) => line.replace(/\s+/g, ' ').trim())
        .filter((line) => line.length > 0)
        .map(normalizedLineHash)
    )
  ].toSorted()

  return { structuredSensitiveHash, sharedLineHashes }
}

export function emptyMemoryProfileFingerprint(): MemoryProfileFingerprint {
  return { structuredSensitiveHash: null, sharedLineHashes: [] }
}

export function profileFingerprintHasContent(
  fingerprint: MemoryProfileFingerprint | undefined
): boolean {
  return Boolean(
    fingerprint &&
    (fingerprint.structuredSensitiveHash !== null || fingerprint.sharedLineHashes.length > 0)
  )
}

export function profileFingerprintRemoved(
  previous: MemoryProfileFingerprint | undefined,
  current: MemoryProfileFingerprint | null | undefined
): boolean {
  if (!previous) {
    return false
  }

  const next = current ?? emptyMemoryProfileFingerprint()
  if (
    previous.structuredSensitiveHash !== null &&
    previous.structuredSensitiveHash !== next.structuredSensitiveHash
  ) {
    return true
  }

  const currentLines = new Set(next.sharedLineHashes)
  return previous.sharedLineHashes.some((lineHash) => !currentLines.has(lineHash))
}
