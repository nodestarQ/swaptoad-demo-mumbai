/**
 * The app's chain access in production: phones POST JSON-RPC to /rpc, the relayer forwards it to RPC_URL, so the
 * provider's key never reaches a phone and every phone shares one origin.
 *
 *   read methods only: phones never send raw txs, the relayer does that itself
 *   batches go upstream as batches
 *   eth_getLogs on our own contracts comes from the relayer's LogIndex (logindex.ts) when it has those blocks,
 *   anything else gets split into LOG_CHUNK blocks per call: providers cap the range, Alchemy's free tier at 10
 *   the same read from many phones goes upstream once, see ReadCache
 */
import type { LogIndex } from "./logindex.ts";
import { upstreamFetch as pinnedFetch, upstreamFetchWith } from "./upstream.ts";

const upstreamFetch = upstreamFetchWith({ spread: true });
type RpcRequest = { jsonrpc: "2.0"; id: number | string | null; method: string; params?: unknown[] };
type RpcResponse = { jsonrpc: "2.0"; id: RpcRequest["id"]; result?: unknown; error?: { code: number; message: string } };

const READ_METHODS = new Set([
    "eth_chainId",
    "net_version",
    "eth_blockNumber",
    "eth_call",
    "eth_estimateGas",
    "eth_gasPrice",
    "eth_maxPriorityFeePerGas",
    "eth_feeHistory",
    "eth_getBalance",
    "eth_getCode",
    "eth_getStorageAt",
    "eth_getTransactionCount",
    "eth_getBlockByNumber",
    "eth_getBlockByHash",
    "eth_getTransactionByHash",
    "eth_getTransactionReceipt",
    "eth_getLogs",
]);

// small batches: each one fits the smallest provider's second (FALLBACK_RPS, 5) and can go to another provider, so a phone's big batch neither
// leaves one provider in debt for seconds nor waits for a single one
const BATCH = 5;

/** reads at "latest" (or no block) may be this old. Every open app polls the same few values every few seconds */
const LATEST_MS = 2_000;
/** a read pinned to a block number doesn't change, short of a reorg */
const PINNED_MS = 60_000;
const NEVER_CHANGE = new Set(["eth_chainId", "net_version"]);
const HEX_BLOCK = /^0x[0-9a-f]+$/i;

/**
 * Answers and in-flight calls by method and params. Only results are kept, errors always go upstream again.
 * Reads at "latest" are only good for the block they were read at: a newer block, from a receipt or the block number,
 * drops them all, and an answer that set out before it isn't kept. Otherwise a phone that just saw its tx land would
 * read the state from before it, like the forwarder nonce it just used
 */
export class ReadCache {
    private done = new Map<string, { at: number; ttl: number; result: unknown }>();
    private flying = new Map<string, { gen: number; answer: Promise<RpcResponse> }>();
    private sweptAt = 0;
    private head = -1n;
    /** goes up with every newer block, an answer from an older generation isn't kept */
    private gen = 0;
    readonly on: boolean;
    constructor(on = true) {
        this.on = on;
    }

    static ttl(r: RpcRequest): number {
        if (NEVER_CHANGE.has(r.method)) return Infinity;
        // a receipt is final once there is one. A tx by hash may still be pending, that one counts as latest
        if (r.method === "eth_getTransactionReceipt") return PINNED_MS;
        if (r.method === "eth_estimateGas") return 0;
        const params = r.params ?? [];
        const last = params[params.length - 1];
        // eth_call, eth_getBalance and friends take the block as the last param, eth_getBlockByNumber first
        const tag = r.method === "eth_getBlockByNumber" ? params[0] : last;
        if (typeof tag === "string" && HEX_BLOCK.test(tag)) return PINNED_MS;
        if (typeof tag === "object" && tag && "blockHash" in tag) return PINNED_MS;
        return LATEST_MS;
    }

