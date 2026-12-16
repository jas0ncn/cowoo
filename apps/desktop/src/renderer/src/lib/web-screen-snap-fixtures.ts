import {
  ScreenSnapFocusSchema,
  ScreenSnapSettingsSchema,
  type ScreenSnapBridge,
  type ScreenSnapFocus,
  type ScreenSnapCandidate
} from '@cowoo/shared'

export function mockQuickAskReply(query: URLSearchParams) {
  const status = query.get('reply')
  return {
    recentSessions: status
      ? [
          {
            threadId: 'quick-ask-demo',
            projectId: 'demo',
            agentId: 'guide',
            agentName: 'Cowoo',
            agentScope: 'builtin',
            status,
            unreadCount: status === 'unread' ? 1 : 0,
            updatedAt: Date.now()
          }
        ]
      : [],
    activeReplyId: status ? 'quick-ask-demo' : null
  }
}

export function mockQuickAskCandidates(x: number, y: number): ScreenSnapCandidate[] {
  return [80, 160, 300].map((size, index) => ({
    mode: index === 2 ? 'window' : 'element',
    appName: 'Preview',
    elementLabel: index === 0 ? 'Practice card' : undefined,
    rect: {
      x: Math.max(0, x - size / 2),
      y: Math.max(0, y - size / 3),
      width: size,
      height: size * 0.6
    }
  }))
}

export function webScreenSnapEvents<T>() {
  const listeners = new Set<(value: T) => void>()
  return {
    on(listener: (value: T) => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    emit(value: T) {
      for (const listener of listeners) listener(value)
    }
  }
}

export function webScreenSnapNavigation(query: URLSearchParams) {
  const key = 'cowoo.webScreenSnapFocus'
  const silent = webScreenSnapEvents<ScreenSnapFocus>()
  const focus = webScreenSnapEvents<ScreenSnapFocus>()
  return {
    syncMainSession: async (target: ScreenSnapFocus) => silent.emit(target),
    onSyncThreadSilent: silent.on,
    onFocusThread(listener: (target: ScreenSnapFocus) => void) {
      if (!query.has('window')) {
        try {
          const saved = sessionStorage.getItem(key)
          sessionStorage.removeItem(key)
          const target = saved && ScreenSnapFocusSchema.safeParse(JSON.parse(saved)).data
          if (target) listener(target)
        } catch {
          // Storage can be disabled in browser fixtures.
        }
      }
      return focus.on(listener)
    },
    open(target: ScreenSnapFocus) {
      if (query.get('window') !== 'screen-snap-panel') return focus.emit(target)
      try {
        sessionStorage.setItem(key, JSON.stringify(target))
      } catch {
        // Navigation remains available without session storage.
      }
      window.location.assign(location.pathname)
    }
  }
}

export function webScreenSnapSettings(query: URLSearchParams) {
  const settingKey = 'cowoo.webScreenSnapSettings'
  let settings = ScreenSnapSettingsSchema.parse({})
  try {
    settings = ScreenSnapSettingsSchema.parse(JSON.parse(localStorage.getItem(settingKey) ?? '{}'))
  } catch {
    // Browser fixtures can start with a fresh settings object.
  }
  const permissions = {
    accessibility: query.get('permissions') !== 'none',
    screenRecording: !['text', 'none'].includes(query.get('permissions') ?? ''),
    screenRecordingRequiresRestart: query.get('permissions') === 'restart',
    platformSupported: true
  }
  const inUse = (key: string) => key === 'Command+Space' || query.has('conflict')
  const getSettings: ScreenSnapBridge['getSettings'] = async () => ({
    settings,
    permissions,
    shortcutStatus: !settings.enabled
      ? 'disabled'
      : inUse(settings.shortcut)
        ? 'conflict'
        : 'registered'
  })
  const setSettings: ScreenSnapBridge['setSettings'] = async (patch) => {
    if (patch.shortcut && inUse(patch.shortcut))
      return { settings, shortcutStatus: 'conflict', permissions }
    settings = ScreenSnapSettingsSchema.parse({ ...settings, ...patch })
    localStorage.setItem(settingKey, JSON.stringify(settings))
    return getSettings()
  }
  return { permissions, getSettings, setSettings }
}
