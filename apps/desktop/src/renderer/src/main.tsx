import { LucideProvider } from 'lucide-react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { App } from './App.js'
import { ScreenSnapMainBridge } from './components/screen-snap/ScreenSnapMainBridge.js'
import { ScreenSnapWindow } from './components/screen-snap/ScreenSnapWindow.js'
import { rendererI18n } from './i18n/renderer-i18n.js'
import { installWebDesktopShimIfNeeded } from './lib/web-desktop-shim.js'
import { useUiShellStore } from './state/ui-shell-store.js'
import './styles/app.css'

// An uncaught React error unmounts the tree without terminating the Electron renderer.
function onSnapRenderError(error: unknown) {
  window.cowooDesktop?.screenSnap.rendererFailed()
  window.reportError(error)
}

const container = document.getElementById('root')

if (container) {
  installWebDesktopShimIfNeeded()
  const stopFullScreenSync = window.cowooDesktop?.onMacFullScreen((fullScreen) => {
    document.documentElement.classList.toggle('mac-full-screen', fullScreen)
  })
  import.meta.hot?.dispose(() => stopFullScreenSync?.())

  const route = new URLSearchParams(location.search).get('window')
  const snapWindow = route === 'screen-snap-overlay' || route === 'screen-snap-panel'
  const auxiliary = snapWindow || route === 'tcc-guide'
  const offLanguage = auxiliary
    ? window.cowooDesktop?.screenSnap.onLanguage((locale) => {
        document.documentElement.lang = locale
        void rendererI18n.changeLanguage(locale)
      })
    : undefined
  import.meta.hot?.dispose(() => offLanguage?.())
  const { language, setLanguage } = useUiShellStore.getState()
  await setLanguage(language)
  createRoot(container, snapWindow ? { onUncaughtError: onSnapRenderError } : undefined).render(
    <I18nextProvider i18n={rendererI18n}>
      <LucideProvider strokeWidth={1.5}>
        {auxiliary ? (
          <ScreenSnapWindow route={route} />
        ) : (
          <>
            <ScreenSnapMainBridge />
            <App />
          </>
        )}
      </LucideProvider>
    </I18nextProvider>
  )
}
