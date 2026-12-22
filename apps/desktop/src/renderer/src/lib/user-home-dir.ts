import { useEffect, useState } from 'react'

let cachedHomeDir: string | null | undefined
let pendingHomeDir: Promise<string | null> | null = null

function loadUserHomeDir(): Promise<string | null> {
  if (cachedHomeDir !== undefined) return Promise.resolve(cachedHomeDir)
  if (!pendingHomeDir) {
    const getter =
      typeof window !== 'undefined' ? window.cowooDesktop?.getUserHomeDirectory : undefined
    pendingHomeDir = getter
      ? getter()
          .then((value) => {
            cachedHomeDir = value || null
            return cachedHomeDir
          })
          .catch(() => {
            cachedHomeDir = null
            return null
          })
      : Promise.resolve(null)
  }
  return pendingHomeDir
}

export function useUserHomeDir(): string | null {
  const [homeDir, setHomeDir] = useState<string | null>(
    cachedHomeDir === undefined ? null : cachedHomeDir
  )

  useEffect(() => {
    if (cachedHomeDir !== undefined) {
      setHomeDir(cachedHomeDir)
      return
    }
    let active = true
    void loadUserHomeDir().then((value) => {
      if (active) setHomeDir(value)
    })
    return () => {
      active = false
    }
  }, [])

  return homeDir
}

function stripTrailingSeparators(path: string): string {
  if (path === '/' || /^[A-Za-z]:[\\/]?$/.test(path)) return path
  return path.replace(/[\\/]+$/, '') || path
}

export function formatFolderParentDisplay(fullPath: string, homeDir: string | null): string | null {
  const clean = stripTrailingSeparators(fullPath)
  const sep = clean.includes('\\') && !clean.includes('/') ? '\\' : '/'
  if (clean === '/' || /^[A-Za-z]:[\\/]?$/.test(clean)) {
    return clean
  }
  const idx = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'))
  if (idx < 0) return null
  const parent =
    idx === 0
      ? '/'
      : idx === 2 && clean[1] === ':'
        ? `${clean.slice(0, 2)}${sep}`
        : clean.slice(0, idx)
  if (!homeDir) return parent

  const cleanHome = stripTrailingSeparators(homeDir)
  if (!cleanHome) return parent
  const isWindows = sep === '\\' || /^[A-Za-z]:/.test(cleanHome)
  const parentCmp = isWindows ? parent.toLowerCase() : parent
  const homeCmp = isWindows ? cleanHome.toLowerCase() : cleanHome

  if (parentCmp === homeCmp) return '~'
  if (parentCmp.startsWith(`${homeCmp}${sep}`)) {
    return `~${parent.slice(cleanHome.length)}`
  }
  return parent
}