    async get(r: RpcRequest, fetch: (r: RpcRequest) => Promise<RpcResponse>): Promise<RpcResponse> {
        const ttl = ReadCache.ttl(r);
        if (ttl === 0 || !this.on) return fetch(r);
        const key = `${r.method}:${JSON.stringify(r.params ?? [])}`;
        const now = Date.now();
        this.sweep(now);
        const hit = this.done.get(key);
        if (hit && now - hit.at < hit.ttl) return { jsonrpc: "2.0", id: r.id, result: hit.result };
        let flight = this.flying.get(key);
        // a flight from before the newest block may bring old state, a latest read waits for a fresh one
        if (!flight || (ttl === LATEST_MS && flight.gen !== this.gen)) {
            const gen = this.gen;
            const answer = fetch(r);
            const mine = { gen, answer };
            flight = mine;
            this.flying.set(key, mine);
            answer.then(
                (a) => {
                    if (this.flying.get(key) === mine) this.flying.delete(key);
                    if (a.error || a.result === undefined || a.result === null) return;
                    if (r.method === "eth_getTransactionReceipt") this.sawBlock((a.result as { blockNumber?: string }).blockNumber);
                    if (r.method === "eth_blockNumber") this.sawBlock(a.result as string);
                    // no receipt yet is an answer that changes any moment, and a latest read from an older block is stale
                    if (r.method === "eth_blockNumber" ? BigInt(a.result as string) < this.head : ttl === LATEST_MS && gen !== this.gen) return;
                    this.done.set(key, { at: Date.now(), ttl, result: a.result });
                },
                () => {
                    if (this.flying.get(key) === mine) this.flying.delete(key);
                },
            );
        }
        const a = await flight.answer;
        return { ...a, id: r.id };
    }

    /** a block newer than any seen: every latest read is from before it */
    sawBlock(block: string | bigint | undefined) {
        if (block === undefined || block === null) return;
        const n = BigInt(block);
        if (n <= this.head) return;
        this.head = n;
        this.gen++;
        for (const [k, v] of this.done) if (v.ttl === LATEST_MS) this.done.delete(k);
    }

    private sweep(now: number) {
        if (now - this.sweptAt < 30_000) return;
        this.sweptAt = now;
        for (const [k, v] of this.done) if (now - v.at >= v.ttl) this.done.delete(k);
    }
}

