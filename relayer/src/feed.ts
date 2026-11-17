/**
 * The per block feed, see sdk/src/feed.ts for what a phone does with it. Every open app used to poll the chain
 * itself, so the RPC load grew with the number of phones. This reads the chain once per block, whoever is watching,
 * and it's the relayer's only clock: free RPC plans ran dry on the relayer polling by itself (every 2 s for the
 * head, every 6 s for the index, every 3 s for the shop), before a single phone asked anything.
 *
 *   head       one eth_getBlockByNumber("latest") per tick: number and time in one call. A tick every HEAD_MS while
 *              a phone asked the feed in the last ACTIVE_MS, every IDLE_MS otherwise
 *   logs       one eth_getLogs per new block, from the index's first unsettled block on, all our contracts. The
 *              settled part goes into the index (ingest), the rest is the head part, fetched again every block so
 *              a reorg there only changes the head part
 *   tree       the tree library's storage sync, only when Warptoad logged something since the last one: no log, no
 *              new leaf. The leaves are exactly the contract's and come with its root
 *   globals    stocked, memberCount, cutoff, only again when a gacha log says they changed
 *
 * Member records come from the gacha's events. Each one only depends on the logs with that member in topic 1:
 *   Joined           tier and inviter
 *   FliesOwed        emitted exactly where the contract counts invitesUsed up, so: invitesUsed + 1, fliesOwed + amount
 *   FliesClaimed     fliesOwed back to 0, the contract pays out all of it
 *   SurveyCompleted  surveyDone
 *   AdminSet         isAdmin (the constructor emits one for the owner)
 * invitesAllowed is the contract's formula with its own constants, read once.
 */
import { createPublicClient, decodeEventLog, http, toEventSelector, toHex, type Address, type Hex, type PublicClient } from "viem";
import { gachaAbi, Trees, warptoadAbi, type Deployment, type FeedAnswer, type FeedMember } from "@swaptoad/sdk";
import type { LogIndex, RpcLog } from "./logindex.ts";
import { upstreamFetch } from "./upstream.ts";

type Call = (method: string, params: unknown[]) => Promise<unknown>;
type Member = { tier: number; surveyDone: boolean; invitesUsed: number; invitedBy: Address; fliesOwed: bigint; isAdmin: boolean };

const ZERO = "0x0000000000000000000000000000000000000000" as Address;
const blank = (): Member => ({ tier: 0, surveyDone: false, invitesUsed: 0, invitedBy: ZERO, fliesOwed: 0n, isAdmin: false });

/** the head part is fetched again on every block: more than this many unsettled blocks means the index is behind */
const MAX_HEAD_BLOCKS = 64n;
/** a tick while phones are watching: Sepolia makes a block every 12 s */
const HEAD_MS = Number(process.env.HEAD_MS ?? 12_000);
/** a tick while nobody is: refunds and the staff pages can wait a minute */
const IDLE_MS = Number(process.env.IDLE_MS ?? 60_000);
/** watching: a phone asked the feed this recently */
const ACTIVE_MS = 2 * 60_000;

type Header = { number: Hex; timestamp: Hex };
/** how long a request with `min` may wait for that block */
const MIN_WAIT_MS = 15_000;

export class Feed {
    private readonly deployment: Deployment;
    private readonly index: LogIndex;
    private readonly call: Call;
    private readonly logChunk: bigint;
    private readonly trees: Trees;
    private readonly client: PublicClient;
    private readonly topics: Record<string, string>;

    // what's settled, followed along the index
    private followed = 0;
    private members = new Map<string, Member>();
    private nulls: string[] = [];

    // the newest block, rebuilt on every update
    private state: {
        block: bigint;
        time: number;
        root: string;
        leaves: string[];
        headLogs: RpcLog[];
        headNulls: string[];
    } | null = null;
    private globals: { block: bigint; stocked: number; memberCount: number; cutoff: number } | null = null;
    private invites: { tier1: number; survey: number } | null = null;

