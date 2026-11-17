/**
 * HTTP face of the relayer. `pnpm relayer` after `pnpm chain` and `pnpm deploy:local`.
 *
 *   POST /forward   { request: ForwardRequest }  -> { hash }
 *   POST /shielded  { tx: ShieldedTx }           -> { hash }
 *   POST /shop/pack PackRequest                  -> { payload }, one random listing, see shop.ts
 *   GET  /shop      -> listings free, reserved and sold
 *   GET  /pool      -> where each card is, from the log index
 *   GET  /notes     -> every tx's nullifiers and commitments, for restoring from 12 words, see notesTable
 *   GET  /inbox?from=<block> -> the v2 Message logs from there on, for the toad address inbox, see inbox.ts
 *   GET  /registry?from=<n>  -> toad address bundles from position n on, POST /registry { bundle }, see registry.ts
 *   GET  /market    -> open market listings, POST /market a MarketPost, POST /market/peek { id }, see market.ts
 *   POST /batch     { codes } -> a batch link's status, GET /batch/<id>, POST /batch/<id>/take { holder } -> { payload },
 *                   POST /batch/<id>/close { signature }, see batch.ts
 *   GET  /badges    -> { open }, POST /badges/claim BadgeClaim -> { tx }: a badge proof, paid in Flies, see badges.ts
 *   GET  /health                                 -> sponsor address and balance
 *   POST /rpc       JSON-RPC, read methods only  -> forwarded to RPC_URL, see rpc.ts
 *
 * The web dev server proxies /relay here, so phones on the LAN only ever talk to one https origin. In production
 * Caddy sends /relay/* and /rpc here (deploy/Caddyfile).
 *
 * Env: BADGE_KEY (a gacha admin's private key or words, pays badges through StaffFlies; local: the dev admin),
 * DEPLOYMENT (local|sepolia), RPC_URL, RPC_FALLBACKS, UPSTREAM_RPS, FALLBACK_RPS, RELAYER_KEY, PORT, LOG_CHUNK, LOG_CALLS, LOG_INDEX, TRUST_PROXY. Outside of local,
 * RPC_URL and RELAYER_KEY are required: the hardhat dev key is public.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { formatEther, keccak256, toBytes, toHex, type Hex } from "viem";
import { BadgeProver, newWalletState, parseBig, stringifyBig, SwaptoadWallet, type ForwardRequest, type MarketPost, type PackRequest, type ShieldedTx } from "@swaptoad/sdk";
import { BbProver } from "@swaptoad/sdk/prover";
import { deployment as localDeployment, isLocal } from "./deployment.ts";
import { clientIp, limiter } from "./limit.ts";
import { createRelayer, HARDHAT_RELAYER_KEY, MaybeSent, reasonOf } from "./relayer.ts";
import { LogIndex } from "./logindex.ts";
import { ReadCache, rpcProxy, rpcWeight, upstreamCall } from "./rpc.ts";
import { Feed, FeedNotReady } from "./feed.ts";
import { fallbackHosts, hostOf } from "./upstream.ts";
import { PackShop, shopStatePath } from "./shop.ts";
import { Market, marketStatePath, spentOnChain, type SpentCheck } from "./market.ts";
import { buildNoteTable } from "./notes.ts";
import { Batches, batchStatePath, BatchRefused } from "./batch.ts";
import { Inbox } from "./inbox.ts";
import { Registry, RegistryRefused, registryStatePath } from "./registry.ts";
import { BadgeDesk, BadgeRefused, badgeStatePath } from "./badges.ts";

const PORT = Number(process.env.PORT ?? 8787);
if (!isLocal && (!process.env.RPC_URL || !process.env.RELAYER_KEY)) {
    throw new Error(`chain ${localDeployment.chainId} needs RPC_URL and RELAYER_KEY, see deploy/README.md`);
}
const RPC_URL = process.env.RPC_URL ?? "http://127.0.0.1:8545";
const KEY = (process.env.RELAYER_KEY ?? HARDHAT_RELAYER_KEY) as Hex;
const LOG_CHUNK = Number(process.env.LOG_CHUNK ?? 5000);

// the staff pages' "everything since the deploy" log queries, answered from here. LOG_INDEX=0 turns it off
const index =
    process.env.LOG_INDEX === "0"
        ? undefined
        : new LogIndex(upstreamCall(RPC_URL), {
              // the cards too: their Transfer logs say where each token is, for the staff pool page
              addresses: [localDeployment.contracts.gacha, localDeployment.contracts.warptoad, localDeployment.contracts.cards],
              from: BigInt(localDeployment.deployBlock),
              step: LOG_CHUNK,
              confirmations: isLocal ? 0 : 3,
              // every 6 s: 12 calls is 2 per second during a backfill, the rest of UPSTREAM_RPS stays with the phones
              perRound: Number(process.env.LOG_CALLS ?? (isLocal ? Infinity : 12)),
              // next to the shop file, named by deployId: a fresh hardhat chain reuses addresses and block numbers
              file: shopStatePath(localDeployment).replace(/[^/]+\.json$/, `logs-${localDeployment.chainId}-${localDeployment.deployId ?? localDeployment.contracts.gacha}.json`),
          });
// no timer of its own: the feed's head loop backfills it after a start and then hands it the settled logs
// shared reads for the phones. Off locally, where nothing is rate limited and hardhat makes a block per tx.
// RPC_CACHE=0 turns it off live too, RPC_CACHE=1 on locally (tests)
const readCache = new ReadCache(process.env.RPC_CACHE ? process.env.RPC_CACHE !== "0" : !isLocal);
const rpc = rpcProxy({ upstream: RPC_URL, logChunk: LOG_CHUNK, index, cache: readCache });
// what the phones used to poll one by one, once per block for everyone: see feed.ts. Needs the log index
// It's also the relayer's one clock: a new block makes every "latest" read in the cache old, and the shop checks
// its sales when Warptoad logged something
const feed = index ? new Feed({ deployment: localDeployment, index, call: upstreamCall(RPC_URL), rpcUrl: RPC_URL, logChunk: LOG_CHUNK }) : undefined;
if (feed) {
    feed.onUpdate(({ block }) => readCache.sawBlock(toHex(block)));
    feed.start();
} else if (readCache.on) {
    // no feed (LOG_INDEX=0) but a cache: it still needs to hear about new blocks
    const headCall = upstreamCall(RPC_URL);
    setInterval(() => headCall("eth_blockNumber", []).then((n) => readCache.sawBlock(n as string), () => {}), 12_000).unref();
}

// per IP: a phone at the booth stays far below these, a script hammering the sponsor wallet doesn't
const allow = limiter({
    tx: { perMinute: 20, burst: 10 },
    pack: { perMinute: 10, burst: 5 },
    market: { perMinute: 10, burst: 5 },
    peek: { perMinute: 30, burst: 10 },
    // a link posted publicly: one person takes one code, a script trying to empty the batch gets slowed down
    batch: { perMinute: 4, burst: 3 },
    // a phone registers once, but a booth's wifi puts many phones behind one IP. A script filling the registry gets
    // slowed down, REGISTRY_MAX caps it
    register: { perMinute: 30, burst: 20 },
    // a claim is a proof check and a tx: a phone claims a handful in its life
    badge: { perMinute: 6, burst: 4 },
    rpc: { perMinute: 1200, burst: 600 },
    // a phone asks every 5 s, a booth's wifi puts hundreds of phones behind one IP. The feed answers from memory,
    // this only stops a script from flooding it
    feed: { perMinute: 20_000, burst: 2_000 },
});
const RULE: Record<string, string> = { "/forward": "tx", "/shielded": "tx", "/shop/pack": "pack", "/market": "market", "/market/peek": "peek", "/registry": "register", "/badges/claim": "badge" };

const relayer = createRelayer({ rpcUrl: RPC_URL, privateKey: KEY, deployment: localDeployment, onBlock: (b) => {
        readCache.sawBlock(b);
        // a phone waiting for its tx asks the feed for that block next
        void feed?.update(b);
    },
});

// the shop proves its refunds itself, one prover for the process, made on the first sale
let prover: Promise<BbProver> | null = null;
const shop = new PackShop({
    deployment: localDeployment,
    client: relayer.client,
    submitter: relayer,
    prover: () => (prover ??= BbProver.create()),
    // its tree and spent checks from the feed in this process, like a phone's: no chain calls of its own
    feed: feed ? (q) => feed.answer(q) : undefined,
});
// the market answers "still open?" from the log index's Nullified events, no chain calls. Without an index it reads
// the contract
const NULLIFIED = keccak256(toBytes("Nullified(uint256)"));
/**
 * the public table a wallet needs to find its notes again from its 12 words, see notes.ts. Built from the log index,
 * again only when the index moved
 */
