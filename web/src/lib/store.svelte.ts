/**
 * The app's state. The wallet itself lives in the sdk (SwaptoadWallet), this file keeps a reactive copy for the
 * screens, persists it to localStorage and wraps every chain action with the busy overlay and error toast.
 *
 * localStorage holds the mnemonic in plain text. Demo trade-off: export it from the Me screen, and anyone with
 * this phone unlocked can too
 */
import { LANG, t } from './i18n.svelte'
import {
  decodeAnswers,
  PENDING_SHOWN_MS,
  decodeInvite,
  type Answer,
  type Survey,
  gachaAbi,
  warptoadAbi,
  httpFeed,
  badgeById,
  liveBadges,
  badgeProgress,
  httpBadges,
  httpInbox,
  httpRegistry,
  type BadgeDef,
  httpShop,
  parseAddress,
  type Bundle,
  httpSubmitter,
  newMnemonic,
  newWalletState,
  rpcClient,
  SwaptoadWallet,
  type CardRecord,
  type EventStats,
  type GiftRecord,
  type MemberInfo,
  type WalletState,
} from '@swaptoad/sdk'
import type { BatchStatus, Deployment, InviteCode, InviteTier, MarketListing, NoteTable, RebuildProgress } from '@swaptoad/sdk'
import { noteError } from './bugs'
import type { Prover } from '@swaptoad/sdk'
import { workerOpener } from './opener'

// which chain this build talks to: VITE_DEPLOYMENT=sepolia at build time picks sdk/src/deployments/sepolia.json
const DEPLOYMENTS = import.meta.glob<Deployment>('../../../sdk/src/deployments/*.json', { eager: true, import: 'default' })
const NAME = import.meta.env.VITE_DEPLOYMENT ?? 'local'
const picked = DEPLOYMENTS[`../../../sdk/src/deployments/${NAME}.json`]
if (!picked) throw new Error(`no deployment "${NAME}", run its deploy first (sdk/src/deployments/${NAME}.json)`)
export const deployment = picked
// one wallet per deployment: a fresh local chain means fresh contracts, old notes would point nowhere
// the gacha address alone isn't enough: a fresh hardhat chain puts it at the same address every time
const KEY = `swaptoad.wallet.v1.${deployment.contracts.gacha.toLowerCase()}${deployment.deployId ? `.${deployment.deployId}` : ''}`
export const RULES = { tier1Base: 2, surveyInvites: 2, signupsPerPull: 2 } as const
/** the gacha's Flies constants, for display. The contract and the shop are what count */
export const FLIES = { join: 30, invite: 7.5, pack: 30, refund: 15 } as const
const WEI = 10n ** 18n

type Busy = { title: string; sub: string; proving: boolean; since: number }

export const S = $state<{
  wallet: WalletState | null
  member: MemberInfo | null
  stats: EventStats | null
  busy: Busy | null
  toast: { text: string; bad: boolean } | null
  lastProofMs: number
  isolated: boolean
  /** the binder being rebuilt from the chain, see rebuildWallet */
  scan: { label: string; pct: number } | null
  /** dev only: a pretend binder is on screen, see enterDemo */
  demo: boolean
}>({
  demo: false,
  wallet: load(),
  member: null,
  stats: null,
  busy: null,
  toast: null,
  lastProofMs: 0,
  scan: null,
  isolated: typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated,
})

function load(): WalletState | null {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return null
    const w = JSON.parse(raw) as WalletState
    return w?.v === 1 ? w : null
  } catch {
    return null
  }
}

function persist(w: WalletState | null) {
  try {
    if (w) localStorage.setItem(KEY, JSON.stringify(w))
    else localStorage.removeItem(KEY)
  } catch {
    /* private mode: the wallet works until the tab closes */
  }
}

// ---------- the sdk wallet ----------

const client = rpcClient(`${location.origin}/rpc`)
const submitter = httpSubmitter(`${location.origin}/relay`)
const shop = httpShop(`${location.origin}/relay`)
// the relayer's per block feed: tree, spent notes, stats and our membership without one chain call per phone.
// When it fails the wallet reads the chain itself for a while
const feed = httpFeed(`${location.origin}/relay`)
// the toad address inbox: every message, tried on this phone. And the registry of everyone's address keys
const inbox = httpInbox(`${location.origin}/relay`)
const registry = httpRegistry(`${location.origin}/relay`)
const badgeDesk = httpBadges(`${location.origin}/relay`)

