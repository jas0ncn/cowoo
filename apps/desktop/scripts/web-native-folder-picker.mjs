import { execFile } from 'node:child_process'
import { realpath, stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const appleScript = `on run argv
set multi to (item 1 of argv is "1")
set startPath to item 2 of argv
try
if startPath is "" then
set choices to choose folder multiple selections allowed multi
else
set choices to choose folder default location (POSIX file startPath) multiple selections allowed multi
end if
on error number -128
return ""
end try
if class of choices is not list then set choices to {choices}
set paths to {}
repeat with choice in choices
set end of paths to POSIX path of choice
end repeat
set AppleScript's text item delimiters to linefeed
return paths as text
end run`
const windowsScript = `
Add-Type -AssemblyName System.Windows.Forms
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$picker = New-Object System.Windows.Forms.FolderBrowserDialog
$picker.SelectedPath = $env:COWOO_PICKER_DEFAULT_PATH
if ($picker.ShowDialog() -eq 'OK') { $picker.SelectedPath }
`
const unavailable = { supported: false, paths: [] }
export async function openNativeFolderPicker({ multiple, defaultPath, signal }) {
  if (process.env.COWOO_WEB_NATIVE_PICKER === '0') return unavailable
  const start =
    defaultPath &&
    (await stat(defaultPath).then(
      (s) => s.isDirectory(),
      () => false
    ))
      ? await realpath(defaultPath).catch(() => '')
      : ''
  let result
  try {
    if (process.platform === 'darwin') {
      result = await run('osascript', ['-e', appleScript, multiple ? '1' : '0', start], { signal })
    } else if (process.platform === 'win32') {
      result = await run('powershell.exe', ['-NoProfile', '-STA', '-Command', windowsScript], {
        signal,
        env: { ...process.env, COWOO_PICKER_DEFAULT_PATH: start }
      })
    } else if (
      process.platform === 'linux' &&
      (process.env.DISPLAY || process.env.WAYLAND_DISPLAY)
    ) {
      try {
        result = await run(
          'zenity',
          [
            '--file-selection',
            '--directory',
            ...(multiple ? ['--multiple', '--separator=\n'] : []),
            ...(start ? ['--filename=' + start + '/'] : [])
          ],
          { signal }
        )
      } catch (error) {
        if (error.code !== 'ENOENT' || multiple) throw error
        result = await run('kdialog', ['--getexistingdirectory', start], { signal })
      }
    } else return unavailable
    return {
      supported: true,
      paths: result.stdout
        .split(/\r?\n/)
        .filter(Boolean)
        .map((p) => resolve(p))
    }
  } catch (error) {
    // A killed picker must not open a second browser dialog.
    if (error.signal || (process.platform === 'linux' && error.code === 1))
      return { supported: true, paths: [] }
    return unavailable
  }
}

let busy = false
export async function handleFolderPicker(req, res) {
  const send = (status, data) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify(data))
  }
  if (
    req.method !== 'POST' ||
    !/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')
  )
    return send(403, {})
  let options
  try {
    const chunks = []
    let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > 8192) return send(413, {})
      chunks.push(chunk)
    }
    options = JSON.parse(Buffer.concat(chunks).toString())
    if (
      !options ||
      typeof options !== 'object' ||
      Array.isArray(options) ||
      (options.multiple !== undefined && typeof options.multiple !== 'boolean') ||
      (options.defaultPath !== undefined && typeof options.defaultPath !== 'string')
    )
      return send(400, {})
  } catch {
    return send(400, {})
  }
  if (busy) return send(409, { error: 'Folder picker is already open.' })
  if (res.destroyed) return
  busy = true
  const controller = new AbortController()
  const abort = () => controller.abort()
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(300000)])
  res.once('close', abort)
  const interrupted = Promise.withResolvers()
  const cancel = () => interrupted.resolve({ supported: true, paths: [] })
  signal.addEventListener('abort', cancel, { once: true })
  try {
    // The OS picker or a filesystem probe can outlive the request.
    const result = await Promise.race([
      openNativeFolderPicker({ ...options, signal }),
      interrupted.promise
    ])
    if (!res.destroyed) send(result.supported ? 200 : 501, result)
  } finally {
    signal.removeEventListener('abort', cancel)
    res.off('close', abort)
    busy = false
  }
}
