import { useEffect, useRef, useState } from 'react'
import { useAppUpdateStore } from '@/state/app-update-store'
import { useGrowthEventsStore } from '@/state/growth-events-store'
import { useReleaseNotesStore } from '@/state/release-notes-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { canShowStartupReleaseNotes, hasBlockingDialog } from './release-notes-startup-gate'

function isWindowActive(): boolean {
  return document.visibilityState === 'visible' && document.hasFocus()
}

export function ReleaseNotesStartupGate() {
  const status = useReleaseNotesStore((s) => s.status)
  const pendingNotes = useReleaseNotesStore((s) => s.pendingNotes)
  const hydrate = useReleaseNotesStore((s) => s.hydrate)
  const markReady = useReleaseNotesStore((s) => s.markMainWindowReady)
  const openStartup = useReleaseNotesStore((s) => s.openStartup)
  const skipStartup = useReleaseNotesStore((s) => s.skipStartup)
  const ready = useWorkspaceStore((s) => s.bootstrapped && !s.connectionError)
  const shellBlocked = useUiShellStore((s) =>
    Boolean(
      s.welcomeOpen ||
      s.settingsOpen ||
      s.projectEditor ||
      s.projectConnectorId ||
      s.agentCreationProjectId ||
      s.agentConnector ||
      s.domainMapProjectId
    )
  )
  const updatePromptOpen = useAppUpdateStore((s) => s.update.showUpdatePrompt)
  const diffOpen = useGrowthEventsStore((s) => s.diffDialogEventId !== null)
  const [windowActive, setWindowActive] = useState(isWindowActive)
  const [domBlocked, setDomBlocked] = useState(() => hasBlockingDialog())
  const [userInteracted, setUserInteracted] = useState(false)
  const reportedReady = useRef(false)

  useEffect(() => {
    void hydrate()
  }, [hydrate])

  useEffect(() => {
    const syncWindowActive = () => setWindowActive(isWindowActive())
    window.addEventListener('focus', syncWindowActive)
    window.addEventListener('blur', syncWindowActive)
    document.addEventListener('visibilitychange', syncWindowActive)
    syncWindowActive()
    return () => {
      window.removeEventListener('focus', syncWindowActive)
      window.removeEventListener('blur', syncWindowActive)
      document.removeEventListener('visibilitychange', syncWindowActive)
    }
  }, [])

  useEffect(() => {
    const syncDialogs = () => setDomBlocked(hasBlockingDialog())
    syncDialogs()
    const observer = new MutationObserver(syncDialogs)
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['role', 'data-state']
    })
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const recordInteraction = () => {
      const workspace = useWorkspaceStore.getState()
      if (!workspace.bootstrapped || workspace.connectionError) return
      if (hasBlockingDialog()) return
      setUserInteracted(true)
    }
    const events: readonly (keyof WindowEventMap)[] = [
      'pointerdown',
      'keydown',
      'touchstart',
      'wheel'
    ]
    for (const event of events) {
      window.addEventListener(event, recordInteraction, { capture: true, passive: true })
    }
    return () => {
      for (const event of events) window.removeEventListener(event, recordInteraction, true)
    }
  }, [])

  useEffect(() => {
    if (!ready || reportedReady.current) return
    reportedReady.current = true
    void markReady()
  }, [ready, markReady])

  useEffect(() => {
    if (status !== 'ready' || !pendingNotes) return
    if (ready && userInteracted) {
      void skipStartup()
      return
    }
    const blocked = shellBlocked || updatePromptOpen || diffOpen || domBlocked
    if (
      canShowStartupReleaseNotes({
        ready,
        windowActive,
        blocked,
        userInteracted,
        hasPendingReleaseNotes: true
      })
    ) {
      openStartup()
    }
  }, [
    status,
    pendingNotes,
    ready,
    userInteracted,
    windowActive,
    shellBlocked,
    updatePromptOpen,
    diffOpen,
    domBlocked,
    openStartup,
    skipStartup
  ])

  return null
}
