import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { extract } from 'tar'

export function downloadSignal(timeout: number, shutdown?: AbortSignal): AbortSignal {
  const deadline = AbortSignal.timeout(timeout)
  return shutdown ? AbortSignal.any([shutdown, deadline]) : deadline
}

export async function readOfficialDownload(
  url: string,
  timeout: number,
  shutdown?: AbortSignal
): Promise<Response> {
  const response = await fetch(url, {
    signal: downloadSignal(timeout, shutdown),
    redirect: 'error'
  })
  if (!response.ok || !response.body)
    throw new Error('Engine download returned HTTP ' + response.status + '.')
  return response
}

export async function downloadFile(
  url: string,
  file: string,
  checksum: { algorithm: 'sha256' | 'sha512'; digest: string },
  timeout = 480_000,
  signal?: AbortSignal
): Promise<void> {
  const response = await readOfficialDownload(url, timeout, signal)
  await pipeline(Readable.from(response.body!), createWriteStream(file, { flags: 'wx' }), {
    signal
  })
  const hash = createHash(checksum.algorithm)
  for await (const chunk of createReadStream(file, { signal })) hash.update(chunk)
  if (hash.digest('hex') !== checksum.digest.toLowerCase()) {
    throw new Error('The engine download did not match its published checksum.')
  }
}

export async function unpackTarball(
  file: string,
  dir: string,
  files?: string[],
  signal?: AbortSignal
): Promise<void> {
  signal?.throwIfAborted()
  // Let tar finish closing any open files before the caller removes the staging directory.
  await extract(
    {
      file,
      cwd: dir,
      strict: true,
      filter: (_path, entry) =>
        !signal?.aborted && 'type' in entry && (entry.type === 'File' || entry.type === 'Directory')
    },
    files ?? []
  )
  signal?.throwIfAborted()
}