let prover: Promise<Prover> | null = null
let bb: { lastMs: number } | null = null
/** bb.js and the circuit are a few MB, load them the first time a proof is needed */
function getProver(): Promise<Prover> {
  prover ??= import('@swaptoad/sdk/prover').then(async ({ BbProver }) => {
    const p = await BbProver.create()
    bb = p
    return p
  })
  return prover
}

let W: SwaptoadWallet | null = null

function attach(state: WalletState) {
  W = new SwaptoadWallet({
    deployment,
    client,
    submitter,
    shop,
    feed,
    inbox,
    openMessages: workerOpener,
    badges: badgeDesk,
    prover: getProver,
    state,
    onChange: (s) => {
      // a fresh object every time, so svelte sees the change
      S.wallet = JSON.parse(JSON.stringify(s))
      persist(s)
    },
  })
  S.wallet = JSON.parse(JSON.stringify(state))
  S.member = null
  persist(state)
  refresh()
}

if (S.wallet) attach(S.wallet)

export function wallet(): SwaptoadWallet {
  if (S.demo) throw new Error(t('This is the pretend binder: nothing goes on chain here.'))
  if (!W) throw new Error('no wallet on this phone yet')
  return W
}

export const hasWallet = () => !!S.wallet

export function createWallet(profile: { handle: string; avatar: string }) {
  attach(newWalletState(newMnemonic(), profile))
}

export function importWallet(mnemonic: string, profile: { handle: string; avatar: string }) {
  attach(newWalletState(mnemonic, profile))
}

export function forgetWallet() {
  // in the pretend binder this only leaves it: the real wallet must not go with it
  if (S.demo) return leaveDemo()
  W = null
  S.wallet = null
  S.member = null
  persist(null)
}

// ---------- the pretend binder, dev only ----------

/** the real wallet while the pretend one is on screen */
let stash: { W: SwaptoadWallet | null; wallet: WalletState | null; member: MemberInfo | null; stats: EventStats | null } | null = null

/**
 * shows a made up binder the way a player sees it, for working on the screens without a chain. The real wallet
 * steps aside: W is null, so every chain read (refresh, resync, fill checks) skips, and nothing gets persisted.
 * Every action ends at wallet(), which says it's pretend. A reload brings the real wallet back as well
 */
export function enterDemo(state: WalletState, member: MemberInfo, stats: EventStats) {
  if (!import.meta.env.DEV) return
  if (!S.demo) stash = { W, wallet: S.wallet, member: S.member, stats: S.stats }
  W = null
  S.wallet = state
  S.member = member
  S.stats = stats
  S.demo = true
}

export function leaveDemo() {
  if (!S.demo || !stash) return
  W = stash.W
  S.wallet = stash.wallet
  S.member = stash.member
  S.stats = stash.stats
  stash = null
  S.demo = false
  refresh()
}

// ---------- invites, before there is a wallet ----------

export type InviteCheck = { ok: true; tier: 'tier1' | 'tier2'; inviter: string; staff: boolean } | { ok: false; why: string }

/** what an invite would give, read straight from the gacha so a broken code fails before anything is created */
export async function inspectInvite(payload: string): Promise<InviteCheck> {
  let invite
  try {
    invite = decodeInvite(payload)
  } catch {
    return { ok: false, why: t("That's not a swaptoad invite.") }
  }
  const g = { address: deployment.contracts.gacha, abi: gachaAbi } as const
  try {
    const [inviter, used, cutoff] = await Promise.all([
      client.readContract({ ...g, functionName: 'inviterOf', args: [invite.code, invite.tier, invite.signature] }),
      client.readContract({ ...g, functionName: 'codeUsed', args: [invite.code] }),
      client.readContract({ ...g, functionName: 'cutoff' }),
    ])
    if (used) return { ok: false, why: t('Someone already used that code.') }
    if (cutoff !== 0n && BigInt(Math.floor(Date.now() / 1000)) >= cutoff) return { ok: false, why: t('Sign-ups are closed.') }
    if (await client.readContract({ ...g, functionName: 'isAdmin', args: [inviter] })) {
      return { ok: true, tier: invite.tier === 1 ? 'tier1' : 'tier2', inviter, staff: true }
    }
    if (invite.tier !== 2) return { ok: false, why: t("That code's owner isn't in the event.") }
    const [m, allowed] = await Promise.all([
      client.readContract({ ...g, functionName: 'members', args: [inviter] }),
      client.readContract({ ...g, functionName: 'invitesAllowed', args: [inviter] }),
    ])
    if (m[0] === 0) return { ok: false, why: t("That code's owner isn't in the event.") }
    if (m[2] >= allowed) return { ok: false, why: t('Whoever made that code ran out of invites.') }
    return { ok: true, tier: 'tier2', inviter, staff: false }
  } catch (e) {
    return { ok: false, why: humanize(e) }
  }
}

