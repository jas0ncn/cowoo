import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

// Callers (Chief identity layer) must derive this from authenticated daemon identity, never from names or prompts.
export type ProfileActor =
  | { readonly kind: 'owner' }
  | { readonly kind: 'chief' }
  | { readonly kind: 'agent' }
  | { readonly kind: 'collaborator' }

export class ProfileAccessError extends Error {}

export type ProfileAccess = 'read-shared' | 'write-shared' | 'private'

const ALLOWED: Record<ProfileAccess, readonly ProfileActor['kind'][]> = {
  'read-shared': ['owner', 'chief', 'agent'],
  'write-shared': ['owner', 'chief'],
  private: ['owner', 'chief']
}

export function assertProfileAccess(actor: ProfileActor, access: ProfileAccess): void {
  if (!ALLOWED[access].includes(actor.kind)) {
    throw new ProfileAccessError(`${actor.kind} may not perform ${access}`)
  }
}

export function contentVersion(content: string | null): string {
  return content === null ? 'absent' : createHash('sha256').update(content).digest('hex')
}

const SECRET_PATTERN =
  /\b(sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|xox[abp]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16})\b|(password|passwd|api[_ -]?key|secret|token)\s*[:=]\s*\S{6,}|-----BEGIN [A-Z ]*PRIVATE KEY-----/i

export function containsCredential(content: string): boolean {
  return SECRET_PATTERN.test(content)
}

export async function readTextFile(file: string): Promise<string | null> {
  return readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null
    throw error
  })
}

export async function atomicWriteText(file: string, content: string): Promise<void> {
  const dir = dirname(file)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const temporary = join(dir, `.tmp-${randomUUID()}`)
  try {
    await writeFile(temporary, content, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
    await rename(temporary, file)
  } finally {
    await rm(temporary, { force: true })
  }
}

const queues = new Map<string, Promise<unknown>>()

// Serializes read-modify-write per file inside the daemon process.
export async function withFileLock<T>(file: string, task: () => Promise<T>): Promise<T> {
  const previous = queues.get(file) ?? Promise.resolve()
  const run = previous.then(task, task)
  const tail = run.catch(() => undefined)
  queues.set(file, tail)
  try {
    return await run
  } finally {
    if (queues.get(file) === tail) queues.delete(file)
  }
}
