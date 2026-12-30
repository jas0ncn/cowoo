import { handleFolderPicker } from './web-native-folder-picker.mjs'
import { execFileSync, spawn } from 'node:child_process'
import { readFile, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { createServer } from 'vite'
import { createRendererViteConfig } from '../renderer-vite-config.ts'
import { createWebDevEnvironment, resolveWebDevHome } from './web-dev-isolation.mjs'

const desktopRoot = resolve(import.meta.dirname, '..')
const repoRoot = resolve(desktopRoot, '../..')
const loopback = '127.0.0.1'
const connectionPath = '/__cowoo/daemon'
const socketPath = '/__cowoo/ws'

function isLoopbackRequest(request) {
  const host = request.headers.host
  return (
    /^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(host ?? '') &&
    (!request.headers.origin || request.headers.origin === `http://${host}`) &&
    !['cross-site', 'same-site'].includes(request.headers['sec-fetch-site'])
  )
}

function daemonConnectionPlugin(daemon) {
  return {
    name: 'cowoo-web-daemon',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (request.url === '/__cowoo/pick-folders') {
          if (!isLoopbackRequest(request)) {
            response.writeHead(403)
            response.end()
            return
          }
          return void handleFolderPicker(request, response).catch(next)
        }
        if (request.url !== connectionPath) return next()
        response.setHeader('Cache-Control', 'no-store')
        if (!isLoopbackRequest(request) || request.method !== 'GET') {
          response.statusCode = 403
          response.end()
          return
        }
        response.setHeader('Content-Type', 'application/json')
        response.end(JSON.stringify(daemon))
      })
    }
  }
}

async function waitForDaemon(pid, runtimeFile, schema, signal) {
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(10_000)])
  while (!timeout.aborted) {
    try {
      const runtime = schema.parse(JSON.parse(await readFile(runtimeFile, 'utf8')))
      if (runtime.pid === pid && runtime.host === loopback) {
        const health = await fetch(`http://${loopback}:${runtime.port}/health`, {
          headers: { Authorization: `Bearer ${runtime.token}` },
          signal: timeout
        })
        await health.body?.cancel()
        if (health.ok) return runtime
      }
    } catch {
      // The runtime file and HTTP listener may become ready at different times.
    }
    await delay(100, undefined, { signal: timeout }).catch(() => {})
  }
  signal.throwIfAborted()
  throw new Error('The Web Mode daemon did not become healthy within 10 seconds.')
}

async function stopDaemon(child, childExited) {
  if (child.exitCode !== null || child.signalCode !== null || !child.pid) return

  child.kill('SIGTERM')
  const exited = await Promise.race([childExited, delay(3_000, false, { ref: false })])
  if (!exited) {
    child.kill('SIGKILL')
    await childExited
  }
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE
  const { values } = parseArgs({
    options: { port: { type: 'string' } }
  })
  const port = Number(values.port ?? process.env.COWOO_WEB_PORT ?? '0')
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('The Web Mode port must be an integer between 0 and 65535.')
  }

  const explicitHome = resolveWebDevHome(process.env)
  execFileSync(
    'pnpm',
    [
      '--filter',
      '@cowoo/shared',
      '--filter',
      '@cowoo/connector',
      '--filter',
      '@cowoo/agent-engine',
      '--filter',
      '@cowoo/daemon',
      'run',
      'build'
    ],
    { cwd: repoRoot, stdio: 'inherit' }
  )
  const { DaemonRuntimeInfoSchema } = await import('@cowoo/shared')
  const { cowooHome, autoCreatedHome, daemonEnv } = createWebDevEnvironment(
    process.env,
    explicitHome
  )
  const shutdown = new AbortController()
  let stopping = false
  const handleSignal = () => {
    stopping = true
    shutdown.abort()
  }
  process.once('SIGINT', handleSignal)
  process.once('SIGTERM', handleSignal)
  let child
  let childExited
  let server
  try {
    child = spawn(process.execPath, [resolve(repoRoot, 'packages/daemon/dist/index.js')], {
      cwd: repoRoot,
      env: daemonEnv,
      stdio: ['ignore', 'pipe', 'pipe', 'ipc']
    })
    child.stdout.pipe(process.stdout, { end: false })
    child.stderr.pipe(process.stderr, { end: false })
    childExited = new Promise((done) => {
      child.once('exit', (code, signal) => {
        shutdown.abort(new Error(`The Web Mode daemon exited (${signal ?? code}).`))
        done(true)
      })
      child.once('error', (error) => {
        shutdown.abort(error)
        done(true)
      })
    })

    const daemon = await waitForDaemon(
      child.pid,
      daemonEnv.COWOO_DAEMON_RUNTIME_FILE,
      DaemonRuntimeInfoSchema,
      shutdown.signal
    )
    const daemonUrl = `http://${loopback}:${daemon.port}`
    const renderer = createRendererViteConfig('web-renderer')
    server = await createServer({
      ...renderer,
      configFile: false,
      define: { ...renderer.define, 'import.meta.env.VITE_COWOO_WEB_MODE': JSON.stringify('1') },
      plugins: [renderer.plugins, daemonConnectionPlugin(daemon)],
      server: {
        host: loopback,
        port,
        strictPort: port !== 0,
        cors: false,
        fs: { allow: [desktopRoot, repoRoot] },
        proxy: {
          [`^${socketPath}$`]: {
            target: daemonUrl,
            ws: true,
            bypass(request) {
              if (
                !isLoopbackRequest(request) ||
                !request.headers.origin ||
                request.headers.upgrade?.toLowerCase() !== 'websocket'
              )
                return false
            },
            // Keep the existing daemon handshake credential off the browser-facing URL.
            configure(proxy) {
              proxy.on('proxyReqWs', (request) => {
                request.path = `/ws?token=${encodeURIComponent(daemon.token)}`
              })
            }
          }
        }
      }
    })
    shutdown.signal.throwIfAborted()
    await server.listen()
    shutdown.signal.throwIfAborted()
    console.info(`[cowoo-web] UI:         ${server.resolvedUrls.local[0]}`)
    console.info(`[cowoo-web] Daemon:     ${daemonUrl} (pid=${daemon.pid})`)
    console.info(`[cowoo-web] COWOO_HOME: ${cowooHome}`)
    await new Promise((done) => shutdown.signal.addEventListener('abort', done, { once: true }))
    shutdown.signal.throwIfAborted()
  } catch (error) {
    if (!stopping) throw error
  } finally {
    const results = await Promise.allSettled([
      server?.close(),
      child && stopDaemon(child, childExited)
    ])
    if (autoCreatedHome && process.env.COWOO_WEB_KEEP_HOME !== '1') {
      results.push(...(await Promise.allSettled([rm(cowooHome, { recursive: true, force: true })])))
    }
    process.removeListener('SIGINT', handleSignal)
    process.removeListener('SIGTERM', handleSignal)
    for (const result of results) {
      if (result.status === 'rejected') {
        console.error('[cowoo-web] Shutdown failed:', result.reason.message)
        process.exitCode = 1
      }
    }
  }
}

try {
  await main()
} catch (error) {
  console.error('[cowoo-web]', error.message)
  process.exitCode = 1
}