// ---------- views over the wallet ----------

export const owned = (): CardRecord[] => S.wallet?.cards.filter((c) => c.status === 'owned') ?? []
export const isLocked = (c: CardRecord) => c.lockIndex !== undefined
/** spendable Flies in wei, from the reactive copy */
export const fliesBalance = (): bigint =>
  (S.wallet?.flies ?? []).filter((f) => f.status === 'owned').reduce((n, f) => n + BigInt(f.amount), 0n)
/** Flies the shop still owes us for packs, wei */
export const fliesPending = (): bigint =>
  (S.wallet?.flies ?? [])
    .filter((f) => f.status === 'pending' && Date.now() - f.at < PENDING_SHOWN_MS)
    .reduce((n, f) => n + BigInt(f.amount), 0n)
export const PACK_WEI = BigInt(FLIES.pack) * 10n ** 18n
/** what a spend can use: our notes plus invite rewards, which the wallet claims on the way. Wei */
export const fliesSpendable = (): bigint => fliesBalance() + (S.member?.fliesOwed ?? 0n)
/** "7.5" */
export const fmtFlies = (wei: bigint) => (Number((wei * 10n) / WEI) / 10).toString()
/** packs the Flies we have, plus invite rewards waiting to be claimed, pay for */
export const packsLeft = () => Number((fliesBalance() + (S.member?.fliesOwed ?? 0n)) / PACK_WEI)
/** something the background poll has to watch: open offers of ours, or a refund on its way */
export const waiting = () =>
  !!S.wallet?.offers.some((o) => o.status === 'open') ||
  fliesPending() > 0n ||
  !!S.wallet?.gifts?.some((g) => g.status === 'open') ||
  // a tx we lost track of: its notes come in as soon as the tree has them
  !!S.wallet?.expected?.length ||
  oldRefundDue()

// refunds pending for longer than PENDING_SHOWN_MS (a failed refund the shop retries later): once a minute is enough
let lastOldCheck = 0
function oldRefundDue(): boolean {
  if (Date.now() - lastOldCheck < 60_000) return false
  const old = (S.wallet?.flies ?? []).some((f) => f.status === 'pending' && f.via === 'refund' && Date.now() - f.at >= PENDING_SHOWN_MS)
  if (old) lastOldCheck = Date.now()
  return old
}
export const openOffers = () => S.wallet?.offers.filter((o) => o.status === 'open') ?? []

export async function refresh() {
  if (!W) return
  try {
    const [member, stats] = await Promise.all([W.member(), W.stats()])
    S.member = member
    S.stats = stats
  } catch (e) {
    console.warn('refresh failed', e)
    if (!S.toast) toast(humanize(e), true)
  }
}

/**
 * the binder against the chain: drops cards and Flies that already moved (a tx that landed while the app thought it
 * failed), adds what a tx we lost track of left us. `quiet` is the automatic one on start, it only speaks up if
 * something changed
 */
export async function resync(quiet = false): Promise<void> {
  if (!W) return
  try {
    const { gone, found } = await W.resync()
    const parts = [found && t('{n} came in', { n: found }), gone && t('{n} had already moved', { n: gone })].filter(Boolean)
    if (parts.length) toast(t('Binder updated: {what}', { what: parts.join(t(', ')) }))
    else if (!quiet) toast(t('All in sync with the chain'))
  } catch (e) {
    console.warn('resync failed', e)
    if (!quiet) toast(humanize(e), true)
  }
}

