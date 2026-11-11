/**
 * The pack shop. Every card sits in Warptoad as a swaptoad lock of the shop's, asking PACK_PRICE Flies. A member
 * asks for a pack, the shop hands out one free listing at random, the member fills it with a normal swap proof.
 * Afterwards the shop sends PACK_REFUND Flies back to the pre-commitment the member gave, from the very note the
 * sale paid it.
 *
 *   one listing per member at a time: asking again returns the same one until it's bought or RESERVE_MS passed, so
 *   peeking at the card (the offer has to name it) and asking for another costs a wait
 *   the shop key owns every lock and every payment. Whoever has it can cancel all unsold listings and take the cards
 *
 * State is a JSON file next to the relayer, the mnemonic in it never goes near the web app.
 */
import { randomInt } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { verifyMessage, type Address, type Hex, type PublicClient } from "viem";
import {
    buildSend,
    cardToNote,
    deriveField,
    encodeOffer,
    gachaAbi,
    gridTimeStamps,
    fliesAssetId,
    flyToNote,
    hashCommitment,
    hashNote,
    hashSharedNonceSwaptoad,
    lockSecret,
    newMnemonic,
    newWalletState,
    nullifierOf,
    packRequestMessage,
    preCommitmentHashOf,
    signOffer,
    SwaptoadWallet,
    type CardNote,
    type Deployment,
    type FeedSource,
    type FlyNote,
    type PackRequest,
    type Prover,
    type Submitter,
    type TreeLike,
} from "@swaptoad/sdk";

/** every lock and payment belongs to this key of the shop's wallet */
export const SHOP_KEY = 1;
const RESERVE_MS = 15 * 60_000;
const ORDER_TTL = 24n * 3600n;
// change notes of refunds get nonces far away from the locks' (which use the token id)
const CHANGE_NONCE_BASE = 1_000_000;

type Listing = {
    status: "free" | "reserved" | "sold";
    member?: Address;
    refundPre?: string;
    reservedAt?: number;
    refundTx?: Hex;
};

export type ShopState = { mnemonic: string; stocked: boolean; listings: Record<string, Listing> };

/** SHOP_DIR moves it, so a test shop next to the usual one never touches the real file */
export function shopStatePath(deployment: Deployment): string {
    const dir = process.env.SHOP_DIR ?? new URL("../.shop", import.meta.url).pathname;
    return `${dir}/${deployment.chainId}-${deployment.contracts.gacha}.json`;
}

export function loadShopState(path: string): ShopState {
    if (existsSync(path)) return JSON.parse(readFileSync(path, "utf8")) as ShopState;
    return { mnemonic: newMnemonic(), stocked: false, listings: {} };
}

export function saveShopState(path: string, state: ShopState) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    // the mnemonic in here owns every unsold card: owner only
    writeFileSync(path, JSON.stringify(state, null, 2), { mode: 0o600 });
}

/** the lock a card sits in. Derived from the token id, so stocking and selling agree without storing anything */
export function shopLock(tokenId: number, nonce: bigint): CardNote {
    return { tokenId, keyIndex: SHOP_KEY, sharedNonce: nonce, lockIndex: tokenId };
}

export class PackShop {
    wallet: SwaptoadWallet;
    private state: ShopState;
    private path: string;
    private client: PublicClient;
    private submitter: Submitter;
    private getProver: () => Promise<Prover>;
    private prices: { packPrice: bigint; packRefund: bigint } | null = null;
    private busy = false;
    private feed?: FeedSource;

    constructor(p: {
        deployment: Deployment;
        client: PublicClient;
        submitter: Submitter;
        prover: () => Promise<Prover>;
        path?: string;
        /**
         * the relayer's own feed: the tree and the spent nullifiers without a chain call, which settle() asks for
         * every sale it waits on. Without it the shop reads the chain itself
         */
        feed?: FeedSource;
    }) {
        this.path = p.path ?? shopStatePath(p.deployment);
        this.state = loadShopState(this.path);
        this.client = p.client;
        this.submitter = p.submitter;
        this.getProver = p.prover;
        this.feed = p.feed;
        this.wallet = this.makeWallet(p.deployment);
    }

