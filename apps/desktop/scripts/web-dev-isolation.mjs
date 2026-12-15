import { mkdtempSync, realpathSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'

function canonicalPath(path) {
  try {
    return realpathSync(path)
  } catch (error) {
    if (error.code !== 'ENOENT' || dirname(path) === path) throw error
    return join(canonicalPath(dirname(path)), basename(path))
  }
}

function normalizePathCase(path) {
  return process.platform === 'darwin' || process.platform === 'win32' ? path.toLowerCase() : path
}

export function resolveWebDevHome(env, hostHome = join(homedir(), '.cowoo')) {
  if (env.COWOO_HOME === undefined) return undefined

  const requestedHome = canonicalPath(resolve(env.COWOO_HOME))
  const defaultHome = canonicalPath(resolve(hostHome))
  if (
    env.COWOO_WEB_ALLOW_HOST_HOME !== '1' &&
    (normalizePathCase(requestedHome) === normalizePathCase(defaultHome) ||
      normalizePathCase(requestedHome).startsWith(normalizePathCase(defaultHome) + sep))
  ) {
    throw new Error('Web Mode requires a COWOO_HOME outside the host Cowoo data directory.')
  }
  return requestedHome
}

export function createWebDevEnvironment(env, explicitHome) {
  const cowooHome = explicitHome ?? mkdtempSync(join(tmpdir(), 'cowoo-web-'))
  const daemonEnv = {
    ...env,
    COWOO_HOME: cowooHome,
    COWOO_DAEMON_RUNTIME_FILE: join(cowooHome, 'daemon-web.json'),
    COWOO_DAEMON_PORT: '0'
  }
  delete daemonEnv.ELECTRON_RUN_AS_NODE
  return { cowooHome, autoCreatedHome: explicitHome === undefined, daemonEnv }
}
