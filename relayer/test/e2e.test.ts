/**
 * The whole demo against a running local chain, real proofs, the relayer in-process.
 * Needs `pnpm chain` and `pnpm deploy:local` first. Repeatable: fresh wallets every run, cutoff restored at the end
 *
 *   admin invites alice (tier1, 30 Flies) -> alice invites bob and carol (tier2) -> alice claims 2 x 7.5 Flies
 *   everyone buys packs from the shop, the shop refunds 15 Flies each, alice's second pack needs a merge first
 *   bob does the survey -> alice offers her card for bob's, bob fills, alice's wallet notices
 *   alice locks and cancels -> cutoff -> bob withdraws a plain card, alice a locked one
 */
import { after, afterEach, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEther } from "viem";
import { generatePrivateKey, privateKeyToAccount, privateKeyToAddress } from "viem/accounts";
import { cardsAbi, httpFeed, Trees, warptoadAbi, decodeAnswers, decodeOffer, MARKET_FROM, marketPostMessage, gachaAbi, rpcClient, newMnemonic, newWalletState, packRequestMessage, MaybeSent, SwaptoadWallet, type CardRecord, type WalletState } from "@swaptoad/sdk";
import { deployment } from "../src/deployment.ts";
import { BbProver } from "../../sdk/src/prover.ts";
import { createRelayer, HARDHAT_RELAYER_KEY } from "../src/relayer.ts";
import { PackShop, shopStatePath } from "../src/shop.ts";
import { Market, spentOnChain } from "../src/market.ts";
import { buildNoteTable } from "../src/notes.ts";

const RPC = process.env.RPC_URL ?? "http://127.0.0.1:8545";
// READ_RPC: the wallets read through a running relayer's /rpc proxy instead, like the phones do in production
const READ_RPC = process.env.READ_RPC;
// FEED_URL: the wallets read through a running relayer's per block feed, like the app does (sdk/src/feed.ts). Set
// READ_RPC too, for what's still read from the chain
const FEED_URL = process.env.FEED_URL;
// a live-style deployment has no admin words in its file, the deploy printed them
const ADMIN_MNEMONIC = process.env.ADMIN_MNEMONIC ?? deployment.dev?.adminMnemonic;

