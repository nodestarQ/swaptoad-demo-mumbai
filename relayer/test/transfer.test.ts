/**
 * Shielded transfers to a toad address against a running local chain, real proofs, like e2e.test.ts. Needs
 * `pnpm chain` and `pnpm deploy:local` first.
 *
 *   alice and bob join -> alice sends bob 7.5 Flies, bob does nothing and finds them -> bob merges and sends alice
 *   37 back -> alice buys a pack with what she got -> both restore from the 12 words and get everything back
 *   -> an offer signed the way the app did before message v2 still fills
 *
 * FEED_URL: the wallets read the inbox and the registry through a running relayer, like the app does. Without it
 * the inbox comes straight from the chain and the bundles are handed over directly
 */
import { before, after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEther } from "viem";
import {
    bundleFor,
    bundleToText,
    chainInbox,
    httpFeed,
    httpInbox,
    httpRegistry,
    decodeOffer,
    encodeBundle,
    encodeOffer,
    expandOffer,
    hashCircuitComponentAuthSig,
    MESSAGE_SIZE,
    newMnemonic,
    newWalletState,
    offerMessageVersion,
    orderKey,
    SwaptoadWallet,
    warptoadAbi,
    type CardRecord,
    type WalletState,
} from "@swaptoad/sdk";
import { signMessage } from "../../sdk/src/eddsa.node.ts";
import { deployment } from "../src/deployment.ts";
import { BbProver } from "../../sdk/src/prover.ts";
import { createRelayer, HARDHAT_RELAYER_KEY } from "../src/relayer.ts";
import { PackShop, shopStatePath } from "../src/shop.ts";
import { buildNoteTable } from "../src/notes.ts";

const RPC = process.env.RPC_URL ?? "http://127.0.0.1:8545";
const FEED_URL = process.env.FEED_URL;
const ADMIN_MNEMONIC = process.env.ADMIN_MNEMONIC ?? deployment.dev?.adminMnemonic;

