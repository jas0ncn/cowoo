import { ipcRenderer } from 'electron'
import type { ScreenSnapBridge, ScreenSnapFocus, TccGuideBridge } from '@cowoo/shared'

function invoke<T>(channel: string, value?: unknown): Promise<T> {
  return ipcRenderer.invoke('cowoo:' + channel, value)
}

function on<T>(channel: string, listener: (value: T) => void) {
  const name = 'cowoo:' + channel
  const wrapped = (_event: Electron.IpcRendererEvent, value: T) => listener(value)
  ipcRenderer.on(name, wrapped)
  return () => ipcRenderer.off(name, wrapped)
}

// A recreated main window may finish loading before React has mounted its bridge.
function navigationListener(channel: string) {
  let pending: ScreenSnapFocus | undefined
  const listeners = new Set<(target: ScreenSnapFocus) => void>()
  on<ScreenSnapFocus>(channel, (target) => {
    if (!listeners.size) pending = target
    else for (const listener of listeners) listener(target)
  })
  return (listener: (target: ScreenSnapFocus) => void) => {
    listeners.add(listener)
    if (pending) {
      const target = pending
      pending = undefined
      listener(target)
    }
    return () => listeners.delete(listener)
  }
}

export const screenSnapBridge: ScreenSnapBridge = {
  getState: () => invoke('screen-snap-get-state'),
  rendererFailed: () => ipcRenderer.send('cowoo:screen-snap-renderer-failed'),
  registerSession: (id, session) => invoke('screen-snap-register-session', { id, session }),
  syncRecentActivity: (activity) => invoke('screen-snap-sync-activity', activity),
  recallSession: (threadId) => invoke('screen-snap-recall', threadId),
  onState: (listener) => on('screen-snap-state', listener),
  onScrollPreview: (listener) => on('screen-snap-scroll-preview', listener),
  onDisplay: (listener) => on('screen-snap-display', listener),
  stepDepth: (delta) => invoke('screen-snap-step-depth', delta),
  setDraftPresent: (present) => invoke('screen-snap-draft-present', present),
  panelHover: (hover) => invoke('screen-snap-panel-hover', hover),
  onDepth: (listener) => on('screen-snap-depth', listener),
  onLanguage: (listener) => on('language-changed', listener),
  hover: (point) => invoke('screen-snap-hover', point),
  lock: (request) => invoke('screen-snap-lock', request),
  startMarquee: () => invoke('screen-snap-start-marquee'),
  setMarqueeRect: (rect, start) => invoke('screen-snap-set-marquee-rect', { rect, start }),
  confirmMarquee: () => invoke('screen-snap-confirm-marquee'),
  startScrollCapture: () => invoke('screen-snap-start-scroll'),
  finishScrollCapture: (allowPartial = false) => invoke('screen-snap-finish-scroll', allowPartial),
  cancelScrollCapture: () => invoke('screen-snap-cancel-scroll'),
  setScrollToolbarHover: (hover, rect) => invoke('screen-snap-scroll-hover', { hover, rect }),
  pick: () => invoke('screen-snap-pick'),
  cancel: () => invoke('screen-snap-cancel'),
  close: () => invoke('screen-snap-close'),
  beginSubmit: () => invoke('screen-snap-begin-submit'),
  finishSubmit: (id, sent, target) => invoke('screen-snap-finish-submit', { id, sent, target }),
  fitContent: (height) => invoke('screen-snap-fit-content', height),
  clearCapture: () => invoke('screen-snap-clear-capture'),
  getCapture: (id) => invoke('screen-snap-get-capture', id),
  getAppIcon: (id) => invoke('screen-snap-get-app-icon', id),
  getHoverAppIcon: (pid) => invoke('screen-snap-get-hover-app-icon', pid),
  getSettings: () => invoke('screen-snap-get-settings'),
  setSettings: (patch) => invoke('screen-snap-set-settings', patch),
  recordShortcut: (active) => invoke('screen-snap-record-shortcut', active),
  syncWorkspaceContext: (target) => invoke('screen-snap-sync-workspace-context', target),
  getWorkspaceContext: () => invoke('screen-snap-get-workspace-context'),
  openInMainWindow: (target) => invoke('screen-snap-open-main', target),
  syncMainSession: (target) => invoke('screen-snap-sync-main-session', target),
  onSyncThreadSilent: navigationListener('sync-thread-silent'),
  onFocusThread: navigationListener('focus-thread'),
  markThreadRead: (read) => invoke('screen-snap-mark-thread-read', read),
  onThreadRead: (listener) => on('thread-read-synced', listener)
}

export const tccGuideBridge: TccGuideBridge = {
  getState: () => invoke('tcc-guide-get-state'),
  onState: (listener) => on('tcc-guide-state', listener),
  open: (kind, fromPicker) => invoke('tcc-guide-open', { kind, fromPicker }),
  startAppDrag: () => ipcRenderer.send('cowoo:tcc-guide-start-drag'),
  reveal: () => invoke('tcc-guide-reveal'),
  close: () => invoke('tcc-guide-close'),
  restart: () => invoke('tcc-guide-restart')
}
