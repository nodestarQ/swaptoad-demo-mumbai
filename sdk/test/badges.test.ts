/**
 * Badges (badges.ts, contracts/badges) without a chain: the sets, which notes a badge picks, and real proofs against
 * a small hand-built tree, checked the way the relayer checks them
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { poseidon2Hash } from "@zkpassport/poseidon2";
import {
    BADGES,
    DESIGNS,
    WEEKLY_BASE,
    weekOf,
    weeklyBadge,
    liveBadges,
    BadgeProver,
    badgeById,
    badgeInputs,
    badgeNullifier,
    badgeProgress,
    badgePublicInputs,
    badgeSet,
    cardOf,
    cardToNote,
    hashNote,
    heldNoteOf,
    keysFromMnemonic,
    newMnemonic,
    pickNotes,
    SUPPLY,
    type AssetContext,
    type CardNote,
    type TreeLike,
} from "../src/index.ts";

const ctx: AssetContext = {
    factory: "0x1000000000000000000000000000000000000001",
    cards: "0x2000000000000000000000000000000000000002",
    fliesVault: "0x3000000000000000000000000000000000000003",
    flies: "0x4000000000000000000000000000000000000004",
    gigaIndex: 0n,
};
const keys = keysFromMnemonic(newMnemonic());
const full = { ...ctx, keys };

/** a full binary tree of 4 leaves: what a lean IMT of 4 is, its proofs without hoisted levels */
function tinyTree(leaves: bigint[]): TreeLike {
    assert.equal(leaves.length, 4);
    const l1 = [poseidon2Hash([leaves[0], leaves[1]]), poseidon2Hash([leaves[2], leaves[3]])];
    return {
        root: poseidon2Hash([l1[0], l1[1]]),
        size: 4,
        indexOf: (leaf) => leaves.indexOf(leaf),
        generateProof: (i) => ({ siblings: [leaves[i ^ 1], l1[(i >> 1) ^ 1]] }),
    };
}

// design 1: standard 1-36, foil 37-44, ultra foil 45-46, full art 47
const std: CardNote = { tokenId: 1, keyIndex: 2, sharedNonce: 11n };
// on offer: a lock note, other selector and storage
const foil: CardNote = { tokenId: 37, keyIndex: 3, sharedNonce: 12n, lockIndex: 1 };
const ultra: CardNote = { tokenId: 45, keyIndex: 4, sharedNonce: 13n };
const tree = tinyTree([hashNote(cardToNote(full, std)), 999n, hashNote(cardToNote(full, foil)), hashNote(cardToNote(full, ultra))]);
const held = [std, foil, ultra].map((c) => heldNoteOf(full, c, tree)!);

describe("badge sets", () => {
    it("every badge has its cards, the ids never repeat", () => {
        assert.equal(new Set(BADGES.map((b) => b.id)).size, BADGES.length);
        const size = (id: number) => badgeSet(ctx, SUPPLY, badgeById(id)!).indexOf.size;
        assert.equal(size(1), SUPPLY);
        assert.equal(size(4), [...Array(SUPPLY)].filter((_, i) => cardOf(i + 1).rarity === "rare").length);
        assert.equal(size(5), [...Array(SUPPLY)].filter((_, i) => cardOf(i + 1).rarity === "epic").length);
        assert.ok(size(5) > 0 && size(4) > size(5));
    });

    it("a weekly badge: every common and uncommon design once in 24 weeks, then again", () => {
        assert.equal(weekOf(Date.UTC(2026, 10, 16)), 0);
        assert.equal(weekOf(Date.UTC(2026, 10, 22, 23, 59)), 0);
        assert.equal(weekOf(Date.UTC(2026, 10, 23)), 1);
        const designOf = (w: number) => DESIGNS.find((d) => weeklyBadge(w).tag({ ...cardOf(1), id: d.id }) === 0)!;
        const seen = new Set([...Array(24)].map((_, w) => designOf(w).id));
        assert.equal(seen.size, 24);
        assert.ok([...seen].every((id) => DESIGNS.find((d) => d.id === id)!.rarity !== "rare" && DESIGNS.find((d) => d.id === id)!.rarity !== "epic"));
        assert.equal(designOf(24).id, designOf(0).id);
        // the relayer only has the id: it has to come out the same
        assert.equal(badgeById(WEEKLY_BASE + 5)!.goal, weeklyBadge(5).goal);
        assert.equal(weeklyBadge(0).until, Date.UTC(2026, 10, 23));
        const live = liveBadges(Date.UTC(2026, 11, 1));
        assert.equal(live.at(-1)!.id, WEEKLY_BASE + 2);
        // first swap pays 15: with the 15 left after the first pack, that is the second pack
        assert.ok(live.every((b) => b.flies === (b.id === 7 ? 15 : 5)));
        // design 1's copies are tokens 1..47
        assert.equal(badgeSet(ctx, SUPPLY, weeklyBadge(0)).indexOf.size, [...Array(SUPPLY)].filter((_, i) => cardOf(i + 1).id === designOf(0).id).length);
    });

    it("progress and picks", () => {
        const set1 = badgeSet(ctx, SUPPLY, badgeById(1)!);
        assert.deepEqual(badgeProgress(badgeById(1)!, [1, 1, 37], SUPPLY), { have: 2, need: 3 });
        const fullSet = badgeById(6)!;
        const set6 = badgeSet(ctx, SUPPLY, fullSet);
        // standard and ultra foil without the foil: two apart, not three in a row
        assert.deepEqual(badgeProgress(fullSet, [1, 45], SUPPLY), { have: 1, need: 3 });
        assert.deepEqual(badgeProgress(fullSet, [1, 37, 45], SUPPLY), { have: 3, need: 3 });
        // two designs don't make a set
        assert.equal(pickNotes(set6, fullSet, [held[0], held[1], { ...held[2], tokenId: 48 + 46 }]), null);
        assert.deepEqual(pickNotes(set6, fullSet, held)!.map((n) => n.tokenId), [1, 37, 45]);
        assert.equal(pickNotes(set1, badgeById(2)!, held), null, "6 needed, 3 held");
        // first swap: a pack and one swap, 15 Flies, so 15 + 15 opens the next pack
        assert.deepEqual(badgeProgress(badgeById(7)!, [1, 37], SUPPLY), { have: 2, need: 2 });
    });
});

