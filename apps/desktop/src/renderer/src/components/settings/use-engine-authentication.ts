import { EngineSignOutResponseSchema, StartEngineSignInResponseSchema } from '@cowoo/shared'
import type {
  EngineCliSettings,
  EngineProbeStatus,
  EngineSignInMode,
  EngineSignInStatusResponse,
  StartEngineSignInResponse
} from '@cowoo/shared'
import { useCallback, useEffect, useRef, useState } from 'react'
import { daemonFetch } from '@/lib/daemon-client'
import { useWorkspaceStore } from '@/state/workspace-store'
import { formatEnvLines } from './engine-cli-metadata'

type AuthAction = 'sign-in' | 'sign-out'
type AuthStatus = EngineSignInStatusResponse['status']
const SIGN_IN_POLL_INTERVAL_MS = 3_000

export function useEngineAuthentication(probe: EngineProbeStatus, settings: EngineCliSettings) {
  const { engine, executablePath } = probe
  const { executableOverride, preferredSource, managedInstallation, extraArgs } = settings
  const env = formatEnvLines(settings.env)
  const daemon = useWorkspaceStore((s) => s.daemon)
  const [status, setStatus] = useState<AuthStatus>()
  const [launch, setLaunch] = useState<StartEngineSignInResponse | null>(null)
  const [terminalSignOut, setTerminalSignOut] = useState(false)
  const [signInOperation, setSignInOperation] =
    useState<EngineSignInStatusResponse['signInOperation']>()
  const [action, setAction] = useState<AuthAction | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<AuthAction | 'refresh' | null>(null)
  const requestId = useRef(0)
  const inFlight = useRef<AuthAction | null>(null)
  const path = `/api/settings/engines/${encodeURIComponent(engine)}`

  const refresh = useCallback(async () => {
    if (!daemon || inFlight.current) return
    const id = ++requestId.current
    setRefreshing(true)
    setError(null)
    try {
      const result = await daemonFetch<EngineSignInStatusResponse>(daemon, `${path}/sign-in`)
      if (id !== requestId.current) return
      setStatus(result.status)
      setSignInOperation(result.signInOperation)
      if (result.status === 'signed-in' || result.signInOperation === 'failed') setLaunch(null)
      if (result.status === 'signed-out') setTerminalSignOut(false)
    } catch {
      if (id === requestId.current) {
        setStatus((lastStatus) => lastStatus ?? 'unknown')
        setError('refresh')
      }
    } finally {
      if (id === requestId.current) setRefreshing(false)
    }
  }, [daemon, path])

  useEffect(() => {
    setStatus(undefined)
    setLaunch(null)
    setTerminalSignOut(false)
    setSignInOperation(undefined)
    setAction(null)
    setRefreshing(false)
    setError(null)
    void refresh()
    const onFocus = () => void refresh()
    window.addEventListener('focus', onFocus)
    return () => {
      requestId.current++
      inFlight.current = null
      window.removeEventListener('focus', onFocus)
    }
  }, [
    refresh,
    executablePath,
    executableOverride,
    preferredSource,
    managedInstallation?.executablePath,
    extraArgs,
    env
  ])

  useEffect(() => {
    if (signInOperation !== 'running' || refreshing || action) return
    const timer = window.setTimeout(() => void refresh(), SIGN_IN_POLL_INTERVAL_MS)
    return () => window.clearTimeout(timer)
  }, [action, refresh, refreshing, signInOperation])

  async function submit(nextAction: AuthAction, mode: EngineSignInMode) {
    if (!daemon || inFlight.current) return
    const id = ++requestId.current
    inFlight.current = nextAction
    setAction(nextAction)
    setRefreshing(false)
    setError(null)
    try {
      const response = await daemonFetch<unknown>(daemon, `${path}/${nextAction}?mode=${mode}`, {
        method: 'POST'
      })
      if (id !== requestId.current) return
      if (nextAction === 'sign-out') {
        const result = EngineSignOutResponseSchema.parse(response)
        if ('status' in result) {
          setStatus(result.status)
          setTerminalSignOut(false)
        } else {
          setTerminalSignOut(true)
        }
        setLaunch(null)
        setSignInOperation(undefined)
      } else {
        const result = StartEngineSignInResponseSchema.parse(response)
        setLaunch(result)
        setTerminalSignOut(false)
        setSignInOperation(result.mode === 'background' ? 'running' : undefined)
      }
    } catch {
      if (id === requestId.current) setError(nextAction)
      return
    } finally {
      if (id === requestId.current) {
        inFlight.current = null
        setAction(null)
      }
    }
    if (nextAction === 'sign-in') void refresh()
  }

  return {
    connected: Boolean(daemon),
    status,
    launch,
    terminalSignOut,
    action,
    refreshing,
    signInOperation,
    error,
    refresh,
    submit
  }
}