    /** only for its tree sync, clock, keys and asset context, the shop keeps its own records */
    private makeWallet(deployment: Deployment): SwaptoadWallet {
        return new SwaptoadWallet({
            deployment,
            client: this.client,
            submitter: this.submitter,
            prover: this.getProver,
            state: newWalletState(this.state.mnemonic, { handle: "shop", avatar: "🏪" }),
            ...(this.feed ? { feed: this.feed } : {}),
        });
    }

    private save() {
        saveShopState(this.path, this.state);
    }

    lock(tokenId: number): CardNote {
        return shopLock(tokenId, deriveField(this.wallet.keys, "nonce", tokenId));
    }

    /** what `SwaptoadGacha.stock` takes for this card */
    lockPreCommitment(tokenId: number): bigint {
        return preCommitmentHashOf(cardToNote(this.wallet.ctx, this.lock(tokenId)));
    }

    /**
     * a fresh hardhat chain puts the gacha at the same address again, so the file can be from a chain that's gone.
     * The gacha's own count says: nothing stocked there means start over, with a new shop key
     */
    async dropIfStale(): Promise<boolean> {
        const onchain = await this.client.readContract({ address: this.wallet.deployment.contracts.gacha, abi: gachaAbi, functionName: "stocked" });
        if (onchain > 0n || Object.keys(this.state.listings).length === 0) return false;
        this.state = { mnemonic: newMnemonic(), stocked: false, listings: {} };
        this.wallet = this.makeWallet(this.wallet.deployment);
        this.save();
        return true;
    }

    /** token ids that already have a listing */
    stockedIds(): Set<number> {
        return new Set(Object.keys(this.state.listings).map(Number));
    }

    markStocked(tokenIds: number[]) {
        for (const id of tokenIds) this.state.listings[id] ??= { status: "free" };
        this.state.stocked = true;
        this.save();
    }

    private async getPrices() {
        if (this.prices) return this.prices;
        const p = await this.wallet.getPrices();
        this.prices = { packPrice: p.packPrice, packRefund: p.packRefund };
        return this.prices;
    }

    stats() {
        const all = Object.values(this.state.listings);
        const count = (s: Listing["status"]) => all.filter((l) => l.status === s).length;
        return { total: all.length, free: count("free"), reserved: count("reserved"), sold: count("sold") };
    }

    /** a member asks for a pack: one random free listing, as an offer payload */
    async reserve(req: PackRequest): Promise<{ payload: string }> {
        const ok = await verifyMessage({ address: req.member, message: packRequestMessage(req.refundPre), signature: req.signature });
        if (!ok) throw new Error("bad signature on the pack request");
        const [tier] = await this.client.readContract({
            address: this.wallet.deployment.contracts.gacha,
            abi: gachaAbi,
            functionName: "members",
            args: [req.member],
        });
        if (tier === 0) throw new Error("only members can buy packs");

        const now = Date.now();
        let entry = Object.entries(this.state.listings).find(
            ([, l]) => l.status === "reserved" && l.member?.toLowerCase() === req.member.toLowerCase() && now - l.reservedAt! < RESERVE_MS,
        );
        if (!entry) {
            const free = Object.entries(this.state.listings).filter(
                ([, l]) => l.status === "free" || (l.status === "reserved" && now - l.reservedAt! >= RESERVE_MS),
            );
            if (free.length === 0) throw new Error("sold out");
            entry = free[randomInt(free.length)];
            entry[1].reservedAt = now;
        }
        const [tokenId, listing] = entry;
        // the member's newest refund note wins, their app dropped the older one
        Object.assign(listing, { status: "reserved", member: req.member, refundPre: req.refundPre.toString() });
        this.save();

        const { packPrice } = await this.getPrices();
        const now2 = await this.wallet.chainNow();
        const offer = signOffer(this.wallet.ctx, { lock: this.lock(Number(tokenId)), paymentTokenId: 0, paymentFlies: packPrice, expiry: now2 + ORDER_TTL });
        return { payload: encodeOffer({ offer, from: { handle: "shop", avatar: "🏪" } }) };
    }

