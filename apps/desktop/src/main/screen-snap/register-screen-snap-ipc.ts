import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import {
  ScreenSnapCandidateSchema,
  ScreenSnapActivitySchema,
  ScreenSnapRecentSessionSchema,
  ScreenSnapSubmitResultSchema,
  ScreenSnapPointSchema,
  ScreenSnapMarqueeRectInputSchema,
  ScreenSnapScrollHoverInputSchema,
  ScreenSnapSettingsPatchSchema,
  ScreenSnapTargetSchema,
  ScreenSnapLockSchema,
  ScreenSnapFocusSchema,
  ScreenSnapReadSchema,
  ScreenSnapAuxInputSchema,
  TccGuideOpenSchema,
  type TccPermissionKind,
  type ScreenSnapFocus,
  type ScreenSnapRead
} from '@cowoo/shared'
import type { TccPermissionGuide } from '../macos-tcc/tcc-permission-guide.js'
import type { ScreenSnapController } from './screen-snap-controller.js'
import type { ScreenSnapWindowManager } from './screen-snap-window-manager.js'
import type { QuickAskActivityTracker } from './quick-ask-activity-tracker.js'
import type { bootstrapScreenSnap } from './screen-snap-bootstrap.js'

export function registerScreenSnapIpc(deps: {
  controller: ScreenSnapController
  activity: QuickAskActivityTracker
  windows: ScreenSnapWindowManager
  guide: TccPermissionGuide
  mainWindow: () => BrowserWindow | null
  syncMainSession: (target: ScreenSnapFocus) => void
  openMain: (target: ScreenSnapFocus) => void
  markRead: (payload: ScreenSnapRead) => boolean
  startMarquee: () => void
  openGuide: (kind: TccPermissionKind, fromPicker: boolean) => void
  settings: Pick<
    ReturnType<typeof bootstrapScreenSnap>,
    'getSettings' | 'setSettings' | 'recordShortcut' | 'setWorkspaceContext' | 'getWorkspaceContext'
  >
}) {
  const { controller, windows, guide, settings, activity } = deps
  const scopes = {
    main: deps.mainWindow,
    overlay: () => windows.overlay,
    panel: () => windows.panel,
    guide: () => guide.window
  }
  const trusted = (
    event: IpcMainInvokeEvent | Electron.IpcMainEvent,
    scope: keyof typeof scopes
  ) => {
    const win = scopes[scope]()
    return Boolean(
      win &&
      !win.isDestroyed() &&
      event.senderFrame &&
      event.senderFrame === win.webContents.mainFrame
    )
  }

  const handle = (
    name: string,
    allowed: (keyof typeof scopes)[],
    fn: (value: unknown, scope: keyof typeof scopes) => unknown
  ) => {
    ipcMain.handle('cowoo:' + name, (event, input: unknown) => {
      const scope = allowed.find((candidate) => trusted(event, candidate))
      if (!scope) throw new Error('Invalid screen window request')
      return fn(input, scope)
    })
  }
  const both = ['panel', 'overlay'] as const
  handle('screen-snap-get-state', [...both, 'main'], (_input, scope) => {
    const win = scopes[scope]()
    if (win) windows.rendererReady(win)
    return controller.getState()
  })
  handle('screen-snap-register-session', ['panel'], (input) => {
    const { id, session } = input as { id?: unknown; session?: unknown }
    if (typeof id !== 'number' || !controller.acceptSession(id)) return
    const recent = { ...ScreenSnapRecentSessionSchema.parse(session), updatedAt: Date.now() }
    activity.register(recent)
    if (controller.getState().submitting === id)
      controller.update({ activeReplyId: recent.threadId })
  })
  handle('screen-snap-sync-activity', ['main'], (input) =>
    activity.sync(ScreenSnapActivitySchema.array().max(3).parse(input))
  )
  handle('screen-snap-recall', ['panel'], (id) => {
    const state = controller.getState()
    if (typeof id !== 'string' || state.busy || state.submitting) return
    const session = activity.recall(id)
    if (!session) return
    controller.update({ activeReplyId: session.threadId, recallSequence: state.recallSequence + 1 })
    controller.enterChat()
  })
  handle('screen-snap-hover', ['overlay'], (point) =>
    controller.hover(ScreenSnapPointSchema.parse(point))
  )
  handle('screen-snap-step-depth', ['panel'], (delta) => {
    if (delta === 1 || delta === -1) windows.send('cowoo:screen-snap-depth', delta)
  })
  handle('screen-snap-panel-hover', ['panel'], (input) => {
    const overContent = ScreenSnapAuxInputSchema.shape.boolean.parse(input)
    windows.setPanelHover(overContent)
  })
  handle('screen-snap-draft-present', ['panel'], (input) =>
    controller.setDraftPresent(ScreenSnapAuxInputSchema.shape.boolean.parse(input))
  )
  handle('screen-snap-lock', ['overlay'], (input) =>
    controller.lock(ScreenSnapLockSchema.parse(input))
  )
  handle('screen-snap-start-marquee', ['panel'], deps.startMarquee)
  handle('screen-snap-set-marquee-rect', ['overlay'], (input) => {
    const { rect, start } = ScreenSnapMarqueeRectInputSchema.parse(input)
    return controller.setMarqueeRect(rect, start)
  })
  handle('screen-snap-confirm-marquee', [...both], () => controller.confirmMarquee())
  handle('screen-snap-start-scroll', ['overlay'], () => controller.startScrollCapture())
  handle('screen-snap-finish-scroll', ['overlay'], (allowPartial) =>
    controller.finishScrollCapture(ScreenSnapAuxInputSchema.shape.boolean.parse(allowPartial))
  )
  handle('screen-snap-cancel-scroll', [...both], () => controller.cancelSelection())
  handle('screen-snap-scroll-hover', ['overlay'], (input) => {
    const { hover, rect } = ScreenSnapScrollHoverInputSchema.parse(input)
    if (controller.getState().marqueeState?.phase === 'scrolling')
      windows.setScrollToolbarHover(hover, rect)
  })
  handle('screen-snap-pick', ['panel', 'main'], (_input, scope) => {
    if (scope === 'panel') return controller.pick()
    if (controller.getState().mode !== 'idle') return
    guide.close(false)
    return controller.pick(false, false)
  })
  handle('screen-snap-cancel', [...both], () => controller.cancel())
  handle('screen-snap-close', ['panel'], () => controller.close())
  handle('screen-snap-begin-submit', ['panel'], () => controller.beginSubmit())
  handle('screen-snap-finish-submit', ['panel'], (input) => {
    const { id, sent, target } = ScreenSnapSubmitResultSchema.parse(input)
    return controller.finishSubmit(id, sent, target)
  })
  handle('screen-snap-fit-content', ['panel'], (input) =>
    windows.fitContent(ScreenSnapAuxInputSchema.shape.windowHeight.parse(input))
  )
  handle('screen-snap-clear-capture', ['panel'], () => controller.clearCapture())
  handle('screen-snap-get-capture', ['panel'], (id) =>
    controller.getCapture(ScreenSnapAuxInputSchema.shape.id.parse(id))
  )
  handle('screen-snap-get-app-icon', ['panel'], (id) =>
    controller.getAppIcon(ScreenSnapAuxInputSchema.shape.id.parse(id))
  )
  handle('screen-snap-get-hover-app-icon', ['overlay'], (pid) =>
    controller.getAppIcon(ScreenSnapCandidateSchema.shape.pid.unwrap().parse(pid))
  )
  handle('screen-snap-get-settings', ['main', 'panel'], settings.getSettings)
  handle('screen-snap-set-settings', ['main', 'panel'], (input) =>
    settings.setSettings(ScreenSnapSettingsPatchSchema.parse(input))
  )
  handle('screen-snap-record-shortcut', ['main'], (input) =>
    settings.recordShortcut(ScreenSnapAuxInputSchema.shape.boolean.parse(input))
  )
  handle('screen-snap-sync-workspace-context', ['main'], (target) =>
    settings.setWorkspaceContext(ScreenSnapTargetSchema.nullable().parse(target))
  )
  handle('screen-snap-get-workspace-context', ['panel'], settings.getWorkspaceContext)
  handle('screen-snap-sync-main-session', ['panel'], (target) =>
    deps.syncMainSession(
      ScreenSnapFocusSchema.required({ projectId: true, threadId: true }).parse(target)
    )
  )
  handle('screen-snap-open-main', ['panel'], (target) =>
    deps.openMain(ScreenSnapFocusSchema.parse(target))
  )
  handle('screen-snap-mark-thread-read', ['panel'], (target) =>
    deps.markRead(ScreenSnapReadSchema.parse(target))
  )

  handle('tcc-guide-open', ['main', 'panel'], (input) => {
    const { kind, fromPicker } = TccGuideOpenSchema.parse(input)
    return deps.openGuide(kind, fromPicker)
  })
  handle('tcc-guide-get-state', ['guide'], () => guide.getState())
  handle('tcc-guide-reveal', ['guide'], () => guide.revealAppInFinder())
  handle('tcc-guide-close', ['guide'], () => guide.close(true))
  handle('tcc-guide-restart', ['guide'], () => guide.restart())
  ipcMain.on('cowoo:tcc-guide-start-drag', (event) => {
    if (trusted(event, 'guide')) guide.drag(event)
  })
}
