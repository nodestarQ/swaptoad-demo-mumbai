/**
 * The relayer's per block feed (relayer/src/feed.ts): what every open app used to poll from the chain one call at a
 * time, worked out once per block and handed to everyone alike.
 *
 *   leaves     the commitment tree, read by the relayer from contract storage with the tree library and checked
 *              against the onchain root. A phone fetches only the leaves it doesn't have yet
 *   nullifiers every spent one, from the Nullified logs. A phone checks its own notes locally, so the relayer no
 *              longer learns which nullifiers anyone cares about
 *   globals    stocked, memberCount, cutoff, the block's time
 *   member     the asking wallet's own membership, from the gacha's events
 *
 * The phone rebuilds the tree from the leaves and compares the root with the feed's. If anything doesn't add up, or
 * the feed isn't there, the wallet reads the chain directly as before, see SwaptoadWallet
 */
import { LeanIMT } from "@zk-kit/lean-imt";
import { copyTree, LeanIMTHashFuncPoseidon2 } from "@warptoad/skinny-fat-imt-js";
import type { Address } from "viem";
import type { TreeLike } from "./txs.ts";

export type FeedMember = {
    /** 0 none, 1 tier1, 2 tier2, as the contract's enum */
    tier: number;
    surveyDone: boolean;
    invitesUsed: number;
    invitesAllowed: number;
    invitedBy: Address;
    /** wei, decimal */
    fliesOwed: string;
    isAdmin: boolean;
};

export type FeedAnswer = {
    /** the block all of this is from, decimal */
    block: string;
    /** its timestamp, seconds */
    time: number;
    /** tree root and size at that block */
    root: string;
    size: number;
    /** leaves[i] is leaf leavesFrom + i, hex */
    leavesFrom: number;
    leaves: string[];
    /** settled nullifiers from position nullsFrom on: they never change once there */
    nullsFrom: number;
    nulls: string[];
    /** the ones from the last few, unsettled blocks: all of them every time, a reorg may change them */
    headNulls: string[];
    stocked: number;
    memberCount: number;
    cutoff: number;
    withdrawOpen: boolean;
    /** only when asked for, null when that address isn't a member */
    member?: FeedMember | null;
};

export type FeedQuery = { leaves: number; nulls: number; member?: Address; min?: bigint };
export type FeedSource = (q: FeedQuery) => Promise<FeedAnswer>;

/** the relayer's GET /feed. `min`: the relayer answers once it has that block, or says 504 */
export function httpFeed(baseUrl: string): FeedSource {
    return async ({ leaves, nulls, member, min }) => {
        const q = new URLSearchParams({ leaves: String(leaves), nulls: String(nulls) });
        if (member) q.set("member", member);
        if (min !== undefined && min > 0n) q.set("min", min.toString());
        const res = await fetch(`${baseUrl}/feed?${q}`, { signal: AbortSignal.timeout(25_000) });
        const json = (await res.json().catch(() => ({}))) as FeedAnswer & { error?: string };
        if (!res.ok) throw new Error(json.error ?? `feed said ${res.status}`);
        return json;
    };
}

/** what one sync gives the wallet, all from the same block */
export type FeedSnapshot = {
    block: bigint;
    time: bigint;
    tree: TreeLike;
    spent: (nullifier: bigint) => boolean;
    stats: { stocked: number; memberCount: number; cutoff: number; withdrawOpen: boolean };
    member: FeedMember | null | undefined;
};

/** a sync this young is good enough, unless a newer block is asked for: one poll of the app reads several things */
const FRESH_MS = 1_000;

/** the phone's copy of the feed: grows with every sync, only the new part goes over the wire */
export class FeedView {
    private readonly source: FeedSource;
    private readonly member: Address;
    private tree = new LeanIMT<bigint>(LeanIMTHashFuncPoseidon2);
    private nulls = new Set<string>();
    private nullCount = 0;
    private last: { at: number; snap: FeedSnapshot } | null = null;
    private flight: Promise<FeedSnapshot> | null = null;

    constructor(source: FeedSource, member: Address) {
        this.source = source;
        this.member = member;
    }

    /** the state at the newest block the relayer has, and at least at `min` */
    async sync(min = 0n): Promise<FeedSnapshot> {
        if (this.last && Date.now() - this.last.at < FRESH_MS && this.last.snap.block >= min) return this.last.snap;
        // one request at a time: the wallet asks for the tree and a few nullifiers at once. A failure fails everyone
        // who waited for it, otherwise each of them would try again and wait out the same timeout
        while (this.flight) {
            const snap = await this.flight;
            if (snap.block >= min) return snap;
        }
        this.flight = this.fetch(min).finally(() => (this.flight = null));
        return this.flight;
    }

    private async fetch(min: bigint): Promise<FeedSnapshot> {
        let a = await this.source({ leaves: this.tree.size, nulls: this.nullCount, member: this.member, min });
        if (!this.apply(a)) {
            // our copy and the relayer's tree disagree (a reorg moved leaves we had): start over once
            this.tree = new LeanIMT<bigint>(LeanIMTHashFuncPoseidon2);
            a = await this.source({ leaves: 0, nulls: this.nullCount, member: this.member, min });
            if (!this.apply(a)) throw new Error(`feed tree doesn't match its root at block ${a.block}`);
        }
        if (BigInt(a.block) < min) throw new Error(`feed is at block ${a.block}, waiting for ${min}`);
        const head = new Set(a.headNulls.map(norm));
        const settled = this.nulls;
        const snap: FeedSnapshot = {
            block: BigInt(a.block),
            time: BigInt(a.time),
            // a copy: the wallet may prove against it while the next sync grows ours
            tree: copyTree(this.tree, LeanIMTHashFuncPoseidon2) as unknown as TreeLike,
            spent: (n) => {
                const k = norm(`0x${n.toString(16)}`);
                return settled.has(k) || head.has(k);
            },
            stats: { stocked: a.stocked, memberCount: a.memberCount, cutoff: a.cutoff, withdrawOpen: a.withdrawOpen },
            member: a.member,
        };
        this.last = { at: Date.now(), snap };
        return snap;
    }

    /** takes in the new leaves and nullifiers. false: the tree it ends up with doesn't have the feed's root */
    private apply(a: FeedAnswer): boolean {
        if (a.nullsFrom === 0 && this.nullCount > 0) {
            this.nulls = new Set();
            this.nullCount = 0;
        }
        if (a.nullsFrom === this.nullCount) {
            for (const n of a.nulls) this.nulls.add(norm(n));
            this.nullCount += a.nulls.length;
        }
        if (a.leavesFrom === 0 && this.tree.size > 0) this.tree = new LeanIMT<bigint>(LeanIMTHashFuncPoseidon2);
        if (a.leavesFrom !== this.tree.size) return false;
        if (a.leaves.length) this.tree.insertMany(a.leaves.map((l) => BigInt(l)));
        return this.tree.size === a.size && (this.tree.size === 0 ? 0n : this.tree.root) === BigInt(a.root);
    }
}

/** one spelling for a hex number: lower case, no leading zeros */
const norm = (h: string) => `0x${BigInt(h).toString(16)}`;
