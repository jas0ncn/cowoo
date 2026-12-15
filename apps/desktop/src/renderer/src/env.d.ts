/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_COWOO_WEB_MODE?: string
  readonly VITE_COWOO_VERSION: string
  readonly VITE_COWOO_COMMIT: string
  readonly VITE_COWOO_BUILD_TIME: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
