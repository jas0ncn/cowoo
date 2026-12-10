import type { ChildProcess } from 'node:child_process'

const GRACEFUL_TIMEOUT_MS = 10_000
const TERMINATION_TIMEOUT_MS = 2_000

export type WindowsDaemonShutdown = 'stopped' | 'forced' | 'running' | 'attached'

function hasExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null
}

function waitForExit(child: ChildProcess, timeout: number): Promise<boolean> {
  if (hasExited(child)) return Promise.resolve(true)
  return new Promise((resolve) => {
    const exited = () => {
      clearTimeout(timer)
      resolve(true)
    }
    const timer = setTimeout(() => {
      child.removeListener('exit', exited)
      resolve(false)
    }, timeout)
    child.once('exit', exited)
  })
}

export async function stopWindowsDaemonChild(
  child: ChildProcess,
  gracefulTimeout = GRACEFUL_TIMEOUT_MS,
  terminationTimeout = TERMINATION_TIMEOUT_MS
): Promise<Exclude<WindowsDaemonShutdown, 'attached'>> {
  if (hasExited(child)) return child.exitCode === 0 ? 'stopped' : 'forced'
  if (child.pid === undefined) return 'stopped'
  const gracefulExit = waitForExit(child, gracefulTimeout)
  try {
    if (child.connected) child.disconnect()
  } catch {
    // The process may have closed its channel while we requested shutdown.
  }
  if (await gracefulExit) return child.exitCode === 0 ? 'stopped' : 'forced'

  const termination = waitForExit(child, terminationTimeout)
  try {
    if (!hasExited(child)) child.kill('SIGTERM')
  } catch {
    // A requested termination is not evidence that the process exited.
  }
  return (await termination) ? 'forced' : 'running'
}