const SCAN_STEP: Record<RebuildProgress['phase'], { label: string; from: number; to: number }> = {
  inbox: { label: 'Opening messages to your toad address', from: 0.05, to: 0.1 },
  roots: { label: 'Finding your flies', from: 0.1, to: 0.2 },
  follow: { label: 'Following your packs and trades', from: 0.2, to: 0.85 },
  leftovers: { label: 'Looking for gifts you opened', from: 0.85, to: 1 },
}

/**
 * the whole binder from the 12 words and the public chain, see sdk/src/rebuild.ts: after a restore, or when someone
 * taps resync. Everyone downloads the same table and the phone does the rest, so nothing tells the server what's
 * ours. S.scan drives the progress bar
 */
export async function rebuildWallet(): Promise<void> {
  if (!W || S.scan) return
  S.scan = { label: t('Downloading the chain'), pct: 0.02 }
  try {
    const table = await relay<NoteTable>('/notes')
    let best = 0.05
    const { added } = await W.rebuild(table, (p) => {
      const step = SCAN_STEP[p.phase]
      // a second pass can start a phase over, the bar never goes back
      best = Math.max(best, step.from + (step.to - step.from) * (p.total ? Math.min(1, p.done / p.total) : 0))
      S.scan = { label: t(step.label), pct: best }
    })
    const { gone } = await W.resync()
    const parts = [added && (added === 1 ? t('found 1 note') : t('found {n} notes', { n: added })), gone && t('{n} had already moved', { n: gone })].filter(Boolean)
    toast(parts.length ? t('Binder updated: {what}', { what: parts.join(t(', ')) }) : t('All in sync with the chain'))
  } catch (e) {
    console.warn('rebuild failed', e)
    toast(humanize(e), true)
  } finally {
    S.scan = null
  }
}

/** maker side: poll for fills of our locks, and for the shop's refunds. Returns the swaps and the Flies that came in */
type Checked = { swaps: Awaited<ReturnType<SwaptoadWallet['refresh']>>; flies: bigint; gifts: GiftRecord[] }

/** maker side: fills of our locks, the shop's refunds, and gift links someone opened */
export async function checkFills(): Promise<Checked> {
  if (!W) return { swaps: [], flies: 0n, gifts: [] }
  try {
    const before = W.fliesBalance()
    const swaps = await W.refresh()
    const gifts = await W.refreshGifts()
    return { swaps, flies: W.fliesBalance() - before, gifts }
  } catch (e) {
    console.warn('fill check failed', e)
    return { swaps: [], flies: 0n, gifts: [] }
  }
}

// ---------- the toad address, see sdk/src/address.ts ----------

export const toadAddress = (): string => wallet().toadAddress()

let registered = false
/** puts our address keys up in the registry, once per app start. The Receive screen calls it */
export async function registerAddress(): Promise<void> {
  if (registered || !W) return
  await registry.register(W.toadBundle())
  registered = true
}

/** a typed or scanned toad address, or a link to one: the address, or null */
export function addressFrom(text: string): string | null {
  const t = text.trim()
  const m = /toad1[0-9a-z]+/i.exec(t)
  if (!m) return null
  try {
    parseAddress(m[0])
    return m[0].toLowerCase()
  } catch {
    return null
  }
}

/** the keys behind an address, from the registry. Every bundle comes down and gets matched here */
export async function lookupAddress(address: string): Promise<Bundle | null> {
  return registry.lookup(address)
}

/** sends Flies to a toad address: one proof, the recipient does nothing */
export async function sendToAddress(to: Bundle, amount: bigint): Promise<boolean> {
  const done = await run(
    t('Sending'),
    t('one proof, then it shows up on their phone'),
    async () => {
      await wallet().sendFlies(to, amount)
      return true
    },
    true,
  )
  return done === true
}

/** one of our plain cards to a toad address */
export async function sendCardToAddress(to: Bundle, cardId: string): Promise<boolean> {
  const done = await run(
    t('Sending'),
    t('one proof, then it shows up on their phone'),
    async () => {
      await wallet().sendCard(to, cardId)
      return true
    },
    true,
  )
  return done === true
}

export type BadgeRow = { badge: BadgeDef; have: number; need: number; claimed: boolean }

