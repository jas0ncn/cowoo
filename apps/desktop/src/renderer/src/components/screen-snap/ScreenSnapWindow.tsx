import { useDocumentTheme } from '@/app-shell/use-document-theme'
import { ScreenSnapOverlayApp } from './ScreenSnapOverlayApp'
import { ScreenSnapPanelApp } from './ScreenSnapPanelApp'
import { TccGuideApp } from '../tcc-guide/TccGuideApp'
import './screen-snap-window.css'

export function ScreenSnapWindow({ route }: { route: string }) {
  useDocumentTheme()
  if (route === 'screen-snap-overlay') return <ScreenSnapOverlayApp />
  if (route === 'screen-snap-panel') return <ScreenSnapPanelApp />
  return <TccGuideApp />
}
