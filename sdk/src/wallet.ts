/**
 * The phone wallet. Framework free: the web app keeps `state` in localStorage and re-renders on `onChange`.
 *
 * State is the source of truth for which notes are ours, the chain only confirms. Counters are persisted before
 * every tx so a derived nonce is never used twice, even if the app dies mid-flight.
 */
import { decodeEventLog, encodeFunctionData, parseEther, toHex, type Address, type Hash, type Hex, type PublicClient } from "viem";
import { Trees } from "@warptoad/skinny-fat-imt-js";
import { AssetBook, fliesAssetId, type AssetContext } from "./assets.ts";
import { decodeGift, decodeInvite, decodeOffer, encodeGift, encodeInvite, encodeOffer, type Binder, type Gift, type InviteTier } from "./codec.ts";
import { anonymousPayload, marketPostMessage, type MarketPost } from "./market.ts";
import { gachaAbi, staffFliesAbi, warptoadAbi } from "./generated/abis.ts";
import { hashCommitment, hashNullifier } from "./hashing.ts";
import { BadgeProver, badgeById, badgeInputs, badgeNullifier, badgeProgress, badgeSet, heldNoteOf, liveBadges, pickNotes, type BadgeDef, type HeldNote } from "./badges.ts";
import { sealNote } from "./pq.ts";
import { deriveBytes32, deriveField, keysFromMnemonic, newMnemonic, nullifierSecret, ownerHash, viewKeys, type Keys } from "./keys.ts";
import { randomMessage } from "./messages.ts";
import { bundleOf, addressOf, RECEIVE_KEY, type Bundle } from "./address.ts";
import { scanInbox, type InboxNote, type InboxSource, type MessageOpener } from "./inbox.ts";
import type { ViewKeys } from "./pq.ts";
import { FeedView, type FeedSnapshot, type FeedSource } from "./feed.ts";
import { rebuildNotes, type NoteTable, type RebuildProgress } from "./rebuild.ts";
import { hashNote, preCommitmentHashOf } from "./proving.ts";
import { encodeAnswers, type Answer } from "./survey.ts";
import { batchCloseMessage } from "./batch.ts";
import { BadgeTaken, MaybeSent, packRequestMessage, signForwardRequest, signInviteCode, type BadgeDesk, type Shop, type Submitter } from "./relay.ts";
import {
    buildCancel,
    buildFill,
    buildFliesLock,
    buildGive,
    buildLock,
    buildMerge,
    buildSend,
    buildSendTo,
    buildSendCardTo,
    buildWithdraw,
    isFly,
    lockToNote,
    makerReceivesFlies,
    type LockNote,
    cardToNote,
    expandOffer,
    flyToNote,
    gridTimeStamps,
    makerReceives,
    nullifierOf,
    randomField,
    signOffer,
    type CardNote,
    type FlyNote,
    type Offer,
    type Prover,
    type ShieldedTx,
    type TreeLike,
    type TxContext,
} from "./txs.ts";

export type Deployment = {
    /** random per deploy, see contracts/scripts/deploy.ts */
    deployId?: string;
    chainId: number;
    gigaIndex: number;
    deployBlock: number;
    treeId: string;
    totalSupply: number;
    contracts: {
        warptoad: Address;
        forwarder: Address;
        cards: Address;
        gacha: Address;
        vault: Address;
        flies: Address;
        fliesVault: Address;
        [k: string]: Address;
    };
    dev?: { adminMnemonic: string; admin: Address };
};

/**
 * where buyPack is. flies: claiming invite rewards or merging notes first (a tx of its own, sometimes a proof).
 * shop: the shop reserves a card. prove: the phone builds the proof. confirm: sent, waiting for the block
 */
export type PackStep = "flies" | "shop" | "prove" | "confirm";

export type CardStatus = "pending" | "owned" | "spent" | "withdrawn";

/** a note of ours, bigints as decimal strings so it survives JSON */
export type CardRecord = {
    id: string;
    tokenId: number;
    keyIndex: number;
    nonce: string;
    lockIndex?: number;
    status: CardStatus;
    via: "pack" | "swap" | "refund" | "lock" | "gift" | "received";
    at: number;
};

/**
 * a Flies note of ours. `pending` until the chain has it: a join or claim before its receipt, and the shop's refund
 * until the shop sent it. Those carry the pre-commitment we handed out, which is all we need to find the leaf
 */
export type FlyRecord = {
    id: string;
    /** wei, 18 decimals, as a decimal string */
    amount: string;
    keyIndex: number;
    nonce: string;
    status: "pending" | "owned" | "spent";
    via: "join" | "invite" | "refund" | "change" | "merge" | "swap" | "lock" | "gift" | "received" | "badge";
    at: number;
    pre?: string;
    /** set when the note is a swaptoad lock: a bid */
    lockIndex?: number;
};

/** one side of a trade: a card, or Flies (wei as a decimal string) when `flies` is set and the token id is 0 */
export type OfferRecord = {
    id: string;
    /** the lock this offer sits on: a card record, or a Flies record for a bid */
    lockCardId: string;
    listingTokenId: number;
    listingFlies?: string;
    paymentTokenId: number;
    paymentFlies?: string;
    expiry: number;
    payload: string;
    to?: string;
    status: "open" | "filled" | "cancelled";
    at: number;
    /** posted on the market as well */
    market?: boolean;
};

/** gave/got are token ids, 0 where that side was Flies (then gaveFlies/gotFlies, wei) */
export type SwapRecord = {
    at: number;
    gave: number;
    got: number;
    gaveFlies?: string;
    gotFlies?: string;
    with: string;
    role: "maker" | "taker";
    /**
     * the swap's tx, for a link to the block explorer. Only a taker's: the taker sent it. A maker only sees from the
     * tree that the offer was taken, and finding the tx would mean asking someone about our nullifier
     */
    tx?: Hex;
};

export type WalletState = {
    v: 1;
    /** 12 words, or a private key for staff wallets made outside the app, see keysFromMnemonic */
    mnemonic: string;
    profile: { handle: string; avatar: string };
    counters: { key: number; nonce: number; lock: number; invite: number };
    cards: CardRecord[];
    /** missing in wallets from before Flies */
    flies?: FlyRecord[];
    offers: OfferRecord[];
    swaps: SwapRecord[];
    withdrawnTo?: Address;
    /** gift links we made, missing in older wallets */
    gifts?: GiftRecord[];
    /** outputs of private txs that went out but weren't confirmed yet, see `expect`. Missing in older wallets */
    expected?: Expected[];
    /** staff only: the tier each issued code was signed for, by index. Missing means tier 1, the old default */
    inviteTiers?: Record<number, InviteTier>;
    /** the block the next inbox read starts at, decimal. Missing: the deploy block */
    inbox?: { next: string };
    /** badges this wallet got paid for, by badge id */
    badges?: Record<string, { at: number; tx?: Hash }>;
};

export type MemberInfo = {
    tier: "none" | "tier1" | "tier2";
    isAdmin: boolean;
    surveyDone: boolean;
    invitesUsed: number;
    invitesAllowed: number;
    /** invite rewards waiting for `claimFlies`, wei */
    fliesOwed: bigint;
    joinedAt: number;
    invitedBy: Address;
};

export type EventStats = {
    /** cards shielded into the shop's listings */
    stocked: number;
    memberCount: number;
    cutoff: number;
    withdrawOpen: boolean;
    chainNow: number;
};

/** a gift we sent: the link, until someone claims it (or we take it back) */
/**
 * what a private tx we sent will leave us, written down before it goes out. If the app loses track of the tx
 * (waiting for it failed, the page reloaded), `resync` finds these notes in the tree and adds them
 */
export type Expected = {
    id: string;
    at: number;
    cards: { tokenId: number; keyIndex: number; nonce: string; lockIndex?: number; via: CardRecord["via"] }[];
    flies: { amount: string; keyIndex: number; nonce: string; lockIndex?: number; via: FlyRecord["via"] }[];
    swap?: SwapRecord;
};

type Outputs = { cards?: [CardNote, CardRecord["via"]][]; flies?: [FlyNote, FlyRecord["via"]][]; swap?: SwapRecord };

/** a tx that went out, but whose receipt we couldn't get: it may well have landed */
export class Unconfirmed extends Error {
    constructor(lost = false) {
        super(
            lost
                ? "The connection dropped while sending, it may have gone through. Give it a minute, then tap Resync on the Me tab"
                : "it went out, but the chain hasn't confirmed it yet. Give it a minute, then tap Resync on the Me tab",
        );
    }
}

/**
 * Flies the chain should have for us by now: the shop's refund, or a join or claim whose tx wasn't confirmed in time.
 * A join still in flight is pending at 0, its own call settles it
 */
const waitsForFlies = (f: FlyRecord) => f.status === "pending" && f.pre !== undefined && BigInt(f.amount) > 0n && ["refund", "join", "invite"].includes(f.via);

/** an expected tx that never showed up is forgotten after this */
const EXPECT_MS = 60 * 60_000;

export type GiftRecord = {
    id: string;
    payload: string;
    tokenId: number;
    /** wei, set for Flies */
    flies?: string;
    status: "open" | "claimed" | "returned";
    at: number;
    /** sent, but the chain hadn't confirmed it: the link is kept, it works once the gift is in the tree */
    pending?: boolean;
    /** what a pending gift paid with (card or Flies note ids): spent once the gift shows up */
    spends?: string[];
};

export type InviteCode = { index: number; code: Hex; tier: InviteTier; payload: string; used: boolean };

/** the gacha's constants, wei */
export type Prices = { joinFlies: bigint; inviteFlies: bigint; packPrice: bigint; packRefund: bigint };

