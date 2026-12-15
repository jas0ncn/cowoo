import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseEnv } from 'node:util'
import { defineConfig } from 'electron-vite'
import { createRendererViteConfig } from './renderer-vite-config.js'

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
  renderer: createRendererViteConfig('electron-renderer')
})
