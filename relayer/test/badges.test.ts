/**
 * Badges through a running relayer (FEED_URL), real proofs, like transfer.test.ts. The relayer pays with the dev
 * admin's key through StaffFlies. Skipped without FEED_URL: the badge desk needs the relayer's feed
 *
 *   alice gets 60 Flies, buys 3 packs -> claims Collector I, the 5 Flies land -> the same words on another phone
 *   are refused -> a claim with someone else's recipient is refused -> bob, without cards, can't
 */
import { before, after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { parseEther } from "viem";
import {
    BadgeTaken,
    httpBadges,
    httpFeed,
    httpInbox,
    httpShop,
    newMnemonic,
    newWalletState,
    SwaptoadWallet,
    type BadgeClaim,
} from "@swaptoad/sdk";
import { deployment } from "../src/deployment.ts";
import { BbProver } from "../../sdk/src/prover.ts";
import { createRelayer, HARDHAT_RELAYER_KEY } from "../src/relayer.ts";
import { shopStatePath } from "../src/shop.ts";

const RPC = process.env.RPC_URL ?? "http://127.0.0.1:8545";
const FEED_URL = process.env.FEED_URL;

describe("badges", { skip: !FEED_URL }, () => {
    const relayer = createRelayer({ rpcUrl: RPC, privateKey: HARDHAT_RELAYER_KEY, deployment });
    if (!existsSync(shopStatePath(deployment))) throw new Error("the shop isn't stocked, run `pnpm deploy:local`");
    let prover: BbProver;
    let last: BadgeClaim | null = null;
    // the real desk, and a copy of each claim on its way
    const desk = httpBadges(FEED_URL!);
    const spy = { claim: (c: BadgeClaim) => ((last = c), desk.claim(c)) };
    const wallet = (mnemonic: string, handle: string) =>
        new SwaptoadWallet({
            deployment,
            client: relayer.client,
            submitter: relayer,
            shop: httpShop(FEED_URL!),
            prover: async () => prover,
            state: newWalletState(mnemonic, { handle, avatar: "🐸" }),
            inbox: httpInbox(FEED_URL!),
            feed: httpFeed(FEED_URL!),
            feedMinBlock: () => relayer.client.getBlockNumber({ cacheTime: 0 }),
            badges: spy,
        });
    const admin = wallet(deployment.dev!.adminMnemonic, "staff");
    const alice = wallet(newMnemonic(), "alice");
    const bob = wallet(newMnemonic(), "bob");

    before(async () => {
        prover = await BbProver.create();
        await alice.join((await admin.adminInvite()).payload);
        await bob.join((await admin.adminInvite()).payload);
        await alice.claimGift((await admin.staffGiftFlies(parseEther("60"))).payload);
        // the shop hands a member their reserved listing until it saw the sale: wait for that between packs
        const sold = async () => ((await (await fetch(`${FEED_URL}/shop`)).json()) as { sold: number }).sold;
        for (let i = 0; i < 3; i++) {
            const before = await sold();
            await alice.buyPack();
            for (let t = 0; t < 120 && (await sold()) === before; t++) {
                // the txs here don't go through the server's relayer: tell its feed to look at the newest block
                await fetch(`${FEED_URL}/feed?leaves=0&nulls=0&min=${await relayer.client.getBlockNumber({ cacheTime: 0 })}`);
                await new Promise((r) => setTimeout(r, 500));
            }
        }
        await alice.refreshInbox();
    });
    after(async () => {
        await prover.destroy();
    });

    it("alice proves she holds 3 cards and gets 5 Flies", async () => {
        const before = alice.badges().find((b) => b.badge.id === 1)!;
        assert.deepEqual([before.have, before.need, before.claimed], [3, 3, false]);
        const flies = alice.fliesBalance();
        const rec = await alice.claimBadge(1);
        assert.equal(rec.via, "badge");
        assert.equal(alice.fliesBalance(), flies + parseEther("5"));
        assert.equal(alice.badges().find((b) => b.badge.id === 1)!.claimed, true);
        // it came with a message to her toad address: the inbox sees it, and doesn't count it twice
        assert.deepEqual(await alice.refreshInbox(), []);
        await assert.rejects(alice.claimBadge(1), /already/);
    });

    it("the same words on another phone can't claim it again, someone else's recipient doesn't check out", async () => {
        const paid = last!;
        const again = wallet(alice.keys.mnemonic, "alice again");
        again.state.cards = alice.state.cards;
        await assert.rejects(again.claimBadge(1), (e) => e instanceof BadgeTaken);
        assert.ok(again.state.badges?.[1], "and it remembers");

        const post = (c: unknown) => fetch(`${FEED_URL}/badges/claim`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(c) });
        // a fresh nullifier wouldn't be taken, but the proof says otherwise
        const r1 = await post({ ...paid, nullifier: "0x1234" });
        assert.equal(r1.status, 400);
        assert.match(((await r1.json()) as { error: string }).error, /doesn't check out/);
        const r3 = await post({ ...paid, root: "0x01" });
        assert.equal(r3.status, 409, "a tree the relayer never had");
        // 4 claims a minute per IP, that was the fifth
        assert.equal((await post(paid)).status, 429);
    });

    it("bob has no cards: nothing to prove", async () => {
        assert.equal(bob.badges().find((b) => b.badge.id === 1)!.have, 0);
        await assert.rejects(bob.claimBadge(1), /not yet/);
    });
});
