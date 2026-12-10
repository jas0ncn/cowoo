import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseEnv } from 'node:util'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'

function resolveBuildMetadata() {
  const pkg = JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf8')) as {
    version?: string
  }
  let version = process.env.COWOO_VERSION || pkg.version || '0.0.0'
  if (version === '0.0.1') {
    try {
      const latestTag = execFileSync('git', ['describe', '--tags', '--abbrev=0', '--match', 'v*'], {
        cwd: __dirname,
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
        cwd: __dirname,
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

const buildDefine = resolveBuildMetadata()
const rootEnvPath = resolve(__dirname, '../../.env')
const localEnv = existsSync(rootEnvPath) ? parseEnv(readFileSync(rootEnvPath, 'utf8')) : {}

export default defineConfig({
  main: {
    define: {
      COWOO_WINDOWS_UPDATE_SIGNERS: JSON.stringify(process.env.COWOO_WINDOWS_UPDATE_SIGNERS ?? ''),
      COWOO_APTABASE_APP_KEY: JSON.stringify(
        process.env.COWOO_APTABASE_APP_KEY ?? localEnv.COWOO_APTABASE_APP_KEY ?? ''
      )
    },
    build: {
      rollupOptions: {
        input: resolve(__dirname, 'src/main/index.ts')
      }
    }
  },
  preload: {
    build: {
      rollupOptions: {
        input: resolve(__dirname, 'src/preload/index.ts'),
        output: {
          format: 'cjs',
          entryFileNames: 'index.cjs'
        }
      }
    }
  },
  renderer: {
    define: buildDefine,
    root: resolve(__dirname, 'src/renderer'),
    cacheDir: resolve(__dirname, 'node_modules/.vite/electron-renderer'),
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
        '@': resolve(__dirname, 'src/renderer/src')
      }
    },
    build: {
      rollupOptions: {
        input: resolve(__dirname, 'src/renderer/index.html')
      }
    },
    plugins: [react(), tailwindcss()]
  }
})
