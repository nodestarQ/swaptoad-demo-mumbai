/**
 * GET /inbox: the Message logs a phone tries to open to find what was sent to its toad address (sdk/src/inbox.ts).
 * Everyone gets the same pages for the same `from`, and nobody says which address they're looking for, so asking
 * tells the relayer nothing about who received what.
 *
 * Only v2 messages, MESSAGE_SIZE bytes with version 2 up front. That's the public length and first byte, the same
 * filter for everyone, and v1 never holds a note for a toad address. The settled part comes from the log index,
 * followed along like the feed does. The unsettled blocks come from the feed, again on every ask, without moving
 * `next`: a reorg there changes what the phone sees next time, and a note it took already is checked against the
 * tree first.
 */
import { keccak256, toBytes } from "viem";
import { MESSAGE_SIZE, MESSAGE_VERSION, type InboxAnswer } from "@swaptoad/sdk";
import type { LogIndex, RpcLog } from "./logindex.ts";

const MESSAGE = keccak256(toBytes("Message(uint256,bytes)"));
/** messages per answer, about 2.4 kB each as base64: a page stays around a megabyte */
const PAGE = Number(process.env.INBOX_PAGE ?? 400);

type Entry = { block: bigint; c: string; m: string };

/** a v2 message log as [commitment, base64url], null for anything else */
export function messageOf(l: Pick<RpcLog, "topics" | "data">): [string, string] | null {
    if (l.topics[0]?.toLowerCase() !== MESSAGE) return null;
    // abi: commitment, offset (0x40), length, then the bytes
    const d = l.data;
    if (d.length < 2 + 64 * 3) return null;
    const len = Number(BigInt(`0x${d.slice(2 + 128, 2 + 192)}`));
    if (len !== MESSAGE_SIZE) return null;
    const body = Buffer.from(d.slice(2 + 192, 2 + 192 + len * 2), "hex");
    if (body.length !== MESSAGE_SIZE || body[0] !== MESSAGE_VERSION) return null;
    return [`0x${d.slice(2, 66).replace(/^0+(?=.)/, "")}`, body.toString("base64url")];
}

export class Inbox {
    private readonly index: LogIndex;
    private readonly warptoad: string;
    private readonly head: () => RpcLog[];
    private followed = 0;
    private entries: Entry[] = [];

    /** `head`: the feed's logs of the unsettled blocks */
    constructor(p: { index: LogIndex; warptoad: string; head: () => RpcLog[] }) {
        this.index = p.index;
        this.warptoad = p.warptoad.toLowerCase();
        this.head = p.head;
    }

    private follow() {
        const fresh = this.index.logsFrom(this.followed);
        this.followed += fresh.length;
        for (const l of fresh) {
            if (l.address.toLowerCase() !== this.warptoad) continue;
            const m = messageOf(l);
            if (m) this.entries.push({ block: BigInt(l.blockNumber), c: m[0], m: m[1] });
        }
    }

    get size(): number {
        this.follow();
        return this.entries.length;
    }

    answer(from: bigint): InboxAnswer {
        this.follow();
        const settled = this.index.nextBlock;
        // first entry at or after `from`
        let lo = 0;
        let hi = this.entries.length;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (this.entries[mid].block < from) lo = mid + 1;
            else hi = mid;
        }
        let end = Math.min(lo + PAGE, this.entries.length);
        // whole blocks only: the next page starts at a block boundary
        if (end < this.entries.length) {
            const cut = this.entries[end].block;
            while (end > lo && this.entries[end - 1].block === cut) end--;
            // one block bigger than a page: send it whole
            if (end === lo) while (end < this.entries.length && this.entries[end].block === cut) end++;
        }
        const page = this.entries.slice(lo, end);
        const more = end < this.entries.length;
        const logs: [string, string][] = page.map((e) => [e.c, e.m]);
        if (!more) {
            for (const l of this.head()) {
                if (l.address.toLowerCase() !== this.warptoad || BigInt(l.blockNumber) < from) continue;
                const m = messageOf(l);
                if (m) logs.push(m);
            }
        }
        const next = more ? this.entries[end].block : from > settled ? from : settled;
        return { next: next.toString(), more, logs };
    }
}
