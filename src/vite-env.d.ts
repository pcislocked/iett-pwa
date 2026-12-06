/// <reference types="vite/client" />

declare const __APP_VERSION__: string

interface RuntimeConfig {
  cartoApiKey?: string
}

interface Window {
  __RUNTIME_CONFIG__?: RuntimeConfig
}