const TIERS = ["none", "tier1", "tier2"] as const;
const OFFER_TTL = 24n * 3600n;

export function newWalletState(mnemonic: string, profile: { handle: string; avatar: string }): WalletState {
    return { v: 1, mnemonic, profile, counters: { key: 1, nonce: 0, lock: 0, invite: 0 }, cards: [], flies: [], offers: [], swaps: [] };
}

export function toCardNote(c: CardRecord): CardNote {
    return { tokenId: c.tokenId, keyIndex: c.keyIndex, sharedNonce: BigInt(c.nonce), lockIndex: c.lockIndex };
}

export function toFlyNote(f: FlyRecord): FlyNote {
    return { amount: BigInt(f.amount), keyIndex: f.keyIndex, sharedNonce: BigInt(f.nonce), lockIndex: f.lockIndex };
}

/** how long a pending refund counts as on the way, see fliesPending */
export const PENDING_SHOWN_MS = 30 * 60_000;

/** our Flies notes all belong to key 0, so any of them can be spent together in one proof */
// the change of a gift claim is always 0, its nonce only has to be unique
const giftChangeNonce = (keys: Keys) => deriveField(keys, "nonce", 1);
const FLIES_KEY = 0;
/** after the feed failed, read the chain directly this long before trying the feed again */
const FEED_PAUSE_MS = 30_000;
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000" as Address;

export class SwaptoadWallet {
    readonly keys: Keys;
    readonly deployment: Deployment;
    readonly client: PublicClient;
    readonly book: AssetBook;
    readonly ctx: AssetContext & { keys: Keys };
    state: WalletState;
    private submitter: Submitter;
    private shop: Shop | null;
    private prices: Prices | null = null;
    private getProver: () => Promise<Prover>;
    private onChange: (s: WalletState) => void;
    private trees: Trees;
    private feed: FeedView | null;
    /** after a feed failure the wallet reads the chain itself for a while, see FEED_PAUSE_MS */
    private feedOffUntil = 0;
    /** the block of our last tx: the feed has to be at least there, or we'd miss what we just did */
    private seenBlock = 0n;
    private feedMinBlock: (() => Promise<bigint>) | null;
    private joinedAt: number | null = null;
    private inbox: InboxSource | null;
    private badgeDesk: BadgeDesk | null;
    private opener: MessageOpener | undefined;
    private viewCache: ViewKeys | null = null;
    private bundleCache: Bundle | null = null;
    /** how reads went, for tests and for the curious: from the feed, or straight from the chain */
    readonly reads = { feed: 0, chain: 0, feedErrors: 0, lastFeedError: "" };

    constructor(p: {
        deployment: Deployment;
        client: PublicClient;
        submitter: Submitter;
        /** buying packs needs it, everything else works without */
        shop?: Shop;
        prover: () => Promise<Prover>;
        state: WalletState;
        onChange?: (s: WalletState) => void;
        /** the relayer's per block feed (sdk/src/feed.ts). Without one, every read goes to the chain */
        feed?: FeedSource;
        /**
         * tests only: a block the feed must have reached before a read. A phone only waits for its own txs, a test
         * that checks someone else's right away needs the feed to have caught up first
         */
        feedMinBlock?: () => Promise<bigint>;
        /** where `Message` logs come from for the toad address inbox (inbox.ts). Without one there's no inbox */
        inbox?: InboxSource;
        /** where the inbox's trial decryption runs, a worker in the app. Default: on this thread */
        openMessages?: MessageOpener;
        /** where badge claims go (badges.ts). Without one, badges show progress only */
        badges?: BadgeDesk;
    }) {
        this.deployment = p.deployment;
        this.client = p.client;
        this.submitter = p.submitter;
        this.shop = p.shop ?? null;
        this.getProver = p.prover;
        this.state = p.state;
        this.state.flies ??= [];
        this.onChange = p.onChange ?? (() => {});
        this.keys = keysFromMnemonic(p.state.mnemonic);
        const assetCtx: AssetContext = {
            factory: p.deployment.contracts.vault,
            cards: p.deployment.contracts.cards,
            fliesVault: p.deployment.contracts.fliesVault,
            flies: p.deployment.contracts.flies,
            gigaIndex: BigInt(p.deployment.gigaIndex),
        };
        this.ctx = { ...assetCtx, keys: this.keys };
        this.book = new AssetBook(assetCtx, p.deployment.totalSupply);
        this.trees = new Trees(p.deployment.contracts.warptoad, p.client);
        this.feed = p.feed ? new FeedView(p.feed, this.keys.account.address) : null;
        this.feedMinBlock = p.feedMinBlock ?? null;
        this.inbox = p.inbox ?? null;
        this.opener = p.openMessages;
        this.badgeDesk = p.badges ?? null;
    }

    /** the feed's state, or null: no feed, or it failed a moment ago. The caller then reads the chain */
    private async snapshot(): Promise<FeedSnapshot | null> {
        if (!this.feed || Date.now() < this.feedOffUntil) return null;
        try {
            const extra = this.feedMinBlock ? await this.feedMinBlock() : 0n;
            const snap = await this.feed.sync(extra > this.seenBlock ? extra : this.seenBlock);
            this.reads.feed++;
            return snap;
        } catch (e) {
            // reads that waited for the same request all land here, it counts once
            if (Date.now() >= this.feedOffUntil) this.reads.feedErrors++;
            this.reads.lastFeedError = e instanceof Error ? e.message : String(e);
            this.feedOffUntil = Date.now() + FEED_PAUSE_MS;
            return null;
        }
    }

    get address(): Address {
        return this.keys.account.address;
    }

    private save() {
        this.onChange(this.state);
    }

    private nextNonce(): bigint {
        const n = deriveField(this.keys, "nonce", this.state.counters.nonce++);
        this.save();
        return n;
    }

    private noteId(c: CardNote): string {
        return toHex(hashNote(cardToNote(this.ctx, c)));
    }

    private addCard(c: CardNote, via: CardRecord["via"], status: CardStatus = "owned"): CardRecord {
        const rec: CardRecord = {
            id: this.noteId(c),
            tokenId: c.tokenId,
            keyIndex: c.keyIndex,
            nonce: c.sharedNonce.toString(),
            lockIndex: c.lockIndex,
            status,
            via,
            at: Date.now(),
        };
        this.state.cards = [rec, ...this.state.cards.filter((x) => x.id !== rec.id)];
        this.save();
        return rec;
    }

    private setStatus(id: string, status: CardStatus) {
        const c = this.state.cards.find((x) => x.id === id);
        if (c) c.status = status;
        this.save();
    }

    /** cards that are ours right now, locked ones included */
    owned(): CardRecord[] {
        return this.state.cards.filter((c) => c.status === "owned");
    }

    private get fliesState(): FlyRecord[] {
        return (this.state.flies ??= []);
    }

    private addFly(f: FlyNote, via: FlyRecord["via"]): FlyRecord {
        const rec: FlyRecord = {
            id: toHex(hashNote(flyToNote(this.ctx, f))),
            amount: f.amount.toString(),
            keyIndex: f.keyIndex,
            nonce: f.sharedNonce.toString(),
            status: "owned",
            via,
            at: Date.now(),
            lockIndex: f.lockIndex,
        };
        this.state.flies = [rec, ...this.fliesState.filter((x) => x.id !== rec.id)];
        this.save();
        return rec;
    }

    private setFlyStatus(id: string, status: FlyRecord["status"]) {
        const f = this.fliesState.find((x) => x.id === id);
        if (f) f.status = status;
        this.save();
    }

    /** Flies notes that are ours right now */
    fliesOwned(): FlyRecord[] {
        return this.fliesState.filter((f) => f.status === "owned" && f.amount !== "0" && f.lockIndex === undefined);
    }

    /** invite rewards still on the gacha, wei. Spending Flies claims them first, see noteWith */
    async fliesOwed(): Promise<bigint> {
        return (await this.member()).fliesOwed;
    }

    /** what can be spent right now: our notes plus the invite rewards a spend would claim on the way. Wei */
    async fliesSpendable(): Promise<bigint> {
        return this.fliesBalance() + (await this.fliesOwed());
    }

    /** our bids: Flies sitting in a lock, waiting for a card */
    fliesLocked(): FlyRecord[] {
        return this.fliesState.filter((f) => f.status === "owned" && f.lockIndex !== undefined);
    }

    /** spendable Flies, wei */
    fliesBalance(): bigint {
        return this.fliesOwned().reduce((n, f) => n + BigInt(f.amount), 0n);
    }

    /**
     * Flies on their way to us: a join or claim mid-flight, a pack refund the shop hasn't sent yet. Wei. A refund
     * comes within seconds, older pending notes are left over from a purchase that failed: `refresh` still credits
     * them if they ever land, but they don't count as on the way
     */
    fliesPending(): bigint {
        return this.fliesState.filter((f) => f.status === "pending" && Date.now() - f.at < PENDING_SHOWN_MS).reduce((n, f) => n + BigInt(f.amount), 0n);
    }

    // ---------- chain reads ----------

    async chainNow(): Promise<bigint> {
        const snap = await this.snapshot();
        const block = snap ? { timestamp: snap.time } : (this.reads.chain++, await this.client.getBlock());
        // hardhat only makes blocks on txs, so the latest one can be old. Never run ahead of the wall clock by much
        const wall = BigInt(Math.floor(Date.now() / 1000));
        return block.timestamp > wall ? block.timestamp : wall - 60n;
    }

