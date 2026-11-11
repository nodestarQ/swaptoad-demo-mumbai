/**
 * Update notices. Two small files next to the app, both served by nginx straight from disk, so they answer even
 * while the relayer restarts:
 *
 *   status.json   { "maintenance": "text" } while an update is under way. deploy/deploy.sh writes it before the
 *                 swap and removes it after. No file, no notice
 *   version.json  { "build": "…" }, written by every build (vite.config.ts). A phone running another build gets
 *                 a "new version, reload" notice
 *
 * Every phone fetches the same two files, so the polling says nothing about anyone.
 */
const EVERY_MS = 20_000

export const U = $state<{ maintenance: string | null; newVersion: boolean }>({ maintenance: null, newVersion: false })

const at = (file: string) => `${import.meta.env.BASE_URL}${file}`

async function json(file: string): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetch(at(file), { cache: 'no-store' })
    if (!res.ok) return null
    return (await res.json()) as Record<string, unknown>
  } catch {
    return null
  }
}

async function check() {
  const status = await json('status.json')
  const m = status?.maintenance
  U.maintenance = typeof m === 'string' && m ? m : m ? 'We are updating swaptoad right now.' : null
  // the dev server has no version.json, and its build id changes on every restart anyway
  if (import.meta.env.PROD) {
    const v = await json('version.json')
    if (typeof v?.build === 'string') U.newVersion = v.build !== __BUILD__
  }
}

let started = false
export function watchStatus() {
  if (started || typeof window === 'undefined') return
  started = true
  check()
  setInterval(check, EVERY_MS)
  // a phone coming back from the lock screen checks right away
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') check()
  })
}
