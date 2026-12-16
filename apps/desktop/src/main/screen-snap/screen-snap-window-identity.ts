import { app, type BrowserWindow, type Point } from 'electron'

export function getMacWindowNumber(win: BrowserWindow | null | undefined) {
  if (!win || win.isDestroyed()) return undefined
  const number = /^window:(\d+):/.exec(win.getMediaSourceId())?.[1]
  return number ? Number(number) : undefined
}

export function screenSnapWindowIdentity(
  transparent: (BrowserWindow | null | undefined)[],
  blockers: (BrowserWindow | null | undefined)[],
  point: Point
) {
  const ignoreWindowIds = transparent.map(getMacWindowNumber).filter((id) => id !== undefined)
  const ownPids = [...new Set([process.pid, ...app.getAppMetrics().map(({ pid }) => pid)])]
  const blockedSelf =
    !ignoreWindowIds.length &&
    blockers.some((win) => {
      if (!win || win.isDestroyed() || !win.isVisible() || win.isMinimized()) return false
      const { x, y, width, height } = win.getBounds()
      return point.x >= x && point.x < x + width && point.y >= y && point.y < y + height
    })
  return { ignoreWindowIds, ownPids, blockedSelf }
}