    async member(address: Address = this.address): Promise<MemberInfo> {
        const snap = address === this.address ? await this.snapshot() : null;
        if (snap && snap.member !== undefined) {
            const f = snap.member;
            if (!f) return { tier: "none", isAdmin: false, surveyDone: false, invitesUsed: 0, invitesAllowed: 0, fliesOwed: 0n, joinedAt: 0, invitedBy: ZERO_ADDRESS };
            // the one field no event carries: read once, it never changes
            if (this.joinedAt === null && f.tier !== 0) {
                this.reads.chain++;
                const m = await this.client.readContract({ address: this.deployment.contracts.gacha, abi: gachaAbi, functionName: "members", args: [address] });
                this.joinedAt = Number(m[3]);
            }
            return {
                tier: TIERS[f.tier] ?? "none",
                isAdmin: f.isAdmin,
                surveyDone: f.surveyDone,
                invitesUsed: f.invitesUsed,
                invitesAllowed: f.invitesAllowed,
                fliesOwed: BigInt(f.fliesOwed),
                joinedAt: this.joinedAt ?? 0,
                invitedBy: f.invitedBy,
            };
        }
        this.reads.chain++;
        const g = { address: this.deployment.contracts.gacha, abi: gachaAbi } as const;
        const [m, invitesAllowed, isAdmin] = await Promise.all([
            this.client.readContract({ ...g, functionName: "members", args: [address] }),
            this.client.readContract({ ...g, functionName: "invitesAllowed", args: [address] }),
            this.client.readContract({ ...g, functionName: "isAdmin", args: [address] }),
        ]);
        const [tier, surveyDone, invitesUsed, joinedAt, invitedBy, fliesOwed] = m;
        return {
            tier: TIERS[tier] ?? "none",
            isAdmin,
            surveyDone,
            invitesUsed,
            invitesAllowed,
            fliesOwed,
            joinedAt: Number(joinedAt),
            invitedBy,
        };
    }

    /** constants, read once */
    async getPrices(): Promise<Prices> {
        if (this.prices) return this.prices;
        const g = { address: this.deployment.contracts.gacha, abi: gachaAbi } as const;
        const [joinFlies, inviteFlies, packPrice, packRefund] = await Promise.all([
            this.client.readContract({ ...g, functionName: "JOIN_FLIES" }),
            this.client.readContract({ ...g, functionName: "INVITE_FLIES" }),
            this.client.readContract({ ...g, functionName: "PACK_PRICE" }),
            this.client.readContract({ ...g, functionName: "PACK_REFUND" }),
        ]);
        this.prices = { joinFlies, inviteFlies, packPrice, packRefund };
        return this.prices;
    }

    async stats(): Promise<EventStats> {
        const snap = await this.snapshot();
        if (snap) return { ...snap.stats, chainNow: Number(await this.chainNow()) };
        this.reads.chain++;
        const g = { address: this.deployment.contracts.gacha, abi: gachaAbi } as const;
        const [stocked, memberCount, cutoff, withdrawOpen, chainNow] = await Promise.all([
            this.client.readContract({ ...g, functionName: "stocked" }),
            this.client.readContract({ ...g, functionName: "memberCount" }),
            this.client.readContract({ ...g, functionName: "cutoff" }),
            this.client.readContract({ ...g, functionName: "withdrawOpen" }),
            this.chainNow(),
        ]);
        return {
            stocked: Number(stocked),
            memberCount: Number(memberCount),
            cutoff: Number(cutoff),
            withdrawOpen,
            chainNow: Number(chainNow),
        };
    }

    async tree(): Promise<TreeLike> {
        const snap = await this.snapshot();
        if (snap) return snap.tree;
        this.reads.chain++;
        const treeId = BigInt(this.deployment.treeId);
        // cacheTime 0: viem caches the block number for a few seconds, which would sync a tree without our last tx
        const synced = await this.trees.sync([treeId], { blockNumber: await this.client.getBlockNumber({ cacheTime: 0 }) });
        return synced[toHex(treeId)].tree as unknown as TreeLike;
    }

    /** has the chain seen this nullifier? From the feed when there is one */
    async nullifierSpent(nullifier: bigint): Promise<boolean> {
        return this.isSpent(nullifier);
    }

    private async isSpent(nullifier: bigint): Promise<boolean> {
        const snap = await this.snapshot();
        if (snap) return snap.spent(nullifier);
        this.reads.chain++;
        const block = await this.client.readContract({
            address: this.deployment.contracts.warptoad,
            abi: warptoadAbi,
            functionName: "nullifiers",
            args: [nullifier],
        });
        return block > 0n;
    }

    // ---------- submitting ----------

    private async waitOk(hash: Hash) {
        let receipt;
        try {
            // generous: a busy RPC makes single polls fail, the tx is out there either way
            receipt = await this.client.waitForTransactionReceipt({ hash, timeout: 180_000, retryCount: 20 });
        } catch {
            throw new Unconfirmed();
        }
        if (receipt.status !== "success") throw new Error("transaction reverted");
        if (receipt.blockNumber > this.seenBlock) this.seenBlock = receipt.blockNumber;
        return receipt;
    }

    private async forward(functionName: "join" | "claimFlies" | "completeSurvey" | "setCutoff", args: readonly unknown[]) {
        const data = encodeFunctionData({ abi: gachaAbi, functionName, args } as Parameters<typeof encodeFunctionData>[0]);
        return this.forwardTo(this.deployment.contracts.gacha, data);
    }

    /** a call signed here, sent and paid for by the relayer through the forwarder */
    private async forwardTo(to: Address, data: Hex) {
        const request = await signForwardRequest(this.client, this.keys.account, {
            forwarder: this.deployment.contracts.forwarder,
            to,
            data,
        });
        return this.waitOk(await this.submit(() => this.submitter.forward(request)));
    }

    /** a send whose answer got lost counts as unconfirmed, not as failed: it may land, see MaybeSent */
    private async submit(f: () => Promise<Hash>): Promise<Hash> {
        try {
            return await f();
        } catch (e) {
            if (e instanceof MaybeSent) throw new Unconfirmed(true);
            throw e;
        }
    }

    /** `out` is what the tx leaves us: written down first, so a tx we lose track of still ends up in the binder */
    private async shielded(tx: ShieldedTx, out?: Outputs, onSent?: () => void) {
        const entry = out && this.expect(out);
        const hash = await this.submit(() => this.submitter.shielded(tx));
        onSent?.();
        const receipt = await this.waitOk(hash);
        // confirmed: the caller records the notes itself
        if (entry) this.unexpect(entry.id);
        return receipt;
    }

    private expect(out: Outputs): Expected {
        const entry: Expected = {
            id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
            at: Date.now(),
            cards: (out.cards ?? []).map(([c, via]) => ({ tokenId: c.tokenId, keyIndex: c.keyIndex, nonce: c.sharedNonce.toString(), lockIndex: c.lockIndex, via })),
            flies: (out.flies ?? [])
                .filter(([f]) => f.amount > 0n)
                .map(([f, via]) => ({ amount: f.amount.toString(), keyIndex: f.keyIndex, nonce: f.sharedNonce.toString(), lockIndex: f.lockIndex, via })),
            swap: out.swap,
        };
        this.state.expected = [...(this.state.expected ?? []), entry];
        this.save();
        return entry;
    }

    private unexpect(id: string) {
        this.state.expected = (this.state.expected ?? []).filter((e) => e.id !== id);
        this.save();
    }

    /**
     * makes the binder match the chain. Cards and Flies whose nullifier is spent go (a tx that landed while the app
     * thought it failed, or the same wallet on another phone), notes of txs we lost track of come in. Locks are left
     * to `refresh`: a spent lock there means a fill
     */
    async resync(tree?: TreeLike): Promise<{ gone: number; found: number }> {
        const t = tree ?? (await this.tree());
        const found = this.resyncExpected(t);
        const gone = await this.dropSpent(t);
        return { gone, found };
    }

    /**
     * finds our notes again from the 12 words and public data alone, see rebuild.ts. For a wallet restored on a new
     * phone, or one whose records got lost. `table` is the relayer's /notes, the same for everyone. What it finds
     * joins the records (spent ones marked spent), records it doesn't find stay. Returns how many it added
     */
    async rebuild(table: NoteTable, onProgress?: (p: RebuildProgress) => void): Promise<{ cards: number; flies: number; added: number }> {
        const [tree, prices] = await Promise.all([this.tree(), this.getPrices()]);
        // with an inbox: every message since the deploy, what was sent to us and the change of our own sends
        let received: InboxNote[] = [];
        let inboxNext: bigint | null = null;
        if (this.inbox) {
            let from = BigInt(this.deployment.deployBlock);
            let complete = true;
            for (;;) {
                const { next, logs, more } = await this.inbox(from);
                const page = await scanInbox({
                    logs,
                    view: this.view,
                    ctx: this.ctx,
                    book: this.book,
                    open: this.opener,
                    // the pages' sizes aren't known up front: progress within this page
                    onProgress: (done, total) => onProgress?.({ phase: "inbox", done, total }),
                });
                received.push(...page);
                if (complete && page.every((r) => tree.indexOf(r.commitment) >= 0)) inboxNext = next;
                else complete = false;
                if (!more) break;
                from = next;
            }
        }
        const out = await rebuildNotes({
            ctx: this.ctx,
            totalSupply: this.deployment.totalSupply,
            table,
            tree,
            packPrice: prices.packPrice,
            packRefund: prices.packRefund,
            onProgress,
            received,
        });
        if (inboxNext !== null) this.state.inbox = { next: inboxNext.toString() };
        let added = 0;
        for (const c of out.cards) {
            const id = this.noteId(c.note);
            const rec = this.state.cards.find((x) => x.id === id);
            if (rec) {
                if (c.spent && rec.status === "owned") rec.status = "spent";
                continue;
            }
            this.addCard(c.note, c.via, c.spent ? "spent" : "owned");
            if (!c.spent) added++;
        }
        for (const f of out.flies) {
            const id = toHex(hashNote(flyToNote(this.ctx, f.note)));
            const rec = this.fliesState.find((x) => x.id === id);
            if (rec) {
                if (f.spent && rec.status === "owned") rec.status = "spent";
                continue;
            }
            const made = this.addFly(f.note, f.via);
            if (f.spent) made.status = "spent";
            else added++;
        }
        // refunds still on their way: the same pending record buyPack would have left, refresh picks them up
        for (const i of out.pendingRefunds) {
            const sharedNonce = deriveField(this.keys, "nonce", i);
            if (this.fliesState.some((f) => f.nonce === sharedNonce.toString())) continue;
            const pre = preCommitmentHashOf({ ownerHash: ownerHash(this.keys, FLIES_KEY, this.ctx.gigaIndex), sharedNonce, assetId: 0n, amount: 0n });
            this.state.flies = [
                { id: `pending-${pre}`, amount: prices.packRefund.toString(), keyIndex: FLIES_KEY, nonce: sharedNonce.toString(), status: "pending", via: "refund", at: Date.now(), pre: pre.toString() },
                ...this.fliesState,
            ];
        }
        // never hand out a nonce, key or lock the chain already has
        const k = this.state.counters;
        k.nonce = Math.max(k.nonce, out.counters.nonce);
        k.lock = Math.max(k.lock, out.counters.lock);
        k.key = Math.max(k.key, out.counters.key, k.lock + 1);
        this.save();
        await this.dropSpent(tree);
        return {
            cards: this.owned().length,
            flies: this.fliesOwned().length,
            added,
        };
    }