/** every badge, how far along and whether it's paid. From the wallet's records, the demo binder too */
export function badgeRows(): BadgeRow[] {
  const w = S.wallet
  if (!w) return []
  const held = w.cards.filter((c) => c.status !== 'pending').map((c) => c.tokenId)
  return liveBadges().map((badge) => ({ badge, ...badgeProgress(badge, held, deployment.totalSupply), claimed: !!w.badges?.[badge.id] }))
}

/** Flies from every badge this wallet got paid for, past weeks too */
export function badgeFliesEarned(): number {
  return Object.keys(S.wallet?.badges ?? {}).reduce((n, id) => n + (badgeById(Number(id))?.flies ?? 0), 0)
}

/** done but not paid yet */
export const badgesReady = () => badgeRows().filter((r) => !r.claimed && r.have >= r.need).length

/** one proof on this phone, the relayer pays the badge's Flies. True when it worked */
export async function claimBadge(id: number): Promise<boolean> {
  const row = badgeRows().find((r) => r.badge.id === id)
  if (!row) return false
  const done = await run(t('Earning your badge'), t("one proof, the server won't learn which cards"), () => wallet().claimBadge(id), true)
  if (!done) return false
  toast(`${row.badge.emoji} ${t(row.badge.name)}! +${row.badge.flies} 🪰`)
  return true
}

let inboxBusy = false
/** what came in at our toad address since the last look. Quiet: errors only go to the console */
export async function checkInbox(): Promise<{ flies: bigint; cards: number[] }> {
  const none = { flies: 0n, cards: [] as number[] }
  if (!W || inboxBusy) return none
  inboxBusy = true
  try {
    const got = await W.refreshInbox()
    let flies = 0n
    const cards: number[] = []
    for (const r of got) {
      if ('tokenId' in r) cards.push(r.tokenId)
      else flies += BigInt(r.amount)
    }
    return { flies, cards }
  } catch (e) {
    console.warn('inbox check failed', e)
    return none
  } finally {
    inboxBusy = false
  }
}

// ---------- staff views, all public chain data ----------

// ---------- the market, see sdk/src/market.ts ----------