    private updating: Promise<void> | null = null;
    private wanted = 0n;
    private waiters: { min: bigint; done: () => void }[] = [];
    /** the last error, for the startup line and the logs */
    lastError: string | null = null;
    /** tree sizes and their roots, the newest ROOTS_KEPT, for proofs made against a tree a phone synced a while ago */
    private roots = new Map<number, bigint>();
    /** when a phone last asked, see touch */
    private asked = 0;
    /** the newest header the head loop saw, so update(n) doesn't fetch it again */
    private header: { n: bigint; time: number } | null = null;
    /** called after every update that moved the feed, with whether Warptoad logged something (new notes, spends) */
    private listeners: ((moved: { block: bigint; warptoad: boolean }) => void)[] = [];

    constructor(p: { deployment: Deployment; index: LogIndex; call: Call; rpcUrl: string; logChunk: number }) {
        this.deployment = p.deployment;
        this.index = p.index;
        this.call = p.call;
        this.logChunk = BigInt(p.logChunk);
        // RPC_URL only, in line with the phones: the reads are pinned to a block, a lagging fallback wouldn't have it
        this.client = createPublicClient({ transport: http(p.rpcUrl, { fetchFn: chainIdOnce(upstreamFetch, p.deployment.chainId), timeout: 30_000 }) }) as PublicClient;
        this.trees = new Trees(p.deployment.contracts.warptoad, this.client);
        const topic = (abi: readonly unknown[], name: string) => {
            const ev = (abi as { type: string; name: string; inputs: { type: string }[] }[]).find((x) => x.type === "event" && x.name === name)!;
            return toEventSelector(`${ev.name}(${ev.inputs.map((i) => i.type).join(",")})`);
        };
        this.topics = {
            joined: topic(gachaAbi, "Joined"),
            owed: topic(gachaAbi, "FliesOwed"),
            claimed: topic(gachaAbi, "FliesClaimed"),
            survey: topic(gachaAbi, "SurveyCompleted"),
            admin: topic(gachaAbi, "AdminSet"),
            stocked: topic(gachaAbi, "Stocked"),
            cutoff: topic(gachaAbi, "CutoffSet"),
            nullified: topic(warptoadAbi, "Nullified"),
        };
    }

    get block(): bigint {
        return this.state?.block ?? -1n;
    }

    /** did the tree have this root at this size? Badge proofs (badges.ts) name the tree they were made against */
    knownRoot(root: bigint, size: number): boolean {
        return this.roots.get(size) === root;
    }

    /** the logs of the unsettled blocks, refetched every block. For the inbox (inbox.ts) */
    headLogs(): RpcLog[] {
        return this.state?.headLogs ?? [];
    }

    /** a phone asked: tick every HEAD_MS for a while */
    touch() {
        this.asked = Date.now();
    }

    /** runs after each update that moved the feed */
    onUpdate(f: (moved: { block: bigint; warptoad: boolean }) => void) {
        this.listeners.push(f);
    }

    /**
     * the relayer's clock: one call per tick for the newest block, then whatever that block needs. Backfills the
     * index first after a start. Never throws, a failed tick is logged and the next one tries again
     */
    start() {
        const tick = async () => {
            try {
                const head = (await this.call("eth_getBlockByNumber", ["latest", false])) as Header | null;
                if (head) {
                    const n = BigInt(head.number);
                    this.header = { n, time: Number(BigInt(head.timestamp)) };
                    // after a start, or a long pause: the index catches up in big steps first, then follows the feed
                    if (!this.index.synced || n - this.index.nextBlock > MAX_HEAD_BLOCKS) await this.index.catchUp(n);
                    if (n > this.block) await this.update(n);
                }
            } catch (e) {
                const why = e instanceof Error ? e.message : String(e);
                if (why !== this.lastError) console.log(`feed     head check failed: ${why}`);
                this.lastError = why;
            }
            // a backfill goes on at once, a few calls per round (LOG_CALLS), the rest waits for the next block
            const wait = !this.index.synced ? 2000 : Date.now() - this.asked < ACTIVE_MS ? HEAD_MS : IDLE_MS;
            setTimeout(tick, wait).unref();
        };
        void tick();
    }