    /** the journal against the tree: no chain calls. Returns how many notes it added */
    private resyncExpected(t: TreeLike): number {
        let found = 0;
        for (const e of [...(this.state.expected ?? [])]) {
            const cards = e.cards.map((c) => ({ via: c.via, note: { tokenId: c.tokenId, keyIndex: c.keyIndex, sharedNonce: BigInt(c.nonce), lockIndex: c.lockIndex } as CardNote }));
            const flies = e.flies.map((f) => ({ via: f.via, note: { amount: BigInt(f.amount), keyIndex: f.keyIndex, sharedNonce: BigInt(f.nonce), lockIndex: f.lockIndex } as FlyNote }));
            const leaves = [...cards.map((c) => lockToNote(this.ctx, c.note)), ...flies.map((f) => lockToNote(this.ctx, f.note))];
            if (leaves.some((n) => t.indexOf(hashNote(n)) >= 0)) {
                for (const c of cards) {
                    if (this.state.cards.some((x) => x.id === this.noteId(c.note))) continue;
                    this.addCard(c.note, c.via);
                    found++;
                }
                for (const f of flies) {
                    const id = toHex(hashNote(flyToNote(this.ctx, f.note)));
                    if (this.fliesState.some((x) => x.id === id)) continue;
                    this.addFly(f.note, f.via);
                    found++;
                }
                if (e.swap && !this.state.swaps.some((x) => x.at === e.swap!.at)) this.state.swaps = [e.swap, ...this.state.swaps];
                this.unexpect(e.id);
            } else if (Date.now() - e.at > EXPECT_MS) {
                this.unexpect(e.id);
            }
        }
        return found;
    }

    /** owned plain cards and Flies notes whose nullifier is spent get marked spent. `only` limits it to those ids */
    private async dropSpent(tree: TreeLike, only?: Set<string>): Promise<number> {
        const notes = [
            ...this.owned()
                .filter((c) => c.lockIndex === undefined && (!only || only.has(c.id)))
                .map((c) => ({ id: c.id, fly: false, note: lockToNote(this.ctx, toCardNote(c)), keyIndex: c.keyIndex })),
            ...this.fliesOwned()
                .filter((f) => !only || only.has(f.id))
                .map((f) => ({ id: f.id, fly: true, note: lockToNote(this.ctx, toFlyNote(f)), keyIndex: f.keyIndex })),
        ];
        // all at once: the client batches them into one request
        const spent = await Promise.all(
            notes.map(async (n) => {
                const leaf = tree.indexOf(hashNote(n.note));
                return leaf >= 0 && (await this.isSpent(nullifierOf(this.ctx, { keyIndex: n.keyIndex }, BigInt(leaf))));
            }),
        );
        let gone = 0;
        notes.forEach((n, i) => {
            if (!spent[i]) return;
            if (n.fly) this.setFlyStatus(n.id, "spent");
            else this.setStatus(n.id, "spent");
            gone++;
        });
        return gone;
    }

    /** before a proof: is what we're about to spend still there? A spent note fails in a second instead of after proving */
    private async stillMine(ids: string[], tree?: TreeLike) {
        if ((await this.dropSpent(tree ?? (await this.tree()), new Set(ids))) > 0) {
            throw new Error("that already moved on the chain, your binder is updated now");
        }
    }

    private async txContext(): Promise<TxContext> {
        const [prover, tree, now] = await Promise.all([this.getProver(), this.tree(), this.chainNow()]);
        return { ...this.ctx, prover, tree, timeStamps: gridTimeStamps(now) };
    }

    // ---------- toad address ----------

    /** the keys that open what's sent to us. Derived once, it takes a few ms */
    private get view(): ViewKeys {
        return (this.viewCache ??= viewKeys(this.keys));
    }

    /** what a sender needs, for the registry. The same on every phone with these words */
    toadBundle(): Bundle {
        return (this.bundleCache ??= bundleOf(this.keys));
    }

    /** "toad1…", ours. Reusable: hand it to anyone who wants to send us something */
    toadAddress(): string {
        return addressOf(this.toadBundle());
    }

    /**
     * `amount` Flies to a toad address, one proof (plus merges if our Flies are spread out). It lands without them
     * doing anything, their app finds it in the messages. `to` comes from the registry, checked against the address
     * with `bundleFor`. Returns our change, null when it was everything
     */
    async sendFlies(to: Bundle, amount: bigint): Promise<FlyRecord | null> {
        if (amount <= 0n) throw new Error("send at least something");
        const pay = await this.noteWith(amount);
        const ctx = await this.txContext();
        const { tx, change } = await buildSendTo(ctx, {
            notes: [toFlyNote(pay)],
            to: { ownerKeysHash: to.ownerKeysHash, recipient: to },
            amount,
            changeKey: FLIES_KEY,
            self: this.toadBundle(),
        });
        await this.shielded(tx, { flies: [[change, "change"]] });
        this.setFlyStatus(pay.id, "spent");
        return change.amount > 0n ? this.addFly(change, "change") : null;
    }

    /** a plain card to a toad address, one proof. Locked cards come off the table first */
    async sendCard(to: Bundle, cardId: string): Promise<void> {
        const card = this.state.cards.find((c) => c.id === cardId && c.status === "owned");
        if (!card) throw new Error("that card isn't yours (anymore)");
        if (card.lockIndex !== undefined) throw new Error("it's on offer, take it off the table first");
        const ctx = await this.txContext();
        await this.stillMine([card.id], ctx.tree);
        const { tx } = await buildSendCardTo(ctx, { card: toCardNote(card), to: { ownerKeysHash: to.ownerKeysHash, recipient: to } });
        await this.shielded(tx);
        this.setStatus(card.id, "spent");
    }

    /**
     * what was sent to our toad address since the last look. Tries every new message, so the source learns nothing
     * about which are ours. Returns what arrived
     */
    async refreshInbox(onProgress?: (done: number, total: number) => void): Promise<(CardRecord | FlyRecord)[]> {
        if (!this.inbox) return [];
        let from = BigInt(this.state.inbox?.next ?? this.deployment.deployBlock);
        // the tree before the messages: the relayer's inbox is then at least as new as the tree, so a note whose leaf
        // is in there shows up in this read already
        const tree = await this.tree();
        const out: (CardRecord | FlyRecord)[] = [];
        for (;;) {
            const { next, logs, more } = await this.inbox(from);
            const found = await scanInbox({ logs, view: this.view, ctx: this.ctx, book: this.book, onProgress, open: this.opener });
            const { added, missing } = await this.takeInbox(found, tree);
            out.push(...added);
            // a note the tree doesn't have yet (the feed is a block behind): read that stretch again next time
            if (missing) break;
            this.state.inbox = { next: next.toString() };
            this.save();
            if (!more) break;
            from = next;
        }
        if (out.length) this.save();
        return out;
    }

    private async takeInbox(found: InboxNote[], tree?: TreeLike): Promise<{ added: (CardRecord | FlyRecord)[]; missing: boolean }> {
        const t = tree ?? (await this.tree());
        const added: (CardRecord | FlyRecord)[] = [];
        let missing = false;
        for (const f of found) {
            if (t.indexOf(f.commitment) < 0) {
                missing = true;
                continue;
            }
            const id = toHex(f.commitment);
            if (f.fly) {
                // our own change is among them, recorded already
                if (this.fliesState.some((x) => x.id === id)) continue;
                added.push(this.addFly(f.fly, "received"));
            } else if (f.card) {
                if (this.state.cards.some((x) => x.id === id)) continue;
                added.push(this.addCard(f.card, "received"));
            }
        }
        if (added.length) await this.dropSpent(t, new Set(added.map((r) => r.id)));
        return { added: added.filter((r) => r.status === "owned"), missing };
    }

    // ---------- gacha ----------

