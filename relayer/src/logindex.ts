/**
 * The logs of our own contracts, kept by the relayer. Free RPC plans cap eth_getLogs hard (Alchemy's free tier: 10
 * blocks per call), and the staff pages ask for "everything since the deploy block" every few seconds. So the relayer
 * walks the chain once, `step` blocks per call, a few blocks behind the head in case of a reorg, and answers those
 * queries from here. Persisted to `file`, so a restart doesn't scan the whole event again.
 *
 * The per block feed (feed.ts) follows it too: the phones' spent notes and memberships come from here. Once the
 * index is current the feed's head loop hands it the settled part of the logs it fetched anyway (ingest), so
 * following the chain costs no calls of its own. catchUp is for the backfill after a start.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export type RpcLog = {
    address: string;
    topics: string[];
    data: string;
    blockNumber: string;
    transactionHash: string;
    transactionIndex: string;
    blockHash: string;
    logIndex: string;
    removed: boolean;
};
type Filter = { address?: string | string[]; topics?: (string | string[] | null)[]; fromBlock?: string; toBlock?: string; blockHash?: string };
type Call = (method: string, params: unknown[]) => Promise<unknown>;

export class LogIndex {
    private logs: RpcLog[] = [];
    /** first block not indexed yet */
    private next: bigint;
    private readonly from: bigint;
    private readonly addresses: Set<string>;
    private readonly step: bigint;
    private readonly file: string;
    private readonly call: Call;
    /** a log this many blocks deep counts as settled. 0 on hardhat: no reorgs, and blocks only come with txs */
    private readonly confirmations: bigint;
    private busy = false;
    /** the settled head at the last catch up, so callers can tell a backfill from an index that's current */
    tip = -1n;

    /** eth_getLogs calls per catchUp at most, so a backfill leaves the provider's rate limit to the phones */
    private readonly perRound: number;

    constructor(call: Call, p: { addresses: string[]; from: bigint; step: number; file: string; confirmations: number; perRound?: number }) {
        this.call = call;
        this.perRound = p.perRound ?? Infinity;
        this.confirmations = BigInt(p.confirmations);
        this.step = BigInt(p.step);
        this.file = p.file;
        this.from = p.from;
        this.next = p.from;
        this.addresses = new Set(p.addresses.map((a) => a.toLowerCase()));
        if (existsSync(this.file)) {
            const saved = JSON.parse(readFileSync(this.file, "utf8")) as { from: string; next: string; addresses: string[]; logs: RpcLog[] };
            // only a file for this very deployment counts
            if (BigInt(saved.from) === this.from && saved.addresses.join() === [...this.addresses].join()) {
                this.logs = saved.logs;
                this.next = BigInt(saved.next);
            }
        }
    }

    /** caught up with the chain at least once since the start */
    get synced(): boolean {
        return this.tip >= 0n && this.next > this.tip;
    }

    /** last block the index holds */
    get head(): bigint {
        return this.next - 1n;
    }

    /** how many logs it holds. They only ever get appended, in chain order */
    get count(): number {
        return this.logs.length;
    }

    /** the logs from position `from` on, for whoever follows the index (feed.ts) */
    logsFrom(from: number): RpcLog[] {
        return this.logs.slice(from);
    }

    private save() {
        mkdirSync(dirname(this.file), { recursive: true });
        const data = { from: this.from.toString(), next: this.next.toString(), addresses: [...this.addresses], logs: this.logs };
        writeFileSync(this.file, JSON.stringify(data));
    }

    /** the first block not indexed yet */
    get nextBlock(): bigint {
        return this.next;
    }

    /** blocks this deep count as settled */
    get depth(): bigint {
        return this.confirmations;
    }

    /** our addresses, lower case */
    get watched(): string[] {
        return [...this.addresses];
    }

    /**
     * takes logs someone else fetched: `logs` must be every log of ours in [nextBlock, upTo] (more is fine, they're
     * filtered). Saved now and then, a crash only means a short backfill
     */
    ingest(logs: RpcLog[], upTo: bigint) {
        if (this.busy || upTo < this.next) return;
        const from = this.next;
        const fresh = logs.filter((l) => {
            const b = BigInt(l.blockNumber);
            return b >= from && b <= upTo && this.addresses.has(l.address.toLowerCase()) && !l.removed;
        });
        this.logs.push(...fresh);
        this.next = upTo + 1n;
        this.tip = upTo;
        if (fresh.length || ++this.quiet >= 100) {
            this.quiet = 0;
            this.save();
        }
    }
    private quiet = 0;

    /**
     * index up to the settled head, `step` blocks per call. Skips a round while the last one still runs. `head`:
     * the chain's newest block if the caller knows it, saves a call
     */
    async catchUp(head?: bigint): Promise<void> {
        if (this.busy) return;
        this.busy = true;
        try {
            const tip = (head ?? BigInt((await this.call("eth_blockNumber", [])) as string)) - this.confirmations;
            let calls = 0;
            while (this.next <= tip && calls < this.perRound) {
                const end = this.next + this.step - 1n < tip ? this.next + this.step - 1n : tip;
                const found = (await this.call("eth_getLogs", [
                    { address: [...this.addresses], fromBlock: `0x${this.next.toString(16)}`, toBlock: `0x${end.toString(16)}` },
                ])) as RpcLog[];
                this.logs.push(...found);
                this.next = end + 1n;
                // save now and then while backfilling, so a crash doesn't start over
                if (++calls % 50 === 0) this.save();
            }
            if (calls) this.save();
            if (this.next > tip) this.tip = tip;
        } finally {
            this.busy = false;
        }
    }

    /** can this filter be answered from the index? Our addresses only, and blocks the index already has */
    covers(f: Filter, latest: bigint): boolean {
        if (f.blockHash || !f.address) return false;
        const addrs = (Array.isArray(f.address) ? f.address : [f.address]).map((a) => a.toLowerCase());
        if (!addrs.every((a) => this.addresses.has(a))) return false;
        const from = block(f.fromBlock, latest, this.from);
        // "latest" means the index head: a few blocks behind, fine for the staff pages
        const to = f.toBlock === undefined || isTag(f.toBlock) ? this.head : BigInt(f.toBlock);
        return from >= this.from && to <= this.head;
    }

    query(f: Filter): RpcLog[] {
        const addrs = new Set((Array.isArray(f.address) ? f.address : [f.address!]).map((a) => a.toLowerCase()));
        const from = block(f.fromBlock, this.head, this.from);
        const to = f.toBlock === undefined || isTag(f.toBlock) ? this.head : BigInt(f.toBlock);
        return this.logs.filter((l) => {
            const b = BigInt(l.blockNumber);
            if (b < from || b > to || !addrs.has(l.address.toLowerCase())) return false;
            // topics are positional: null matches anything, a list matches any of its entries
            return (f.topics ?? []).every((t, i) => t === null || (Array.isArray(t) ? t.map(lower).includes(lower(l.topics[i] ?? "")) : lower(t) === lower(l.topics[i] ?? "")));
        });
    }
}

const lower = (s: string) => s.toLowerCase();
/** a block tag as a number: earliest is the index start, the other tags `latest` */
const block = (t: string | undefined, latest: bigint, earliest: bigint) =>
    t === undefined ? latest : t === "earliest" ? earliest : isTag(t) ? latest : BigInt(t);
const isTag = (t: string | undefined) => t === "latest" || t === "safe" || t === "finalized" || t === "pending" || t === "earliest";
