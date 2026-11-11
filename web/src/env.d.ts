/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** which sdk/src/deployments/<name>.json this build talks to, `local` when unset */
  readonly VITE_DEPLOYMENT?: string
}

/** this build's id, see vite.config.ts */
declare const __BUILD__: string