    /**
     * a fresh pre-commitment for Flies on their way to us, recorded as pending first so a crash can't lose them.
     * The pre-commitment leaves out asset and amount, so the same one works for whatever the sender puts in
     */
    private pendingFlies(via: FlyRecord["via"], amount: bigint): FlyRecord {
        const sharedNonce = this.nextNonce();
        const pre = preCommitmentHashOf({ ownerHash: ownerHash(this.keys, FLIES_KEY, this.ctx.gigaIndex), sharedNonce, assetId: 0n, amount: 0n });
        const rec: FlyRecord = {
            id: `pending-${pre}`,
            amount: amount.toString(),
            keyIndex: FLIES_KEY,
            nonce: sharedNonce.toString(),
            status: "pending",
            via,
            at: Date.now(),
            pre: pre.toString(),
        };
        this.state.flies = [rec, ...this.fliesState];
        this.save();
        return rec;
    }

    private dropPending(rec: FlyRecord) {
        this.state.flies = this.fliesState.filter((f) => f.id !== rec.id);
        this.save();
    }

    /** a pending note whose amount we now know, as a real one */
    private settle(rec: FlyRecord, amount: bigint): FlyRecord {
        this.dropPending(rec);
        return this.addFly({ amount, keyIndex: rec.keyIndex, sharedNonce: BigInt(rec.nonce) }, rec.via);
    }

    /** the Shielded event of our pre-commitment in a gacha receipt says how many Flies we got */
    private fliesIn(rec: FlyRecord, logs: readonly { address: Address; data: Hex; topics: readonly Hex[] }[]): bigint | null {
        const pre = BigInt(rec.pre!);
        const flies = fliesAssetId(this.ctx);
        for (const log of logs) {
            if (log.address.toLowerCase() !== this.deployment.contracts.warptoad.toLowerCase()) continue;
            try {
                const ev = decodeEventLog({ abi: warptoadAbi, data: log.data, topics: log.topics as [Hex, ...Hex[]] });
                if (ev.eventName !== "Shielded") continue;
                const { assetId, amount, commitment } = ev.args;
                if (assetId !== flies) continue;
                if (hashCommitment({ preCommitmentHash: pre, assetId, amount }) === commitment) return amount;
            } catch {
                // not a Warptoad event we know
            }
        }
        return null;
    }

    /**
     * `expect`: what the gacha should pay. A tx that went out but wasn't confirmed in time keeps its pending note at
     * that amount, refreshFlies settles it once it's in the tree. Dropping it lost a new member's 30 join Flies
     * whenever the RPC was slow: the join landed, the app had no note
     */
    private async gachaFlies(fn: "join" | "claimFlies", via: FlyRecord["via"], expect: bigint, args: (pre: bigint) => readonly unknown[]): Promise<FlyRecord> {
        const rec = this.pendingFlies(via, 0n);
        try {
            const receipt = await this.forward(fn, args(BigInt(rec.pre!)));
            const amount = this.fliesIn(rec, receipt.logs);
            if (amount === null) throw new Error("the gacha answered, but no Flies note of ours is in the receipt");
            return this.settle(rec, amount);
        } catch (e) {
            if (e instanceof Unconfirmed && expect > 0n) {
                this.state.flies = this.fliesState.map((f) => (f.id === rec.id ? { ...f, amount: expect.toString(), at: Date.now() } : f));
                this.save();
            } else this.dropPending(rec);
            throw e;
        }
    }

    /** redeem an invite code (link or raw payload). Gives JOIN_FLIES, enough for the first pack */
    async join(invitePayload: string): Promise<FlyRecord> {
        const { code, tier, signature } = decodeInvite(invitePayload);
        // nobody can have sent anything to a toad address before its wallet joined: the inbox starts here, instead
        // of trying every message since the deploy. A restore from the 12 words never joins, it reads them all
        if (!this.state.inbox) {
            this.state.inbox = { next: (await this.client.getBlockNumber({ cacheTime: 0 })).toString() };
            this.save();
        }
        const { joinFlies } = await this.getPrices();
        return this.gachaFlies("join", "join", joinFlies, (pre) => [code, tier, signature, pre, randomMessage()]);
    }

    /** collect the invite rewards as one note */
    async claimFlies(): Promise<FlyRecord> {
        return this.gachaFlies("claimFlies", "invite", await this.fliesOwed(), (pre) => [pre, randomMessage()]);
    }

    /**
     * a single owned note with at least `amount`, merging up to 4 notes per proof until there is one. Biggest first,
     * so it takes as few proofs as it can
     */
    private async noteWith(amount: bigint, onStep?: (step: PackStep) => void): Promise<FlyRecord> {
        // invite rewards wait on the gacha until claimed: spending them is claiming them
        if (this.fliesBalance() < amount && (await this.fliesOwed()) > 0n) {
            onStep?.("flies");
            await this.claimFlies();
        }
        if (this.fliesBalance() < amount) throw new Error("not enough Flies");
        // a note spent behind the app's back would only fail after a proof
        if ((await this.dropSpent(await this.tree(), new Set(this.fliesOwned().map((f) => f.id)))) > 0 && this.fliesBalance() < amount) {
            throw new Error("not enough Flies: some had already moved on the chain, your balance is updated now");
        }
        const big = (a: FlyRecord, b: FlyRecord) => (BigInt(b.amount) > BigInt(a.amount) ? 1 : -1);
        for (;;) {
            const notes = this.fliesOwned().sort(big);
            const enough = notes.filter((n) => BigInt(n.amount) >= amount);
            // the smallest note that does it, so big ones stay whole
            if (enough.length) return enough[enough.length - 1];
            // one proof spends notes of one owner only. Flies a lock earned belong to that lock's key
            const byKey = new Map<number, FlyRecord[]>();
            for (const n of notes) byKey.set(n.keyIndex, [...(byKey.get(n.keyIndex) ?? []), n]);
            const several = [...byKey.values()].filter((g) => g.length > 1);
            onStep?.("flies");
            const ctx = await this.txContext();
            if (several.length) {
                const take = several[0].slice(0, 4);
                const { tx, merged } = await buildMerge(ctx, { notes: take.map(toFlyNote), nonce: this.nextNonce() });
                await this.shielded(tx, { flies: [[merged, "merge"]] });
                for (const n of take) this.setFlyStatus(n.id, "spent");
                this.addFly(merged, "merge");
                continue;
            }
            // one note per owner: move one over to key 0 so the next round can merge it
            const move = notes.find((n) => n.keyIndex !== FLIES_KEY)!;
            const nonce = this.nextNonce();
            const to = preCommitmentHashOf({ ownerHash: ownerHash(this.keys, FLIES_KEY, this.ctx.gigaIndex), sharedNonce: nonce, assetId: 0n, amount: 0n });
            const { tx } = await buildSend(ctx, { notes: [toFlyNote(move)], to, amount: BigInt(move.amount), changeNonce: this.nextNonce() });
            await this.shielded(tx, { flies: [[{ amount: BigInt(move.amount), keyIndex: FLIES_KEY, sharedNonce: nonce }, "merge"]] });
            this.setFlyStatus(move.id, "spent");
            this.addFly({ amount: BigInt(move.amount), keyIndex: FLIES_KEY, sharedNonce: nonce }, "merge");
        }
    }

    /**
     * buy a pack: the shop hands us one random listing, we fill it with Flies (one proof, plus merges if our Flies
     * are spread over too many small notes). The card is ours right away, the PACK_REFUND comes a little later from
     * the shop, `refresh` picks it up
     */
    /** `onStep` says where it is, for a progress bar: the proof is the slow part on a phone, the block the other */
    async buyPack(onStep?: (step: PackStep) => void): Promise<CardRecord> {
        if (!this.shop) throw new Error("no shop configured");
        const { packPrice, packRefund } = await this.getPrices();
        const pay = await this.noteWith(packPrice, onStep);
        onStep?.("shop");

        const refund = this.pendingFlies("refund", packRefund);
        let payload: string;
        try {
            const refundPre = BigInt(refund.pre!);
            const signature = await this.keys.account.signMessage({ message: packRequestMessage(refundPre) });
            ({ payload } = await this.shop.reserve({ member: this.address, refundPre, signature }));
        } catch (e) {
            this.dropPending(refund);
            throw e;
        }

        // until the fill is sent, a failure means no sale and no refund: the pending note goes. Once sent it stays,
        // the tx may have landed even if waiting for it failed
        let built: Awaited<ReturnType<typeof buildFill>>;
        try {
            const info = await this.inspectOffer(payload);
            if (info.offer.paymentFlies !== packPrice) throw new Error("the shop asked for a different price than the gacha says");
            if (!info.lockExists) throw new Error("the shop's listing isn't in the pool");
            if (info.taken) throw new Error("that listing is gone already, try again");
            const ctx = await this.txContext();
            onStep?.("prove");
            built = await buildFill(ctx, {
                offer: info.offer,
                pay: { fly: toFlyNote(pay) },
                receiveNonce: this.nextNonce(),
                changeNonce: this.nextNonce(),
            });
        } catch (e) {
            this.dropPending(refund);
            throw e;
        }
        const { tx, received, change } = built;
        await this.shielded(tx, { cards: isFly(received) ? [] : [[received, "pack"]], flies: change ? [[change, "change"]] : [] }, () => onStep?.("confirm"));
        this.setFlyStatus(pay.id, "spent");
        if (change && change.amount > 0n) this.addFly(change, "change");
        if (isFly(received)) throw new Error("the shop listed Flies, not a card");
        return this.addCard(received, "pack");
    }