let notesCache: { head: bigint; body: string } | null = null;
function notesTable(): string {
    if (!index) throw new Error("the log index is off (LOG_INDEX=0)");
    if (notesCache?.head === index.head) return notesCache.body;
    const table = buildNoteTable(index.query({ address: localDeployment.contracts.warptoad, fromBlock: "earliest" }));
    const body = JSON.stringify({ head: index.head.toString(), ...table });
    notesCache = { head: index.head, body };
    return body;
}
const spent: SpentCheck = index
    ? async (ns) => {
          const seen = new Set(index.query({ address: localDeployment.contracts.warptoad, topics: [NULLIFIED], fromBlock: "earliest" }).map((l) => BigInt(l.topics[1])));
          return ns.map((n) => seen.has(n));
      }
    : spentOnChain(relayer.client, localDeployment);
// the toad address inbox: every v2 message, settled from the index, the unsettled blocks from the feed
const inbox = index ? new Inbox({ index, warptoad: localDeployment.contracts.warptoad, head: () => feed?.headLogs() ?? [] }) : undefined;
const registry = new Registry(registryStatePath(shopStatePath(localDeployment), localDeployment));

// badges: needs the feed (it knows which tree roots were real), StaffFlies and a staff key to pay with
const BADGE_KEY = process.env.BADGE_KEY ?? (isLocal ? localDeployment.dev?.adminMnemonic : undefined);
let badgeProver: Promise<BadgeProver> | null = null;
const badgeStaff =
    BADGE_KEY && localDeployment.contracts.staffFlies && feed
        ? new SwaptoadWallet({
              deployment: localDeployment,
              client: relayer.client,
              submitter: relayer,
              prover: async () => {
                  throw new Error("the badge desk proves nothing");
              },
              state: newWalletState(BADGE_KEY, { handle: "badges", avatar: "🏅" }),
          })
        : null;
