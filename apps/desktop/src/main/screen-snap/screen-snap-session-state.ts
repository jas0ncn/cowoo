import {
  ScreenSnapSessionStateSchema,
  type ScreenSnapPermissions,
  type ScreenSnapSessionState
} from '@cowoo/shared'

export function initialScreenSnapState(permissions: ScreenSnapPermissions) {
  return ScreenSnapSessionStateSchema.parse({
    mode: 'idle',
    permissions,
    stage: null,
    selection: null,
    overlayBounds: null,
    busy: false,
    submitting: null,
    issue: null
  })
}

export function closedScreenSnapState(state: ScreenSnapSessionState) {
  return {
    ...initialScreenSnapState(state.permissions),
    recentSessions: state.recentSessions,
    recallSequence: state.recallSequence
  }
}

export const clearedScreenSnapSelection = {
  pointerOverSelf: false,
  initialPoint: null,
  overlayBounds: null,
  marqueeState: null,
  busy: false,
  issue: null
}
