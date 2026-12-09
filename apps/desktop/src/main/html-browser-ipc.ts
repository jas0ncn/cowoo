import { execFile, spawn } from 'node:child_process'
import { constants } from 'node:fs'
import { access, lstat, realpath, stat } from 'node:fs/promises'
import { isAbsolute, normalize, parse } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import {
  isKnownMacBundleName,
  isLocalHtmlFilePath,
  LocalHtmlBrowserOpenRequestSchema,
  type LocalHtmlBrowserOpenErrorCode,
  type LocalHtmlBrowserOpenResult
} from '@cowoo/shared'
import { app, ipcMain, shell, type BrowserWindow } from 'electron'

const execFileAsync = promisify(execFile)

const URI_SCHEME_WITH_SLASHES_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//
const URI_SCHEME_PREFIX_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/
const WINDOWS_DRIVE_PREFIX_RE = /^[a-zA-Z]:[\\/]/
const LINUX_DESKTOP_ENTRY_RE = /^[A-Za-z0-9._-]+\.desktop$/

const MAC_DEFAULT_BROWSER_JXA =
  'ObjC.import("AppKit"); var u = $.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL($.NSURL.URLWithString("https://example.com")); u ? u.path.js : ""'

export interface HtmlBrowserLaunchDeps {
  readonly platform?: NodeJS.Platform
  readonly resolveDefaultBrowser?: (platform: NodeJS.Platform) => Promise<string | null>
  readonly launchWithBrowser?: (
    browserTarget: string,
    fileUrl: string,
    platform: NodeJS.Platform
  ) => Promise<boolean>
  readonly openExternal?: (fileUrl: string) => Promise<void>
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code < 32 || code === 127) return true
  }
  return false
}

function hasUriScheme(rawPath: string): boolean {
  if (URI_SCHEME_WITH_SLASHES_RE.test(rawPath)) return true
  return URI_SCHEME_PREFIX_RE.test(rawPath) && !WINDOWS_DRIVE_PREFIX_RE.test(rawPath)
}

function normalizeLocalPath(rawPath: string): string {
  const normalized = normalize(rawPath)
  const root = parse(normalized).root
  if (normalized === root) return normalized
  return normalized.replace(/[\\/]+$/, '') || root
}

function mapFsError(error: unknown): LocalHtmlBrowserOpenErrorCode {
  const code = (error as NodeJS.ErrnoException | undefined)?.code
  if (code === 'ENOENT' || code === 'ENOTDIR') return 'not_found'
  if (code === 'EACCES' || code === 'EPERM') return 'permission_denied'
  return 'open_failed'
}

function spawnDetached(executable: string, args: readonly string[]): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(executable, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: true
    })
    let settled = false
    const finish = (ok: boolean) => {
      if (settled) return
      settled = true
      resolve(ok)
    }
    child.once('error', () => finish(false))
    child.once('spawn', () => {
      child.unref()
      finish(true)
    })
  })
}

async function defaultResolveDefaultBrowser(platform: NodeJS.Platform): Promise<string | null> {
  if (platform === 'darwin') {
    try {
      const info = await app.getApplicationInfoForProtocol('https://example.com')
      if (info.path && info.path.toLowerCase().endsWith('.app')) return info.path
    } catch {
      // Fall through to NSWorkspace JXA lookup.
    }
    try {
      const { stdout } = await execFileAsync(
        '/usr/bin/osascript',
        ['-l', 'JavaScript', '-e', MAC_DEFAULT_BROWSER_JXA],
        { timeout: 3000 }
      )
      const resolved = stdout.trim()
      if (resolved && resolved.toLowerCase().endsWith('.app')) return resolved
    } catch {
      return null
    }
    return null
  }

  if (platform === 'win32') {
    try {
      const info = await app.getApplicationInfoForProtocol('https://example.com')
      if (info.path && info.path.toLowerCase().endsWith('.exe')) {
        await access(info.path, constants.F_OK)
        return info.path
      }
    } catch {
      return null
    }
    return null
  }

  if (platform === 'linux') {
    try {
      const { stdout } = await execFileAsync('xdg-settings', ['get', 'default-web-browser'], {
        timeout: 3000
      })
      const desktopId = stdout.trim()
      if (LINUX_DESKTOP_ENTRY_RE.test(desktopId)) return desktopId
    } catch {
      return null
    }
    return null
  }

  return null
}