const badges =
    badgeStaff && feed
        ? new BadgeDesk({
              deployment: localDeployment,
              path: badgeStatePath(shopStatePath(localDeployment), localDeployment),
              knownRoot: (root, size) => feed.knownRoot(root, size),
              verifier: () => (badgeProver ??= BadgeProver.create()),
              pay: (amount, pre, message) => badgeStaff.staffShieldFlies(amount, pre, message),
          })
        : null;
const batches = new Batches({ deployment: localDeployment, client: relayer.client, path: batchStatePath(shopStatePath(localDeployment), localDeployment) });
const market = new Market({ deployment: localDeployment, client: relayer.client, checker: shop.wallet, spent, path: marketStatePath(shopStatePath(localDeployment), localDeployment) });

// a shutdown waits for a refund that's on its way
let settling: Promise<unknown> = Promise.resolve();
function settle() {
    if (draining) return;
    settling = shop.settle().then(
        (sold) => sold.forEach((id) => console.log(`shop     sold #${id}, refund sent`)),
        (e) => console.log(`shop     settling failed: ${reasonOf(e)}`),
    );
}
// a sale is a Warptoad tx: check when Warptoad logged something. Once a minute anyway, for refunds to retry.
// Without a feed every 3 s as before, each round reads the chain
if (feed) {
    feed.onUpdate(({ warptoad }) => warptoad && settle());
    setInterval(settle, 60_000);
} else setInterval(settle, 3000);

