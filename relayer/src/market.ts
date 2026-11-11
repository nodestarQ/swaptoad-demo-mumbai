/**
 * The market board, see sdk/src/market.ts. State is one JSON file next to the shop file: the listings, nothing about
 * listings that are gone. Whether a lock is still open comes from `spent`, on the server that's the log index's
 * Nullified events, so the board costs no chain calls of its own and picks up where it was after a restart.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { verifyMessage, type Address, type PublicClient } from "viem";
import {
    anonymousPayload,
    decodeOffer,
    gachaAbi,
    marketId,
    marketPostMessage,
    MARKET_BUSY_MS,
    MARKET_MAX_PER_MEMBER,
    warptoadAbi,
    type Deployment,
    type MarketListing,
    type MarketPost,
    type SwaptoadWallet,
} from "@swaptoad/sdk";

type Stored = { id: string; payload: string; nullifier: string; member: Address; postedAt: number };
type MarketFile = { savedAt: number; listings: Stored[] };

/** which of these nullifiers are spent */
export type SpentCheck = (nullifiers: bigint[]) => Promise<boolean[]>;

/** straight from the contract, one read each: for tests and for a relayer without a log index */
export function spentOnChain(client: PublicClient, deployment: Deployment): SpentCheck {
    return (ns) =>
        Promise.all(
            ns.map(async (n) => (await client.readContract({ address: deployment.contracts.warptoad, abi: warptoadAbi, functionName: "nullifiers", args: [n] })) > 0n),
        );
}

export class Market {
    private listings: Stored[] = [];
    // in memory only: a hint, not worth keeping
    private peeks = new Map<string, number>();
    private readonly path: string;
    private readonly deployment: Deployment;
    private readonly client: PublicClient;
    /** the shop's wallet: only its tree sync and offer checks get used, it never signs here */
    private readonly checker: SwaptoadWallet;
    private readonly spent: SpentCheck;

    constructor(p: { deployment: Deployment; client: PublicClient; checker: SwaptoadWallet; spent: SpentCheck; path: string }) {
        this.path = p.path;
        this.deployment = p.deployment;
        this.client = p.client;
        this.checker = p.checker;
        this.spent = p.spent;
        if (existsSync(this.path)) this.listings = (JSON.parse(readFileSync(this.path, "utf8")) as MarketFile).listings;
    }

    private save() {
        mkdirSync(dirname(this.path), { recursive: true });
        const data: MarketFile = { savedAt: Date.now(), listings: this.listings };
        writeFileSync(this.path, JSON.stringify(data));
    }

    get size() {
        return this.listings.length;
    }

    /** drops listings whose lock is spent or whose offer ran out. No trace of them stays */
    private async prune() {
        if (this.listings.length === 0) return;
        const gone = await this.spent(this.listings.map((l) => BigInt(l.nullifier)));
        const now = Math.floor(Date.now() / 1000);
        const keep = this.listings.filter((l, i) => !gone[i] && decodeOffer(l.payload).offer.expiry > BigInt(now));
        if (keep.length === this.listings.length) return;
        const ids = new Set(keep.map((l) => l.id));
        for (const id of this.peeks.keys()) if (!ids.has(id)) this.peeks.delete(id);
        this.listings = keep;
        this.save();
    }

    async post(req: MarketPost): Promise<{ id: string }> {
        const ok = await verifyMessage({ address: req.member, message: marketPostMessage(req.payload), signature: req.signature });
        if (!ok) throw new Error("bad signature on the market post");
        const [tier] = await this.client.readContract({ address: this.deployment.contracts.gacha, abi: gachaAbi, functionName: "members", args: [req.member] });
        if (tier === 0) throw new Error("only members can post on the market");

        // whatever name came with it, the board says "someone"
        const payload = anonymousPayload(req.payload);
        const id = marketId(payload);
        if (this.listings.some((l) => l.id === id)) return { id };

        const info = await this.checker.inspectOffer(payload);
        if (!info.lockExists || info.nullifier === undefined) throw new Error("that offer's lock isn't in the pool");
        if (info.taken) throw new Error("that offer is gone already");
        if (info.expired) throw new Error("that offer ran out");

        await this.prune();
        const mine = this.listings.filter((l) => l.member.toLowerCase() === req.member.toLowerCase()).length;
        if (mine >= MARKET_MAX_PER_MEMBER) throw new Error(`${MARKET_MAX_PER_MEMBER} on the market at once, take one off first`);

        this.listings.push({ id, payload, nullifier: info.nullifier.toString(), member: req.member, postedAt: Date.now() });
        this.save();
        return { id };
    }

    /** what's open now, newest first. Never who posted it */
    async list(): Promise<MarketListing[]> {
        await this.prune();
        const now = Date.now();
        return this.listings
            .map((l) => ({ id: l.id, payload: l.payload, postedAt: l.postedAt, busy: now - (this.peeks.get(l.id) ?? 0) < MARKET_BUSY_MS }))
            .sort((a, b) => b.postedAt - a.postedAt);
    }

    /** someone opened a listing: the others see a hint for a while. Blocks nobody */
    peek(id: string) {
        if (this.listings.some((l) => l.id === id)) this.peeks.set(id, Date.now());
    }
}

/** next to the shop file. SHOP_DIR moves both */
export function marketStatePath(shopPath: string, deployment: Deployment): string {
    return shopPath.replace(/[^/]+\.json$/, `market-${deployment.chainId}-${deployment.contracts.gacha}.json`);
}
