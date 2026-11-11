/**
 * Every request the relayer sends to the chain goes through here: the phones' /rpc proxy, the log index, the shop
 * and the relayer's own viem clients. A request for RPC_URL may end up at one of RPC_FALLBACKS instead.
 *
 *   pace: each provider gets at most its share of JSON-RPC calls in any one second, a batch of 5 counts as 5.
 *   UPSTREAM_RPS for RPC_URL (Alchemy's free tier said 429 at around 10), FALLBACK_RPS for each fallback
 *   fail over: a 429, a 5xx or no answer at all benches that provider for BENCH_MS and the call goes to the next
 *   one. So does any 4xx from a fallback. When every provider is benched it waits for the first to come back, up to ROUNDS times
 *   sent transactions: a 5xx or a dropped connection may still have gone through, those don't get sent again.
 *   A 429 was never processed, so that one moves on
 *   two kinds of caller, see upstreamFetchWith:
 *     spread  the phones' reads and the log index go to whichever provider has the shortest line, so the fallbacks
 *             carry load all the time instead of only once RPC_URL refuses
 *     urgent  the relayer's own clients (trades, packs, joins) stay on RPC_URL, which sees its own pending nonce,
 *             and skip the line: the phones' polling must never make a trade time out
 *
 * Locally (no UPSTREAM_RPS, no fallbacks) nothing is paced and every call goes where it was asked to.
 */