/**
 * docker stop (an update) sends SIGTERM. From then on no new transactions, the ones under way get to land: a cut off
 * tx may still go through while the phone only hears an error. compose.yml gives it 60 s, this takes at most 50
 */
let draining = false;
let inflight = 0;
const TX_PATHS = new Set(["/forward", "/shielded", "/shop/pack", "/market"]);
async function shutdown(signal: string) {
    if (draining) return;
    draining = true;
    console.log(`stopping (${signal}): no new transactions, ${inflight} still under way`);
    const until = Date.now() + 50_000;
    while (inflight > 0 && Date.now() < until) await new Promise((r) => setTimeout(r, 250));
    await Promise.race([settling, new Promise((r) => setTimeout(r, Math.max(0, until - Date.now())))]);
    console.log(inflight ? `stopping with ${inflight} unfinished` : "stopped cleanly");
    process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

/**
 * where every card is, from the cards' Transfer logs in the index: one letter per token id, p still in the gacha,
 * s in Warptoad (a private note), o withdrawn to some address. No chain call at all
 */
function pool() {
    if (!index) throw new Error("the log index is off (LOG_INDEX=0)");
    const { cards, gacha, vault } = localDeployment.contracts;
    const where: string[] = new Array(localDeployment.totalSupply).fill("p");
    for (const l of index.query({ address: cards, topics: [TRANSFER], fromBlock: "earliest" })) {
        const id = Number(BigInt(l.topics[3]));
        const to = `0x${l.topics[2].slice(26)}`.toLowerCase();
        if (id >= 1 && id <= where.length) where[id - 1] = to === gacha.toLowerCase() ? "p" : to === vault.toLowerCase() ? "s" : "o";
    }
    return { where: where.join(""), block: index.head.toString(), synced: index.synced };
}

async function raw(req: IncomingMessage): Promise<string> {
    let text = "";
    for await (const chunk of req) {
        text += chunk;
        if (text.length > 2_000_000) throw new Error("request too big");
    }
    return text;
}

/** our own endpoints carry bigints as "123n", see stringifyBig */
async function body<T>(req: IncomingMessage): Promise<T> {
    return parseBig<T>(await raw(req));
}

function reply(res: ServerResponse, status: number, data: unknown) {
    // a second answer to the same request used to throw and take the whole relayer down
    if (res.headersSent) return void res.end();
    res.writeHead(status, {
        "content-type": "application/json",
        "access-control-allow-origin": "*",
        "access-control-allow-headers": "content-type",
    });
    res.end(stringifyBig(data));
}

createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://relayer");
    const path = url.pathname.replace(/^\/relay/, "");
    const ip = clientIp(req);
    try {
        if (req.method === "OPTIONS") return reply(res, 204, {});
        if (req.method === "POST" && RULE[path] && !allow(RULE[path], ip)) return reply(res, 429, { error: "slow down a little and try again" });
        if (req.method === "POST" && TX_PATHS.has(path)) {
            if (draining) return reply(res, 503, { error: "The server is restarting for an update, try again in a minute" });
            inflight++;
            res.on("close", () => inflight--);
            // a tx on its way: its sender looks at the feed next
            feed?.touch();
        }
        if (req.method === "POST" && path === "/rpc") {
            // plain JSON: JSON-RPC strings must arrive upstream exactly as sent
            const call: unknown = JSON.parse(await raw(req));
            if (!allow("rpc", ip, rpcWeight(call))) return reply(res, 429, { error: "too many chain reads, try again in a moment" });
            // the answer first, then the header: a failing upstream must still be able to reply 400
            const answer = JSON.stringify(await rpc(call));
            res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*" });
            return res.end(answer);
        }
        if (req.method === "GET" && path === "/health") {
            const balance = await relayer.client.getBalance({ address: relayer.address });
            return reply(res, 200, { relayer: relayer.address, balance: formatEther(balance), chainId: localDeployment.chainId });
        }
        if (req.method === "POST" && path === "/forward") {
            const { request } = await body<{ request: ForwardRequest }>(req);
            const hash = await relayer.forward(request);
            console.log(`forward  ${request.from} ${request.data.slice(0, 10)} ${hash}`);
            return reply(res, 200, { hash });
        }
        if (req.method === "POST" && path === "/shop/pack") {
            const request = await body<PackRequest>(req);
            const out = await shop.reserve(request);
            console.log(`shop     reserved a listing for ${request.member}`);
            return reply(res, 200, out);
        }
        if (req.method === "GET" && path === "/feed") {
            if (!feed) return reply(res, 503, { error: "no feed here: the log index is off (LOG_INDEX=0)" });
            if (!allow("feed", ip)) return reply(res, 429, { error: "slow down a little and try again" });
            // someone is watching: the head loop ticks once a block for a while
            feed.touch();
            const q = url.searchParams;
            const count = (k: string) => Math.max(0, Math.floor(Number(q.get(k) ?? 0)) || 0);
            const member = q.get("member");
            const min = q.get("min");
            try {
                const answer = await feed.answer({
                    leaves: count("leaves"),
                    nulls: count("nulls"),
                    member: member && /^0x[0-9a-fA-F]{40}$/.test(member) ? member : undefined,
                    min: min && /^\d{1,12}$/.test(min) ? BigInt(min) : undefined,
                });
                res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store", "access-control-allow-origin": "*" });
                return res.end(JSON.stringify(answer));
            } catch (e) {
                // not there yet: the app reads the chain itself meanwhile, no need to log every phone asking
                if (e instanceof FeedNotReady) return reply(res, 503, { error: e.message });
                throw e;
            }
        }
        if (req.method === "GET" && path === "/shop") return reply(res, 200, shop.stats());
        if (req.method === "GET" && path === "/pool") return reply(res, 200, pool());
        if (req.method === "GET" && path === "/notes") {
            res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*" });
            return res.end(notesTable());
        }
        if (req.method === "GET" && path === "/inbox") {
            if (!inbox) return reply(res, 503, { error: "no inbox here: the log index is off (LOG_INDEX=0)" });
            if (!allow("feed", ip)) return reply(res, 429, { error: "slow down a little and try again" });
            const from = url.searchParams.get("from") ?? "";
            if (!/^\d{1,12}$/.test(from)) return reply(res, 400, { error: "from: a block number" });
            res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store", "access-control-allow-origin": "*" });
            return res.end(JSON.stringify(inbox.answer(BigInt(from))));
        }
        if (req.method === "GET" && path === "/registry") {
            if (!allow("feed", ip)) return reply(res, 429, { error: "slow down a little and try again" });
            const from = Math.max(0, Math.floor(Number(url.searchParams.get("from") ?? 0)) || 0);
            res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store", "access-control-allow-origin": "*" });
            return res.end(JSON.stringify(registry.answer(from)));
        }
        if (req.method === "GET" && path === "/badges") return reply(res, 200, { open: !!badges });
        if (req.method === "POST" && path === "/badges/claim") {
            if (!badges) return reply(res, 503, { error: "Badges aren't open on this server." });
            const { tx } = await badges.claim(JSON.parse(await raw(req)));
            console.log(`badge    paid ${tx}`);
            return reply(res, 200, { tx });
        }
        if (req.method === "POST" && path === "/registry") return reply(res, 200, registry.register((await body<{ bundle: unknown }>(req)).bundle));
        if (req.method === "GET" && path === "/market") return reply(res, 200, { listings: await market.list() });
        if (req.method === "POST" && path === "/market") return reply(res, 200, await market.post(await body<MarketPost>(req)));
        if (req.method === "POST" && path === "/market/peek") {
            market.peek((await body<{ id: string }>(req)).id);
            return reply(res, 200, {});
        }
        if (path === "/batch" || path.startsWith("/batch/")) {
            const [, , id, act] = path.split("/");
            if (req.method === "POST" && !id) {
                if (!allow("market", ip)) return reply(res, 429, { error: "slow down a little and try again" });
                const made = await batches.create(await body<{ codes: string[] }>(req));
                console.log(`batch    ${made.id}: ${made.size} tier ${made.tier} codes`);
                return reply(res, 200, made);
            }
            if (req.method === "GET" && id && !act) return reply(res, 200, await batches.status(id));
            if (req.method === "POST" && act === "take") {
                if (!allow("batch", ip)) return reply(res, 429, { error: "Too many tries from here, wait a minute." });
                return reply(res, 200, await batches.take(id, String((await body<{ holder: string }>(req)).holder ?? "")));
            }
            if (req.method === "POST" && act === "close") {
                const done = await batches.close(id, (await body<{ signature: Hex }>(req)).signature);
                console.log(`batch    ${id} closed, ${done.joined} of ${done.size} joined`);
                return reply(res, 200, done);
            }
        }
        if (req.method === "POST" && path === "/shielded") {
            const { tx } = await body<{ tx: ShieldedTx }>(req);
            const hash = await relayer.shielded(tx);
            console.log(`shielded ${hash}`);
            return reply(res, 200, { hash });
        }
        reply(res, 404, { error: "not found" });
    } catch (e) {
        if (e instanceof BatchRefused) return reply(res, e.status, { error: e.message });
        if (e instanceof RegistryRefused) return reply(res, 400, { error: e.message });
        if (e instanceof BadgeRefused) return reply(res, e.status, { error: e.message });
        const error = reasonOf(e);
        // the tx may be out there: the app keeps what it prepared, see MaybeSent
        if (e instanceof MaybeSent) {
            console.log(`maybe    ${path} ${ip}: sending failed, it may still land: ${error}`);
            return reply(res, 502, { error, maybe: true });
        }
        console.log(`refused  ${path} ${ip}: ${error}`);
        // the provider was busy: 503 makes the app's viem client retry, a 400 it would give up on
        reply(res, /upstream said (429|5\d\d)/.test(error) ? 503 : 400, { error });
    }
}).listen(PORT, () => {
    // the host only: provider URLs carry the API key in the path
    console.log(`relayer ${relayer.address} on :${PORT}, rpc ${hostOf(RPC_URL)}${fallbackHosts().length ? `, fallbacks ${fallbackHosts().join(", ")}` : ""}`);
    const s = shop.stats();
    console.log(s.total ? `shop     ${s.free} free, ${s.reserved} reserved, ${s.sold} sold` : "shop     not stocked: run the deploy (it stocks), then restart the relayer");
    console.log(`market   ${market.size} listed`);
    console.log(`batches  ${batches.size} open`);
    console.log(`registry ${registry.size} toad addresses`);
    console.log(badges ? `badges   open, ${badges.size} paid, staff ${badgeStaff!.keys.account.address}` : "badges   closed: no BADGE_KEY, StaffFlies or feed");
    console.log(feed ? `feed     on, the relayer's clock: a block check every ${Number(process.env.HEAD_MS ?? 12_000) / 1000} s while phones watch, every ${Number(process.env.IDLE_MS ?? 60_000) / 1000} s otherwise` : "feed     off: the log index is off");
});
