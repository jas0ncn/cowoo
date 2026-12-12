import { randomUUID } from 'node:crypto'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

// Serialize the entire read-modify-write operation so concurrent patches cannot overwrite one another.
export class SettingsWriteQueue {
  private tail = Promise.resolve()
  run<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.tail.then(operation)
    this.tail = next.then(
      () => undefined,
      () => undefined
    )
    return next
  }
}

export async function writeAtomicSettingsFile(filePath: string, value: unknown): Promise<void> {
  const dir = dirname(filePath)
  await mkdir(dir, { recursive: true })
  const temporary = join(dir, `.settings-${randomUUID()}.tmp`)
  try {
    await writeFile(temporary, JSON.stringify(value, null, 2), {
      encoding: 'utf8',
      flag: 'wx',
      mode: 0o600
    })
    await rename(temporary, filePath)
  } finally {
    await rm(temporary, { force: true })
  }
}