    /** brings the feed to block `n` (or the chain's newest). Calls during an update make one more afterwards */
    update(n?: bigint): Promise<void> {
        if (n !== undefined && n > this.wanted) this.wanted = n;
        if (this.updating) return this.updating.then(() => (this.wanted > this.block ? this.update() : undefined));
        this.updating = this.run()
            .catch((e) => {
                const why = e instanceof Error ? e.message : String(e);
                if (why !== this.lastError) console.log(`feed     update failed: ${why}`);
                this.lastError = why;
            })
            .finally(() => {
                this.updating = null;
                for (const w of this.waiters.splice(0)) {
                    if (this.block >= w.min) w.done();
                    else this.waiters.push(w);
                }
            });
        return this.updating;
    }

    private async run() {
        if (!this.index.synced) throw new Error("the log index is still catching up");
        // the head poll and landed txs say which block: only ask the chain when nobody did
        const n = this.wanted > this.block ? this.wanted : BigInt((await this.call("eth_blockNumber", [])) as string);
        if (n <= this.block) return;
        try {
            await this.runAt(n);
        } catch (e) {
            // the head came from one provider, the logs or the block from another that is a block or two behind
            // (a benched RPC_URL sends everything to the fallbacks). Follow the slower one instead of failing every
            // round, the next head poll moves it on
            const why = e instanceof Error ? e.message : String(e);
            const head = /beyond current head block: requested \d+, head (\d+)/.exec(why)?.[1];
            if (!head && !/no block \d+ yet|header not found|unknown block|block not found/i.test(why)) throw e;
            const at = head ? BigInt(head) : n - 1n;
            // asking again for `n` right away would only hit the same provider again
            this.wanted = at;
            if (at <= this.block) return;
            await this.runAt(at);
        }
    }

    /** everything at block `n` */
    private async runAt(n: bigint) {
        this.follow();
        const from = this.index.nextBlock;
        if (n - from > MAX_HEAD_BLOCKS) throw new Error(`the log index is ${n - from} blocks behind`);

        // the head loop just saw this block's time, a landed tx or a waiting phone may ask for one it didn't
        const known = this.header?.n === n ? this.header.time : null;
        const [fetched, block] = await Promise.all([
            this.logs(from, n),
            known === null ? (this.call("eth_getBlockByNumber", [toHex(n), false]) as Promise<{ timestamp: Hex } | null>) : null,
        ]);
        if (known === null && !block) throw new Error(`no block ${n} yet`);
        const time = known ?? Number(BigInt(block!.timestamp));

        // the settled part goes into the index, so it never has to ask the chain itself while it's current
        const settled = n - this.index.depth;
        if (settled >= from) this.index.ingest(fetched, settled);
        this.follow();
        const headLogs = fetched.filter((l) => BigInt(l.blockNumber) >= this.index.nextBlock);

        // no Warptoad log since the last tree sync, no new leaf: keep the tree. A reorg that dropped one of the logs
        // the last sync knew about syncs again too
        const warptoad = this.deployment.contracts.warptoad.toLowerCase();
        const ours = (l: RpcLog) => l.address.toLowerCase() === warptoad;
        const prev = this.state;
        const keyOf = (l: RpcLog) => `${l.blockHash}:${l.logIndex}`;
        const now = new Set(fetched.filter(ours).map(keyOf));
        const lost = (prev?.headLogs ?? []).filter((l) => ours(l) && BigInt(l.blockNumber) >= from).some((l) => !now.has(keyOf(l)));
        const fresh = fetched.some((l) => ours(l) && BigInt(l.blockNumber) > (prev?.block ?? -1n));
        let root = prev?.root;
        let hex = prev?.leaves;
        if (!prev || fresh || lost) {
            const tree = await this.trees.sync([BigInt(this.deployment.treeId)], { blockNumber: n });
            const t = tree[toHex(BigInt(this.deployment.treeId))].tree;
            // the leaves as hex, only the new ones converted when the tree just grew
            const old = prev?.leaves ?? [];
            const leaves = t.leaves as bigint[];
            const grew = old.length <= leaves.length && (old.length === 0 || BigInt(old[old.length - 1]) === leaves[old.length - 1]);
            hex = grew ? [...old, ...leaves.slice(old.length).map(hexOf)] : leaves.map(hexOf);
            root = hexOf(t.size === 0 ? 0n : (t.root as bigint));
            this.roots.set(hex.length, BigInt(root));
            if (this.roots.size > ROOTS_KEPT) this.roots.delete(this.roots.keys().next().value!);
        }

        // globals: read again when a gacha log after the last read may have changed them
        if (!this.globals || this.globalsMoved || headLogs.some((l) => this.movesGlobals(l))) await this.readGlobals(n);
        this.globalsMoved = false;
        if (!this.invites) {
            const g = { address: this.deployment.contracts.gacha, abi: gachaAbi } as const;
            const [tier1, survey] = await Promise.all([
                this.client.readContract({ ...g, functionName: "TIER1_BASE_INVITES" }),
                this.client.readContract({ ...g, functionName: "SURVEY_INVITES" }),
            ]);
            this.invites = { tier1: Number(tier1), survey: Number(survey) };
        }

        this.state = {
            block: n,
            time,
            root: root!,
            leaves: hex!,
            headLogs,
            headNulls: headLogs.filter((l) => ours(l) && l.topics[0] === this.topics.nullified).map((l) => l.topics[1]),
        };
        this.lastError = null;
        const moved = { block: n, warptoad: !prev || fresh || lost };
        for (const f of this.listeners) {
            try {
                f(moved);
            } catch (e) {
                console.log(`feed     listener failed: ${e instanceof Error ? e.message : e}`);
            }
        }
    }
    private globalsMoved = false;

