import { webScreenSnapLongImage, webScreenSnapMarquee } from './web-screen-snap-marquee'
import {
  mockQuickAskCandidates,
  mockQuickAskReply,
  webScreenSnapSettings,
  webScreenSnapNavigation,
  webScreenSnapEvents as events
} from './web-screen-snap-fixtures'
import { webTccGuide } from './web-tcc-guide-shim'
import {
  ScreenSnapSessionStateSchema,
  type ScreenSnapBridge,
  type ScreenSnapSessionState,
  type TccGuideBridge
} from '@cowoo/shared'

const noAction = async () => {}
const noListener = () => () => {}

export function createWebScreenSnapShim(): {
  screenSnap: ScreenSnapBridge
  tccGuide: TccGuideBridge
} {
  const query = new URLSearchParams(window.location?.search)
  const { permissions, getSettings, setSettings } = webScreenSnapSettings(query)
  let state = ScreenSnapSessionStateSchema.parse({
    mode:
      query.get('mode') ??
      (query.has('screenSnapGuide') && !query.has('window') ? 'idle' : 'picking'),
    ...mockQuickAskReply(query),
    stage: null,
    selection: null,
    overlayBounds: { x: 0, y: 0, width: window.innerWidth || 1, height: window.innerHeight || 1 },
    permissions,
    scrollCaptureSupported:
      permissions.screenRecording && !permissions.screenRecordingRequiresRestart,
    busy: false,
    submitting: null,
    issue: null
  })
  const states = events<ScreenSnapSessionState>()
  const navigation = webScreenSnapNavigation(query)
  let draft = false
  const depths = events<number>()
  const update = (patch: Partial<ScreenSnapSessionState>) => {
    if (patch.mode === 'idle') draft = false
    state = { ...state, ...patch }
    states.emit(state)
  }
  const close = () =>
    update({
      mode: 'idle',
      stage: null,
      selection: null,
      submitting: null,
      marqueeState: null
    })
  let hover: Awaited<ReturnType<ScreenSnapBridge['hover']>> = null
  let sample = 0
  let submitId = 0
  return {
    screenSnap: {
      getState: async () => state,
      rendererFailed: close,
      registerSession: async (_id, session) =>
        update({
          recentSessions: [
            session,
            ...state.recentSessions.filter(({ threadId }) => threadId !== session.threadId)
          ].slice(0, 3),
          activeReplyId: session.threadId
        }),
      syncRecentActivity: noAction,
      recallSession: async (threadId) =>
        update({
          mode: 'chatting',
          activeReplyId: threadId,
          recallSequence: state.recallSequence + 1
        }),
      onState: states.on,
      onDisplay: noListener,
      onHoverClear: noListener,
      onDepth: depths.on,
      onLanguage: noListener,
      onFocusThread: navigation.onFocusThread,
      onSyncThreadSilent: navigation.onSyncThreadSilent,
      syncMainSession: navigation.syncMainSession,
      onThreadRead: noListener,
      stepDepth: async (delta) => depths.emit(delta),
      setDraftPresent: async (present) => {
        draft = present
      },
      panelHover: noAction,
      hover: async ({ x, y }) => {
        hover = {
          id: ++sample,
          blockedSelf: query.has('self'),
          bounds: { x: 0, y: 0, width: innerWidth, height: innerHeight },
          candidates: query.has('self') || query.has('blank') ? [] : mockQuickAskCandidates(x, y)
        }
        if (state.pointerOverSelf !== hover.blockedSelf)
          update({ pointerOverSelf: hover.blockedSelf })
        return hover
      },
      lock: async ({ depth, region }) => {
        if (hover?.blockedSelf) return
        const candidate = region
          ? { mode: 'region' as const, appName: 'Cowoo', rect: region }
          : hover?.candidates[depth ?? 0]
        if (!candidate) {
          if (
            !draft &&
            !state.marqueeState &&
            !state.busy &&
            !state.submitting &&
            ['locked', 'picking'].includes(state.mode)
          )
            update({ mode: 'idle', selection: null, stage: null })
          return
        }
        const { rect, ...context } = candidate
        update({
          mode: state.mode === 'repicking' ? 'chatting' : 'locked',
          selection: candidate,
          stage: {
            id: crypto.randomUUID(),
            hasImage: false,
            context: {
              ...context,
              bounds: {
                width: Math.max(1, Math.round(rect.width)),
                height: Math.max(1, Math.round(rect.height))
              }
            }
          }
        })
      },
      ...webScreenSnapMarquee(() => state, update, query.has('self')),
      pick: async () =>
        update({
          mode: state.mode === 'chatting' || state.mode === 'repicking' ? 'repicking' : 'picking',
          marqueeState: null,
          ...(state.mode !== 'chatting' &&
            state.mode !== 'repicking' && { stage: null, selection: null })
        }),
      cancel: async () =>
        update({
          mode:
            state.mode === 'repicking'
              ? 'chatting'
              : state.mode === 'locked' || state.marqueeState
                ? 'picking'
                : 'idle',
          ...(state.mode !== 'repicking' && { stage: null, selection: null }),
          marqueeState: null
        }),
      close: async () => close(),
      beginSubmit: async () => {
        if (state.submitting || state.mode === 'idle') return null
        const id = ++submitId
        update({ submitting: id })
        return id
      },
      finishSubmit: async (id, sent) => {
        if (state.submitting !== id) return
        update(
          sent
            ? {
                mode: 'chatting',
                stage: null,
                selection: null,
                submitting: null
              }
            : { submitting: null }
        )
      },
      clearCapture: async () => update({ stage: null, selection: null }),
      fitContent: noAction,
      getCapture: async (id) =>
        state.stage?.id === id && state.stage.context.scrollCapture
          ? webScreenSnapLongImage(state.stage.context.bounds)
          : null,
      getAppIcon: async () => null,
      getHoverAppIcon: async () => null,
      getSettings,
      setSettings,
      recordShortcut: noAction,
      getWorkspaceContext: async () => null,
      syncWorkspaceContext: noAction,
      openInMainWindow: async (target) => {
        update({ mode: 'idle', selection: null, stage: null })
        navigation.open(target)
      },
      markThreadRead: async () => true
    },
    tccGuide: webTccGuide(
      query,
      permissions.screenRecording,
      permissions.screenRecordingRequiresRestart
    )
  }
}
