import { readFile } from 'node:fs/promises'
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { protocol } from 'electron'

export const PDF_ASSET_SCHEME = 'cowoo-asset'

const ALLOWED_FOLDER_EXTENSIONS: Record<string, ReadonlySet<string>> = {
  cmaps: new Set(['.bcmap']),
  standard_fonts: new Set(['.pfb', '.ttf', '.otf']),
  wasm: new Set(['.wasm', '.mjs', '.js'])
}

const SAFE_FILENAME_RE = /^[A-Za-z0-9._-]+$/

const CONTENT_TYPES: Record<string, string> = {
  '.bcmap': 'application/octet-stream',
  '.pfb': 'application/octet-stream',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8'
}

function isWithinAssetRoot(root: string, candidate: string): boolean {
  const rel = relative(root, candidate)
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

export function registerPdfAssetScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: PDF_ASSET_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true
      }
    }
  ])
}

export function createPdfAssetHandler(assetRoot: string): (request: Request) => Promise<Response> {
  const normalizedRoot = resolve(assetRoot)

  return async (request: Request): Promise<Response> => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response(null, { status: 405 })
    }
    let url: URL
    try {
      url = new URL(request.url)
    } catch {
      return new Response(null, { status: 400 })
    }
    if (url.protocol !== `${PDF_ASSET_SCHEME}:` || url.hostname !== 'pdfjs') {
      return new Response(null, { status: 404 })
    }
    if (url.pathname.includes('\0') || url.pathname.includes('\\')) {
      return new Response(null, { status: 400 })
    }
    let decodedPath: string
    try {
      decodedPath = decodeURIComponent(url.pathname)
    } catch {
      return new Response(null, { status: 400 })
    }
    if (decodedPath.includes('\0') || decodedPath.includes('\\') || decodedPath.includes('..')) {
      return new Response(null, { status: 400 })
    }
    const segments = decodedPath.replace(/^\/+/, '').split('/')
    if (segments.length !== 2) {
      return new Response(null, { status: 404 })
    }
    const [folder, filename] = segments as [string, string]
    const allowedExts = ALLOWED_FOLDER_EXTENSIONS[folder]
    if (!allowedExts || !SAFE_FILENAME_RE.test(filename)) {
      return new Response(null, { status: 403 })
    }
    const ext = extname(filename).toLowerCase()
    if (!allowedExts.has(ext)) {
      return new Response(null, { status: 403 })
    }
    const target = resolve(normalizedRoot, folder, filename)
    if (!isWithinAssetRoot(normalizedRoot, target)) {
      return new Response(null, { status: 403 })
    }
    try {
      const body = await readFile(target)
      const headers = new Headers({
        'Content-Type': CONTENT_TYPES[ext] ?? 'application/octet-stream',
        'Access-Control-Allow-Origin': '*',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'public, max-age=31536000, immutable'
      })
      return new Response(request.method === 'HEAD' ? null : body, { status: 200, headers })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return new Response(null, { status: 404 })
      }
      return new Response(null, { status: 500 })
    }
  }
}

export function registerPdfAssetProtocol(assetRoot = join(__dirname, '../renderer/pdfjs')): void {
  protocol.handle(PDF_ASSET_SCHEME, createPdfAssetHandler(assetRoot))
}
