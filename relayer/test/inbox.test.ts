/**
 * The relayer's inbox (inbox.ts) and registry (registry.ts) without a chain: which messages go out, how pages
 * split, what the registry keeps
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodeAbiParameters, keccak256, toBytes, toHex, type Hex } from "viem";
import { addressOf, bundleOf, bundleToText, keysFromMnemonic, MESSAGE_SIZE, newMnemonic, randomMessage, sealNoise } from "@swaptoad/sdk";
import { Inbox, messageOf } from "../src/inbox.ts";
import { Registry } from "../src/registry.ts";
import type { LogIndex, RpcLog } from "../src/logindex.ts";

const WARPTOAD = "0x00000000000000000000000000000000000000aa";
const MESSAGE = keccak256(toBytes("Message(uint256,bytes)"));
const log = (block: number, commitment: bigint, message: Hex, address = WARPTOAD): RpcLog => ({
    address,
    topics: [MESSAGE],
    data: encodeAbiParameters([{ type: "uint256" }, { type: "bytes" }], [commitment, message]),
    blockNumber: toHex(block),
    transactionHash: "0x",
    transactionIndex: "0x0",
    blockHash: "0x",
    logIndex: "0x0",
    removed: false,
});

/** the part of LogIndex the inbox uses */
function fakeIndex(logs: RpcLog[], nextBlock: bigint) {
    return { logsFrom: (i: number) => logs.slice(i), get nextBlock() { return nextBlock; } } as unknown as LogIndex;
}

describe("relayer inbox", () => {
    it("v2 messages of Warptoad only", () => {
        assert.ok(messageOf(log(1, 5n, sealNoise())));
        assert.equal(messageOf(log(1, 5n, randomMessage(1))), null, "v1");
        const wrongVersion = `0x03${sealNoise().slice(4)}` as Hex;
        assert.equal(messageOf(log(1, 5n, wrongVersion)), null, "same length, not version 2");
        const [c, m] = messageOf(log(1, 0x1234n, sealNoise()))!;
        assert.equal(c, "0x1234");
        assert.equal(Buffer.from(m, "base64url").length, MESSAGE_SIZE);

        const logs = [log(1, 1n, sealNoise()), log(1, 2n, sealNoise(), "0x00000000000000000000000000000000000000bb"), log(2, 3n, randomMessage(1))];
        const inbox = new Inbox({ index: fakeIndex(logs, 3n), warptoad: WARPTOAD, head: () => [] });
        const a = inbox.answer(0n);
        assert.deepEqual(a.logs.map((l) => l[0]), ["0x1"]);
        assert.equal(a.next, "3");
        assert.equal(a.more, false);
    });

    it("pages end on a block, the unsettled blocks come along without moving next", () => {
        const logs: RpcLog[] = [];
        // 4 messages a block, like a transactPrivate: 150 blocks, 600 messages
        for (let b = 10; b < 160; b++) for (let i = 0; i < 4; i++) logs.push(log(b, BigInt(b * 10 + i), sealNoise()));
        const head = [log(160, 9999n, sealNoise()), log(161, 9998n, randomMessage(1))];
        const inbox = new Inbox({ index: fakeIndex(logs, 160n), warptoad: WARPTOAD, head: () => head });
        const seen: string[] = [];
        let from = 0n;
        let pages = 0;
        for (;;) {
            const a = inbox.answer(from);
            pages++;
            seen.push(...a.logs.map((l) => l[0]));
            if (!a.more) {
                assert.equal(a.next, "160", "next stays at the first unsettled block");
                break;
            }
            from = BigInt(a.next);
        }
        assert.equal(pages, 2);
        assert.equal(seen.length, 601);
        assert.equal(new Set(seen).size, 601, "nothing twice across pages");
        assert.equal(seen.at(-1), toHex(9999n));
        // from somewhere in the middle: that block on
        assert.equal(inbox.answer(100n).logs[0][0], toHex(1000n));
        // a phone ahead of the settled part keeps its block
        assert.equal(inbox.answer(161n).next, "161");
        assert.deepEqual(inbox.answer(161n).logs, []);
    });
});

describe("relayer registry", () => {
    const path = join(mkdtempSync(join(tmpdir(), "swaptoad-registry-")), "registry.txt");
    const a = bundleOf(keysFromMnemonic(newMnemonic()));
    const b = bundleOf(keysFromMnemonic(newMnemonic()));

    it("keeps real bundles once, survives a restart, refuses the rest", () => {
        const r = new Registry(path);
        assert.equal(r.register(bundleToText(a)).address, addressOf(a));
        r.register(bundleToText(a));
        r.register(bundleToText(b));
        assert.equal(r.size, 2);
        assert.throws(() => r.register(bundleToText(a).slice(0, -2)), /isn't a toad address bundle/);
        assert.throws(() => r.register({ bundle: 1 }), /isn't a toad address bundle/);
        assert.throws(() => r.register("A".repeat(5000)), /isn't a toad address bundle/);
        const again = new Registry(path);
        assert.deepEqual(again.answer(0), { from: 0, total: 2, bundles: [bundleToText(a), bundleToText(b)] });
        assert.deepEqual(again.answer(1).bundles, [bundleToText(b)]);
        assert.equal(again.answer(7).from, 0, "past the end: from the top");
        assert.equal(readFileSync(path, "utf8").split("\n").filter(Boolean).length, 2);
    });
});
