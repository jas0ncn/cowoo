import { existsSync } from 'node:fs'
import { z } from 'zod'

async function fetchRelease(url: string): Promise<Response> {
  const response = await fetch(url, { signal: AbortSignal.timeout(4_000) })
  if (!response.ok) throw new Error(`Release lookup returned HTTP ${response.status}`)
  return response
}

async function manifestVersion(url: string): Promise<string | undefined> {
  const manifest = await (await fetchRelease(url)).json()
  return z.object({ version: z.string() }).safeParse(manifest).data?.version
}

export function npmRelease(packageName: string) {
  return () => manifestVersion(`https://registry.npmjs.org/${packageName}/latest`)
}

export function opencodeRelease() {
  return manifestVersion('https://opencode.ai/update/api/latest/cli/npm')
}

export async function cursorRelease() {
  // The official installer embeds the current build in its download URL.
  const script = await (await fetchRelease('https://cursor.com/install')).text()
  return /https:\/\/downloads\.cursor\.com\/lab\/(\d{4}\.\d{2}\.\d{2}-[a-f0-9]+)\//.exec(
    script
  )?.[1]
}

export function antigravityRelease() {
  const os = process.platform === 'win32' ? 'windows' : process.platform
  const arch = process.arch === 'x64' ? 'amd64' : process.arch
  if (!['windows', 'darwin', 'linux'].includes(os) || !['amd64', 'arm64'].includes(arch)) return

  const musl =
    os === 'linux' && existsSync(`/lib/libc.musl-${arch === 'amd64' ? 'x86_64' : 'aarch64'}.so.1`)
  return manifestVersion(
    `https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/${os}_${arch}${musl ? '_musl' : ''}.json`
  )
}

export function traeRelease() {
  return manifestVersion(
    'https://lf-cdn.trae.com.cn/obj/trae-com-cn/trae-cli/v2/public/stable/latest.json'
  )
}

export function hasNewerRelease(installed: string, latest: string, cursor: boolean): boolean {
  if (cursor) {
    const build = /^(\d{4}\.\d{2}\.\d{2})-[a-f0-9]+$/
    const currentDate = build.exec(installed)?.[1]
    const releaseDate = build.exec(latest)?.[1]
    return Boolean(currentDate && releaseDate && releaseDate > currentDate)
  }

  const current =
    /^(?:codex-cli |agy version |traecli )?v?(\d+\.\d+\.\d+)(-[\w.-]+)?(?:\+[\w.-]+)?(?: \(Claude Code\))?$/i.exec(
      installed
    )
  if (!current || !/^\d+\.\d+\.\d+$/.test(latest)) return false

  const release = latest.split('.').map(Number)
  const local = current[1]!.split('.').map(Number)
  for (const [index, value] of release.entries()) {
    if (value !== local[index]) return value > local[index]!
  }
  return Boolean(current[2])
}
