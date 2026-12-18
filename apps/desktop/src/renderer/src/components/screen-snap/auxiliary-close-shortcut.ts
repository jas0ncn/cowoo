import { requestTopDialogClose } from '@/components/ui/dialog-dismissal'

export function subscribeAuxiliaryCloseShortcut(route: string) {
  const bridge = window.cowooDesktop
  if (!bridge || (route !== 'screen-snap-panel' && route !== 'tcc-guide')) return
  return bridge.onCloseActiveTab(() => {
    if (requestTopDialogClose()) return
    if (route === 'screen-snap-panel') void bridge.screenSnap.close()
    else void bridge.tccGuide.close()
  })
}
