import { constants } from 'node:fs'
import { open, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { z } from 'zod'

const StateSchema = z.object({ sessionId: z.string().min(1), sessionFile: z.string().min(1) })
const HandleSchema = z.object({
  version: z.literal(1),
  id: z.string().min(1),
  file: z.string().min(1)
})
const HeaderSchema = z.object({ type: z.literal('session'), id: z.string(), cwd: z.string() })

export function readPiSessionHandle(directory: string, handle: string) {
  const { id, file } = HandleSchema.parse(JSON.parse(handle))
  if (file !== basename(file) || !file.endsWith('.jsonl'))
    throw new Error('Invalid Pi session filename.')

  return { id, path: join(directory, file) }
}

export async function verifyPiSessionFile(path: string, id: string, cwd: string): Promise<void> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)

  try {
    if (!(await file.stat()).isFile()) throw new Error('Invalid Pi session file.')
    const buffer = Buffer.alloc(64 * 1024)
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0)
    const line = buffer.subarray(0, bytesRead).toString('utf8').split('\n', 1)[0] ?? ''
    const header = HeaderSchema.parse(JSON.parse(line))
    if (header.id !== id || (await realpath(header.cwd)) !== cwd)
      throw new Error('Pi session identity or workspace changed.')
  } finally {
    await file.close()
  }
}

export function parsePiSessionState(directory: string, state: unknown) {
  const { sessionId: id, sessionFile: path } = StateSchema.parse(state)
  if (!isAbsolute(path) || dirname(resolve(path)) !== directory || !path.endsWith('.jsonl')) {
    throw new Error('Pi opened a session outside its assigned directory.')
  }

  return { id, path: resolve(path) }
}

export function formatPiSessionHandle(session: { id: string; path: string }): string {
  return JSON.stringify({ version: 1, id: session.id, file: basename(session.path) })
}
