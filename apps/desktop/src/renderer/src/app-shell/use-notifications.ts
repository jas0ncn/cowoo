import type { DaemonWsEvent, NotificationClick, NotificationType } from '@cowoo/shared'
import type { TFunction } from 'i18next'
import { useCallback, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import {
  buildNotificationCandidate,
  type NotificationCandidate
} from '@/state/notification-dispatch'
import {
  useNotificationSettingsStore,
  type NotificationTypeSettingKey
} from '@/state/notification-settings-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import { useWorkspaceStore } from '@/state/workspace-store'

const DEDUPE_WINDOW_MS = 5 * 60 * 1000
const COALESCE_WINDOW_MS = 3000
const TURN_CAP_WINDOW_MS = 60 * 1000
const TURN_CAP = 10

const TYPE_SETTING_KEY: Record<NotificationType, NotificationTypeSettingKey> = {
  turn_completed: 'turnCompleted',
  approval_required: 'approvalRequired',
  question_asked: 'questionAsked',
  handoff_confirmation: 'handoffConfirmation',
  turn_failed: 'turnFailed',
  automation_finished: 'automationFinished'
}

interface BatchEntry {
  candidate: NotificationCandidate
  count: number
  timer: ReturnType<typeof setTimeout>
}

function isWindowFocused(): boolean {
  return document.visibilityState === 'visible' && document.hasFocus()
}

function findProjectIdByThread(threadId: string): string | null {
  const { threadsByProject } = useWorkspaceStore.getState()
  for (const [projectId, threads] of Object.entries(threadsByProject)) {
    if (threads.some((thread) => thread.id === threadId)) return projectId
  }
  return null
}

async function navigateToNotification(click: NotificationClick): Promise<void> {
  const shell = useUiShellStore.getState()
  if (click.automationId) {
    shell.setWorkspaceView('automations')
    return
  }
  if (!click.threadId) return

  let projectId = click.projectId ?? findProjectIdByThread(click.threadId)
  if (!projectId) {
    const workspace = useWorkspaceStore.getState()
    await Promise.all(
      workspace.projects.map((project) => workspace.loadProjectChildren(project.id))
    )
    projectId = findProjectIdByThread(click.threadId)
  }
  if (projectId) {
    const workspace = useWorkspaceStore.getState()
    if (!workspace.threadsByProject[projectId]) {
      void workspace.loadProjectChildren(projectId)
    }
    workspace.selectThread(projectId, click.threadId)
  }
}

export function useNotificationDispatch(): (events: readonly DaemonWsEvent[]) => void {
  const { t } = useTranslation()
  const tRef = useRef<TFunction>(t)
  tRef.current = t
  const seenKeys = useRef(new Map<string, number>())
  const turnTimes = useRef<number[]>([])
  const batches = useRef(new Map<string, BatchEntry>())

  const show = useCallback((candidate: NotificationCandidate, total: number): void => {
    const settings = useNotificationSettingsStore.getState().settings
    if (!settings.enabled) return
    const mode = settings.types[TYPE_SETTING_KEY[candidate.type]]
    if (mode === 'off') return
    if (mode === 'when_unfocused' && isWindowFocused()) return

    const body =
      total > 1 && candidate.type === 'turn_completed'
        ? [
            tRef.current('notifications.turnCompletedBatchCount', '{{total}} replies', { total }),
            candidate.body
          ]
            .filter(Boolean)
            .join(' · ')
        : candidate.body

    void window.cowooDesktop?.showNotification({
      dedupeKey: candidate.dedupeKey,
      type: candidate.type,
      title: candidate.title,
      body,
      sound: settings.sound,
      projectId: candidate.projectId,
      threadId: candidate.threadId,
      automationId: candidate.automationId
    })
  }, [])

  const scheduleTurn = useCallback(
    (candidate: NotificationCandidate): void => {
      const threadId = candidate.coalesceThreadId
      if (!threadId) return
      const existing = batches.current.get(threadId)
      if (existing) {
        existing.count += 1
        return
      }
      const now = Date.now()
      turnTimes.current = turnTimes.current.filter((at) => now - at < TURN_CAP_WINDOW_MS)
      if (turnTimes.current.length >= TURN_CAP) return
      turnTimes.current.push(now)

      const timer = setTimeout(() => {
        const entry = batches.current.get(threadId)
        batches.current.delete(threadId)
        if (entry) show(entry.candidate, entry.count)
      }, COALESCE_WINDOW_MS)
      batches.current.set(threadId, { candidate, count: 1, timer })
    },
    [show]
  )

  const dispatch = useCallback(
    (events: readonly DaemonWsEvent[]): void => {
      if (!useNotificationSettingsStore.getState().settings.enabled) return
      const now = Date.now()
      for (const event of events) {
        const candidate = buildNotificationCandidate(event, tRef.current)
        if (!candidate) continue

        const mode =
          useNotificationSettingsStore.getState().settings.types[TYPE_SETTING_KEY[candidate.type]]
        if (mode === 'off') continue
        if (mode === 'when_unfocused' && isWindowFocused()) continue

        const lastSeen = seenKeys.current.get(candidate.dedupeKey)
        if (lastSeen !== undefined && now - lastSeen < DEDUPE_WINDOW_MS) continue

        seenKeys.current.set(candidate.dedupeKey, now)
        if (candidate.coalesceThreadId) scheduleTurn(candidate)
        else show(candidate, 1)
      }

      for (const [key, at] of seenKeys.current) {
        if (now - at > DEDUPE_WINDOW_MS) seenKeys.current.delete(key)
      }
    },
    [scheduleTurn, show]
  )

  useEffect(() => {
    const unsubscribe = window.cowooDesktop?.onNotificationClicked((click) => {
      void navigateToNotification(click)
    })
    return () => unsubscribe?.()
  }, [])

  useEffect(() => {
    return () => {
      for (const entry of batches.current.values()) clearTimeout(entry.timer)
      batches.current.clear()
    }
  }, [])

  return dispatch
}
