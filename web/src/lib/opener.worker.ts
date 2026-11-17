/**
 * Trial decryption for the toad address inbox, off the main thread: every message gets tried, thousands after a
 * restore, see sdk/src/inbox.ts. Only the decryption runs here, the checks against the tree stay with the wallet
 */
import { openNote, type ViewKeys } from '@swaptoad/sdk/pq'
import type { Hex } from 'viem'

self.onmessage = (e: MessageEvent<{ id: number; messages: Hex[]; keys: ViewKeys }>) => {
  const { id, messages, keys } = e.data
  try {
    postMessage({ id, notes: messages.map((m) => openNote(m, keys)) })
  } catch (err) {
    postMessage({ id, error: String(err) })
  }
}