    /** pending Flies the chain has by now, like the shop's refund. Returns what arrived */
    async refreshFlies(tree?: TreeLike): Promise<FlyRecord[]> {
        const pending = this.fliesState.filter(waitsForFlies);
        if (pending.length === 0) return [];
        const t = tree ?? (await this.tree());
        const flies = fliesAssetId(this.ctx);
        const arrived: FlyRecord[] = [];
        for (const rec of pending) {
            const amount = BigInt(rec.amount);
            if (t.indexOf(hashCommitment({ preCommitmentHash: BigInt(rec.pre!), assetId: flies, amount })) < 0) continue;
            // a rebuild found it first and may have seen it spent: that record stays as it is
            const id = toHex(hashNote(flyToNote(this.ctx, { amount, keyIndex: rec.keyIndex, sharedNonce: BigInt(rec.nonce) })));
            if (this.fliesState.some((f) => f.id === id)) {
                this.dropPending(rec);
                continue;
            }
            arrived.push(this.settle(rec, amount));
        }
        return arrived;
    }

    /** the answers go onchain as they are, see survey.ts. Unlocks the bonus invite codes */
    async completeSurvey(answers: Answer[]): Promise<void> {
        await this.forward("completeSurvey", [encodeAnswers(answers)]);
    }

    async setCutoff(timestamp: number): Promise<void> {
        await this.forward("setCutoff", [BigInt(timestamp)]);
    }

    async whoInvited(payload: string): Promise<Address> {
        const { code, tier, signature } = decodeInvite(payload);
        return this.client.readContract({
            address: this.deployment.contracts.gacha,
            abi: gachaAbi,
            functionName: "inviterOf",
            args: [code, tier, signature],
        });
    }

    async codeUsed(code: Hex): Promise<boolean> {
        return this.client.readContract({ address: this.deployment.contracts.gacha, abi: gachaAbi, functionName: "codeUsed", args: [code] });
    }

    /** members can only sign tier 2, the gacha refuses anything else from them */
    async signInvite(index: number, tier: InviteTier = 2): Promise<InviteCode> {
        const code = deriveBytes32(this.keys, "invite", index);
        const signature = await signInviteCode(this.keys.account, {
            gacha: this.deployment.contracts.gacha,
            chainId: this.deployment.chainId,
            code,
            tier,
        });
        return { index, code, tier, payload: encodeInvite({ code, tier, signature }), used: await this.codeUsed(code) };
    }

    /** a member's codes: exactly as many as the contract allows, derived so they survive a reinstall */
    async myInvites(): Promise<InviteCode[]> {
        const m = await this.member();
        return Promise.all(Array.from({ length: m.invitesAllowed }, (_, i) => this.signInvite(i)));
    }

    /**
     * admins have no quota, every call makes a new code of the tier they pick. Skips used ones, so a restored admin
     * wallet works
     */
    async adminInvite(tier: InviteTier = 1): Promise<InviteCode> {
        for (;;) {
            const index = this.state.counters.invite++;
            this.state.inviteTiers = { ...this.state.inviteTiers, [index]: tier };
            const invite = await this.signInvite(index, tier);
            this.save();
            if (!invite.used) return invite;
        }
    }

    /** staff: the signature that closes one of the relayer's batch links, see batch.ts */
    async signBatchClose(id: string): Promise<Hex> {
        return this.keys.account.signMessage({ message: batchCloseMessage(id) });
    }

    /** a code staff issued earlier, signed again exactly as it was handed out */
    async issuedInvite(index: number): Promise<InviteCode> {
        return this.signInvite(index, this.state.inviteTiers?.[index] ?? 1);
    }

    // ---------- trading ----------

    binder(): Binder {
        const tokenIds = this.owned().map((c) => c.tokenId);
        return { ...this.state.profile, tokenIds: [...new Set(tokenIds)] };
    }

    private newLock() {
        const lockIndex = this.state.counters.lock++;
        const lockKeyIndex = this.state.counters.key++;
        return { lockIndex, lockKeyIndex, lockNonce: this.nextNonce() };
    }

    private async recordOffer(lockId: string, lock: LockNote, want: number | { flies: bigint }, to?: string): Promise<OfferRecord> {
        const now = await this.chainNow();
        const flies = typeof want === "number" ? undefined : want.flies;
        const offer = signOffer(this.ctx, {
            lock,
            paymentTokenId: typeof want === "number" ? want : 0,
            paymentFlies: flies,
            expiry: now + OFFER_TTL,
        });
        const rec: OfferRecord = {
            id: `${lockId}:${typeof want === "number" ? want : `f${flies}`}:${offer.expiry}`,
            lockCardId: lockId,
            listingTokenId: offer.listingTokenId,
            listingFlies: offer.listingFlies?.toString(),
            paymentTokenId: offer.paymentTokenId,
            paymentFlies: flies?.toString(),
            expiry: Number(offer.expiry),
            payload: encodeOffer({ offer, from: this.state.profile }),
            to,
            status: "open",
            at: Date.now(),
        };
        this.state.offers = [rec, ...this.state.offers];
        this.save();
        return rec;
    }

    /**
     * maker: offers `cardId` for the other person's card `want`, or for `{ flies }` Flies (wei). Locks the card first
     * if it isn't yet (one proof), signing the order needs no proof. Returns the payload for the QR code
     */
    async makeOffer(cardId: string, want: number | { flies: bigint }, to?: string): Promise<OfferRecord> {
        let card = this.state.cards.find((c) => c.id === cardId && c.status === "owned");
        if (!card) throw new Error("that card isn't yours (anymore)");
        if (typeof want !== "number" && want.flies <= 0n) throw new Error("ask for more than 0 Flies");
        if (card.lockIndex === undefined) {
            const ctx = await this.txContext();
            await this.stillMine([card.id], ctx.tree);
            const { tx, lock } = await buildLock(ctx, { card: toCardNote(card), ...this.newLock() });
            await this.shielded(tx, { cards: [[lock, "lock"]] });
            this.setStatus(card.id, "spent");
            card = this.addCard(lock, "lock");
        }
        return this.recordOffer(card.id, toCardNote(card), want, to);
    }

    /**
     * maker: a bid. Locks `amount` Flies (one proof, plus merges if they're spread out) and asks for card
     * `wantTokenId` in return. The rest of the note comes back as change
     */
    async makeBid(amount: bigint, wantTokenId: number, to?: string): Promise<OfferRecord> {
        if (amount <= 0n) throw new Error("bid more than 0 Flies");
        const pay = await this.noteWith(amount);
        const ctx = await this.txContext();
        const { tx, lock, change } = await buildFliesLock(ctx, {
            notes: [toFlyNote(pay)],
            amount,
            ...this.newLock(),
            changeNonce: this.nextNonce(),
        });
        await this.shielded(tx, { flies: [[lock, "lock"], [change, "change"]] });
        this.setFlyStatus(pay.id, "spent");
        if (change.amount > 0n) this.addFly(change, "change");
        const rec = this.addFly(lock, "lock");
        return this.recordOffer(rec.id, lock, wantTokenId, to);
    }

    /** one of our open offers, signed for the market and without our name. The caller sends it to the relayer */
    async marketPost(offerId: string): Promise<MarketPost> {
        const rec = this.state.offers.find((o) => o.id === offerId && o.status === "open");
        if (!rec) throw new Error("that offer isn't open anymore");
        const payload = anonymousPayload(rec.payload);
        const signature = await this.keys.account.signMessage({ message: marketPostMessage(payload) });
        return { payload, member: this.address, signature };
    }

    /** the relayer took it: our records show it as on the market */
    markListed(offerId: string) {
        const rec = this.state.offers.find((o) => o.id === offerId);
        if (rec) rec.market = true;
        this.save();
    }

    /** is this market payload one of our own open offers? Same lock and same ask */
    ownsListing(payload: string): boolean {
        const { offer } = decodeOffer(payload);
        return this.state.offers.some((o) => {
            if (o.status !== "open") return false;
            const mine = decodeOffer(o.payload).offer;
            return mine.lockNonce === offer.lockNonce && mine.signature.s === offer.signature.s;
        });
    }

    /** what an offer payload means for us, before accepting */
    async inspectOffer(payload: string) {
        const { offer, from } = decodeOffer(payload);
        const wantsFlies = !!offer.paymentFlies;
        const payCard = wantsFlies ? undefined : this.owned().find((c) => c.tokenId === offer.paymentTokenId && c.lockIndex === undefined);
        const lockedPayCard = wantsFlies ? undefined : this.owned().find((c) => c.tokenId === offer.paymentTokenId && c.lockIndex !== undefined);
        const now = await this.chainNow();
        const tree = await this.tree();
        const { lockNote } = expandOffer(this.ctx, offer);
        const leaf = tree.indexOf(hashNote(lockNote));
        let taken = false;
        // anyone with the payload can compute the lock's nullifier: the lock secret is in there
        const nullifier = leaf >= 0 ? hashNullifier({ nullifierSecret: offer.lockSecret, gigaLeafIndex: this.ctx.gigaIndex, localLeafIndex: BigInt(leaf) }) : undefined;
        if (nullifier !== undefined) taken = await this.isSpent(nullifier);
        return {
            offer,
            from,
            payCard,
            lockedPayCard,
            /** a Flies offer: do we have enough, counting notes that still need merging */
            canPayFlies: wantsFlies && (await this.fliesSpendable()) >= offer.paymentFlies!,
            lockExists: leaf >= 0,
            nullifier,
            taken,
            expired: gridTimeStamps(now).proof_expire_time_stamp >= offer.expiry,
        };
    }

