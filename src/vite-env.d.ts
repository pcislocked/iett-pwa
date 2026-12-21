/// <reference types="vite/client" />

declare const __APP_VERSION__: string

interface RuntimeConfig {
  cartoApiKey?: string
}

interface EarlyHomeBundleHandle {
  url: string
  key: string
  controller: AbortController
  promise: Promise<Response>
  sentWallMs: number
  sentPerfMs: number
}

interface Window {
  __RUNTIME_CONFIG__?: RuntimeConfig
  __IETT_EARLY_BUNDLE__?: EarlyHomeBundleHandle
}
