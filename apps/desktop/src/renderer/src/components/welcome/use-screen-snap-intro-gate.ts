import type { ScreenSnapSettingsState } from '@cowoo/shared'
import { useCallback, useEffect, useState } from 'react'
import { useAppUpdateStore } from '@/state/app-update-store'
import { useIsBrowserOccluded } from '@/state/browser-occlusion'
import { useGrowthEventsStore } from '@/state/growth-events-store'
import { useReleaseNotesStore } from '@/state/release-notes-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import {
  canStartIntro,
  observeScreenSnapUsage,
  waitForScreenSnapIntro
} from './screen-snap-intro-gate'
import { hasSeenWelcome, markScreenSnapIntroSeen } from './screen-snap-intro-persistence'
import { isScreenSnapGuideSupported } from './screen-snap-guide-support'

export function useScreenSnapIntroGate() {
  const api = window.cowooDesktop?.screenSnap
  const [value, setValue] = useState<ScreenSnapSettingsState>()
  const [dismissed, setDismissed] = useState(false)
  const [idle, setIdle] = useState(false)
  const ready = useWorkspaceStore((s) => s.bootstrapped && !s.connectionError)
  const shellBusy = useUiShellStore((s) =>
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
  const updating = useAppUpdateStore((s) => s.update.showUpdatePrompt)
  const releaseNotesOpen = useReleaseNotesStore((s) => s.dialog !== null)
  const diff = useGrowthEventsStore((s) => s.diffDialogEventId !== null)
  const occluded = useIsBrowserOccluded()
  const blocked = shellBusy || updating || releaseNotesOpen || diff
  const open = Boolean(value) && !dismissed
  const eligible = canStartIntro({
    supported: isScreenSnapGuideSupported(),
    seenWelcome: hasSeenWelcome(),
    ready,
    idle,
    blocked,
    occluded: !open && occluded
  })

  const dismiss = useCallback(() => {
    markScreenSnapIntroSeen(api)
    setDismissed(true)
  }, [api])

  useEffect(() => {
    if (!api) return
    // Try starts picking after the dialog closes. Keep watching until first use.
    return observeScreenSnapUsage(api, (active) => {
      if (active) setDismissed(true)
      else setIdle(true)
    })
  }, [api])

  useEffect(() => {
    if (!api || dismissed || !eligible || open) return
    return waitForScreenSnapIntro(api, setValue)
  }, [api, dismissed, eligible, open])

  useEffect(() => {
    if (!open) return
    if (blocked) return dismiss()
    window.addEventListener('pagehide', dismiss)
    return () => window.removeEventListener('pagehide', dismiss)
  }, [open, blocked, dismiss])

  return { value, open: open && !blocked, dismiss }
}
