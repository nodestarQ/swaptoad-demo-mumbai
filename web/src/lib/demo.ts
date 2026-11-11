/**
 * dev only: a made up binder for store.enterDemo. Some of everything a player can end up with: every rarity and
 * variant, doubles, one card on offer, Flies on the way and an unopened gift link. None of it exists on any chain
 */
import type { CardRecord, EventStats, FlyRecord, MemberInfo, OfferRecord, WalletState } from '@swaptoad/sdk'
import { CATALOGUE, type Rarity, type Variant } from './pool'

const WEI = 10n ** 18n
const MIN = 60_000

// hardhat's public test words: valid, so screens that read them work, and known to hold nothing of value
const WORDS = 'test test test test test test test test test test test junk'

/** the first copy of a design in a variant, `n` copies on from it */
function token(rarity: Rarity, variant: Variant, nth = 0, copy = 0): number {
  const fit = CATALOGUE.filter((c) => c.rarity === rarity && c.variant === variant && c.serial === 1)
  return fit[nth % fit.length].tokenId + copy
}

let n = 0
const hex = () => `0x${(++n).toString(16).padStart(8, '0')}${'d3m0'.repeat(14)}`

function card(tokenId: number, via: CardRecord['via'], ago: number, lockIndex?: number): CardRecord {
  return { id: hex(), tokenId, keyIndex: 1, nonce: String(n), status: 'owned', via, at: Date.now() - ago * MIN, lockIndex }
}

export function demoBinder(): { state: WalletState; member: MemberInfo; stats: EventStats } {
  n = 0
  const locked = card(token('uncommon', 'standard', 2), 'lock', 30, 1)
  const cards: CardRecord[] = [
    card(token('epic', 'foil', 0), 'pack', 5),
    card(token('rare', 'ultra', 1), 'swap', 12),
    card(token('rare', 'standard', 3), 'pack', 20),
    card(token('rare', 'fullart', 4), 'gift', 26),
    locked,
    card(token('uncommon', 'foil', 0), 'pack', 40),
    card(token('uncommon', 'standard', 5), 'pack', 55),
    card(token('uncommon', 'standard', 5, 1), 'swap', 58),
    card(token('common', 'ultra', 7), 'pack', 70),
    card(token('common', 'fullart', 2), 'pack', 80),
    card(token('common', 'foil', 11), 'pack', 90),
    ...[0, 3, 6, 9, 12, 14].map((d, i) => card(token('common', 'standard', d), i % 3 ? 'pack' : 'swap', 100 + i * 15)),
    card(token('common', 'standard', 0, 1), 'pack', 220),
  ]
  const flies: FlyRecord[] = [
    { id: hex(), amount: String(45n * WEI), keyIndex: 0, nonce: '1', status: 'owned', via: 'change', at: Date.now() - 5 * MIN },
    // the last pack's refund, still on the way
    { id: hex(), amount: String(15n * WEI), keyIndex: 0, nonce: '2', status: 'pending', via: 'refund', at: Date.now() - MIN / 2, pre: '1' },
  ]
  const offers: OfferRecord[] = [
    {
      id: hex(),
      lockCardId: locked.id,
      listingTokenId: locked.tokenId,
      paymentTokenId: token('rare', 'standard', 0),
      expiry: Math.floor(Date.now() / 1000) + 20 * 3600,
      payload: 'demo',
      status: 'open',
      at: Date.now() - 30 * MIN,
      market: true,
    },
  ]
  const state: WalletState = {
    v: 1,
    mnemonic: WORDS,
    profile: { handle: 'pretend toad', avatar: '🐸' },
    counters: { key: 2, nonce: 40, lock: 2, invite: 2 },
    cards,
    flies,
    offers,
    swaps: [
      { at: Date.now() - 12 * MIN, gave: token('common', 'standard', 4), got: cards[1].tokenId, with: 'a stranger', role: 'taker' },
      { at: Date.now() - 58 * MIN, gave: token('common', 'standard', 8), got: cards[7].tokenId, with: 'a friend', role: 'maker' },
    ],
    gifts: [{ id: hex(), payload: 'demo', tokenId: 0, flies: String(10n * WEI), status: 'open', at: Date.now() - 15 * MIN }],
  }
  const member: MemberInfo = {
    tier: 'tier1',
    isAdmin: false,
    surveyDone: false,
    invitesUsed: 1,
    invitesAllowed: 2,
    fliesOwed: 0n,
    joinedAt: Math.floor(Date.now() / 1000) - 4 * 3600,
    invitedBy: '0x000000000000000000000000000000000000dEaD',
  }
  const stats: EventStats = { stocked: 1060, memberCount: 214, cutoff: 0, withdrawOpen: false, chainNow: Math.floor(Date.now() / 1000) }
  return { state, member, stats }
}