    /** taker: accept an offer. One proof (plus merges for Flies), atomic: both sides move or nothing happens */
    async fill(payload: string): Promise<CardRecord | FlyRecord> {
        const info = await this.inspectOffer(payload);
        const { offer } = info;
        if (!info.lockExists) throw new Error("this offer's lock isn't in the pool, is it from another event?");
        if (info.taken) throw new Error("too late, that offer is gone");
        if (info.expired) throw new Error("this offer expired, ask for a fresh one");
        let pay: { card: CardNote } | { fly: FlyNote };
        let paid: string;
        if (offer.paymentFlies) {
            if (!info.canPayFlies) throw new Error("not enough Flies");
            const note = await this.noteWith(offer.paymentFlies);
            pay = { fly: toFlyNote(note) };
            paid = note.id;
        } else {
            if (!info.payCard) {
                throw new Error(
                    info.lockedPayCard
                        ? `your #${offer.paymentTokenId} is on offer somewhere else, take it back first`
                        : `you don't have #${offer.paymentTokenId}`,
                );
            }
            pay = { card: toCardNote(info.payCard) };
            paid = info.payCard.id;
        }
        const ctx = await this.txContext();
        await this.stillMine([paid], ctx.tree);
        const { tx, received, change } = await buildFill(ctx, { offer, pay, receiveNonce: this.nextNonce(), changeNonce: this.nextNonce() });
        const swap: SwapRecord = {
            at: Date.now(),
            gave: offer.paymentTokenId,
            gaveFlies: offer.paymentFlies?.toString(),
            got: offer.listingTokenId,
            gotFlies: offer.listingFlies?.toString(),
            with: info.from.handle,
            role: "taker",
        };
        const receipt = await this.shielded(tx, {
            cards: isFly(received) ? [] : [[received, "swap"]],
            flies: [...(isFly(received) ? [[received, "swap"] as [FlyNote, FlyRecord["via"]]] : []), ...(change ? [[change, "change"] as [FlyNote, FlyRecord["via"]]] : [])],
            swap,
        });
        swap.tx = receipt.transactionHash;
        if ("fly" in pay) this.setFlyStatus(paid, "spent");
        else this.setStatus(paid, "spent");
        if (change && change.amount > 0n) this.addFly(change, "change");
        const rec = isFly(received) ? this.addFly(received, "swap") : this.addCard(received, "swap");
        this.state.swaps = [swap, ...this.state.swaps];
        this.save();
        return rec;
    }

    // ---------- gifts ----------

    /**
     * a gift lives in a one-time wallet whose words travel in the link. The gift's note belongs to key 0 of that
     * wallet with its first derived nonce, so the link alone is enough to find and spend it
     */
    private giftNote(gift: Gift): { keys: Keys; note: LockNote } {
        const keys = keysFromMnemonic(gift.mnemonic);
        const sharedNonce = deriveField(keys, "nonce", 0);
        const note: LockNote = gift.flies > 0n ? { amount: gift.flies, keyIndex: 0, sharedNonce } : { tokenId: gift.tokenId, keyIndex: 0, sharedNonce };
        return { keys, note };
    }

    private async sendGift(make: (to: bigint) => Promise<void>, gift: Omit<Gift, "mnemonic" | "from">, spends: string[]): Promise<GiftRecord> {
        const full: Gift = { ...gift, mnemonic: newMnemonic(), from: this.state.profile };
        const { keys, note } = this.giftNote(full);
        const to = preCommitmentHashOf({ ownerHash: ownerHash(keys, 0, this.ctx.gigaIndex), sharedNonce: note.sharedNonce, assetId: 0n, amount: 0n });
        // the link is the only key to the gift: keep it before the tx, so a crash can't lose it
        const rec: GiftRecord = {
            id: toHex(hashNote(lockToNote({ ...this.ctx, keys }, note))),
            payload: encodeGift(full),
            tokenId: gift.tokenId,
            flies: gift.flies > 0n ? gift.flies.toString() : undefined,
            status: "open",
            at: Date.now(),
        };
        this.state.gifts = [rec, ...(this.state.gifts ?? [])];
        this.save();
        try {
            await make(to);
        } catch (e) {
            // it may have landed: then this link is the only way to the gift. Hand it out as pending, refreshGifts
            // confirms it once the tree has it, or drops it if it never shows up
            if (e instanceof Unconfirmed) {
                rec.pending = true;
                rec.spends = spends;
                this.save();
                return rec;
            }
            this.state.gifts = (this.state.gifts ?? []).filter((g) => g.id !== rec.id);
            this.save();
            throw e;
        }
        return rec;
    }

    /** a plain card into a gift link (one proof). Locked cards come off the table first */
    async giftCard(cardId: string): Promise<GiftRecord> {
        const card = this.state.cards.find((c) => c.id === cardId && c.status === "owned");
        if (!card) throw new Error("that card isn't yours (anymore)");
        if (card.lockIndex !== undefined) throw new Error("it's on offer, take it off the table first");
        return this.sendGift(async (to) => {
            const ctx = await this.txContext();
            await this.stillMine([card.id], ctx.tree);
            const { tx } = await buildGive(ctx, { card: toCardNote(card), to });
            await this.shielded(tx);
            this.setStatus(card.id, "spent");
        }, { tokenId: card.tokenId, flies: 0n }, [card.id]);
    }

    /** `amount` Flies (wei) into a gift link (one proof, plus merges if they're spread out) */
    async giftFlies(amount: bigint): Promise<GiftRecord> {
        if (amount <= 0n) throw new Error("gift more than 0 Flies");
        const pay = await this.noteWith(amount);
        return this.sendGift(async (to) => {
            const ctx = await this.txContext();
            const { tx, change } = await buildSend(ctx, { notes: [toFlyNote(pay)], to, amount, changeNonce: this.nextNonce() });
            await this.shielded(tx, { flies: [[change, "change"]] });
            this.setFlyStatus(pay.id, "spent");
            if (change.amount > 0n) this.addFly(change, "change");
        }, { tokenId: 0, flies: amount }, [pay.id]);
    }

    /**
     * staff only: `amount` fresh Flies (wei, at most 100) into a gift link, minted by StaffFlies. No proof and no
     * Flies of our own, the relayer pays the gas. A lost answer leaves the link pending, like any gift
     */
    async staffGiftFlies(amount: bigint): Promise<GiftRecord> {
        const staffFlies = this.deployment.contracts.staffFlies;
        if (!staffFlies) throw new Error("this deployment has no staff Flies yet (scripts/addStaffFlies.ts)");
        if (amount <= 0n) throw new Error("gift more than 0 Flies");
        return this.sendGift(
            async (to) => {
                await this.forwardTo(staffFlies, encodeFunctionData({ abi: staffFliesAbi, functionName: "gift", args: [amount, to, randomMessage()] }));
            },
            { tokenId: 0, flies: amount },
            [],
        );
    }

    /**
     * staff only, for the relayer's badge desk: `amount` fresh Flies into a note someone else made, `pre` its
     * pre-commitment and `message` its sealed message. Waits for the receipt
     */
    async staffShieldFlies(amount: bigint, pre: bigint, message: Hex): Promise<Hash> {
        const staffFlies = this.deployment.contracts.staffFlies;
        if (!staffFlies) throw new Error("this deployment has no staff Flies yet (scripts/addStaffFlies.ts)");
        const receipt = await this.forwardTo(staffFlies, encodeFunctionData({ abi: staffFliesAbi, functionName: "gift", args: [amount, pre, message] }));
        return receipt.transactionHash;
    }

    // ---------- badges ----------

    /** token ids of every card this wallet has had, spent ones too: a badge counts what we held */
    private heldTokens(): number[] {
        return this.state.cards.filter((c) => c.status !== "pending").map((c) => c.tokenId);
    }

    /** every badge, how far along and whether it's paid */
    badges(): { badge: BadgeDef; have: number; need: number; claimed: boolean }[] {
        const held = this.heldTokens();
        return liveBadges().map((badge) => ({ badge, ...badgeProgress(badge, held, this.deployment.totalSupply), claimed: !!this.state.badges?.[badge.id] }));
    }

    /** our card notes the tree has, with what a badge proof needs about each */
    private heldNotes(tree: TreeLike): HeldNote[] {
        return this.state.cards
            .filter((c) => c.status !== "pending")
            .map((c) => heldNoteOf(this.ctx, toCardNote(c), tree))
            .filter((n): n is HeldNote => n !== null);
    }

    /**
     * prove a badge and get its Flies: one proof on this phone, the relayer checks it and mints the Flies into a
     * note of ours. They arrive like a send to our toad address. Returns the Flies record
     */
    async claimBadge(id: number, onStep?: (step: "proving" | "sending") => void): Promise<FlyRecord> {
        const badge = badgeById(id);
        if (!badge) throw new Error("no such badge");
        if (badge.until !== undefined && Date.now() > badge.until) throw new Error("that week is over, there's a new one");
        if (!this.badgeDesk) throw new Error("no badge desk here");
        if (this.state.badges?.[id]) throw new Error("you got that one already");
        const tree = await this.tree();
        const set = badgeSet(this.ctx, this.deployment.totalSupply, badge);
        const notes = pickNotes(set, badge, this.heldNotes(tree));
        if (!notes) throw new Error(`not yet: ${badge.goal.toLowerCase()}`);

        // the Flies note, ours on the receive key, and its message so a restore finds it in the inbox
        const fly: FlyNote = { amount: parseEther(String(badge.flies)), keyIndex: RECEIVE_KEY, sharedNonce: randomField() };
        const note = flyToNote(this.ctx, fly);
        const recipient = preCommitmentHashOf(note);
        const message = sealNote(note, this.toadBundle());

        onStep?.("proving");
        const prover = await BadgeProver.create();
        let proof: Hex;
        try {
            proof = await prover.prove(
                badgeInputs({
                    root: tree.root,
                    size: tree.size,
                    gigaIndex: this.ctx.gigaIndex,
                    badge,
                    set,
                    recipient,
                    spendKey: this.keys.spendKey,
                    spendPubKey: this.keys.spendPubKey,
                    notes,
                }),
            );
        } finally {
            await prover.destroy();
        }

        onStep?.("sending");
        try {
            const { tx } = await this.badgeDesk.claim({
                badge: id,
                root: toHex(tree.root),
                size: tree.size,
                recipient: toHex(recipient),
                nullifier: toHex(badgeNullifier(this.keys.spendPubKey, id)),
                message,
                proof,
            });
            this.state.badges = { ...this.state.badges, [id]: { at: Date.now(), tx } };
        } catch (e) {
            // paid before, from this words on another phone or before a restore
            if (e instanceof BadgeTaken) {
                this.state.badges = { ...this.state.badges, [id]: { at: Date.now() } };
                this.save();
            }
            throw e;
        }
        return this.addFly(fly, "badge");
    }