describe("badge proofs", () => {
    let prover: BadgeProver;
    before(async () => {
        prover = await BadgeProver.create();
    });
    after(async () => {
        await prover.destroy();
    });

    // WEEKLY_BASE: week 0 is design 1, the standard card here
    for (const id of [1, 6, 7, WEEKLY_BASE]) {
        it(`${badgeById(id)!.name}: proves, and only for what it signed`, async () => {
            const badge = badgeById(id)!;
            const set = badgeSet(ctx, SUPPLY, badge);
            const notes = pickNotes(set, badge, held)!;
            const recipient = 4242n;
            const proof = await prover.prove(
                badgeInputs({ root: tree.root, size: tree.size, gigaIndex: 0n, badge, set, recipient, spendKey: keys.spendKey, spendPubKey: keys.spendPubKey, notes }),
            );
            const nullifier = badgeNullifier(keys.spendPubKey, id);
            const pub = { root: tree.root, size: tree.size, gigaIndex: 0n, badge, setRoot: set.root, recipient, nullifier };
            assert.ok(await prover.verify(proof, badgePublicInputs(pub)));
            assert.equal(await prover.verify(proof, badgePublicInputs({ ...pub, recipient: 1n })), false, "someone else's Flies");
            assert.equal(await prover.verify(proof, badgePublicInputs({ ...pub, nullifier: nullifier + 1n })), false, "a second claim");
            assert.equal(await prover.verify(proof, badgePublicInputs({ ...pub, root: 7n })), false, "another tree");
            assert.equal(await prover.verify(proof, badgePublicInputs({ ...pub, badge: badgeById(id === 1 ? 4 : 1)! })), false, "another badge");
        });
    }

    it("a note sent to a made-up key doesn't help: the signature is the spend key's", async () => {
        const badge = badgeById(1)!;
        const set = badgeSet(ctx, SUPPLY, badge);
        const notes = pickNotes(set, badge, held)!;
        const other = keysFromMnemonic(newMnemonic());
        await assert.rejects(
            prover.prove(badgeInputs({ root: tree.root, size: tree.size, gigaIndex: 0n, badge, set, recipient: 1n, spendKey: other.spendKey, spendPubKey: keys.spendPubKey, notes })),
            /invalid signature|Cannot satisfy|assert/i,
        );
        // the same card three times
        await assert.rejects(
            prover.prove(badgeInputs({ root: tree.root, size: tree.size, gigaIndex: 0n, badge, set, recipient: 1n, spendKey: keys.spendKey, spendPubKey: keys.spendPubKey, notes: [notes[0], notes[0], notes[0]] })),
            /same card|Cannot satisfy|assert/i,
        );
    });
});