describe("swaptoad demo, end to end", () => {
    const relayer = createRelayer({ rpcUrl: RPC, privateKey: HARDHAT_RELAYER_KEY, deployment });
    const reads = READ_RPC ? rpcClient(READ_RPC) : relayer.client;
    if (!ADMIN_MNEMONIC) throw new Error("no admin words: set ADMIN_MNEMONIC for a deployment without `dev`");
    let prover: BbProver;
    // a copy of the stocked shop, so a `pnpm relayer` running next to the test keeps its own file
    const stocked = shopStatePath(deployment);
    if (!existsSync(stocked)) throw new Error("the shop isn't stocked, run `pnpm deploy:local`");
    const shopFile = join(mkdtempSync(join(tmpdir(), "swaptoad-shop-")), "shop.json");
    copyFileSync(stocked, shopFile);
    const shop = new PackShop({ deployment, client: relayer.client, submitter: relayer, prover: async () => prover, path: shopFile });
    // in feed mode a test checks someone else's tx right away: the feed has to have the chain's newest block first.
    // A phone only ever waits for its own txs, it sees others' on the next poll
    const feedOpts = FEED_URL ? { feed: httpFeed(FEED_URL), feedMinBlock: () => relayer.client.getBlockNumber({ cacheTime: 0 }) } : {};
    const made: SwaptoadWallet[] = [];
    const track = (w: SwaptoadWallet) => (made.push(w), w);
    const wallet = (mnemonic: string, handle: string) => {
        const state: WalletState = newWalletState(mnemonic, { handle, avatar: "🐸" });
        return track(new SwaptoadWallet({ deployment, client: reads, submitter: relayer, shop, prover: async () => prover, state, ...feedOpts }));
    };
    const fly = (n: string) => parseEther(n);
    const admin = wallet(ADMIN_MNEMONIC, "staff");
    const alice = wallet(newMnemonic(), "alice");
    const bob = wallet(newMnemonic(), "bob");
    const carol = wallet(newMnemonic(), "carol");

    before(async () => {
        prover = await BbProver.create();
    });
    after(async () => {
        await prover.destroy();
    });
    // in feed mode a wallet that quietly fell back to the chain would pass every test without testing the feed
    afterEach(() => {
        if (!FEED_URL) return;
        for (const w of made) assert.equal(w.reads.feedErrors, 0, `${w.state.profile?.handle ?? "a wallet"} fell back to the chain: ${w.reads.lastFeedError}`);
    });

    it("admin invite makes alice tier1 and gives her 30 Flies", async () => {
        const invite = await admin.adminInvite();
        assert.equal(await alice.whoInvited(invite.payload), admin.address);
        const note = await alice.join(invite.payload);
        assert.equal(BigInt(note.amount), fly("30"));
        assert.equal(alice.fliesBalance(), fly("30"));
        const m = await alice.member();
        assert.equal(m.tier, "tier1");
        assert.equal(m.invitesAllowed, 2);
        await assert.rejects(alice.join(invite.payload), /AlreadyMember|CodeAlreadyUsed/);
    });

    it("alice invites bob and carol, and claims 7.5 Flies for each", async () => {
        const codes = await alice.myInvites();
        assert.equal(codes.length, 2);
        await bob.join(codes[0].payload);
        await assert.rejects(carol.join(codes[0].payload), /CodeAlreadyUsed/);
        await carol.join(codes[1].payload);
        assert.equal((await bob.member()).tier, "tier2");
        const m = await alice.member();
        assert.equal(m.invitesUsed, 2);
        assert.equal(m.fliesOwed, fly("15"));
        await alice.claimFlies();
        assert.equal(alice.fliesBalance(), fly("45"));
        await assert.rejects(alice.claimFlies(), /NothingToClaim/);
    });

    it("the shop gives a member one listing at a time, and only to members", async () => {
        const acct = carol.keys.account;
        const ask = async (refundPre: bigint) =>
            decodeOffer((await shop.reserve({ member: acct.address, refundPre, signature: await acct.signMessage({ message: packRequestMessage(refundPre) }) })).payload)
                .offer;
        const a = await ask(1n);
        const b = await ask(2n);
        assert.equal(a.listingTokenId, b.listingTokenId);
        assert.equal(a.paymentFlies, fly("30"));
        const stranger = privateKeyToAccount(generatePrivateKey());
        await assert.rejects(
            shop.reserve({ member: stranger.address, refundPre: 3n, signature: await stranger.signMessage({ message: packRequestMessage(3n) }) }),
            /only members/,
        );
        await assert.rejects(
            shop.reserve({ member: acct.address, refundPre: 4n, signature: await stranger.signMessage({ message: packRequestMessage(4n) }) }),
            /bad signature/,
        );
        // carol's pack is the listing she was shown
        const t = performance.now();
        const card = await carol.buyPack();
        console.log(`    pack: fill proof ${prover.lastMs} ms, ${Math.round(performance.now() - t)} ms in total`);
        assert.equal(card.tokenId, a.listingTokenId);
    });

    it("packs cost 30, the shop refunds 15, a second pack merges notes first", async () => {
        const first = await alice.buyPack();
        assert.ok(first.tokenId >= 1 && first.tokenId <= deployment.totalSupply);
        assert.equal(alice.fliesBalance(), fly("15"));
        assert.equal(alice.fliesPending(), fly("15"));

        const t = performance.now();
        const settled = await shop.settle();
        console.log(`    refund: proof ${prover.lastMs} ms, ${Math.round(performance.now() - t)} ms for ${settled.length} sales`);
        assert.ok(settled.includes(first.tokenId));
        await alice.refresh();
        assert.equal(alice.fliesBalance(), fly("30"));
        assert.equal(alice.fliesPending(), 0n);

        // 15 + 15 in two notes: one merge proof, then the fill
        assert.equal(alice.fliesOwned().length, 2);
        const second = await alice.buyPack();
        assert.notEqual(second.tokenId, first.tokenId);
        assert.equal(alice.fliesBalance(), 0n);
        assert.equal(alice.owned().length, 2);

        await bob.buyPack();
        await shop.settle();
        for (const w of [alice, bob, carol]) await w.refresh();
        assert.equal(alice.fliesBalance(), fly("15"));
        assert.equal(bob.fliesBalance(), fly("15"));
        assert.equal(carol.fliesBalance(), fly("15"));
        await assert.rejects(bob.buyPack(), /not enough Flies/);
        assert.deepEqual(shop.stats().sold, 4);
    });

    it("a refund that fails gets retried, and the buyer still gets the 15", async () => {
        // dave on his own, so nobody else's balance changes
        const dave = wallet(newMnemonic(), "dave");
        await dave.join((await admin.adminInvite()).payload);
        const card = await dave.buyPack();
        const s = shop as unknown as { refund: (...a: unknown[]) => Promise<unknown> };
        const real = s.refund.bind(shop);
        s.refund = async () => {
            throw new Error("rpc hiccup");
        };
        assert.deepEqual(await shop.settle(), []);
        await dave.refresh();
        assert.equal(dave.fliesPending(), fly("15"));
        s.refund = real;
        assert.deepEqual(await shop.settle(), [card.tokenId]);
        await dave.refresh();
        assert.equal(dave.fliesPending(), 0n);
        assert.equal(dave.fliesBalance(), fly("15"));
        // nothing left to retry, and a second settle doesn't pay twice
        assert.deepEqual(await shop.settle(), []);
    });

    it("tier2 has no codes until the survey, then two", async () => {
        assert.equal((await bob.myInvites()).length, 0);
        const answers = [4, 1, 2, 3, 2, [0, 1, 5], [0, 2, 7], [6], 1, 4, 3, "more cards pls 🐸"];
        await bob.completeSurvey(answers);
        assert.equal((await bob.myInvites()).length, 2);
        await assert.rejects(bob.completeSurvey(answers), /SurveyAlreadyDone/);
        // what the staff page reads: the event, decoded with the same survey
        const logs = await relayer.client.getContractEvents({
            address: deployment.contracts.gacha,
            abi: gachaAbi,
            eventName: "SurveyCompleted",
            args: { member: bob.address },
            fromBlock: BigInt(deployment.deployBlock),
        });
        assert.deepEqual(decodeAnswers(logs[0].args.answers!).answers, answers);
    });

    it("alice offers her card for bob's, bob fills, both wallets end up swapped", async () => {
        const give = alice.owned()[0];
        const want = bob.owned()[0];
        const offer = await alice.makeOffer(give.id, want.tokenId, "bob");
        console.log(`    lock proof ${prover.lastMs} ms, offer payload ${offer.payload.length} chars`);

        const info = await bob.inspectOffer(offer.payload);
        assert.equal(info.lockExists, true);
        assert.equal(info.taken, false);
        assert.equal(info.from.handle, "alice");

        const got = (await bob.fill(offer.payload)) as CardRecord;
        console.log(`    fill proof ${prover.lastMs} ms`);
        assert.equal(got.tokenId, give.tokenId);
        assert.equal(bob.owned().some((c) => c.tokenId === want.tokenId), false);

        const swaps = await alice.refresh();
        assert.equal(swaps.length, 1);
        // the swap's tx, for the explorer link: bob, the taker, has it from his receipt. Alice's row links the contract
        const fillTx = bob.state.swaps[0].tx!;
        assert.match(fillTx, /^0x[0-9a-f]{64}$/);
        assert.equal((await relayer.client.getTransactionReceipt({ hash: fillTx })).status, "success");
        assert.equal(swaps[0].tx, undefined);
        assert.ok(alice.owned().some((c) => c.tokenId === want.tokenId && c.lockIndex === undefined));
        assert.equal(alice.owned().some((c) => c.tokenId === give.tokenId), false);

        // carol can't take what's gone
        await assert.rejects(carol.fill(offer.payload), /too late|already moved/);
    });

    it("alice locks a card and takes it back", async () => {
        const card = alice.owned().find((c) => c.lockIndex === undefined)!;
        const offer = await alice.makeOffer(card.id, carol.owned()[0].tokenId, "carol");
        const lock = alice.owned().find((c) => c.id === offer.lockCardId)!;
        const refund = (await alice.cancelLock(lock.id)) as CardRecord;
        assert.equal(refund?.tokenId, card.tokenId);
        await assert.rejects(carol.fill(offer.payload), /too late|already moved/);
    });

    it("carol sells a card for 10 Flies, bob pays from his 15 and keeps 5", async () => {
        const card = carol.owned()[0];
        const offer = await carol.makeOffer(card.id, { flies: fly("10") }, "bob");
        assert.equal(decodeOffer(offer.payload).offer.paymentFlies, fly("10"));
        const info = await bob.inspectOffer(offer.payload);
        assert.equal(info.canPayFlies, true);
        const got = (await bob.fill(offer.payload)) as CardRecord;
        assert.equal(got.tokenId, card.tokenId);
        assert.equal(bob.fliesBalance(), fly("5"));
        await carol.refresh();
        assert.equal(carol.fliesBalance(), fly("25"));
        assert.equal(carol.owned().some((c) => c.tokenId === card.tokenId), false);
    });

    it("alice bids 12 Flies for bob's card, bob fills with the card", async () => {
        const want = bob.owned().find((c) => c.lockIndex === undefined)!;
        const bid = await alice.makeBid(fly("12"), want.tokenId, "bob");
        assert.equal(alice.fliesBalance(), fly("3"));
        assert.equal(alice.fliesLocked().length, 1);
        const got = await bob.fill(bid.payload);
        assert.equal(BigInt((got as { amount: string }).amount), fly("12"));
        assert.equal(bob.fliesBalance(), fly("17"));
        assert.equal(bob.owned().some((c) => c.tokenId === want.tokenId), false);
        const swaps = await alice.refresh();
        assert.equal(swaps[0]?.got, want.tokenId);
        assert.ok(alice.owned().some((c) => c.tokenId === want.tokenId));
        assert.equal(alice.fliesLocked().length, 0);
    });

    it("a bid from Flies of two owners moves one over and merges first, and can be taken back", async () => {
        // carol: 15 from the pack refund (key 0) and 10 from her sale (the lock's key)
        assert.equal(carol.fliesOwned().length, 2);
        const bid = await carol.makeBid(fly("20"), 1, "nobody");
        assert.equal(carol.fliesBalance(), fly("5"));
        const back = await carol.cancelLock(bid.lockCardId);
        assert.equal(BigInt((back as { amount: string }).amount), fly("20"));
        assert.equal(carol.fliesBalance(), fly("25"));
    });

    it("gifts: a card and some Flies through a link, one claimed, one taken back", async () => {
        const card = alice.owned().find((c) => c.lockIndex === undefined)!;
        const gift = await alice.giftCard(card.id);
        assert.equal(alice.owned().some((c) => c.id === card.id), false);
        const seen = await bob.inspectGift(gift.payload);
        assert.equal(seen.exists, true);
        assert.equal(seen.claimed, false);
        assert.equal(seen.gift.tokenId, card.tokenId);
        const got = (await bob.claimGift(gift.payload)) as CardRecord;
        assert.equal(got.tokenId, card.tokenId);
        await assert.rejects(carol.claimGift(gift.payload), /already claimed/);
        assert.deepEqual((await alice.refreshGifts()).map((g) => g.id), [gift.id]);

        const before = carol.fliesBalance();
        const flies = await carol.giftFlies(fly("4"));
        assert.equal(carol.fliesBalance(), before - fly("4"));
        await carol.claimGift(flies.payload);
        assert.equal(carol.fliesBalance(), before);
        assert.equal(carol.state.gifts?.[0].status, "returned");
    });

    it("a gift whose answer gets lost keeps its link: pending, it opens once it lands, the Flies it paid with go", async () => {
        // carol's app: the relayer sends the gift, the phone loses the connection before the answer
        const lossy = (send: boolean) =>
            new SwaptoadWallet({
                ...feedOpts,
                deployment,
                client: reads,
                shop,
                prover: async () => prover,
                state: carol.state,
                submitter: {
                    forward: (r) => relayer.forward(r),
                    shielded: async (tx) => {
                        if (send) await relayer.shielded(tx);
                        throw new MaybeSent("lost the connection while sending: fetch failed");
                    },
                },
            });
        const flaky = lossy(true);
        const before = flaky.fliesBalance();
        const gift = await flaky.giftFlies(fly("3"));
        assert.equal(gift.pending, true, "handed out as pending, not thrown away");
        assert.ok(flaky.state.gifts?.some((g) => g.id === gift.id && g.status === "open"));
        // until it's confirmed the note it paid with still counts
        assert.equal(flaky.fliesBalance(), before);

        await flaky.refreshGifts();
        const kept = flaky.state.gifts!.find((g) => g.id === gift.id)!;
        assert.equal(kept.pending, undefined, "confirmed once the tree has it");
        await flaky.refresh();
        assert.equal(flaky.fliesBalance(), before - fly("3"), "the Flies it paid with are gone, its change came in");

        const erin2 = wallet(newMnemonic(), "erin2");
        await erin2.join((await admin.adminInvite()).payload);
        await erin2.claimGift(gift.payload);
        assert.equal(erin2.fliesBalance(), fly("30") + fly("3"));

        // a send that never went out at all: kept as pending too (the phone can't tell), dropped after the wait
        const nothing = lossy(false);
        const expecting = carol.state.expected?.length ?? 0;
        const ghost = await nothing.giftFlies(fly("1"));
        assert.equal(ghost.pending, true);
        assert.equal((await nothing.inspectGift(ghost.payload)).exists, false);
        assert.equal(nothing.fliesBalance(), before - fly("3"), "the Flies are still there, nothing was spent");
        // tidy up for the tests after this one: the ghost and the change it expected
        carol.state.gifts = carol.state.gifts!.filter((g) => g.id !== ghost.id);
        carol.state.expected = (carol.state.expected ?? []).slice(0, expecting);
    });

    it("staff mint Flies into a gift link, a member opens it, nobody else can mint and the caps hold", async () => {
        const before = await admin.staffBudget();
        assert.ok(before && before.left > 0n);
        const gift = await admin.staffGiftFlies(fly("12"));
        assert.equal(gift.pending, undefined);
        assert.equal((await admin.staffBudget())!.left, before.left - fly("12"));

        const frank = wallet(newMnemonic(), "frank");
        await frank.join((await admin.adminInvite()).payload);
        const seen = await frank.inspectGift(gift.payload);
        assert.equal(seen.exists, true);
        assert.equal(seen.gift.flies, fly("12"));
        await frank.claimGift(gift.payload);
        assert.equal(frank.fliesBalance(), fly("30") + fly("12"));
        assert.deepEqual((await admin.refreshGifts()).map((g) => g.id), [gift.id]);

        // a member isn't staff, and one link holds at most 100
        await assert.rejects(frank.staffGiftFlies(fly("5")), /NotStaff/);
        await assert.rejects(admin.staffGiftFlies(fly("101")), /BadAmount/);
        assert.equal((await admin.staffBudget())!.left, before.left - fly("12"));
    });

    it("spending more than the notes hold claims the invite rewards on the way", async () => {
        // bob did the survey, so he has codes: erin joins on one, bob is owed 7.5
        const erin = wallet(newMnemonic(), "erin");
        await erin.join((await bob.myInvites())[0].payload);
        assert.equal(await bob.fliesOwed(), fly("7.5"));
        const want = bob.fliesBalance() + fly("7.5");
        assert.equal(await bob.fliesSpendable(), want);
        const gift = await bob.giftFlies(want);
        assert.equal(await bob.fliesOwed(), 0n);
        assert.equal(bob.fliesBalance(), 0n);
        await erin.claimGift(gift.payload);
        assert.equal(erin.fliesBalance(), fly("30") + want);
    });

    it("a trade that lands while the app hears an error: resync fixes the binder, a stale phone stops before proving", async () => {
        const dave = wallet(newMnemonic(), "dave");
        await dave.join((await admin.adminInvite()).payload);
        const pay = await dave.buyPack();
        const give = alice.owned().find((c) => c.lockIndex === undefined)!;
        const offer = await alice.makeOffer(give.id, pay.tokenId, "dave");
        // dave's second phone: same words, his binder from before the trade
        const dave2 = track(new SwaptoadWallet({ deployment, client: reads, submitter: relayer, shop, prover: async () => prover, state: structuredClone(dave.state), ...feedOpts }));
        // dave's app: the relayer gets the fill on chain, the answer never reaches the phone (what Alchemy's 429s did)
        const flaky = new SwaptoadWallet({
            ...feedOpts,
            deployment,
            client: reads,
            shop,
            prover: async () => prover,
            state: dave.state,
            submitter: {
                forward: (r) => relayer.forward(r),
                shielded: async (tx) => {
                    await relayer.shielded(tx);
                    throw new Error("HTTP request failed. status: 502");
                },
            },
        });
        await assert.rejects(flaky.fill(offer.payload), /502/);
        assert.ok(flaky.owned().some((c) => c.id === pay.id), "the app still thinks it has the card it paid with");
        assert.equal(flaky.owned().some((c) => c.tokenId === give.tokenId), false);

        const { gone, found } = await flaky.resync();
        assert.equal(gone, 1);
        assert.equal(found, 1);
        assert.equal(flaky.owned().some((c) => c.id === pay.id), false);
        assert.ok(flaky.owned().some((c) => c.tokenId === give.tokenId));
        assert.equal(flaky.state.swaps[0].role, "taker");
        assert.equal((flaky.state.expected ?? []).length, 0);

        // the stale phone tries to offer the card that's gone: it fails before any proof
        const proofsBefore = prover.lastMs;
        await assert.rejects(dave2.makeOffer(pay.id, 1), /already moved/);
        assert.equal(prover.lastMs, proofsBefore);
        assert.equal(dave2.owned().some((c) => c.id === pay.id), false);

        assert.equal((await alice.refresh()).length, 1);
    });

    it("the market: a member lists an offer without their name, someone else takes it, it's gone from the board", async () => {
        const market = new Market({
            deployment,
            client: relayer.client,
            checker: shop.wallet,
            spent: spentOnChain(relayer.client, deployment),
            path: join(mkdtempSync(join(tmpdir(), "swaptoad-market-")), "market.json"),
        });
        const frank = wallet(newMnemonic(), "frank");
        const gina = wallet(newMnemonic(), "gina");
        await frank.join((await admin.adminInvite()).payload);
        await gina.join((await admin.adminInvite()).payload);
        const card = await frank.buyPack();
        const offer = await frank.makeOffer(card.id, { flies: fly("10") });

        // only members, only with their own signature
        const post = await frank.marketPost(offer.id);
        const stranger = privateKeyToAccount(generatePrivateKey());
        await assert.rejects(market.post({ ...post, member: stranger.address, signature: await stranger.signMessage({ message: marketPostMessage(post.payload) }) }), /only members/);
        await assert.rejects(market.post({ ...post, signature: await gina.keys.account.signMessage({ message: marketPostMessage(post.payload) }) }), /bad signature/);
        const { id } = await market.post(post);
        assert.equal((await market.post(post)).id, id, "the same offer twice is one listing");
        frank.markListed(offer.id);

        const [listing] = await market.list();
        assert.equal(listing.id, id);
        assert.deepEqual(decodeOffer(listing.payload).from, MARKET_FROM, "no name on it");
        assert.equal("member" in listing, false);
        assert.equal(listing.busy, false);
        assert.ok(frank.ownsListing(listing.payload));
        assert.equal(gina.ownsListing(listing.payload), false);

        // gina opens it: a hint for the others, nothing blocked
        market.peek(id);
        assert.equal((await market.list())[0].busy, true);
        const got = (await gina.fill(listing.payload)) as CardRecord;
        assert.equal(got.tokenId, card.tokenId);
        assert.deepEqual(await market.list(), [], "gone, and the board doesn't say why");
        assert.equal((await frank.refresh()).length, 1);
    });

    it("restoring from the 12 words alone finds the same cards and Flies again", async () => {
        const logs = await relayer.client.getLogs({ address: deployment.contracts.warptoad, fromBlock: BigInt(deployment.deployBlock) });
        const table = buildNoteTable(logs.map((l) => ({ topics: l.topics as string[], data: l.data, transactionHash: l.transactionHash! })));
        const cardsOf = (w: SwaptoadWallet) => w.owned().map((c) => `#${c.tokenId}${c.lockIndex === undefined ? "" : " locked"}`).sort();
        const fliesOf = (w: SwaptoadWallet) => [w.fliesBalance(), w.fliesLocked().reduce((n, f) => n + BigInt(f.amount), 0n)];
        for (const [name, before] of Object.entries({ alice, bob, carol })) {
            const fresh = wallet(before.keys.mnemonic, name);
            const t = performance.now();
            await fresh.rebuild(table);
            console.log(`    ${name}: ${cardsOf(fresh).length} cards, ${fresh.fliesBalance() / 10n ** 16n / 100n} flies back in ${Math.round(performance.now() - t)} ms`);
            assert.deepEqual(cardsOf(fresh), cardsOf(before), `${name}'s cards`);
            assert.deepEqual(fliesOf(fresh), fliesOf(before), `${name}'s flies`);
        }
    });

    it("withdrawals stay closed before the cutoff and open after it", async () => {
        const fresh = privateKeyToAddress(generatePrivateKey());
        const bobCard = bob.owned()[0];
        await assert.rejects(bob.withdraw(bobCard.id, fresh), /WithdrawClosed/);

        const original = (await admin.stats()).cutoff;
        await admin.setCutoff((await admin.stats()).chainNow);
        try {
            assert.equal((await admin.stats()).withdrawOpen, true);
            await bob.withdraw(bobCard.id, fresh);
            const owner = await relayer.client.readContract({
                address: deployment.contracts.cards,
                abi: cardsAbi,
                functionName: "ownerOf",
                args: [BigInt(bobCard.tokenId)],
            });
            assert.equal(owner.toLowerCase(), fresh.toLowerCase());

            // a locked card leaves through the cancel branch in one proof
            const aliceCard = alice.owned()[0];
            const offer = await alice.makeOffer(aliceCard.id, 1, "nobody");
            const fresh2 = privateKeyToAddress(generatePrivateKey());
            await alice.withdraw(offer.lockCardId, fresh2);
            const owner2 = await relayer.client.readContract({
                address: deployment.contracts.cards,
                abi: cardsAbi,
                functionName: "ownerOf",
                args: [BigInt(aliceCard.tokenId)],
            });
            assert.equal(owner2.toLowerCase(), fresh2.toLowerCase());
        } finally {
            await admin.setCutoff(original);
        }
    });

    it("the feed says what the chain says, for every wallet in this run", { skip: !FEED_URL }, async () => {
        const source = httpFeed(FEED_URL!);
        const latest = await relayer.client.getBlockNumber({ cacheTime: 0 });
        const all = await source({ leaves: 0, nulls: 0, min: latest });
        const at = BigInt(all.block);
        // the tree: the same leaves as a storage sync at that block, and its root
        const direct = (await new Trees(deployment.contracts.warptoad, relayer.client).sync([BigInt(deployment.treeId)], { blockNumber: at }))[
            `0x${BigInt(deployment.treeId).toString(16)}`
        ].tree;
        assert.equal(all.size, direct.size);
        assert.deepEqual(all.leaves.map((l) => BigInt(l)), direct.leaves);
        assert.equal(BigInt(all.root), direct.size ? direct.root : 0n);
        // nullifiers: every Nullified log, none missing, none extra
        const logs = await relayer.client.getContractEvents({ address: deployment.contracts.warptoad, abi: warptoadAbi, eventName: "Nullified", fromBlock: BigInt(deployment.deployBlock), toBlock: at });
        const fromFeed = [...all.nulls, ...all.headNulls].map((n) => BigInt(n)).sort();
        assert.deepEqual(fromFeed, logs.map((l) => l.args.nullifier!).sort());
        // the globals at that block
        const g = { address: deployment.contracts.gacha, abi: gachaAbi, blockNumber: at } as const;
        assert.equal(BigInt(all.stocked), await relayer.client.readContract({ ...g, functionName: "stocked" }));
        assert.equal(BigInt(all.memberCount), await relayer.client.readContract({ ...g, functionName: "memberCount" }));
        assert.equal(BigInt(all.cutoff), await relayer.client.readContract({ ...g, functionName: "cutoff" }));
        // every wallet's membership, field by field, against a twin that reads the chain
        let feedReads = 0;
        for (const w of made) {
            const twin = new SwaptoadWallet({ deployment, client: relayer.client, submitter: relayer, prover: async () => prover, state: structuredClone(w.state) });
            const [viaFeed, viaChain] = await Promise.all([w.member(), twin.member()]);
            assert.deepEqual(viaFeed, viaChain, `${w.state.profile?.handle}'s membership`);
            feedReads += w.reads.feed;
        }
        assert.ok(feedReads > 100, `the wallets read the feed ${feedReads} times`);
    });
});
