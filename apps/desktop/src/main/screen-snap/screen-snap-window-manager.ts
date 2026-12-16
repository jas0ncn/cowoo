import {
  globalShortcut,
  screen,
  type BrowserWindow,
  type Display,
  type Point,
  type Rectangle
} from 'electron'
import {
  screenToOverlay,
  type ScreenSnapCandidate,
  type ScreenSnapRect,
  type ScreenSnapScrollPreview
} from '@cowoo/shared'
import { usableWindow, type SnapWindow } from './screen-snap-native-window.js'
import { ScreenSnapScrollToolbar } from './screen-snap-scroll-toolbar.js'
import { createAuxiliaryWindow } from './auxiliary-window.js'
import { withScreenSnapDeadline } from './screen-snap-deadline.js'
import {
  clampScreenRect,
  computeExpandedPanelBounds,
  computeLockedPanelBounds,
  findPanelOutsideSelection,
  sameScreenRect
} from './screen-snap-geometry.js'

const PADDING = 20
const CAPSULE = { width: 460 + 2 * PADDING, height: 108 }
const LOCKED = { width: 340 + 2 * PADDING, height: 144 }
const CHAT = { width: 396 + 2 * PADDING, height: 416 + 2 * PADDING }
const WINDOW_READY_MS = 4000

export class ScreenSnapWindowManager {
  onOverlayPicking?: (active: boolean) => void
  private overlayWindow?: SnapWindow
  private panelWindow?: SnapWindow
  private panelPresented?: Promise<boolean>
  private panelPending = false
  private overlayRevision = 0
  private panelRevision = 0
  private escapeRegistered = false
  private readonly toolbar = new ScreenSnapScrollToolbar(
    () => this.overlay,
    () => this.escapeRegistered && !!this.panel?.isVisible()
  )
  private hiding = false
  private captureSuspended = false
  private panelOccluded = false
  private display?: Display
  private cursor?: Point
  private selection?: ScreenSnapCandidate
  private anchor?: Rectangle
  private baseHeight = CAPSULE.height

  constructor(
    private readonly onClose: () => void,
    private readonly onOverlayBoundsChanged: () => void,
    private readonly onEscape = onClose,
    private readonly onOverlayInterrupted = () => {}
  ) {}

  get overlay() {
    return usableWindow(this.overlayWindow)
  }

  get panel() {
    return usableWindow(this.panelWindow)
  }

  rendererReady(win: BrowserWindow) {
    if (this.panelWindow?.win === win) this.panelWindow.rendererReady()
    if (this.overlayWindow?.win === win) this.overlayWindow.rendererReady()
  }

  hasOpenPanel() {
    return this.panelPending || Boolean(this.panel?.isVisible() && !this.panel.isMinimized())
  }

  getOverlayBounds() {
    return this.overlay?.getBounds() ?? null
  }

  private prepareWindow(kind: 'overlay' | 'panel') {
    const existing = kind === 'overlay' ? this.overlayWindow : this.panelWindow
    if (existing && !existing.win.isDestroyed()) return existing
    const overlay = kind === 'overlay'
    const { win, loaded } = createAuxiliaryWindow(
      overlay ? 'screen-snap-overlay' : 'screen-snap-panel',
      {
        focusable: !overlay,
        movable: !overlay
      }
    )
    const renderer = Promise.withResolvers<void>()
    const entry: SnapWindow = {
      win,
      ready: Promise.all([loaded, renderer.promise]).then(() => {}),
      rendererReady: renderer.resolve
    }
    const current = () => (overlay ? this.overlayWindow : this.panelWindow) === entry
    const close = () => {
      if (!current() || this.hiding) return
      if (overlay) this.interruptOverlay()
      else this.onClose()
    }
    const discard = () => {
      close()
      if (!win.isDestroyed()) win.destroy()
    }
    win.on('closed', close)
    win.on('close', (event) => {
      event.preventDefault()
      close()
    })
    win.on('unresponsive', discard)
    win.webContents.on('render-process-gone', discard)
    win.webContents.on('did-start-loading', () => {
      if (win.isVisible()) discard()
    })
    if (overlay) {
      this.overlayWindow = entry
      win.setIgnoreMouseEvents(true)
      win.setAlwaysOnTop(true, 'floating')
      win.on('move', this.onOverlayBoundsChanged)
      win.on('resize', this.onOverlayBoundsChanged)
    } else {
      this.panelWindow = entry
      win.setAlwaysOnTop(true, 'modal-panel')
      win.on('hide', () => {
        if (!win.isVisible()) close()
      })
      win.on('minimize', close)
    }
    return entry
  }

