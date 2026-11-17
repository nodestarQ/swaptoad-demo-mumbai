/**
 * Message v2 (pq.ts), toad addresses (address.ts) and the inbox scan (inbox.ts), without a chain. And that v1 is
 * byte for byte what the app sent before v2: offers signed back then must stay fillable
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { bytesToHex, concat, encodeAbiParameters, hexToBytes, keccak256, toHex, type Hex } from "viem";
import {
    addressOf,
    bundleFor,
    bundleFromText,
    bundleOf,
    bundleToText,
    decodeBundle,
    encodeBundle,
    findBundle,
    BUNDLE_SIZE,
    MESSAGE_SIZE,
    PLAINTEXT_SIZE,
    RECEIVE_KEY,
    AssetBook,
    assetIdOf,
    expandOffer,
    fliesAssetId,
    flyToNote,
    cardToNote,
    hashNote,
    keysFromMnemonic,
    makerMessage,
    newMnemonic,
    offerMessageVersion,
    orderKey,
    openNote,
    ownerHash,
    parseAddress,
    randomMessage,
    scanInbox,
    sealNoise,
    sealNote,
    seededRng,
    signOffer,
    verifyOffer,
    viewKeys,
    hashCircuitComponentAuthSig,
    type AssetContext,
    type Note,
} from "../src/index.ts";
import { signMessage } from "#eddsa";

const ctx: AssetContext = {
    factory: "0x1000000000000000000000000000000000000001",
    cards: "0x2000000000000000000000000000000000000002",
    fliesVault: "0x3000000000000000000000000000000000000003",
    flies: "0x4000000000000000000000000000000000000004",
    gigaIndex: 0n,
};
const alice = keysFromMnemonic(newMnemonic());
const bob = keysFromMnemonic(newMnemonic());
const note = (owner: bigint): Note => ({ ownerHash: owner, sharedNonce: 12345n, assetId: fliesAssetId(ctx), amount: 7n * 10n ** 18n });

// the v1 code as it was before v2, copied verbatim, to compare against
const OLD_PLAINTEXT_SIZE = JSON.stringify({
    ownerHash: toHex((1n << 254n) - 1n),
    sharedNonce: toHex((1n << 254n) - 1n),
    circuitCompSelector: toHex((1n << 254n) - 1n),
    circuitCompStorage: [toHex((1n << 254n) - 1n), toHex((1n << 254n) - 1n), toHex((1n << 254n) - 1n)],
    assetId: toHex((1n << 254n) - 1n),
    amount: toHex((1n << 254n) - 1n),
}).length;
const OLD_SIZE = 1 + 32 + 33 + 12 + OLD_PLAINTEXT_SIZE + 16;
function oldMakerMessage(secret: bigint, slot: 0 | 1): Hex {
    const seed = keccak256(encodeAbiParameters([{ type: "string" }, { type: "uint256" }, { type: "uint256" }], ["SWAPTOAD_MAKER_MESSAGE", secret, BigInt(slot)]));
    const parts: Hex[] = [];
    for (let i = 0; parts.length * 32 < OLD_SIZE - 1; i++) parts.push(keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [seed, BigInt(i)])));
    const body = concat(parts.map((p) => hexToBytes(p))).slice(0, OLD_SIZE - 1);
    const out = new Uint8Array(OLD_SIZE);
    out[0] = 1;
    out.set(body, 1);
    return bytesToHex(out);
}

describe("message v2", () => {
    const bobView = viewKeys(bob);
    const aliceView = viewKeys(alice);

    it("a note opens with the right keys only", () => {
        const n = note(ownerHash(bob, RECEIVE_KEY, 0n));
        const m = sealNote(n, bobView);
        assert.equal((m.length - 2) / 2, MESSAGE_SIZE);
        assert.equal(MESSAGE_SIZE, 1 + 33 + 1088 + 12 + PLAINTEXT_SIZE + 16);
        const opened = openNote(m, bobView)!;
        assert.equal(opened.ownerHash, n.ownerHash);
        assert.equal(opened.sharedNonce, n.sharedNonce);
        assert.equal(opened.amount, n.amount);
        assert.equal(openNote(m, aliceView), null);
    });

    it("a changed byte anywhere closes it", () => {
        const m = hexToBytes(sealNote(note(1n), bobView));
        for (const at of [5, 40, 1100, 1125, 1200, m.length - 1]) {
            const bad = m.slice();
            bad[at] ^= 1;
            assert.equal(openNote(bytesToHex(bad), bobView), null, `byte ${at}`);
        }
    });

    it("noise, maker messages and real notes all have one length, v1 stays what it was", () => {
        const lengths = new Set([sealNote(note(1n), bobView), sealNoise(), randomMessage(), makerMessage(99n, 0), makerMessage(99n, 1)].map((m) => m.length));
        assert.deepEqual([...lengths], [2 + 2 * MESSAGE_SIZE]);
        assert.equal(openNote(randomMessage(), bobView), null);
        assert.equal(openNote(makerMessage(99n, 0), bobView), null);
        // maker messages: the same bytes on both phones, different per slot and per lock
        assert.equal(makerMessage(99n, 0), makerMessage(99n, 0));
        assert.notEqual(makerMessage(99n, 0), makerMessage(99n, 1));
        assert.notEqual(makerMessage(99n, 0), makerMessage(100n, 0));
        // v1 byte for byte as before
        assert.equal(makerMessage(99n, 0, 1), oldMakerMessage(99n, 0));
        assert.equal(makerMessage(1234567n, 1, 1), oldMakerMessage(1234567n, 1));
        assert.equal((randomMessage(1).length - 2) / 2, OLD_SIZE);
        assert.equal(openNote(randomMessage(1), bobView), null, "v1 never opens");
    });

    it("seeded noise is the same for the same seed", () => {
        const seed = keccak256("0x01");
        assert.equal(sealNoise(seededRng(seed)), sealNoise(seededRng(seed)));
    });
});

describe("toad addresses", () => {
    it("round trip, typo, and a registry handing out the wrong keys", () => {
        const b = bundleOf(bob);
        const address = addressOf(b);
        assert.match(address, /^toad1[02-9ac-hj-np-z]+$/);
        assert.equal(address.length, 64);
        assert.equal(addressOf(bundleOf(keysFromMnemonic(bob.mnemonic))), address, "the same words, the same address");
        assert.equal(encodeBundle(b).length, BUNDLE_SIZE);
        const back = bundleFor(address, bundleFromText(bundleToText(b)));
        assert.equal(back.ownerKeysHash, b.ownerKeysHash);
        assert.deepEqual(back.kemPub, b.kemPub);
        assert.throws(() => bundleFor(address, encodeBundle(bundleOf(alice))), /don't match/);
        const typo = address.slice(0, 20) + (address[20] === "q" ? "p" : "q") + address.slice(21);
        assert.throws(() => parseAddress(typo), /typo/);
        assert.throws(() => parseAddress("0x1234"), /isn't a toad address/);
        // the point's prefix byte: anything but 2 or 3 isn't a compressed point. A byte further in could still give one
        const broken = encodeBundle(b);
        broken[33] ^= 0xff;
        assert.throws(() => decodeBundle(broken), /not a toad address bundle/);
        const wrongVersion = encodeBundle(b);
        wrongVersion[0] = 2;
        assert.throws(() => decodeBundle(wrongVersion), /not a toad address bundle/);
        assert.equal(findBundle(address, [encodeBundle(bundleOf(alice)), encodeBundle(b)])?.ownerKeysHash, b.ownerKeysHash);
        assert.equal(findBundle(address, [encodeBundle(bundleOf(alice))]), null);
    });
});

describe("inbox scan", () => {
    const full = { ...ctx, keys: bob };
    const book = new AssetBook(ctx, 20);
    const bobView = viewKeys(bob);
    it("finds Flies and a card for us, nothing else", async () => {
        const fly = { amount: 3n * 10n ** 18n, keyIndex: RECEIVE_KEY, sharedNonce: 777n };
        const card = { tokenId: 5, keyIndex: RECEIVE_KEY, sharedNonce: 888n };
        const flyNote = flyToNote(full, fly);
        const cardNote = cardToNote(full, card);
        const logs = [
            { commitment: hashNote(flyNote), message: sealNote(flyNote, bobView) },
            { commitment: 1n, message: randomMessage() },
            { commitment: hashNote(cardNote), message: sealNote(cardNote, bobView) },
            // a message that doesn't match its leaf: a sender lying about the note
            { commitment: 42n, message: sealNote(flyNote, bobView) },
            // for us, but to another owner of ours: not the receive key
            { commitment: hashNote({ ...flyNote, ownerHash: ownerHash(bob, 3, 0n) }), message: sealNote({ ...flyNote, ownerHash: ownerHash(bob, 3, 0n) }, bobView) },
            // for alice
            { commitment: hashNote(flyToNote({ ...ctx, keys: alice }, fly)), message: sealNote(flyToNote({ ...ctx, keys: alice }, fly), viewKeys(alice)) },
            { commitment: 2n, message: randomMessage(1) },
        ];
        const found = await scanInbox({ logs, view: bobView, ctx: full, book });
        assert.equal(found.length, 2);
        assert.deepEqual(found[0].fly, fly);
        assert.deepEqual(found[1].card, card);
        assert.equal(assetIdOf(ctx, 5), cardNote.assetId);
    });
});

describe("offers across the switch", () => {
    const full = { ...ctx, keys: alice };
    const lock = { tokenId: 3, keyIndex: 2, sharedNonce: 55n, lockIndex: 1 };
    it("a new offer is v2, one signed the old way stays valid as v1", () => {
        const fresh = signOffer(full, { lock, paymentTokenId: 4, expiry: 10n ** 10n });
        assert.equal(offerMessageVersion(ctx, fresh), 2);
        assert.ok(verifyOffer(ctx, fresh));

        // what the app before v2 signed: the same order over v1 maker messages
        const unsigned = { ...fresh, signature: { x: 0n, y: 0n, s: 0n } };
        const { authInputs } = expandOffer(ctx, unsigned, 1);
        const sig = signMessage(orderKey(alice, lock.lockIndex).key, hashCircuitComponentAuthSig({ authSigInputs: authInputs }));
        const old = { ...unsigned, signature: { x: BigInt(sig.R8[0]), y: BigInt(sig.R8[1]), s: BigInt(sig.S) } };
        assert.equal(offerMessageVersion(ctx, old), 1);
        assert.deepEqual(expandOffer(ctx, old, 1).makerMessages, [oldMakerMessage(old.lockSecret, 0), oldMakerMessage(old.lockSecret, 1)]);

        const forged = { ...old, expiry: old.expiry + 1n };
        assert.equal(offerMessageVersion(ctx, forged), null);
    });
});