    /** a Stocked, Joined or CutoffSet after the last globals read */
    private movesGlobals(l: RpcLog): boolean {
        return (
            l.address.toLowerCase() === this.deployment.contracts.gacha.toLowerCase() &&
            [this.topics.stocked, this.topics.joined, this.topics.cutoff].includes(l.topics[0]) &&
            BigInt(l.blockNumber) > (this.globals?.block ?? -1n)
        );
    }

    private async readGlobals(n: bigint) {
        const g = { address: this.deployment.contracts.gacha, abi: gachaAbi, blockNumber: n } as const;
        const [stocked, memberCount, cutoff] = await Promise.all([
            this.client.readContract({ ...g, functionName: "stocked" }),
            this.client.readContract({ ...g, functionName: "memberCount" }),
            this.client.readContract({ ...g, functionName: "cutoff" }),
        ]);
        this.globals = { block: n, stocked: Number(stocked), memberCount: Number(memberCount), cutoff: Number(cutoff) };
    }

    /** our contracts' logs in [from, to], LOG_CHUNK blocks per call. All the index's, so it can take them too */
    private async logs(from: bigint, to: bigint): Promise<RpcLog[]> {
        if (to < from) return [];
        const address = this.index.watched;
        const out: RpcLog[] = [];
        for (let start = from; start <= to; start += this.logChunk) {
            const end = start + this.logChunk - 1n < to ? start + this.logChunk - 1n : to;
            out.push(...((await this.call("eth_getLogs", [{ address, fromBlock: toHex(start), toBlock: toHex(end) }])) as RpcLog[]));
        }
        return out;
    }

    /** takes in what the index settled since last time */
    private follow() {
        const fresh = this.index.logsFrom(this.followed);
        this.followed += fresh.length;
        const warptoad = this.deployment.contracts.warptoad.toLowerCase();
        for (const l of fresh) {
            if (this.movesGlobals(l)) this.globalsMoved = true;
            if (l.address.toLowerCase() === warptoad && l.topics[0] === this.topics.nullified) this.nulls.push(l.topics[1]);
            else this.applyGacha(this.members, l);
        }
    }

    private applyGacha(into: Map<string, Member>, l: RpcLog) {
        if (l.address.toLowerCase() !== this.deployment.contracts.gacha.toLowerCase() || !l.topics[1]) return;
        const who = `0x${l.topics[1].slice(26)}`.toLowerCase();
        const kind = l.topics[0];
        if (![this.topics.joined, this.topics.owed, this.topics.claimed, this.topics.survey, this.topics.admin].includes(kind)) return;
        const m = into.get(who) ?? blank();
        const ev = decodeEventLog({ abi: gachaAbi, data: l.data as Hex, topics: l.topics as [Hex, ...Hex[]] });
        const a = ev.args as Record<string, unknown>;
        if (kind === this.topics.joined) {
            m.tier = Number(a.tier);
            m.invitedBy = a.invitedBy as Address;
        } else if (kind === this.topics.owed) {
            m.invitesUsed++;
            m.fliesOwed += a.amount as bigint;
        } else if (kind === this.topics.claimed) m.fliesOwed = 0n;
        else if (kind === this.topics.survey) m.surveyDone = true;
        else if (kind === this.topics.admin) m.isAdmin = a.enabled as boolean;
        into.set(who, m);
    }

