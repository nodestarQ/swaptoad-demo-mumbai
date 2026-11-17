/**
 * Finding what was sent to our toad address. Every Warptoad `Message` gets tried, nothing narrows it down first: a
 * phone that asked for "its" messages would tell whoever answers which ones those are.
 *
 * A message counts only if it opens with our view keys, names our receive owner, and hashes to the commitment it
 * came with, a plain note (no lock) of Flies or of one card. A sender can write anything into a message, so the
 * leaf decides, not the message.
 */
import { base64urlnopad } from "@scure/base";
import { bytesToHex, decodeEventLog, type Address, type Hex, type PublicClient } from "viem";
import { RECEIVE_KEY } from "./address.ts";
import { fliesAssetId, type AssetBook, type AssetContext } from "./assets.ts";
import { warptoadAbi } from "./generated/abis.ts";
import { ownerHash, type Keys } from "./keys.ts";
import { openNote, type ViewKeys } from "./pq.ts";
import { hashNote } from "./proving.ts";
import { cardToNote, flyToNote, type CardNote, type FlyNote } from "./txs.ts";
import type { Note } from "./types.ts";

export type InboxLog = { commitment: bigint; message: Hex };

/**
 * Message logs from block `from` on. `next`: where the following read starts. `more`: there's another page from
 * `next` on, ask again right away
 */
export type InboxSource = (from: bigint) => Promise<{ next: bigint; logs: InboxLog[]; more?: boolean }>;

export type InboxNote = { commitment: bigint; card?: CardNote; fly?: FlyNote };

/**
 * a phone's UI keeps moving: a pause once this much time went into trying messages. By time, a slow phone takes 5 ms
 * a message and a fast one under 1
 */
const YIELD_MS = 30;

/**
 * opens a batch of messages: what `openNote` gives for each, in order. The app runs it in a worker so trying
 * thousands of messages doesn't hold up the screen, see `scanInbox`'s `open`
 */
export type MessageOpener = (messages: readonly Hex[], keys: ViewKeys) => Promise<(Note | null)[]>;

/** messages per batch handed to an opener, so progress keeps moving */
const OPEN_BATCH = 100;

export async function scanInbox(p: {
    logs: readonly InboxLog[];
    view: ViewKeys;
    ctx: AssetContext & { keys: Keys };
    book: AssetBook;
    onProgress?: (done: number, total: number) => void;
    /** where the trial decryption runs. Default: right here, with a pause every YIELD_MS */
    open?: MessageOpener;
}): Promise<InboxNote[]> {
    const mine = ownerHash(p.ctx.keys, RECEIVE_KEY, p.ctx.gigaIndex);
    const flies = fliesAssetId(p.ctx);
    const out: InboxNote[] = [];
    const total = p.logs.length;
    const take = (commitment: bigint, note: Note | null) => {
        if (!note || note.ownerHash !== mine || note.amount === 0n) return;
        if (note.assetId === flies) {
            const fly: FlyNote = { amount: note.amount, keyIndex: RECEIVE_KEY, sharedNonce: note.sharedNonce };
            if (hashNote(flyToNote(p.ctx, fly)) === commitment) out.push({ commitment, fly });
            return;
        }
        const tokenId = p.book.tokenIdOf(note.assetId);
        if (tokenId === undefined || note.amount !== 1n) return;
        const card: CardNote = { tokenId, keyIndex: RECEIVE_KEY, sharedNonce: note.sharedNonce };
        if (hashNote(cardToNote(p.ctx, card)) === commitment) out.push({ commitment, card });
    };
    p.onProgress?.(0, total);
    if (p.open) {
        for (let i = 0; i < total; i += OPEN_BATCH) {
            const batch = p.logs.slice(i, i + OPEN_BATCH);
            const notes = await p.open(batch.map((l) => l.message), p.view);
            batch.forEach((l, j) => take(l.commitment, notes[j] ?? null));
            p.onProgress?.(Math.min(total, i + OPEN_BATCH), total);
        }
        return out;
    }
    let since = performance.now();
    for (let i = 0; i < total; i++) {
        if (performance.now() - since > YIELD_MS) {
            p.onProgress?.(i, total);
            await new Promise((r) => setTimeout(r, 0));
            since = performance.now();
        }
        take(p.logs[i].commitment, openNote(p.logs[i].message, p.view));
    }
    p.onProgress?.(total, total);
    return out;
}

/**
 * Message logs straight from the chain, `chunk` blocks per eth_getLogs. For tests and a local chain: on Sepolia the
 * relayer's feed should hand these out instead, everyone gets all of them
 */
export function chainInbox(client: PublicClient, warptoad: Address, chunk = 5_000n): InboxSource {
    return async (from) => {
        const head = await client.getBlockNumber({ cacheTime: 0 });
        const logs: InboxLog[] = [];
        for (let start = from; start <= head; start += chunk) {
            const end = start + chunk - 1n < head ? start + chunk - 1n : head;
            const raw = await client.getLogs({ address: warptoad, fromBlock: start, toBlock: end });
            for (const l of raw) {
                try {
                    const ev = decodeEventLog({ abi: warptoadAbi, data: l.data, topics: l.topics as [Hex, ...Hex[]] });
                    if (ev.eventName === "Message") logs.push({ commitment: ev.args.commitment, message: ev.args.message });
                } catch {
                    // not a Warptoad event we know
                }
            }
        }
        return { next: head + 1n, logs };
    };
}

/** what GET /inbox answers: commitments as hex, messages as base64url */
export type InboxAnswer = { next: string; more: boolean; logs: [string, string][] };

/**
 * the relayer's GET /inbox: every v2 message from block `from` on, the same pages for everyone who asks from there.
 * v1 messages are left out, they never hold a note for a toad address
 */
export function httpInbox(baseUrl: string): InboxSource {
    return async (from) => {
        const res = await fetch(`${baseUrl}/inbox?from=${from}`, { signal: AbortSignal.timeout(60_000) });
        const json = (await res.json().catch(() => ({}))) as InboxAnswer & { error?: string };
        if (!res.ok) throw new Error(json.error ?? `inbox said ${res.status}`);
        return {
            next: BigInt(json.next),
            more: json.more,
            logs: json.logs.map(([c, m]) => ({ commitment: BigInt(c), message: bytesToHex(base64urlnopad.decode(m)) })),
        };
    };
}
