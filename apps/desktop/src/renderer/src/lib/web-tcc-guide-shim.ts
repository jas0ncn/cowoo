import type { TccGuideBridge, TccGuideState } from '@cowoo/shared'

export function webTccGuide(
  query: URLSearchParams,
  capture: boolean,
  restart: boolean
): TccGuideBridge {
  const guide = (): TccGuideState => ({
    kind:
      query.get('kind') === 'screen-capture'
        ? 'screen-capture'
        : query.get('kind') === 'full-disk-access'
          ? 'full-disk-access'
          : 'accessibility',
    appName: 'Cowoo.app',
    appIcon: null,
    granted: query.has('granted') || query.has('restart'),
    restart: query.has('restart'),
    canRelaunch: true,
    canContinue: query.has('continue'),
    canCapture: capture
  })
  return {
    getState: async () => guide(),
    onState: () => () => {},
    open: async (kind, fromPicker) => {
      const params = new URLSearchParams({ window: 'tcc-guide', kind })
      if (fromPicker) params.set('continue', '1')
      if (restart) params.set('restart', '1')
      window.open(location.pathname + '?' + params.toString(), '_blank', 'noopener,noreferrer')
    },
    startAppDrag: () => {},
    reveal: async () => {},
    close: async () => window.close(),
    restart: async () => {
      location.search = '?window=tcc-guide&granted=1&kind=screen-capture'
    }
  }
}