    /** from the same snapshot as the wallet's tree when there's a feed */
    private async isSpent(nullifier: bigint): Promise<boolean> {
        return this.wallet.nullifierSpent(nullifier);
    }

    /** the Flies a sale of `tokenId` paid, sitting in a note of the shop's */
    private payment(tokenId: number, amount: bigint): FlyNote {
        const secret = lockSecret(this.wallet.keys, tokenId);
        return { amount, keyIndex: SHOP_KEY, sharedNonce: hashSharedNonceSwaptoad({ sharedNullifierSecret: secret, commitmentType: 0n }) };
    }

    /**
     * reserved listings whose lock got spent were bought: send the refund. Sold listings whose refund failed get
     * another try every round, until the refund note is in the tree. Call it every few seconds, it skips a round
     * while the last one still runs. Returns the token ids it refunded
     */
    async settle(): Promise<number[]> {
        if (this.busy) return [];
        this.busy = true;
        try {
            const open = Object.entries(this.state.listings).filter(
                ([, l]) => l.status === "reserved" || (l.status === "sold" && !l.refundTx),
            );
            if (open.length === 0) return [];
            const tree = await this.wallet.tree();
            const { packPrice, packRefund } = await this.getPrices();
            const done: number[] = [];
            for (const [id, listing] of open) {
                const tokenId = Number(id);
                if (listing.status === "reserved") {
                    const lock = this.lock(tokenId);
                    const leaf = tree.indexOf(hashNote(cardToNote(this.wallet.ctx, lock)));
                    if (leaf < 0) continue;
                    if (!(await this.isSpent(nullifierOf(this.wallet.ctx, lock, BigInt(leaf))))) continue;
                    listing.status = "sold";
                    this.save();
                }
                // the tree comes from contract storage, the nullifier from a separate read: behind a load balanced RPC the
                // tree can still miss the sale's payment note. Then it's there next round
                if (tree.indexOf(hashNote(flyToNote(this.wallet.ctx, this.payment(tokenId, packPrice)))) < 0) continue;
                // went out already, the app died before it noted the tx: don't pay twice
                const to = BigInt(listing.refundPre!);
                if (tree.indexOf(hashCommitment({ preCommitmentHash: to, assetId: fliesAssetId(this.wallet.ctx), amount: packRefund })) >= 0) {
                    listing.refundTx = "0x";
                    this.save();
                    continue;
                }
                try {
                    listing.refundTx = await this.refund(tokenId, to, tree);
                    this.save();
                    done.push(tokenId);
                } catch (e) {
                    // stays sold without a refundTx, the next round tries again
                    console.log(`shop     refund for #${tokenId} failed, retrying: ${e instanceof Error ? e.message.split("\n")[0] : e}`);
                }
            }
            return done;
        } finally {
            this.busy = false;
        }
    }

    private async refund(tokenId: number, to: bigint, tree: TreeLike): Promise<Hex> {
        const { packPrice, packRefund } = await this.getPrices();
        const [prover, now] = await Promise.all([this.getProver(), this.wallet.chainNow()]);
        // settle made sure this tree has the sale's payment note
        const ctx = { ...this.wallet.ctx, prover, tree, timeStamps: gridTimeStamps(now) };
        const changeNonce = deriveField(this.wallet.keys, "nonce", CHANGE_NONCE_BASE + tokenId);
        const { tx } = await buildSend(ctx, { notes: [this.payment(tokenId, packPrice)], to, amount: packRefund, changeNonce });
        return this.submitter.shielded(tx);
    }
}