    /** what's left of the staff's Flies budget, wei. null: no StaffFlies in this deployment */
    async staffBudget(): Promise<{ left: bigint; maxGift: bigint } | null> {
        const address = this.deployment.contracts.staffFlies;
        if (!address) return null;
        const [left, maxGift] = await Promise.all([
            this.client.readContract({ address, abi: staffFliesAbi, functionName: "budget" }),
            this.client.readContract({ address, abi: staffFliesAbi, functionName: "MAX_GIFT" }),
        ]);
        return { left, maxGift };
    }

    /** what a gift link holds, and whether it's still there */
    async inspectGift(payload: string) {
        const gift = decodeGift(payload);
        const { keys, note } = this.giftNote(gift);
        const tree = await this.tree();
        const leaf = tree.indexOf(hashNote(lockToNote({ ...this.ctx, keys }, note)));
        const claimed =
            leaf >= 0 &&
            (await this.isSpent(hashNullifier({ nullifierSecret: nullifierSecret(keys, 0), gigaLeafIndex: this.ctx.gigaIndex, localLeafIndex: BigInt(leaf) })));
        const mine = (this.state.gifts ?? []).some((g) => g.payload === payload);
        return { gift, exists: leaf >= 0, claimed, mine };
    }

    /**
     * claim a gift into our own wallet: one proof, signed with the gift's one-time keys. Works on our own links too,
     * that's how a gift gets taken back
     */
    async claimGift(payload: string): Promise<CardRecord | FlyRecord> {
        const info = await this.inspectGift(payload);
        if (!info.exists) throw new Error("that gift isn't in the pool, is it from another event?");
        if (info.claimed) throw new Error("someone already claimed that gift");
        const { keys, note } = this.giftNote(info.gift);
        const nonce = this.nextNonce();
        const to = preCommitmentHashOf({ ownerHash: ownerHash(this.keys, 0, this.ctx.gigaIndex), sharedNonce: nonce, assetId: 0n, amount: 0n });
        // same tree, clock and prover, only the keys are the gift's
        const ctx = { ...(await this.txContext()), keys };
        let rec: CardRecord | FlyRecord;
        if (isFly(note)) {
            const { tx } = await buildSend(ctx, { notes: [note], to, amount: note.amount, changeNonce: giftChangeNonce(keys) });
            await this.shielded(tx, { flies: [[{ amount: note.amount, keyIndex: 0, sharedNonce: nonce }, "gift"]] });
            rec = this.addFly({ amount: note.amount, keyIndex: 0, sharedNonce: nonce }, "gift");
        } else {
            const { tx } = await buildGive(ctx, { card: note, to });
            await this.shielded(tx, { cards: [[{ tokenId: note.tokenId, keyIndex: 0, sharedNonce: nonce }, "gift"]] });
            rec = this.addCard({ tokenId: note.tokenId, keyIndex: 0, sharedNonce: nonce }, "gift");
        }
        const own = (this.state.gifts ?? []).find((g) => g.payload === payload);
        if (own) own.status = "returned";
        this.save();
        return rec;
    }

    /** our open gift links that someone claimed by now */
    async refreshGifts(): Promise<GiftRecord[]> {
        const open = (this.state.gifts ?? []).filter((g) => g.status === "open");
        const claimed: GiftRecord[] = [];
        for (const g of open) {
            const info = await this.inspectGift(g.payload);
            // kept after an unconfirmed send, and the gift never made it into the tree
            if (!info.exists && Date.now() - g.at > EXPECT_MS) {
                this.state.gifts = (this.state.gifts ?? []).filter((x) => x.id !== g.id);
                this.save();
                continue;
            }
            if (info.exists && g.pending) {
                // it landed: what it paid with is gone (its change comes in through the expected outputs)
                for (const id of g.spends ?? []) {
                    if (this.state.cards.some((c) => c.id === id)) this.setStatus(id, "spent");
                    else this.setFlyStatus(id, "spent");
                }
                g.pending = undefined;
                g.spends = undefined;
                this.save();
            }
            if (!info.claimed) continue;
            g.status = "claimed";
            claimed.push(g);
        }
        if (claimed.length) this.save();
        return claimed;
    }

    /** a lock of ours, card or bid */
    private findLock(id: string): { lock: LockNote; fly: boolean } | null {
        const card = this.state.cards.find((c) => c.id === id && c.status === "owned" && c.lockIndex !== undefined);
        if (card) return { lock: toCardNote(card), fly: false };
        const fly = this.fliesState.find((f) => f.id === id && f.status === "owned" && f.lockIndex !== undefined);
        if (fly) return { lock: toFlyNote(fly), fly: true };
        return null;
    }

    /** take a locked card or a bid back, every open offer on it dies */
    async cancelLock(lockId: string): Promise<CardRecord | FlyRecord | null> {
        const found = this.findLock(lockId);
        if (!found) throw new Error("not one of your locks");
        const ctx = await this.txContext();
        const { tx, refund } = await buildCancel(ctx, { lock: found.lock, refundNonce: this.nextNonce() });
        await this.shielded(tx, refund ? (isFly(refund) ? { flies: [[refund, "change"]] } : { cards: [[refund, "refund"]] }) : undefined);
        if (found.fly) this.setFlyStatus(lockId, "spent");
        else this.setStatus(lockId, "spent");
        for (const o of this.state.offers) if (o.lockCardId === lockId && o.status === "open") o.status = "cancelled";
        this.save();
        if (!refund) return null;
        return isFly(refund) ? this.addFly(refund, "change") : this.addCard(refund, "refund");
    }

    /** after the cutoff: the real ERC721 goes to `recipient`, ideally a fresh address nobody links to you */
    async withdraw(cardId: string, recipient: Address): Promise<void> {
        const card = this.state.cards.find((c) => c.id === cardId && c.status === "owned");
        if (!card) throw new Error("not one of your cards");
        const ctx = await this.txContext();
        await this.stillMine([card.id], ctx.tree);
        const { tx } = await buildWithdraw(ctx, { card: toCardNote(card), recipient });
        await this.shielded(tx);
        this.setStatus(card.id, "withdrawn");
        for (const o of this.state.offers) if (o.lockCardId === card.id && o.status === "open") o.status = "cancelled";
        this.state.withdrawnTo = recipient;
        this.save();
    }

    /**
     * maker side: did someone fill one of our locks? The lock's nullifier being spent while we still hold it means
     * yes, since only a fill or our own cancel can spend it. Also picks up the shop's refunds. Returns the swaps
     */
    async refresh(): Promise<SwapRecord[]> {
        const happened: SwapRecord[] = [];
        const locks: { id: string; lock: LockNote; fly: boolean }[] = [
            ...this.owned()
                .filter((c) => c.lockIndex !== undefined)
                .map((c) => ({ id: c.id, lock: toCardNote(c) as LockNote, fly: false })),
            ...this.fliesLocked().map((f) => ({ id: f.id, lock: toFlyNote(f) as LockNote, fly: true })),
        ];
        const waiting = this.fliesState.some(waitsForFlies);
        const expecting = (this.state.expected ?? []).length > 0;
        if (locks.length === 0 && !waiting && !expecting) return happened;
        const tree = await this.tree();
        // only the journal here, it's free: checking every note's nullifier is for resync, on start and on request
        if (expecting) this.resyncExpected(tree);
        await this.refreshFlies(tree);
        for (const { id, lock, fly } of locks) {
            const leaf = tree.indexOf(hashNote(lockToNote(this.ctx, lock)));
            if (leaf < 0) continue;
            if (!(await this.isSpent(nullifierOf(this.ctx, lock, BigInt(leaf))))) continue;
            // which offer got filled? the maker's payment note is in the tree for exactly that one
            const offers = this.state.offers.filter((o) => o.lockCardId === id && o.status === "open");
            let filled: { rec: OfferRecord; offer: Offer; got: LockNote } | undefined;
            for (const rec of offers) {
                const { offer } = decodeOffer(rec.payload);
                const got: LockNote = offer.paymentFlies ? makerReceivesFlies(offer, lock) : makerReceives(offer, lock);
                if (tree.indexOf(hashNote(lockToNote(this.ctx, got))) >= 0) {
                    filled = { rec, offer, got };
                    break;
                }
            }
            if (fly) this.setFlyStatus(id, "spent");
            else this.setStatus(id, "spent");
            for (const o of offers) o.status = "cancelled";
            if (filled) {
                filled.rec.status = "filled";
                if (isFly(filled.got)) this.addFly(filled.got, "swap");
                else this.addCard(filled.got, "swap");
                const swap: SwapRecord = {
                    at: Date.now(),
                    gave: filled.offer.listingTokenId,
                    gaveFlies: filled.offer.listingFlies?.toString(),
                    got: filled.offer.paymentTokenId,
                    gotFlies: filled.offer.paymentFlies?.toString(),
                    with: filled.rec.to ?? "someone",
                    role: "maker",
                };
                this.state.swaps = [swap, ...this.state.swaps];
                happened.push(swap);
            }
            this.save();
        }
        return happened;
    }
}