async function relay<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${location.origin}/relay${path}`, init)
  const out = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(out.error ?? `the relayer said ${res.status}`)
  return out as T
}

// ---------- batch links, see sdk/src/batch.ts ----------

const json = (data: unknown): RequestInit => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) })
const batchesKey = () => `swaptoad.batches.${wallet().address.toLowerCase()}`

/** the batch links made on this phone, newest first. Only their ids: the relayer has the rest */
export function myBatches(): string[] {
  try {
    return JSON.parse(localStorage.getItem(batchesKey()) ?? '[]')
  } catch {
    return []
  }
}

/** staff: signs `n` codes on this phone and gives them to the relayer behind one link */
export async function makeBatch(n: number, tier: InviteTier): Promise<BatchStatus> {
  // the same staff words on another phone may have put the next codes into a batch of their own: then the
  // relayer refuses them, and the next n are signed
  for (let round = 0; ; round++) {
    const codes: InviteCode[] = []
    for (let i = 0; i < n; i++) codes.push(await wallet().adminInvite(tier))
    const hide = () => {
      try {
        localStorage.setItem(`${batchesKey()}.codes`, JSON.stringify([...batchCodes(), ...codes.map((c) => c.index)]))
      } catch {
        /* they show up in the codes list then, still work */
      }
    }
    try {
      const made = await relay<BatchStatus>('/batch', json({ codes: codes.map((c) => c.payload) }))
      hide()
      try {
        localStorage.setItem(batchesKey(), JSON.stringify([made.id, ...myBatches()].slice(0, 50)))
      } catch {
        /* only the list on this phone is lost, the link works */
      }
      return made
    } catch (e) {
      if (round >= 4 || !/another batch|used already/.test(String(e))) throw e
      // maybe in another phone's link: not shown here either
      hide()
    }
  }
}

/** the code indexes that went into batch links: the codes screen leaves them out of its list */
export function batchCodes(): number[] {
  try {
    return JSON.parse(localStorage.getItem(`${batchesKey()}.codes`) ?? '[]')
  } catch {
    return []
  }
}

export const batchStatus = (id: string) => relay<BatchStatus>(`/batch/${id}`)

export async function closeBatch(id: string): Promise<BatchStatus> {
  return relay<BatchStatus>(`/batch/${id}/close`, json({ signature: await wallet().signBatchClose(id) }))
}

/**
 * someone opened a batch link: one code from it. The phone keeps a random id per link, so asking again (a reload,
 * a lost answer) gets the same code back
 */
export async function takeBatch(id: string): Promise<string> {
  const k = `swaptoad.batch.${id}`
  let holder: string | null = null
  try {
    holder = localStorage.getItem(k)
  } catch {
    /* private mode: a fresh id each time, still works */
  }
  if (!holder) {
    holder = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(12)))).replace(/\+/g, '-').replace(/\//g, '_')
    try {
      localStorage.setItem(k, holder)
    } catch {
      /* see above */
    }
  }
  return (await relay<{ payload: string }>(`/batch/${id}/take`, json({ holder }))).payload
}

/** what's on the market right now. Gone listings simply aren't in it */
export async function marketList(): Promise<MarketListing[]> {
  return (await relay<{ listings: MarketListing[] }>('/market')).listings
}

/** puts one of our open offers on the market too, without our name. No proof, just a signature */
export async function marketPost(offerId: string): Promise<void> {
  const post = await wallet().marketPost(offerId)
  await relay('/market', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(post) })
  wallet().markListed(offerId)
}

/** we opened a listing: the others see "someone's going for it" for a bit. Blocks nobody, so failing is fine */
export function marketPeek(id: string) {
  relay('/market/peek', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }) }).catch(() => {})
}

export type ShopStats = { total: number; free: number; reserved: number; sold: number }

export async function shopStats(): Promise<ShopStats | null> {
  try {
    const res = await fetch(`${location.origin}/relay/shop`)
    return res.ok ? await res.json() : null
  } catch {
    return null
  }
}

export type Joiner = { address: string; tier: 'tier1' | 'tier2'; invitedBy: string; block: bigint }

export type SurveyResponse = { member: string; block: bigint; tx: string; survey: Survey; answers: Answer[] }

/** every survey answered so far, straight from the SurveyCompleted events. Unreadable ones are skipped */
export async function adminSurvey(): Promise<SurveyResponse[]> {
  const logs = await client.getContractEvents({
    address: deployment.contracts.gacha,
    abi: gachaAbi,
    eventName: 'SurveyCompleted',
    fromBlock: BigInt(deployment.deployBlock),
  })
  const out: SurveyResponse[] = []
  for (const l of logs) {
    try {
      out.push({ member: l.args.member!, block: l.blockNumber, tx: l.transactionHash, ...decodeAnswers(l.args.answers!) })
    } catch (e) {
      console.warn('unreadable survey answers', l.transactionHash, e)
    }
  }
  return out
}

export async function adminRoster(): Promise<Joiner[]> {
  const logs = await client.getContractEvents({
    address: deployment.contracts.gacha,
    abi: gachaAbi,
    eventName: 'Joined',
    fromBlock: BigInt(deployment.deployBlock),
  })
  return logs
    .map((l) => ({
      address: l.args.member!,
      invitedBy: l.args.invitedBy!,
      tier: (l.args.tier === 1 ? 'tier1' : 'tier2') as Joiner['tier'],
      block: l.blockNumber,
    }))
    .reverse()
}

/** every shielded tx spends 4 nullifiers, fakes included. Locks, fills, cancels, withdrawals: they all look alike */
export async function shieldedTxCount(): Promise<number> {
  const logs = await client.getContractEvents({
    address: deployment.contracts.warptoad,
    abi: warptoadAbi,
    eventName: 'Nullified',
    fromBlock: BigInt(deployment.deployBlock),
  })
  return Math.floor(logs.length / 4)
}

export type TokenWhere = 'pool' | 'shielded' | 'out'
export type PoolView = { where: TokenWhere[]; block: number; synced: boolean }

const WHERE: Record<string, TokenWhere> = { p: 'pool', s: 'shielded', o: 'out' }

/**
 * where each token is: still in the gacha, a private note in Warptoad, or withdrawn to some address. The relayer
 * keeps that from the cards' Transfer logs, so this is one small request and no chain reads
 */
export async function adminPool(): Promise<PoolView> {
  const res = await fetch(`${location.origin}/relay/pool`)
  if (!res.ok) throw new Error(`the relayer said ${res.status}`)
  const out = (await res.json()) as { where: string; block: string; synced: boolean }
  return { where: [...out.where].map((c) => WHERE[c]), block: Number(out.block), synced: out.synced }
}

export async function sponsor(): Promise<{ relayer: string; balance: string } | null> {
  try {
    const res = await fetch(`${location.origin}/relay/health`)
    return res.ok ? await res.json() : null
  } catch {
    return null
  }
}

/** LOCAL DEV: a tier1 invite signed with the deploy script's admin key, so one laptop can play everything */
export async function devStaffInvite(): Promise<string> {
  if (!deployment.dev) throw new Error('no dev admin in this deployment')
  const state = newWalletState(deployment.dev.adminMnemonic, { handle: 'staff', avatar: '🛠️' })
  // start somewhere random so this doesn't hand out the same unredeemed code as the staff phone
  state.counters.invite = 1_000_000 + Math.floor(Math.random() * 1_000_000)
  const staff = new SwaptoadWallet({ deployment, client, submitter, prover: getProver, state })
  return (await staff.adminInvite()).payload
}

// ---------- running things ----------

export function toast(text: string, bad = false) {
  if (bad) noteError(text)
  S.toast = { text, bad }
  setTimeout(() => {
    if (S.toast?.text === text) S.toast = null
  }, bad ? 4200 : 2400)
}

/** shows the overlay while `f` runs, turns errors into a toast, refreshes chain state afterwards */
export async function run<T>(title: string, sub: string, f: () => Promise<T>, proving = false): Promise<T | null> {
  S.busy = { title, sub, proving, since: Date.now() }
  try {
    const out = await f()
    if (bb) S.lastProofMs = bb.lastMs
    return out
  } catch (e) {
    toast(humanize(e), true)
    console.error(e)
    return null
  } finally {
    S.busy = null
    refresh()
  }
}

const REASONS: Record<string, string> = {
  CodeAlreadyUsed: 'Someone already used that code.',
  AlreadyMember: "This phone's wallet is already in.",
  InviterUnknown: "That code's owner isn't in the event.",
  NoInvitesLeft: 'Whoever made that code ran out of invites.',
  AffiliateClosed: 'Sign-ups are closed, the event is over.',
  NoPullsLeft: 'No packs left. Invite people to earn more.',
  PoolEmpty: 'The pool is empty. Every toad has a home.',
  SurveyAlreadyDone: 'You already did the survey.',
  WithdrawClosed: 'Withdrawals open after the event ends.',
  NullifierAlreadySpent: 'That card already moved.',
  NotAdmin: 'Staff only.',
  // a phone with the app from before an update, against a shop or an offer from after it
  'offer signature does not check out': 'This offer comes from a newer app. Reload the page and try again.',
}

const DYNAMIC: [RegExp, string][] = [
  [/This link is full: all (\d+) spots are taken\./, 'This link is full: all {n} spots are taken.'],
  [/your #(\d+) is on offer somewhere else, take it back first/, 'your #{n} is on offer somewhere else, take it back first'],
  [/you don't have #(\d+)/, "you don't have #{n}"],
]

export function humanize(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e)
  for (const [k, v] of Object.entries(REASONS)) if (msg.includes(k)) return t(v)
  // nginx while the relayer restarts, or the relayer finishing up before an update
  if (/said 50[234]|status: 50[234]|restarting/i.test(msg)) return t('The server is restarting for an update, try again in a minute.')
  if (/fetch|network|ECONNREFUSED/i.test(msg)) return t("Can't reach the chain. Is the local node and relayer running?")
  // the sdk's and the relayer's own sentences: the ones players see have Chinese in lib/i18n/zh/core.ts. A few carry
  // a number, those go through a placeholder
  const dyn = DYNAMIC.map(([re, key]) => [re.exec(msg), key] as const).find(([m]) => m)
  const said = dyn ? t(dyn[1], { n: dyn[0]![1] }) : t(msg)
  return said.length > 140 ? said.slice(0, 140) + '…' : said
}

// links someone else opens: in Chinese they point at /zh/, the page with the Chinese preview card (vite.config.ts)
export const origin = () => `${location.origin}${LANG.code === 'zh' ? '/zh/' : '/'}`
