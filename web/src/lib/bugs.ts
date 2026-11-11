/**
 * Bug reports go to X: a post to @warptoad_xyz, pre-filled with where it happened and the last error, so people
 * only have to say what they did. Nothing private goes in: no address, no words, no card ids
 */
import { R } from './router.svelte'

export const X_HANDLE = 'warptoad_xyz'

// the last error toast, the report quotes it
let lastError: string | null = null
export const noteError = (text: string) => (lastError = text)

/** the screen without its payload: offer, gift and invite links carry keys after the second slash */
const screen = () => R.path.split('/').slice(0, 2).join('/') || '/'

export function bugPostUrl(error = lastError): string {
  const lines = [
    `@${X_HANDLE} found a bug in swaptoad 🐛`,
    '',
    'What I did: ',
    '',
    `Screen: #${screen()}`,
    ...(error ? [`Error: "${error.length > 110 ? `${error.slice(0, 110)}…` : error}"`] : []),
  ]
  // x.com's web intent, docs.x.com/x-for-websites/post-button/guides/web-intent
  return `https://x.com/intent/tweet?text=${encodeURIComponent(lines.join('\n'))}`
}