  showPicker(display: Display, _cursor: Point, overlayEnabled: boolean, repicking: boolean) {
    this.selection = undefined
    this.baseHeight = CAPSULE.height
    const area = display.workArea
    const anchor = (repicking && this.panel?.getBounds()) || {
      x: area.x + (area.width - CAPSULE.width) / 2,
      y: area.y + area.height * 0.16
    }
    this.revealPanel(display, computeExpandedPanelBounds(anchor, CAPSULE, area))
    if (overlayEnabled) this.showOverlay(display)
    else this.releaseOverlay()
  }

  revealPanel(
    display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()),
    placement?: Rectangle
  ) {
    const revision = ++this.panelRevision
    const existing = this.panel
    const entry = this.prepareWindow('panel')
    const { workArea } = display
    const desired = placement ??
      existing?.getBounds() ??
      this.anchor ?? {
        x: workArea.x + (workArea.width - CAPSULE.width) / 2,
        y: workArea.y + workArea.height * 0.16,
        ...CAPSULE,
        height: this.baseHeight
      }
    const bounds = computeExpandedPanelBounds(desired, desired, workArea)
    this.anchor = bounds
    this.panelPending = true
    this.panelPresented = withScreenSnapDeadline(entry.ready, WINDOW_READY_MS)
      .then(() => {
        const { win } = entry
        if (revision !== this.panelRevision || win.isDestroyed()) return false
        if (win.isMinimized()) win.restore()
        this.captureSuspended = false
        this.panelOccluded = false
        win.setOpacity(1)
        win.setIgnoreMouseEvents(false)
        win.setBounds(bounds)
        if (!win.isVisible() || !win.isFocused()) win.show()
        if (!win.isFocused()) win.focus()
        return win.isVisible()
      })
      .catch(() => {
        if (revision === this.panelRevision) this.onClose()
        return false
      })
      .finally(() => {
        if (revision === this.panelRevision) this.panelPending = false
      })
  }

  showOverlay(display: Display) {
    this.releaseOverlay()
    const revision = this.overlayRevision
    const overlay = this.prepareWindow('overlay')
    const ready = Promise.all([overlay.ready, this.panelPresented])
    void withScreenSnapDeadline(ready, WINDOW_READY_MS)
      .then(([, presented]) => {
        if (revision !== this.overlayRevision || overlay.win.isDestroyed()) return
        if (!presented || !this.panel?.isVisible() || this.captureSuspended || !this.armEscape()) {
          this.interruptOverlay()
          return
        }
        const area = display.workArea
        overlay.win.setBounds(area)
        overlay.win.showInactive()
        const clipped = clampScreenRect(overlay.win.getBounds(), area)
        if (!clipped) {
          this.interruptOverlay()
          return
        }
        if (!sameScreenRect(clipped, overlay.win.getBounds())) overlay.win.setBounds(clipped)
        overlay.win.setIgnoreMouseEvents(false)
        this.onOverlayBoundsChanged()
        this.onOverlayPicking?.(true)
      })
      .catch(() => {
        if (revision === this.overlayRevision) this.interruptOverlay()
      })
  }

  private interruptOverlay() {
    this.destroyOverlay()
    this.onOverlayInterrupted()
  }

  private armEscape() {
    if (!this.escapeRegistered)
      this.escapeRegistered = globalShortcut.register('Escape', this.onEscape)
    return this.escapeRegistered
  }

  setPanelHover(hover: boolean) {
    if (!this.captureSuspended && !this.panelOccluded)
      this.panel?.setIgnoreMouseEvents(!hover, { forward: !hover })
  }

  setScrollMode(active: boolean) {
    this.toolbar.setScrollMode(active)
  }

  sendScrollPreview(preview: ScreenSnapScrollPreview) {
    const overlay = this.overlay
    if (!overlay || !this.toolbar.active) return
    const panel = this.panel
    const visible = panel && panel.isVisible() && !this.panelOccluded
    overlay.webContents.send('cowoo:screen-snap-scroll-preview', {
      ...preview,
      panel: visible ? screenToOverlay(panel.getBounds(), overlay.getBounds()) : undefined
    })
  }

  setScrollToolbarHover(hover: boolean, rect?: ScreenSnapRect) {
    this.toolbar.setScrollToolbarHover(hover, rect)
  }

  avoidSelection(display: Display, selection: ScreenSnapRect, keepPanel: boolean) {
    const panel = this.panel
    if (!panel) return
    const clear =
      keepPanel && findPanelOutsideSelection(panel.getBounds(), selection, display.workArea)
    this.panelOccluded = !clear
    panel.setOpacity(clear ? 1 : 0)
    panel.setIgnoreMouseEvents(!clear)
    if (!clear) return
    this.anchor = clear
    panel.setBounds(clear)
  }

  destroyOverlay() {
    this.releaseOverlay()
    const overlay = this.overlay
    this.overlayWindow = undefined
    overlay?.destroy()
  }

  releaseOverlay() {
    this.onOverlayPicking?.(false)
    this.setScrollMode(false)
    ++this.overlayRevision
    const overlay = this.overlay
    if (overlay) {
      overlay.setIgnoreMouseEvents(true)
      overlay.hide()
    }
    if (this.escapeRegistered) {
      this.escapeRegistered = false
      globalShortcut.unregister('Escape')
    }
  }

  lock(display: Display, selection: ScreenSnapCandidate, cursor: Point, hasDraft = false) {
    const previous = this.panel?.getBounds()
    const keep =
      hasDraft &&
      previous &&
      this.baseHeight === LOCKED.height &&
      !clampScreenRect(previous, selection.rect)
    this.display = display
    this.selection = keep ? undefined : selection
    this.cursor = cursor
    this.baseHeight = LOCKED.height
    if (keep) this.revealPanel(screen.getDisplayMatching(previous), previous)
    else
      this.revealPanel(
        display,
        computeLockedPanelBounds(selection.rect, cursor, LOCKED, display.workArea)
      )
    if (!this.overlay?.isVisible() || this.toolbar.active) this.showOverlay(display)
    else this.onOverlayBoundsChanged()
  }

  chat() {
    this.releaseOverlay()
    const prior = this.panel?.getBounds()
    const display = prior
      ? screen.getDisplayMatching(prior)
      : screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    const area = display.workArea
    const anchor = prior ?? {
      x: area.x + (area.width - CHAT.width) / 2,
      y: area.y + area.height * 0.16
    }
    this.selection = undefined
    this.baseHeight = CHAT.height
    this.revealPanel(display, computeExpandedPanelBounds(anchor, CHAT, area))
  }

  fitContent(height: number) {
    const panel = this.panel
    if (!panel || !panel.isVisible() || this.panelOccluded) return
    const current = panel.getBounds()
    const currentDisplay = screen.getDisplayMatching(current)
    const area = currentDisplay.workArea
    const size = { width: current.width, height: Math.max(this.baseHeight, Math.min(600, height)) }
    const selection = this.selection
    const cursor = this.cursor
    const bounds =
      selection && cursor && this.display?.id === currentDisplay.id
        ? computeLockedPanelBounds(selection.rect, cursor, size, area)
        : computeExpandedPanelBounds(this.anchor ?? current, size, area)
    if (!sameScreenRect(current, bounds)) panel.setBounds(bounds)
  }

  async hideForCapture() {
    this.releaseOverlay()
    this.captureSuspended = true
    // Keep the panel alive during the fallback capture so its hide handler remains an escape path.
    this.panel?.setIgnoreMouseEvents(true)
    this.panel?.setOpacity(0)
    await new Promise<void>((resolve) => setTimeout(resolve, 85))
  }

  hide() {
    this.releaseOverlay()
    ++this.panelRevision
    this.panelPending = false
    this.hiding = true
    try {
      this.panel?.hide()
    } finally {
      this.hiding = false
    }
  }

  send(channel: string, payload: unknown) {
    for (const win of [this.overlay, this.panel]) {
      if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
    }
  }

  dispose() {
    this.hide()
    for (const win of [this.overlay, this.panel]) if (win && !win.isDestroyed()) win.destroy()
  }
}
