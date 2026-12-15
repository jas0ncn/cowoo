import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import type { UserConfig } from 'vite'

const desktopRoot = import.meta.dirname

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
    plugins: [react(), tailwindcss()]
  }
}
