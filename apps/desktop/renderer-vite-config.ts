import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, extname, join, resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import type { Plugin, UserConfig } from 'vite'

const desktopRoot = import.meta.dirname
const require = createRequire(import.meta.url)

const PDFJS_ASSET_FOLDERS: Record<string, ReadonlySet<string>> = {
  cmaps: new Set(['.bcmap']),
  standard_fonts: new Set(['.pfb', '.ttf', '.otf']),
  wasm: new Set(['.wasm', '.mjs', '.js'])
}

const PDFJS_CONTENT_TYPES: Record<string, string> = {
  '.bcmap': 'application/octet-stream',
  '.pfb': 'application/octet-stream',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8'
}

function resolvePdfjsDistRoot(): string {
  return dirname(require.resolve('pdfjs-dist/package.json'))
}

function pdfjsAssetsPlugin(): Plugin {
  const pdfjsRoot = resolvePdfjsDistRoot()

  return {
    name: 'cowoo-pdfjs-assets',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (request.method !== 'GET' && request.method !== 'HEAD') {
          next()
          return
        }
        const rawPath = (request.url ?? '').split('?')[0] ?? ''
        if (!rawPath.startsWith('/pdfjs/')) {
          next()
          return
        }
        const parts = rawPath.slice('/pdfjs/'.length).split('/')
        if (parts.length !== 2) {
          response.statusCode = 404
          response.end()
          return
        }
        const [folder, file] = parts as [string, string]
        const allowed = PDFJS_ASSET_FOLDERS[folder]
        const ext = extname(file).toLowerCase()
        if (!allowed || !/^[A-Za-z0-9._-]+$/.test(file) || !allowed.has(ext)) {
          response.statusCode = 403
          response.end()
          return
        }
        void readFile(join(pdfjsRoot, folder, file)).then(
          (data) => {
            response.statusCode = 200
            response.setHeader(
              'Content-Type',
              PDFJS_CONTENT_TYPES[ext] ?? 'application/octet-stream'
            )
            response.setHeader('Cache-Control', 'public, max-age=3600')
            if (request.method === 'HEAD') {
              response.setHeader('Content-Length', String(data.byteLength))
              response.end()
              return
            }
            response.end(data)
          },
          () => {
            response.statusCode = 404
            response.end()
          }
        )
      })
    },
    async writeBundle(outputOptions) {
      const outDir = outputOptions.dir
      if (!outDir) return
      for (const [folder, allowedExts] of Object.entries(PDFJS_ASSET_FOLDERS)) {
        const sourceDir = join(pdfjsRoot, folder)
        const targetDir = join(outDir, 'pdfjs', folder)
        await mkdir(targetDir, { recursive: true })
        const entries = await readdir(sourceDir, { withFileTypes: true })
        for (const entry of entries) {
          if (!entry.isFile()) continue
          if (!allowedExts.has(extname(entry.name).toLowerCase())) continue
          await copyFile(join(sourceDir, entry.name), join(targetDir, entry.name))
        }
      }
    }
  }
}

function resolveBuildMetadata() {
  const pkg = JSON.parse(readFileSync(resolve(desktopRoot, 'package.json'), 'utf8')) as {
    version?: string
  }
  let version = process.env.COWOO_VERSION || pkg.version || '0.0.0'
  if (version === '0.0.1') {
    try {
      const latestTag = execFileSync('git', ['describe', '--tags', '--abbrev=0', '--match', 'v*'], {
        cwd: desktopRoot,
        encoding: 'utf8'
      }).trim()
      if (latestTag) version = latestTag.replace(/^v/, '')
    } catch {
      // Ignore missing git tags.
    }
  }
  let commitHash = process.env.COWOO_COMMIT_HASH || ''
  if (!commitHash) {
    try {
      commitHash = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
        cwd: desktopRoot,
        encoding: 'utf8'
      }).trim()
    } catch {
      commitHash = 'unknown'
    }
  }
  const buildTime = process.env.COWOO_BUILD_TIME || new Date().toISOString()
  return {
    'import.meta.env.VITE_COWOO_VERSION': JSON.stringify(version),
    'import.meta.env.VITE_COWOO_COMMIT': JSON.stringify(commitHash),
    'import.meta.env.VITE_COWOO_BUILD_TIME': JSON.stringify(buildTime)
  }
}

export function createRendererViteConfig(cacheName: string): UserConfig {
  return {
    define: resolveBuildMetadata(),
    root: resolve(desktopRoot, 'src/renderer'),
    cacheDir: resolve(desktopRoot, `node_modules/.vite/${cacheName}`),
    // Prebundle the composer and lazy file editor together so their extensions share one state runtime.
    optimizeDeps: {
      include: [
        '@codemirror/commands',
        '@codemirror/language',
        '@codemirror/language-data',
        '@codemirror/state',
        '@codemirror/theme-one-dark',
        '@codemirror/view',
        '@uiw/codemirror-theme-github'
      ]
    },
    resolve: {
      alias: {
        '@': resolve(desktopRoot, 'src/renderer/src')
      }
    },
    build: {
      rollupOptions: {
        input: resolve(desktopRoot, 'src/renderer/index.html')
      }
    },
    plugins: [react(), tailwindcss(), pdfjsAssetsPlugin()]
  }
}