describe("shielded transfers to a toad address", () => {
    const relayer = createRelayer({ rpcUrl: RPC, privateKey: HARDHAT_RELAYER_KEY, deployment });
    if (!ADMIN_MNEMONIC) throw new Error("no admin words: set ADMIN_MNEMONIC for a deployment without `dev`");
    let prover: BbProver;
    const stocked = shopStatePath(deployment);
    if (!existsSync(stocked)) throw new Error("the shop isn't stocked, run `pnpm deploy:local`");
    const shopFile = join(mkdtempSync(join(tmpdir(), "swaptoad-shop-")), "shop.json");
    copyFileSync(stocked, shopFile);
    const shop = new PackShop({ deployment, client: relayer.client, submitter: relayer, prover: async () => prover, path: shopFile });
    const inbox = FEED_URL ? httpInbox(FEED_URL) : chainInbox(relayer.client, deployment.contracts.warptoad);
    const registry = FEED_URL ? httpRegistry(FEED_URL) : null;
    const feedOpts = FEED_URL ? { feed: httpFeed(FEED_URL), feedMinBlock: () => relayer.client.getBlockNumber({ cacheTime: 0 }) } : {};
    const wallet = (mnemonic: string, handle: string) => {
        const state: WalletState = newWalletState(mnemonic, { handle, avatar: "🐸" });
        return new SwaptoadWallet({ deployment, client: relayer.client, submitter: relayer, shop, prover: async () => prover, state, inbox, ...feedOpts });
    };
    const fly = (n: string) => parseEther(n);
    const admin = wallet(ADMIN_MNEMONIC, "staff");
    const alice = wallet(newMnemonic(), "alice");
    const bob = wallet(newMnemonic(), "bob");
    // a sender knows the address only: the bundle comes from the registry, checked against the address. Without a
    // relayer it's handed over directly, through the same check
    const lookup = async (w: SwaptoadWallet) => {
        if (!registry) return bundleFor(w.toadAddress(), encodeBundle(w.toadBundle()));
        const b = await registry.lookup(w.toadAddress());
        assert.ok(b, "registered");
        return b;
    };

    before(async () => {
        prover = await BbProver.create();
        await alice.join((await admin.adminInvite()).payload);
        await bob.join((await admin.adminInvite()).payload);
        // what the Receive screen does the first time
        await registry?.register(alice.toadBundle());
        await registry?.register(bob.toadBundle());
        // nothing old to read: both start at the current block, like a phone that just joined
        await alice.refreshInbox();
        await bob.refreshInbox();
    });
    after(async () => {
        await prover.destroy();
    });

    it("alice sends bob 7.5, bob finds them without doing anything", async () => {
        const change = await alice.sendFlies(await lookup(bob), fly("7.5"));
        assert.equal(BigInt(change!.amount), fly("22.5"));
        assert.equal(alice.fliesBalance(), fly("22.5"));

        // every message of that tx is a v2 blob, real or noise
        const logs = await relayer.client.getContractEvents({ address: deployment.contracts.warptoad, abi: warptoadAbi, eventName: "Message", fromBlock: "latest" });
        assert.equal(logs.length, 4);
        for (const l of logs) assert.equal((l.args.message!.length - 2) / 2, MESSAGE_SIZE);

        const arrived = await bob.refreshInbox();
        assert.equal(arrived.length, 1);
        assert.equal(arrived[0].via, "received");
        assert.equal(bob.fliesBalance(), fly("37.5"));
        assert.deepEqual(await alice.refreshInbox(), [], "alice's own change is no news to her");
        assert.deepEqual(await bob.refreshInbox(), [], "and nothing twice");
    });

    it("bob spends what he got: a merge, then 37 back to alice", async () => {
        await bob.sendFlies(await lookup(alice), fly("37"));
        assert.equal(bob.fliesBalance(), fly("0.5"));
        const arrived = await alice.refreshInbox();
        assert.equal(arrived.length, 1);
        assert.equal(alice.fliesBalance(), fly("59.5"));
        await assert.rejects(bob.sendFlies(await lookup(alice), fly("1")), /not enough Flies/);
    });

    it("alice buys a pack with Flies that were sent to her", async () => {
        const card = await alice.buyPack();
        assert.equal(card.status, "owned");
        // 59.5 - 30 for the pack, the 15 refund comes from the shop a little later
        assert.equal(alice.fliesBalance(), fly("29.5"));
    });

    it("alice sends bob that card, bob finds it and sends it back", async () => {
        const card = alice.owned()[0];
        await alice.sendCard(await lookup(bob), card.id);
        assert.equal(alice.owned().length, 0);
        const logs = await relayer.client.getContractEvents({ address: deployment.contracts.warptoad, abi: warptoadAbi, eventName: "Message", fromBlock: "latest" });
        assert.equal(logs.length, 4);
        for (const l of logs) assert.equal((l.args.message!.length - 2) / 2, MESSAGE_SIZE);

        const arrived = await bob.refreshInbox();
        assert.equal(arrived.length, 1);
        assert.equal((arrived[0] as CardRecord).tokenId, card.tokenId);
        assert.equal(arrived[0].via, "received");
        assert.deepEqual(await alice.refreshInbox(), [], "nothing for the sender");

        await bob.sendCard(await lookup(alice), arrived[0].id);
        assert.equal(bob.owned().length, 0);
        const back = await alice.refreshInbox();
        assert.equal((back[0] as CardRecord).tokenId, card.tokenId);
        await assert.rejects(bob.sendCard(await lookup(alice), arrived[0].id), /isn't yours/);
    });

    it("both restore from the 12 words alone and get everything back", async () => {
        const logs = await relayer.client.getLogs({ address: deployment.contracts.warptoad, fromBlock: BigInt(deployment.deployBlock) });
        const table = buildNoteTable(logs.map((l) => ({ topics: l.topics as string[], data: l.data, transactionHash: l.transactionHash! })));
        const cardsOf = (w: SwaptoadWallet) => w.owned().map((c) => `#${c.tokenId}`).sort();
        for (const [name, before] of Object.entries({ alice, bob })) {
            await before.refreshFlies();
            const fresh = wallet(before.keys.mnemonic, name);
            await fresh.rebuild(table);
            await fresh.refreshFlies();
            assert.deepEqual(cardsOf(fresh), cardsOf(before), `${name}'s cards`);
            assert.equal(fresh.fliesBalance(), before.fliesBalance(), `${name}'s flies`);
            assert.ok(fresh.state.inbox, "the restore leaves the inbox cursor where it read up to");
        }
    });

    it("an offer signed before message v2 still fills, with v1 messages", async () => {
        const card = alice.owned().find((c) => c.lockIndex === undefined)!;
        const rec = await alice.makeOffer(card.id, { flies: fly("10") }, "bob");
        // re-sign it the way the app before v2 did: the same order over v1 maker messages
        const { offer, from } = decodeOffer(rec.payload);
        const lock = alice.state.cards.find((c) => c.id === rec.lockCardId)!;
        const { authInputs } = expandOffer(alice.ctx, offer, 1);
        const sig = signMessage(orderKey(alice.keys, lock.lockIndex!).key, hashCircuitComponentAuthSig({ authSigInputs: authInputs }));
        const old = { ...offer, signature: { x: BigInt(sig.R8[0]), y: BigInt(sig.R8[1]), s: BigInt(sig.S) } };
        assert.equal(offerMessageVersion(alice.ctx, old), 1);

        // bob has 0.5 left: alice sends him enough to pay
        await alice.sendFlies(await lookup(bob), fly("10"));
        await bob.refreshInbox();
        const payload = encodeOffer({ offer: old, from });
        const before = bob.owned().length;
        const got = (await bob.fill(payload)) as CardRecord;
        assert.equal(got.tokenId, card.tokenId);
        assert.equal(bob.owned().length, before + 1);
        const logs = await relayer.client.getContractEvents({ address: deployment.contracts.warptoad, abi: warptoadAbi, eventName: "Message", fromBlock: "latest" });
        assert.deepEqual(new Set(logs.map((l) => (l.args.message!.length - 2) / 2)).size, 1, "one length in that tx");
        assert.notEqual((logs[0].args.message!.length - 2) / 2, MESSAGE_SIZE, "and it's v1's");
    });

    it("the relayer's inbox is the chain's v2 messages, and the registry only keeps real bundles", { skip: !FEED_URL }, async () => {
        const fromChain = await chainInbox(relayer.client, deployment.contracts.warptoad)(BigInt(deployment.deployBlock));
        const v2 = fromChain.logs.filter((l) => (l.message.length - 2) / 2 === MESSAGE_SIZE);
        let from = BigInt(deployment.deployBlock);
        const got: { commitment: bigint; message: string }[] = [];
        for (;;) {
            const page = await inbox(from);
            got.push(...page.logs);
            if (!page.more) break;
            from = page.next;
        }
        assert.deepEqual(got, v2);
        assert.ok(got.length >= 4 * 5, "every send above is in there");

        // a lookup downloads every bundle and matches on the phone: one nobody registered comes back null
        assert.ok(await registry!.lookup(alice.toadAddress()), "alice is in there");
        const stranger = wallet(newMnemonic(), "stranger");
        assert.equal(await registry!.lookup(stranger.toadAddress()), null);
        const post = (bundle: unknown) => fetch(`${FEED_URL}/registry`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ bundle }) });
        // the view key's prefix byte: not a curve point any more
        const bytes = encodeBundle(stranger.toadBundle());
        bytes[33] ^= 0xff;
        const broken = Buffer.from(bytes).toString("base64url");
        assert.equal((await post(broken)).status, 400);
        assert.equal((await post(12)).status, 400);
        const ok = await post(bundleToText(stranger.toadBundle()));
        assert.equal(ok.status, 200);
        assert.equal(((await ok.json()) as { address: string }).address, stranger.toadAddress());
        assert.deepEqual(await httpRegistry(FEED_URL!).lookup(stranger.toadAddress()).then((b) => b && bundleToText(b)), bundleToText(stranger.toadBundle()));
    });
});
