import { useEffect } from 'react'
import { subscribeAuxiliaryCloseShortcut } from './auxiliary-close-shortcut'
import { useDocumentTheme } from '@/app-shell/use-document-theme'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ScreenSnapOverlayApp } from './ScreenSnapOverlayApp'
import { ScreenSnapPanelApp } from './ScreenSnapPanelApp'
import { TccGuideApp } from '../tcc-guide/TccGuideApp'
import './screen-snap-window.css'

export function ScreenSnapWindow({ route }: { route: string }) {
  useDocumentTheme()
  useEffect(() => subscribeAuxiliaryCloseShortcut(route), [route])
  if (route === 'screen-snap-overlay') return <ScreenSnapOverlayApp />
  if (route === 'screen-snap-panel') {
    // The panel renders the same rich messages as App in a separate React root.
    return (
      <TooltipProvider>
        <ScreenSnapPanelApp />
      </TooltipProvider>
    )
  }
  return <TccGuideApp />
}
