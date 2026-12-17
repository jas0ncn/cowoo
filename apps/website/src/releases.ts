import desktopPackage from '../../desktop/package.json'

const FETCH_TIMEOUT_MS = 10_000

const MAC_FEEDS = [
  'https://download.cowoo.dev/mac/latest-macOS.yml',
  'https://download.cowoo.dev/mac/latest-mac.yml'
]
const MAC_BASE_URL = 'https://download.cowoo.dev/mac/'
const WINDOWS_FEEDS = ['https://download.cowoo.dev/windows/latest-Windows.yml']
const WINDOWS_BASE_URL = 'https://download.cowoo.dev/windows/'

const FALLBACK_MAC = {
  version: desktopPackage.version,
  downloads: {
    arm64: 'https://download.cowoo.dev/latest/Cowoo-arm64.dmg',
    x64: 'https://download.cowoo.dev/latest/Cowoo-x64.dmg'
  }
}
const FALLBACK_WINDOWS = {
  version: desktopPackage.version,
  downloadUrl: 'https://download.cowoo.dev/latest/Cowoo-Windows-x64-Setup.exe'
}

export interface MacRelease {
  readonly version: string
  readonly downloads: {
    readonly arm64: string
    readonly x64: string
  }
}

export interface WindowsRelease {
  readonly version: string
  readonly downloadUrl: string
}

interface ParsedManifest {
  readonly version: string
  readonly files: readonly string[]
}

function parseManifest(raw: string): ParsedManifest | null {
  const version = raw.match(/^version:\s*(\S+)\s*$/m)?.[1]
  if (!version) return null
  const files = [...raw.matchAll(/^\s+-\s+url:\s*(\S+)\s*$/gm)].map((match) => match[1])
  return { version, files }
}

async function fetchManifest(urls: readonly string[]): Promise<ParsedManifest | null> {
  for (const url of urls) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
      if (!response.ok) continue
      const manifest = parseManifest(await response.text())
      if (manifest) return manifest
    } catch {
      // Fall through to the next feed or the built-in fallback.
    }
  }
  return null
}

function resolveFile(baseUrl: string, file: string): string {
  return new URL(file, baseUrl).href
}

let macReleasePromise: Promise<MacRelease> | null = null
let windowsReleasePromise: Promise<WindowsRelease> | null = null

export function getMacRelease(): Promise<MacRelease> {
  macReleasePromise ??= fetchManifest(MAC_FEEDS).then((manifest) => {
    if (!manifest) return FALLBACK_MAC
    const dmg = manifest.files.filter((file) => file.endsWith('.dmg'))
    const arm64 = dmg.find((file) => /arm64/i.test(file))
    const x64 = dmg.find((file) => /x64/i.test(file))
    if (!arm64 || !x64) return FALLBACK_MAC
    return {
      version: manifest.version,
      downloads: {
        arm64: resolveFile(MAC_BASE_URL, arm64),
        x64: resolveFile(MAC_BASE_URL, x64)
      }
    }
  })
  return macReleasePromise
}

export function getWindowsRelease(): Promise<WindowsRelease> {
  windowsReleasePromise ??= fetchManifest(WINDOWS_FEEDS).then((manifest) => {
    if (!manifest) return FALLBACK_WINDOWS
    const installer = manifest.files.find((file) => file.endsWith('.exe'))
    if (!installer) return FALLBACK_WINDOWS
    return {
      version: manifest.version,
      downloadUrl: resolveFile(WINDOWS_BASE_URL, installer)
    }
  })
  return windowsReleasePromise
}
