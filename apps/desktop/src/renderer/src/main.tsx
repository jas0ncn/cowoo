import { LucideProvider } from 'lucide-react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { App } from './App.js'
import { rendererI18n } from './i18n/renderer-i18n.js'
import { installWebDesktopShimIfNeeded } from './lib/web-desktop-shim.js'
import { useUiShellStore } from './state/ui-shell-store.js'
import './styles/app.css'

const container = document.getElementById('root')

if (container) {
  installWebDesktopShimIfNeeded()
  const stopFullScreenSync = window.cowooDesktop?.onMacFullScreen((fullScreen) => {
    document.documentElement.classList.toggle('mac-full-screen', fullScreen)
  })
  import.meta.hot?.dispose(() => stopFullScreenSync?.())

  const { language, setLanguage } = useUiShellStore.getState()
  await setLanguage(language)
  createRoot(container).render(
    <I18nextProvider i18n={rendererI18n}>
      <LucideProvider strokeWidth={1.5}>
        <App />
      </LucideProvider>
    </I18nextProvider>
  )
}