    /** settled record plus whatever the unsettled blocks did to it */
    private member(address: string): FeedMember | null {
        const who = address.toLowerCase();
        const base = this.members.get(who);
        const own = new Map<string, Member>(base ? [[who, { ...base }]] : []);
        for (const l of this.state?.headLogs ?? []) if (l.topics[1] && `0x${l.topics[1].slice(26)}`.toLowerCase() === who) this.applyGacha(own, l);
        const m = own.get(who);
        if (!m || (m.tier === 0 && !m.isAdmin)) return null;
        const inv = this.invites!;
        return {
            tier: m.tier,
            surveyDone: m.surveyDone,
            invitesUsed: m.invitesUsed,
            // the contract: none 0, else tier1's base plus the survey's
            invitesAllowed: m.tier === 0 ? 0 : (m.tier === 1 ? inv.tier1 : 0) + (m.surveyDone ? inv.survey : 0),
            invitedBy: m.invitedBy,
            fliesOwed: m.fliesOwed.toString(),
            isAdmin: m.isAdmin,
        };
    }

    /** the answer to GET /feed. Waits up to MIN_WAIT_MS for block `min` */
    async answer(q: { leaves: number; nulls: number; member?: string; min?: bigint }): Promise<FeedAnswer> {
        if (q.min !== undefined && q.min > this.block) {
            let waiter: { min: bigint; done: () => void } | undefined;
            const reached = new Promise<void>((done) => {
                waiter = { min: q.min!, done };
                this.waiters.push(waiter);
            });
            void this.update(q.min);
            const ok = await Promise.race([reached.then(() => true), sleep(MIN_WAIT_MS).then(() => false)]);
            if (!ok) {
                // gave up: out of the list, or every phone that ever waited in vain would stay in it
                this.waiters = this.waiters.filter((w) => w !== waiter);
                throw new FeedNotReady(`the feed isn't at block ${q.min} yet`);
            }
        }
        const s = this.state;
        const g = this.globals;
        if (!s || !g) throw new FeedNotReady(this.lastError ?? "the feed is starting");
        const leavesFrom = q.leaves >= 0 && q.leaves <= s.leaves.length ? q.leaves : 0;
        const nullsFrom = q.nulls >= 0 && q.nulls <= this.nulls.length ? q.nulls : 0;
        return {
            block: s.block.toString(),
            time: s.time,
            root: s.root,
            size: s.leaves.length,
            leavesFrom,
            leaves: s.leaves.slice(leavesFrom),
            nullsFrom,
            nulls: this.nulls.slice(nullsFrom),
            headNulls: s.headNulls,
            stocked: g.stocked,
            memberCount: g.memberCount,
            cutoff: g.cutoff,
            // the contract's withdrawOpen at this block
            withdrawOpen: g.cutoff !== 0 && s.time >= g.cutoff,
            ...(q.member ? { member: this.member(q.member) } : {}),
        };
    }
}

export class FeedNotReady extends Error {}

/** about a day of blocks with a Warptoad tx in each */
const ROOTS_KEPT = 7_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const hexOf = (n: bigint) => `0x${n.toString(16)}`;

/** the tree library asks eth_chainId on every sync: answered here, it never changes */
function chainIdOnce(fetchFn: typeof upstreamFetch, chainId: number): typeof upstreamFetch {
    return async (input, init) => {
        const body = typeof init?.body === "string" ? init.body : "";
        if (body.includes('"eth_chainId"')) {
            try {
                const req = JSON.parse(body) as { id: unknown } | { id: unknown; method: string }[];
                if (!Array.isArray(req)) return new Response(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: toHex(chainId) }), { headers: { "content-type": "application/json" } });
            } catch {
                // not ours to answer
            }
        }
        return fetchFn(input, init);
    };
}