/** `cache`: share reads between phones, see ReadCache. Pass one to feed it blocks from elsewhere */
export function rpcProxy({ upstream, logChunk, index, cache = new ReadCache() }: { upstream: string; logChunk: number; index?: LogIndex; cache?: ReadCache }) {
    let id = 1;
    async function call(reqs: RpcRequest[]): Promise<RpcResponse[]> {
        if (reqs.length === 0) return [];
        const res = await upstreamFetch(upstream, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(reqs) });
        if (!res.ok) throw new Error(`rpc upstream said ${res.status}`);
        const out = (await res.json()) as RpcResponse[] | RpcResponse;
        return Array.isArray(out) ? out : [out];
    }
    async function one(method: string, params: unknown[]): Promise<unknown> {
        const [r] = await call([{ jsonrpc: "2.0", id: id++, method, params }]);
        if (r.error) throw new Error(r.error.message);
        return r.result;
    }

    /** a wide eth_getLogs, chunk by chunk, results in order */
    async function logs(req: RpcRequest): Promise<RpcResponse> {
        const filter = (req.params?.[0] ?? {}) as { fromBlock?: string; toBlock?: string; blockHash?: string };
        const asNumber = async (tag: string | undefined, fallback: string) => {
            const t = tag ?? fallback;
            return t === "latest" || t === "safe" || t === "finalized" || t === "pending" ? BigInt((await one("eth_blockNumber", [])) as string) : BigInt(t);
        };
        if (filter.blockHash) return (await call([req]))[0];
        if (index?.covers(filter, index.head)) return { jsonrpc: "2.0", id: req.id, result: index.query(filter) };
        const from = await asNumber(filter.fromBlock, "latest");
        const to = await asNumber(filter.toBlock, "latest");
        if (to - from < BigInt(logChunk)) return (await call([req]))[0];
        const found: unknown[] = [];
        for (let start = from; start <= to; start += BigInt(logChunk)) {
            const end = start + BigInt(logChunk) - 1n < to ? start + BigInt(logChunk) - 1n : to;
            const part = await one("eth_getLogs", [{ ...filter, fromBlock: `0x${start.toString(16)}`, toBlock: `0x${end.toString(16)}` }]);
            found.push(...(part as unknown[]));
        }
        return { jsonrpc: "2.0", id: req.id, result: found };
    }

    /** answers in the order asked, refused methods get an error entry instead of failing the whole batch */
    return async function handle(body: unknown): Promise<RpcResponse | RpcResponse[]> {
        const batch = Array.isArray(body);
        const reqs = (batch ? body : [body]) as RpcRequest[];
        const out: RpcResponse[] = new Array(reqs.length);
        const plain: number[] = [];
        await Promise.all(
            reqs.map(async (r, i) => {
                if (!r || typeof r.method !== "string" || !READ_METHODS.has(r.method)) {
                    out[i] = { jsonrpc: "2.0", id: r?.id ?? null, error: { code: -32601, message: `${r?.method} isn't available here` } };
                } else if (r.method === "eth_getLogs") {
                    out[i] = await logs(r).catch((e) => ({ jsonrpc: "2.0" as const, id: r.id, error: { code: -32000, message: String(e.message ?? e) } }));
                } else {
                    plain.push(i);
                }
            }),
        );
        // reads someone asked a moment ago come from the cache, the rest go upstream in small batches at once
        const misses: number[] = [];
        const waiters: Promise<void>[] = [];
        const ask = new Map<number, (a: RpcResponse) => void>();
        // cache.get calls its fetch before its first await, so `misses` is complete once this loop is done
        for (const i of plain) {
            waiters.push(
                cache
                    .get(reqs[i], (r) => new Promise<RpcResponse>((resolve) => (misses.push(i), ask.set(i, resolve), void r)))
                    .then((a) => void (out[i] = a)),
            );
        }
        const chunks: number[][] = [];
        for (let k = 0; k < misses.length; k += BATCH) chunks.push(misses.slice(k, k + BATCH));
        await Promise.all(
            chunks.map(async (idx) => {
                let byId = new Map<string, RpcResponse>();
                try {
                    // the upstream may answer a batch in any order, ids put it back
                    const answers = await call(idx.map((i) => reqs[i]));
                    byId = new Map(answers.map((a) => [JSON.stringify(a.id), a]));
                } catch (e) {
                    for (const i of idx) ask.get(i)!({ jsonrpc: "2.0", id: reqs[i].id, error: { code: -32603, message: String((e as Error).message ?? e) } });
                    throw e;
                }
                for (const i of idx) ask.get(i)!(byId.get(JSON.stringify(reqs[i].id)) ?? { jsonrpc: "2.0", id: reqs[i].id, error: { code: -32603, message: "no answer upstream" } });
            }),
        );
        await Promise.all(waiters);
        return batch ? out : out[0];
    };
}

/**
 * a plain JSON-RPC call to `upstream`, for the relayer's own use (the log index, the feed). Never spread: a fallback a
 * block behind answers eth_getLogs for a block it doesn't have yet with nothing, and the index would skip those logs
 * for good. Fallbacks only get these when `upstream` fails
 */
export function upstreamCall(upstream: string) {
    let id = 1;
    return async (method: string, params: unknown[]): Promise<unknown> => {
        const res = await pinnedFetch(upstream, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ jsonrpc: "2.0", id: id++, method, params }),
        });
        if (!res.ok) throw new Error(`rpc upstream said ${res.status}`);
        const out = (await res.json()) as { result?: unknown; error?: { message: string } };
        if (out.error) throw new Error(out.error.message);
        return out.result;
    };
}

/** how many calls a body counts as, for the rate limit */
export const rpcWeight = (body: unknown) => (Array.isArray(body) ? Math.max(1, body.length) : 1);