const PRIMARY = process.env.RPC_URL;
const FALLBACKS = (process.env.RPC_FALLBACKS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
const PRIMARY_RPS = Number(process.env.UPSTREAM_RPS ?? 0);
const FALLBACK_RPS = Number(process.env.FALLBACK_RPS ?? 5);
const BENCH_MS = 20_000;
const ROUNDS = 4;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** calls sent in the last second, oldest first */
type Sent = { at: number; weight: number };
type Provider = { url: string; rps: number; sent: Sent[]; line: Promise<void>; waiting: number; benchedUntil: number };
const provider = (url: string, rps: number): Provider => ({ url, rps, sent: [], line: Promise.resolve(), waiting: 0, benchedUntil: 0 });
const providers = new Map<string, Provider>();
if (PRIMARY) providers.set(PRIMARY, provider(PRIMARY, PRIMARY_RPS));
for (const url of FALLBACKS) providers.set(url, provider(url, FALLBACK_RPS));

/** the host only: provider URLs carry the API key in the path */
export const hostOf = (url: string) => new URL(url).host;
export const fallbackHosts = () => FALLBACKS.map(hostOf);

// a little over a second: calls leave a busy process a bit late and arrive bunched
const WINDOW_MS = 1100;

/** calls in the last second. A token bucket let twice the limit through in one second: a full bucket plus a refill */
function used(p: Provider, now: number): number {
    while (p.sent.length && now - p.sent[0].at >= WINDOW_MS) p.sent.shift();
    return p.sent.reduce((n, s) => n + s.weight, 0);
}

/**
 * slots per second on RPC_URL only urgent calls get: with the phones filling every slot, a trade waited 9 s in a
 * load test even past the line
 */
const URGENT_RESERVE = 2;

/** how many calls per second this kind of caller may fill at `p` */
const capOf = (p: Provider, urgent: boolean) => (urgent || p.url !== PRIMARY ? p.rps : Math.max(1, p.rps - URGENT_RESERVE));

/** waits until `weight` more calls fit into the last second (a batch bigger than the cap: an empty second), then sends */
async function take(p: Provider, weight: number, cap: number) {
    const need = Math.min(weight, cap);
    for (;;) {
        const now = Date.now();
        if (used(p, now) + need <= cap) {
            p.sent.push({ at: now, weight });
            return;
        }
        // the oldest call leaves the window first
        await sleep(Math.max(1, WINDOW_MS - (now - p.sent[0].at)));
    }
}

/**
 * at most rps calls per provider in any one second. Waiters queue, so a big batch isn't overtaken forever.
 * Urgent calls don't queue: they take the next free slot, URGENT_RESERVE of them only they can take
 */
async function pace(p: Provider, weight: number, urgent: boolean): Promise<void> {
    if (!p.rps) return;
    p.waiting += weight;
    try {
        if (urgent) return await take(p, weight, capOf(p, true));
        const turn = p.line.then(() => take(p, weight, capOf(p, false)));
        p.line = turn.catch(() => {});
        await turn;
    } finally {
        p.waiting -= weight;
    }
}

/** about how long a call of `weight` would wait at `p` right now, in seconds */
function waitAt(p: Provider, weight: number): number {
    if (!p.rps) return 0;
    const cap = capOf(p, false);
    return Math.max(0, used(p, Date.now()) + p.waiting + Math.min(weight, cap) - cap) / cap;
}

function weightOf(body: unknown): number {
    if (typeof body !== "string") return 1;
    try {
        const parsed = JSON.parse(body);
        return Array.isArray(parsed) ? Math.max(1, parsed.length) : 1;
    } catch {
        return 1;
    }
}

const sendsTx = (body: unknown) => typeof body === "string" && body.includes("eth_sendRawTransaction");

/**
 * the order to try, benched ones last: the asked-for provider first, then the fallbacks. Spread: the shortest line
 * first, the asked-for one wins a tie
 */
function order(asked: string, spread: boolean, weight: number): Provider[] {
    const first = providers.get(asked);
    if (!first) return [provider(asked, 0)];
    const list = [first, ...[...providers.values()].filter((p) => p !== first)];
    const now = Date.now();
    const free = list.filter((p) => p.benchedUntil <= now);
    // a stable sort keeps the asked-for one ahead on a tie
    if (spread) free.sort((a, b) => waitAt(a, weight) - waitAt(b, weight));
    return [...free, ...list.filter((p) => p.benchedUntil > now).sort((a, b) => a.benchedUntil - b.benchedUntil)];
}

type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

/** fetch with pacing and fail over. Same signature as fetch, so viem's http transport takes it as fetchFn */
export function upstreamFetchWith({ spread = false, urgent = false }: { spread?: boolean; urgent?: boolean }): Fetch {
    return (input, init) => upstreamFetchOnce(input, init, spread, urgent);
}

/** the plain kind: asked-for provider first, in line with everyone else */
export const upstreamFetch: Fetch = upstreamFetchWith({});

async function upstreamFetchOnce(input: string | URL | Request, init: RequestInit | undefined, spread: boolean, urgent: boolean): Promise<Response> {
    const asked = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const weight = weightOf(init?.body);
    const tx = sendsTx(init?.body);
    let last: Response | undefined;
    let lastError: unknown;
    const signal = init?.signal;
    for (let round = 0; round < ROUNDS; round++) {
        for (const p of order(asked, spread && !tx, weight)) {
            // the caller gave up (viem times out after 10 s): that's nobody's fault, and every further fetch with this
            // signal would fail at once. Counting those benched all providers in a row, again and again
            signal?.throwIfAborted();
            const wait = p.benchedUntil - Date.now();
            if (wait > 0) await sleep(wait);
            await pace(p, weight, urgent);
            signal?.throwIfAborted();
            let why: string;
            try {
                const res = await fetch(p.url, init);
                // a fallback that refuses with a 4xx is the fallback's problem: drpc's keyless plan answers every Sepolia
                // call with 400 "chain is not available on free plan". RPC_URL's own 4xx goes back to the caller
                const refusedByFallback = res.status >= 400 && res.status < 500 && p.url !== PRIMARY && providers.has(p.url);
                if (res.status !== 429 && !refusedByFallback && (res.status < 500 || tx)) return res;
                await last?.body?.cancel().catch(() => {});
                last = res;
                why = `said ${res.status}`;
            } catch (e) {
                if (signal?.aborted || tx) throw e;
                lastError = e;
                why = `failed: ${e instanceof Error ? e.message : e}`;
            }
            if (p.benchedUntil <= Date.now() && providers.size > 1) console.log(`rpc      ${hostOf(p.url)} ${why}, benched for ${BENCH_MS / 1000}s`);
            // with one provider there's nobody to switch to: back off instead, 0.5 s doubling
            p.benchedUntil = Date.now() + (providers.size > 1 ? BENCH_MS : 500 * 2 ** round);
        }
    }
    if (last) return last;
    throw lastError;
}
