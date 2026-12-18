import { t } from './i18n.svelte'
const ALPHA = 'ACDEFGHJKLMNPQRTUVWXY34679'

export function rid(n = 8): string {
  let s = ''
  for (let i = 0; i < n; i++) s += ALPHA[(Math.random() * ALPHA.length) | 0]
  return s
}

export const short = (h: string, a = 6, b = 4) =>
  h.length <= a + b + 2 ? h : `${h.slice(0, a)}…${h.slice(-b)}`

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

export function buzz(ms: number | number[] = 12) {
  try {
    navigator.vibrate?.(ms as number)
  } catch {
    /* not supported, fine */
  }
}

export const AVATARS = ['🐸', '🎒', '🏓', '🍭', '🪀', '🧃', '🛼', '🪁', '🎈', '🧢', '🍄', '⚡']

export const FAKE_HANDLES = [
  'ribbit42', 'padlord', 'mosskid', 'wartsy', 'hopscotch', 'gilly',
  'bogboy', 'croakette', 'tadpole9', 'slimeqz', 'nettle', 'puddles',
  'marshy', 'zerofrog', 'greenbean', 'skipper',
]

export const pick = <T,>(a: T[]): T => a[(Math.random() * a.length) | 0]

export function timeAgo(ts: number): string {
  const s = Math.max(1, Math.floor((Date.now() - ts) / 1000))
  if (s < 60) return t('{n}s ago', { n: s })
  const m = Math.floor(s / 60)
  if (m < 60) return t('{n}m ago', { n: m })
  const h = Math.floor(m / 60)
  if (h < 24) return t('{n}h ago', { n: h })
  return t('{n}d ago', { n: Math.floor(h / 24) })
}


/** the large card of the gallery and the card screen: as wide as the phone allows, at most 300px */
export const bigCardWidth = () => Math.min(300, (typeof innerWidth === 'number' ? innerWidth : 360) - 72)

/**
 * a typed card number against a token id, the way the cards show it: "549", "0549" and "#0549" all find #0549.
 * Leading zeros narrow it like on the card: "05" finds #0500 to #0599, "0042" only #0042
 */
export function idMatches(id: number, typed: string): boolean {
  const q = typed.trim().replace(/^#/, '')
  if (!/^\d+$/.test(q)) return false
  return String(id).startsWith(q) || String(id).padStart(4, '0').startsWith(q)
}

/** block explorers by chain id. A local hardhat chain has none, so its txs get no link */
const EXPLORERS: Record<number, string> = { 1: 'https://etherscan.io', 11155111: 'https://sepolia.etherscan.io' }

/** the explorer page of a tx, or null where there's no explorer (or no hash) */
export function txUrl(chainId: number, hash: string | undefined): string | null {
  const base = EXPLORERS[chainId]
  return base && hash && /^0x[0-9a-fA-F]{64}$/.test(hash) ? `${base}/tx/${hash}` : null
}

/** the explorer page of a contract, or null where there's no explorer */
export function addressUrl(chainId: number, address: string): string | null {
  const base = EXPLORERS[chainId]
  return base ? `${base}/address/${address}` : null
}
