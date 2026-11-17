/**
 * Sponsored gas. Members never hold ETH:
 *
 *   gacha calls     the member signs an ERC2771 ForwardRequest, the relayer submits it to SwaptoadForwarder
 *   shielded txs    anyone may submit `transactPrivate`, the proof is the authorisation. The relayer just pays
 *
 * Invite codes are EIP-712 signatures too, but nothing gets submitted until someone redeems one.
 */
import { createPublicClient, http, type Address, type Hash, type Hex, type LocalAccount, type PublicClient } from "viem";
import type { BadgeClaim } from "./badges.ts";
import { forwarderAbi } from "./generated/abis.ts";
import type { ShieldedTx } from "./txs.ts";
import type { InviteTier } from "./codec.ts";

export type ForwardRequest = {
    from: Address;
    to: Address;
    value: bigint;
    gas: bigint;
    deadline: number;
    data: Hex;
    signature: Hex;
};

/** where txs go. HTTP to the relayer in the app, in-process in tests */
export type Submitter = {
    forward(request: ForwardRequest): Promise<Hex>;
    shielded(tx: ShieldedTx): Promise<Hex>;
};

/**
 * the pack shop, see relayer/src/shop.ts. A member asks for a pack with the pre-commitment the refund should go to,
 * signed with their account so the shop can check membership. The answer is one random listing as an offer payload,
 * the same one until it's bought
 */
export type PackRequest = { member: Address; refundPre: bigint; signature: Hex };
export type Shop = {
    reserve(req: PackRequest): Promise<{ payload: string }>;
};

/** what a member signs for `Shop.reserve` */
export function packRequestMessage(refundPre: bigint): string {
    return `swaptoad pack, refund to ${refundPre}`;
}

const FORWARD_TYPES = {
    ForwardRequest: [
        { name: "from", type: "address" },
        { name: "to", type: "address" },
        { name: "value", type: "uint256" },
        { name: "gas", type: "uint256" },
        { name: "nonce", type: "uint256" },
        { name: "deadline", type: "uint48" },
        { name: "data", type: "bytes" },
    ],
} as const;

export async function signForwardRequest(
    client: PublicClient,
    account: LocalAccount,
    p: { forwarder: Address; to: Address; data: Hex; gas?: bigint },
): Promise<ForwardRequest> {
    const [chainId, nonce, block] = await Promise.all([
        client.getChainId(),
        client.readContract({ address: p.forwarder, abi: forwarderAbi, functionName: "nonces", args: [account.address] }),
        client.getBlock(),
    ]);
    const message = {
        from: account.address,
        to: p.to,
        value: 0n,
        gas: p.gas ?? 2_000_000n,
        nonce,
        // hardhat only mines on txs, so the latest block can be old. The next one gets the wall clock
        deadline: Math.max(Number(block.timestamp), Math.floor(Date.now() / 1000)) + 600,
        data: p.data,
    };
    const signature = await account.signTypedData({
        domain: { name: "SwaptoadForwarder", version: "1", chainId, verifyingContract: p.forwarder },
        types: FORWARD_TYPES,
        primaryType: "ForwardRequest",
        message,
    });
    return { from: message.from, to: message.to, value: 0n, gas: message.gas, deadline: message.deadline, data: message.data, signature };
}

export async function signInviteCode(
    account: LocalAccount,
    p: { gacha: Address; chainId: number; code: Hex; tier: InviteTier },
): Promise<Hex> {
    return account.signTypedData({
        domain: { name: "SwaptoadGacha", version: "1", chainId: p.chainId, verifyingContract: p.gacha },
        types: { Invite: [{ name: "code", type: "bytes32" }, { name: "tier", type: "uint8" }] },
        primaryType: "Invite",
        message: { code: p.code, tier: p.tier },
    });
}

// ---------- JSON with bigints, for the HTTP relayer ----------

export function stringifyBig(value: unknown): string {
    return JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? `${v}n` : v));
}

export function parseBig<T>(text: string): T {
    return JSON.parse(text, (_k, v) => (typeof v === "string" && /^-?\d+n$/.test(v) ? BigInt(v.slice(0, -1)) : v)) as T;
}

/** the app's submitter: POSTs to the relayer, which answers with the tx hash or the revert reason */
/**
 * the tx may have gone out although we got no hash back: the connection dropped while the relayer was sending, a
 * gateway timed out, or the relayer itself says it couldn't tell (`maybe`). Whatever was prepared for the tx has to
 * be kept, see SwaptoadWallet.shielded
 */
export class MaybeSent extends Error {}

export function httpSubmitter(baseUrl: string): Submitter {
    async function post(path: string, body: unknown): Promise<Hex> {
        let res: Response;
        try {
            res = await fetch(`${baseUrl}${path}`, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: stringifyBig(body),
            });
        } catch (e) {
            // no answer at all: the request may have reached the relayer before the connection went
            throw new MaybeSent(`lost the connection while sending: ${e instanceof Error ? e.message : e}`);
        }
        // nginx answers a restarting or slow relayer with an HTML 502/504, not JSON: no telling what happened
        const json = (await res.json().catch(() => null)) as { hash?: Hex; error?: string; maybe?: boolean } | null;
        if (res.ok && json?.hash) return json.hash;
        if (!json?.error || json.maybe) throw new MaybeSent(json?.error ?? `relayer said ${res.status}`);
        // the relayer's own refusal, before it sent anything
        throw new Error(json.error);
    }
    return {
        forward: (request) => post("/forward", { request }),
        shielded: (tx) => post("/shielded", { tx }),
    };
}

export function httpShop(baseUrl: string): Shop {
    return {
        async reserve(req) {
            const res = await fetch(`${baseUrl}/shop/pack`, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: stringifyBig(req),
            });
            const json = (await res.json().catch(() => ({}))) as { payload?: string; error?: string };
            if (!res.ok || !json.payload) throw new Error(json.error ?? `shop said ${res.status}`);
            return { payload: json.payload };
        },
    };
}

/** the relayer's badge desk: checks a badge proof and pays its Flies (badges.ts) */
export type BadgeDesk = {
    claim(c: BadgeClaim): Promise<{ tx: Hash }>;
};

/** a badge the relayer already paid for this wallet: the claim stops, nothing to retry */
export class BadgeTaken extends Error {}

export function httpBadges(baseUrl: string): BadgeDesk {
    return {
        async claim(c) {
            const res = await fetch(`${baseUrl}/badges/claim`, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify(c),
            });
            const json = (await res.json().catch(() => ({}))) as { tx?: Hash; error?: string };
            if (res.status === 409) throw new BadgeTaken(json.error ?? "already claimed");
            if (!res.ok || !json.tx) throw new Error(json.error ?? `the badge desk said ${res.status}`);
            return { tx: json.tx };
        },
    };
}

/**
 * reads that happen at the same time go out as one JSON-RPC batch: the staff pool view asks 1060 ownerOf at once,
 * which would hit a provider's rate limit as single requests
 */
export function rpcClient(rpcUrl: string): PublicClient {
    // 30 s: the relayer paces everyone through free RPC plans, a busy moment is slow, not broken
    return createPublicClient({ transport: http(rpcUrl, { batch: { batchSize: 50, wait: 16 }, timeout: 30_000 }) }) as PublicClient;
}
