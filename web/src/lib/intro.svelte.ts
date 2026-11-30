/**
 * The tour shows once per phone. Kept in localStorage next to the wallet: a private window or cleared site data shows
 * it again, which is fine. Bump the version to show a new tour to everyone
 */
const KEY = 'swaptoad.intro.v1'

function stored(): boolean {
  try {
    return localStorage.getItem(KEY) !== null
  } catch {
    // no storage: don't nag on every start
    return true
  }
}

/** App shows the tour while this is false */
export const INTRO = $state({ seen: stored() })

export function markIntroSeen(): void {
  INTRO.seen = true
  try {
    localStorage.setItem(KEY, String(Date.now()))
  } catch {
    /* nothing to keep it in */
  }
}

/** "how it works" on the Me screen: the tour once more */
export function resetIntro(): void {
  INTRO.seen = false
  try {
    localStorage.removeItem(KEY)
  } catch {
    /* nothing to reset */
  }
}