async function defaultLaunchWithBrowser(
  browserTarget: string,
  fileUrl: string,
  platform: NodeJS.Platform
): Promise<boolean> {
  if (platform === 'darwin') {
    if (!browserTarget.toLowerCase().endsWith('.app')) return false
    try {
      await execFileAsync('/usr/bin/open', ['-a', browserTarget, fileUrl], { timeout: 5000 })
      return true
    } catch {
      return false
    }
  }

  if (platform === 'win32') {
    if (!browserTarget.toLowerCase().endsWith('.exe')) return false
    return spawnDetached(browserTarget, [fileUrl])
  }

  if (platform === 'linux') {
    if (!LINUX_DESKTOP_ENTRY_RE.test(browserTarget)) return false
    try {
      await execFileAsync('gtk-launch', [browserTarget, fileUrl], { timeout: 5000 })
      return true
    } catch {
      return false
    }
  }

  return false
}

export async function openLocalHtmlInBrowser(
  rawInput: unknown,
  deps: HtmlBrowserLaunchDeps = {}
): Promise<LocalHtmlBrowserOpenResult> {
  const parsed = LocalHtmlBrowserOpenRequestSchema.safeParse(rawInput)
  if (!parsed.success) return { ok: false, code: 'invalid_path' }

  const { path: rawPath, search, hash } = parsed.data
  if (
    rawPath.includes('\0') ||
    hasControlChar(rawPath) ||
    hasUriScheme(rawPath) ||
    !isAbsolute(rawPath)
  ) {
    return { ok: false, code: 'invalid_path' }
  }
  if (search && (!search.startsWith('?') || hasControlChar(search))) {
    return { ok: false, code: 'invalid_path' }
  }
  if (hash && (!hash.startsWith('#') || hasControlChar(hash))) {
    return { ok: false, code: 'invalid_path' }
  }

  const target = normalizeLocalPath(rawPath)
  if (!isLocalHtmlFilePath(target) || isKnownMacBundleName(target)) {
    return { ok: false, code: 'not_html_file' }
  }

  let canonical: string
  let targetStat: Awaited<ReturnType<typeof stat>>
  try {
    await lstat(target)
    canonical = await realpath(target)
    targetStat = await stat(canonical)
  } catch (error) {
    return { ok: false, code: mapFsError(error) }
  }

  if (!targetStat.isFile()) return { ok: false, code: 'not_html_file' }

  try {
    await access(canonical, constants.R_OK)
  } catch (error) {
    return { ok: false, code: mapFsError(error) }
  }

  if (!isLocalHtmlFilePath(canonical) || isKnownMacBundleName(canonical)) {
    return { ok: false, code: 'not_html_file' }
  }

  const fileUrl = pathToFileURL(canonical)
  if (search) fileUrl.search = search
  if (hash) fileUrl.hash = hash
  if (fileUrl.protocol !== 'file:') return { ok: false, code: 'invalid_path' }

  const fileUrlString = fileUrl.toString()
  const platform = deps.platform ?? process.platform
  const resolveDefaultBrowser = deps.resolveDefaultBrowser ?? defaultResolveDefaultBrowser
  const launchWithBrowser = deps.launchWithBrowser ?? defaultLaunchWithBrowser
  const openExternal = deps.openExternal ?? ((url: string) => shell.openExternal(url))

  const browserTarget = await resolveDefaultBrowser(platform).catch(() => null)
  if (browserTarget) {
    const launched = await launchWithBrowser(browserTarget, fileUrlString, platform).catch(
      () => false
    )
    if (launched) return { ok: true }
  }

  try {
    await openExternal(fileUrlString)
    return { ok: true }
  } catch {
    return { ok: false, code: 'open_failed' }
  }
}

export function registerHtmlBrowserIpc(getMainWindow: () => BrowserWindow | null): void {
  ipcMain.handle(
    'cowoo:open-html-in-browser',
    async (event, rawInput: unknown): Promise<LocalHtmlBrowserOpenResult> => {
      const win = getMainWindow()
      if (!win || event.senderFrame !== win.webContents.mainFrame) {
        return { ok: false, code: 'permission_denied' }
      }
      return openLocalHtmlInBrowser(rawInput)
    }
  )
}
