/**
 * Shielded txs for ERC721 cards and Flies. A card note holds exactly one token (amount 1), a Flies note any amount:
 *
 *   lock     join_split: card note -> swaptoad lock note (TOAD_SWAP selector, order pubkey + shared secret in storage)
 *   fill     swaptoad with an order signature: maker's lock + taker's card or Flies note -> 4 notes. Atomic
 *   cancel   swaptoad without one: lock -> plain card again, or straight out to an address after the cutoff
 *   withdraw join_split with an unshield slot: plain card -> the real ERC721 on a fresh address
 *   merge    join_split: up to 4 Flies notes -> one, because a fill pays from a single note
 *   send     join_split: Flies notes -> a note for someone else's pre-commitment, plus change. The shop's refund
 *
 * A fill leaves two change notes (maker's of the listed token, taker's of the paid one). For a card they hold 0 and
 * the wallet ignores them, for Flies the taker's change is real and the wallet keeps it.
 *
 * Every builder returns the exact struct `Warptoad.transactPrivate` takes, ready for the relayer.
 */
import type { Address, Hex } from "viem";
import { JOIN_SPLIT_SELECTOR, SWAP_TOAD_SELECTOR } from "./constants.ts";
import {
    hashCircuitComponentAuthSig,
    hashCommitment,
    hashFakeCommitment,
    hashFakeNullifier,
    hashNullifier,
    hashOwner,
    hashSharedNonceSwaptoad,
    hashSpendSignatureInputs,
    type CircuitCompAuthSigInputs,
    type CircuitSizeFields,
    type PubKey,
} from "./hashing.ts";
import { signMessage, verifySignature } from "#eddsa";
import { assetIdOf, FLIES, fliesAssetId, tokenAsset, tokenAssetId, unshieldTarget, type AssetContext, type Token } from "./assets.ts";
import { deriveField, nullifierSecret, orderKey, ownerHash, ownerKeysHash, type Keys } from "./keys.ts";
import { makerMessage, publicHashOf, randomMessage, type MessageVersion } from "./messages.ts";
import { MESSAGE_VERSION, sealNote, type Recipient } from "./pq.ts";
import {
    authSigInputs,
    fakeNote,
    fakeSpendInput,
    hashNote,
    merkleProofInput,
    noAuth,
    noUnshield,
    preCommitmentHashOf,
    pubRoots,
    recipientInput,
    spendInput,
} from "./proving.ts";
import type {
    AuthInputs,
    CircuitInputs,
    CommitmentSpendProofInput,
    Note,
    TimeStampsInput,
    UnshieldingCommitmentInput,
} from "./types.ts";

export type TreeLike = {
    root: bigint;
    size: number;
    indexOf(leaf: bigint): number;
    generateProof(index: number): { siblings: bigint[] };
};

export type Prover = { prove(inputs: CircuitInputs): Promise<{ proof: Hex }> };

/** what `Warptoad.transactPrivate` takes */
export type ShieldedTx = {
    roots: { localRoot: bigint; localEdgeIndex: bigint; gigaRoot: bigint; gigaEdgeIndex: bigint };
    timeStamps: { proofExpireTimeStamp: bigint; historicTimeStamp: bigint };
    unshieldingCommitments: { recipient: bigint; amount: bigint; assetId: bigint }[];
    unshieldTargets: { wrapperFactory: Address; wrapperArgs: Hex }[];
    nullifiers: bigint[];
    recipientCommitmentsHashes: bigint[];
    messages: Hex[];
    publicHash: bigint;
    proof: Hex;
};

/** a card note the wallet can spend */
export type CardNote = {
    tokenId: number;
    /** owner of the note, see keys.ts */
    keyIndex: number;
    sharedNonce: bigint;
    /** set when the note is a swaptoad lock */
    lockIndex?: number;
};

/** a Flies note the wallet can spend. `amount` in wei, 18 decimals. With `lockIndex` it's a swaptoad lock: a bid */
export type FlyNote = { amount: bigint; keyIndex: number; sharedNonce: bigint; lockIndex?: number };

/** what a lock holds: a card, or Flies */
export type LockNote = CardNote | FlyNote;
export const isFly = (n: LockNote): n is FlyNote => "amount" in n;

export type TxContext = AssetContext & { keys: Keys; prover: Prover; tree: TreeLike; timeStamps: TimeStampsInput };

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000" as const;
const NO_TARGET = { wrapperFactory: ZERO_ADDRESS as Address, wrapperArgs: "0x" as Hex };
const FIELD_MODULUS = 21888242871839275222246405745257275088548364400416034343698204186575808495617n;

/** proofs are valid for an hour from a 5 minute grid, never from "now", see WALLET_SDK_MINDFULLNESS.md */
export const TIME_GRID = 300n;
export const PROOF_WINDOW = 3600n;

export function gridTimeStamps(chainNow: bigint): TimeStampsInput {
    const base = chainNow - (chainNow % TIME_GRID);
    return { historic_time_stamp: base, proof_expire_time_stamp: base + PROOF_WINDOW };
}

/** fakes only need to look random, nobody ever has to find them again */
export function randomField(): bigint {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    let n = 0n;
    for (const b of bytes) n = (n << 8n) | BigInt(b);
    return n % FIELD_MODULUS;
}

// ---------- notes ----------

export function lockSecret(keys: Keys, lockIndex: number): bigint {
    return deriveField(keys, "lock", lockIndex);
}

/** the full note behind a card the wallet owns */
export function cardToNote(ctx: AssetContext & { keys: Keys }, card: CardNote): Note {
    const note: Note = {
        ownerHash: ownerHash(ctx.keys, card.keyIndex, ctx.gigaIndex),
        sharedNonce: card.sharedNonce,
        assetId: assetIdOf(ctx, card.tokenId),
        amount: 1n,
    };
    return withLock(ctx, note, card.lockIndex);
}

export function flyToNote(ctx: AssetContext & { keys: Keys }, fly: FlyNote): Note {
    const note: Note = {
        ownerHash: ownerHash(ctx.keys, fly.keyIndex, ctx.gigaIndex),
        sharedNonce: fly.sharedNonce,
        assetId: fliesAssetId(ctx),
        amount: fly.amount,
    };
    return withLock(ctx, note, fly.lockIndex);
}

export function lockToNote(ctx: AssetContext & { keys: Keys }, n: LockNote): Note {
    return isFly(n) ? flyToNote(ctx, n) : cardToNote(ctx, n);
}

/** a lock carries the order pubkey and the shared secret in its storage, see SwapToadStorage in the circuit */
function withLock(ctx: AssetContext & { keys: Keys }, note: Note, lockIndex: number | undefined): Note {
    if (lockIndex === undefined) return note;
    const { pub } = orderKey(ctx.keys, lockIndex);
    return { ...note, circuitCompSelector: SWAP_TOAD_SELECTOR, circuitCompStorage: [pub.x, pub.y, lockSecret(ctx.keys, lockIndex)] };
}

/** the nullifier that marks `card` spent, so the wallet can ask the contract */
export function nullifierOf(ctx: AssetContext & { keys: Keys }, card: { keyIndex: number; lockIndex?: number }, leafIndex: bigint): bigint {
    const secret = card.lockIndex !== undefined ? lockSecret(ctx.keys, card.lockIndex) : nullifierSecret(ctx.keys, card.keyIndex);
    return hashNullifier({ nullifierSecret: secret, gigaLeafIndex: ctx.gigaIndex, localLeafIndex: leafIndex });
}

// ---------- the one place a proof gets made ----------

/**
 * a recipient slot: a full note, a note for someone else's pre-commitment (join_split only checks
 * pre_commitment_hash, asset_id and amount), or a fake
 */
type Slot =
    | { note: Note; unshield?: { recipient: Address; token: Token } }
    | { pre: bigint; assetId: bigint; amount: bigint }
    | { fake: bigint };
type Spend = { note: Note; token: Token; secret: bigint } | { fake: bigint };

function slotInput(r: Slot) {
    if ("fake" in r) return recipientInput(fakeNote(r.fake));
    if ("pre" in r) {
        return {
            owner_hash: 0n,
            shared_nonce: 0n,
            circuit_comp_selector: JOIN_SPLIT_SELECTOR,
            circuit_comp_input: [0n, 0n, 0n],
            asset_id: r.assetId,
            amount: r.amount,
            pre_commitment_hash: r.pre,
        };
    }
    return recipientInput(r.note);
}

async function proveTx(
    ctx: TxContext,
    p: {
        selector: bigint;
        owner: { keyIndex: number };
        spends: Spend[];
        recipients: Slot[];
        messages: Hex[];
        auth: AuthInputs;
    },
): Promise<ShieldedTx> {
    const { tree, gigaIndex } = ctx;
    const edgeIndex = BigInt(tree.size - 1);

    const spendInputs: CommitmentSpendProofInput[] = [];
    const spendHashes: bigint[] = [];
    const nullifiers: bigint[] = [];
    for (const s of p.spends) {
        if ("fake" in s) {
            spendInputs.push(fakeSpendInput(s.fake));
            spendHashes.push(0n);
            nullifiers.push(hashFakeNullifier({ nonce: s.fake }));
            continue;
        }
        const leaf = hashNote(s.note);
        const { proof } = merkleProofInput(tree, leaf);
        spendInputs.push(spendInput(s.note, tokenAsset(ctx, s.token), proof, edgeIndex));
        spendHashes.push(leaf);
        nullifiers.push(hashNullifier({ nullifierSecret: s.secret, gigaLeafIndex: gigaIndex, localLeafIndex: proof.index }));
    }

    const recipientHashes: bigint[] = [];
    const unshields: UnshieldingCommitmentInput[] = [];
    const targets: ShieldedTx["unshieldTargets"] = [];
    for (const r of p.recipients) {
        if ("fake" in r) {
            recipientHashes.push(hashFakeCommitment({ nonce: r.fake }));
            unshields.push(noUnshield());
            targets.push(NO_TARGET);
            continue;
        }
        if ("pre" in r) {
            recipientHashes.push(hashCommitment({ preCommitmentHash: r.pre, assetId: r.assetId, amount: r.amount }));
            unshields.push(noUnshield());
            targets.push(NO_TARGET);
            continue;
        }
        recipientHashes.push(hashNote(r.note));
        if (r.unshield) {
            unshields.push({ recipient: BigInt(r.unshield.recipient), amount: r.note.amount, asset_id: r.note.assetId });
            targets.push(unshieldTarget(ctx, r.unshield.token));
        } else {
            unshields.push(noUnshield());
            targets.push(NO_TARGET);
        }
    }

    const { publicHash, firstMessageHash } = publicHashOf(p.messages);
    const sigHash = hashSpendSignatureInputs({
        publicHash,
        spendCommitmentHashes: spendHashes as CircuitSizeFields,
        recipientCommitmentHashes: recipientHashes as CircuitSizeFields,
    });
    const sig = signMessage(ctx.keys.spendKey, sigHash);

    const inputs: CircuitInputs = {
        pub_in: {
            roots: pubRoots(tree.root, edgeIndex, gigaIndex),
            time_stamps: ctx.timeStamps,
            public_hash: publicHash,
            first_message_hash: firstMessageHash,
            unshielding_commitments: unshields,
            nullifiers: nullifiers as CircuitSizeFields,
            recipient_commitments_hashes: recipientHashes as CircuitSizeFields,
        },
        priv_in: {
            recipient_commitments: p.recipients.map(slotInput),
            actual_amount_recipient_commitments: p.recipients.filter((r) => !("fake" in r)).length,
            spend_commitments: spendInputs,
            actual_amount_spend_commitments: p.spends.filter((s) => !("fake" in s)).length,
            owner: {
                pub_key: ctx.keys.spendPubKey,
                nullifier_secret: nullifierSecret(ctx.keys, p.owner.keyIndex),
                signature: { x: BigInt(sig.R8[0]), y: BigInt(sig.R8[1]), scalar: BigInt(sig.S) },
            },
            auth: p.auth,
            circuit_comp_selector: p.selector,
        },
    };
    const { proof } = await ctx.prover.prove(inputs);

    return {
        roots: { localRoot: tree.root, localEdgeIndex: edgeIndex, gigaRoot: 0n, gigaEdgeIndex: 0n },
        timeStamps: {
            proofExpireTimeStamp: ctx.timeStamps.proof_expire_time_stamp,
            historicTimeStamp: ctx.timeStamps.historic_time_stamp,
        },
        unshieldingCommitments: unshields.map((u) => ({ recipient: u.recipient, amount: u.amount, assetId: u.asset_id })),
        unshieldTargets: targets,
        nullifiers,
        recipientCommitmentsHashes: recipientHashes,
        messages: p.messages,
        publicHash,
        proof,
    };
}

function fakes(n: number): { fake: bigint }[] {
    return Array.from({ length: n }, () => ({ fake: randomField() }));
}

function randomMessages(n: number, version?: MessageVersion): Hex[] {
    return Array.from({ length: n }, () => randomMessage(version));
}

// ---------- lock ----------

/**
 * turns a plain card into a swaptoad lock, owned by a fresh `lockKeyIndex` so the order's owner_keys_hash points
 * at nothing else of ours. The lock can take many orders, the first fill wins
 */
export async function buildLock(
    ctx: TxContext,
    p: { card: CardNote; lockIndex: number; lockKeyIndex: number; lockNonce: bigint },
): Promise<{ tx: ShieldedTx; lock: CardNote }> {
    if (p.card.lockIndex !== undefined) throw new Error("card is already locked");
    const lock: CardNote = { tokenId: p.card.tokenId, keyIndex: p.lockKeyIndex, sharedNonce: p.lockNonce, lockIndex: p.lockIndex };
    const tx = await proveTx(ctx, {
        selector: JOIN_SPLIT_SELECTOR,
        owner: { keyIndex: p.card.keyIndex },
        spends: [
            { note: cardToNote(ctx, p.card), token: { tokenId: p.card.tokenId }, secret: nullifierSecret(ctx.keys, p.card.keyIndex) },
            ...fakes(3),
        ],
        recipients: [{ note: cardToNote(ctx, lock) }, ...fakes(3)],
        messages: randomMessages(4),
        auth: noAuth(),
    });
    return { tx, lock };
}

// ---------- offers ----------

/**
 * everything a taker needs to fill one lock. Small enough for a QR code, see encodeOffer. Each side is a card, or
 * Flies when its `...Flies` amount is set (and its token id is 0). A bid: listing Flies, payment a card
 */
export type Offer = {
    listingTokenId: number;
    listingFlies?: bigint;
    paymentTokenId: number;
    paymentFlies?: bigint;
    expiry: bigint;
    ownerKeysHash: bigint;
    lockNonce: bigint;
    lockSecret: bigint;
    orderPubKey: PubKey;
    signature: { x: bigint; y: bigint; s: bigint };
};

export function paymentOf(offer: Offer): { token: Token; amount: bigint } {
    return offer.paymentFlies ? { token: FLIES, amount: offer.paymentFlies } : { token: { tokenId: offer.paymentTokenId }, amount: 1n };
}

export function listingOf(offer: Offer): { token: Token; amount: bigint } {
    return offer.listingFlies ? { token: FLIES, amount: offer.listingFlies } : { token: { tokenId: offer.listingTokenId }, amount: 1n };
}

/** what both sides rebuild from an offer. The lock holds exactly the listing, so the maker's change is always 0 */
/** `version`: of the maker messages the offer was signed with, see offerMessageVersion */
export function expandOffer(ctx: AssetContext, offer: Offer, version: MessageVersion = MESSAGE_VERSION) {
    const listing = listingOf(offer);
    const listingAssetId = tokenAssetId(ctx, listing.token);
    const payment = paymentOf(offer);
    const paymentAssetId = tokenAssetId(ctx, payment.token);
    const makerOwnerHash = hashOwner({ ownerKeysHash: offer.ownerKeysHash, gigaIndex: ctx.gigaIndex });
    const lockNote: Note = {
        ownerHash: makerOwnerHash,
        sharedNonce: offer.lockNonce,
        assetId: listingAssetId,
        amount: listing.amount,
        circuitCompSelector: SWAP_TOAD_SELECTOR,
        circuitCompStorage: [offer.orderPubKey.x, offer.orderPubKey.y, offer.lockSecret],
    };
    // the circuit fixes both: nonce type 0 is the payment, type 1 the change
    const makerPayment: Note = {
        ownerHash: makerOwnerHash,
        sharedNonce: hashSharedNonceSwaptoad({ sharedNullifierSecret: offer.lockSecret, commitmentType: 0n }),
        assetId: paymentAssetId,
        amount: payment.amount,
    };
    const makerChange: Note = {
        ownerHash: makerOwnerHash,
        sharedNonce: hashSharedNonceSwaptoad({ sharedNullifierSecret: offer.lockSecret, commitmentType: 1n }),
        assetId: listingAssetId,
        amount: 0n,
    };
    const makerMessages = [makerMessage(offer.lockSecret, 0, version), makerMessage(offer.lockSecret, 1, version)];
    const { firstMessageHash } = publicHashOf(makerMessages);
    // SwapToadOrder in circuits/src/main.nr
    const authInputs: CircuitCompAuthSigInputs = authSigInputs([
        listingAssetId,
        listing.amount,
        paymentAssetId,
        payment.amount,
        offer.expiry,
        firstMessageHash,
        preCommitmentHashOf(makerChange),
        offer.ownerKeysHash,
    ]);
    return { lockNote, makerPayment, makerChange, makerMessages, authInputs, listingAssetId, paymentAssetId, payment, listing };
}

/** maker side, no proof: signs an order on a lock the wallet already has */
export function signOffer(
    ctx: AssetContext & { keys: Keys },
    p: { lock: LockNote; paymentTokenId: number; paymentFlies?: bigint; expiry: bigint },
): Offer {
    if (p.lock.lockIndex === undefined) throw new Error("not a lock");
    if (isFly(p.lock) && p.paymentFlies) throw new Error("Flies for Flies isn't a trade");
    const order = orderKey(ctx.keys, p.lock.lockIndex);
    const unsigned: Offer = {
        listingTokenId: isFly(p.lock) ? 0 : p.lock.tokenId,
        listingFlies: isFly(p.lock) ? p.lock.amount : undefined,
        paymentTokenId: p.paymentFlies ? 0 : p.paymentTokenId,
        paymentFlies: p.paymentFlies,
        expiry: p.expiry,
        ownerKeysHash: ownerKeysHash(ctx.keys, p.lock.keyIndex),
        lockNonce: p.lock.sharedNonce,
        lockSecret: lockSecret(ctx.keys, p.lock.lockIndex),
        orderPubKey: order.pub,
        signature: { x: 0n, y: 0n, s: 0n },
    };
    const { authInputs } = expandOffer(ctx, unsigned);
    const sig = signMessage(order.key, hashCircuitComponentAuthSig({ authSigInputs: authInputs }));
    return { ...unsigned, signature: { x: BigInt(sig.R8[0]), y: BigInt(sig.R8[1]), s: BigInt(sig.S) } };
}

/**
 * which maker messages the offer's signature covers: v2, or v1 for an offer signed before v2 existed. null: the
 * signature checks out with neither. A fill sends the messages of that version, they are in the signature
 */
export function offerMessageVersion(ctx: AssetContext, offer: Offer): MessageVersion | null {
    for (const version of [MESSAGE_VERSION, 1] as const) {
        const { authInputs } = expandOffer(ctx, offer, version);
        const ok = verifySignature(
            hashCircuitComponentAuthSig({ authSigInputs: authInputs }),
            { R8: [offer.signature.x, offer.signature.y], S: offer.signature.s },
            [offer.orderPubKey.x, offer.orderPubKey.y],
        );
        if (ok) return version;
    }
    return null;
}

export function verifyOffer(ctx: AssetContext, offer: Offer): boolean {
    return offerMessageVersion(ctx, offer) !== null;
}

/** the card the maker ends up with after a fill, so the maker's wallet can add it */
export function makerReceives(offer: Offer, lock: { keyIndex: number }): CardNote {
    return {
        tokenId: offer.paymentTokenId,
        keyIndex: lock.keyIndex,
        sharedNonce: hashSharedNonceSwaptoad({ sharedNullifierSecret: offer.lockSecret, commitmentType: 0n }),
    };
}

/** the Flies the maker ends up with after a fill of a Flies offer */
export function makerReceivesFlies(offer: Offer, lock: { keyIndex: number }): FlyNote {
    if (!offer.paymentFlies) throw new Error("not a Flies offer");
    return {
        amount: offer.paymentFlies,
        keyIndex: lock.keyIndex,
        sharedNonce: hashSharedNonceSwaptoad({ sharedNullifierSecret: offer.lockSecret, commitmentType: 0n }),
    };
}

// ---------- fill ----------

/**
 * taker side: pays with `pay` and receives offer.listingTokenId. A card pays a card offer, a Flies note with at
 * least the price pays a Flies offer and the rest comes back as `change` under `changeNonce`
 */
export async function buildFill(
    ctx: TxContext,
    p: { offer: Offer; pay: { card: CardNote } | { fly: FlyNote }; receiveNonce: bigint; changeNonce?: bigint },
): Promise<{ tx: ShieldedTx; received: CardNote | FlyNote; change: FlyNote | null }> {
    const { offer, pay } = p;
    const price = paymentOf(offer);
    let payNote: Note;
    let keyIndex: number;
    let change: FlyNote | null = null;
    if ("card" in pay) {
        if (offer.paymentFlies) throw new Error("this offer wants Flies, not a card");
        if (pay.card.tokenId !== offer.paymentTokenId) throw new Error("that is not the card the offer asks for");
        if (pay.card.lockIndex !== undefined) throw new Error("a locked card can't pay, cancel the lock first");
        payNote = cardToNote(ctx, pay.card);
        keyIndex = pay.card.keyIndex;
    } else {
        if (!offer.paymentFlies) throw new Error("this offer wants a card, not Flies");
        if (pay.fly.amount < price.amount) throw new Error("not enough Flies in that note");
        payNote = flyToNote(ctx, pay.fly);
        keyIndex = pay.fly.keyIndex;
        change = { amount: pay.fly.amount - price.amount, keyIndex, sharedNonce: p.changeNonce ?? randomField() };
    }
    const version = offerMessageVersion(ctx, offer);
    if (version === null) throw new Error("offer signature does not check out");
    if (ctx.timeStamps.proof_expire_time_stamp >= offer.expiry) throw new Error("offer expired");

    const x = expandOffer(ctx, offer, version);
    const takerChange: Note = change
        ? flyToNote(ctx, change)
        : { ownerHash: ownerHash(ctx.keys, keyIndex, ctx.gigaIndex), sharedNonce: randomField(), assetId: x.paymentAssetId, amount: 0n };
    const received: CardNote | FlyNote = offer.listingFlies
        ? { amount: offer.listingFlies, keyIndex, sharedNonce: p.receiveNonce }
        : { tokenId: offer.listingTokenId, keyIndex, sharedNonce: p.receiveNonce };

    const tx = await proveTx(ctx, {
        selector: SWAP_TOAD_SELECTOR,
        owner: { keyIndex },
        spends: [
            { note: x.lockNote, token: x.listing.token, secret: offer.lockSecret },
            { note: payNote, token: price.token, secret: nullifierSecret(ctx.keys, keyIndex) },
            ...fakes(2),
        ],
        // slot order is the circuit's: maker change, maker payment, taker change, taker payment
        recipients: [{ note: x.makerChange }, { note: x.makerPayment }, { note: takerChange }, { note: lockToNote(ctx, received) }],
        // the two other slots the same length as the maker's: one tx never mixes v1 and v2
        messages: [...x.makerMessages, ...randomMessages(2, version)],
        auth: {
            pub_key: offer.orderPubKey,
            signature: { x: offer.signature.x, y: offer.signature.y, scalar: offer.signature.s },
            inputs: x.authInputs,
        },
    });
    return { tx, received, change };
}

// ---------- cancel / withdraw ----------

/**
 * owner takes a lock back. With `withdrawTo` the card leaves Warptoad straight to that address (after the cutoff),
 * otherwise it comes back as a plain note with `refundNonce`
 */
export async function buildCancel(
    ctx: TxContext,
    p: { lock: LockNote; refundNonce: bigint; withdrawTo?: Address },
): Promise<{ tx: ShieldedTx; refund: LockNote | null }> {
    const { lock } = p;
    if (lock.lockIndex === undefined) throw new Error("not a lock");
    if (isFly(lock) && p.withdrawTo) throw new Error("Flies leave as a plain note first");
    const refund: LockNote = isFly(lock)
        ? { amount: lock.amount, keyIndex: lock.keyIndex, sharedNonce: p.refundNonce }
        : { tokenId: lock.tokenId, keyIndex: lock.keyIndex, sharedNonce: p.refundNonce };
    const slot: Slot =
        p.withdrawTo && !isFly(lock)
            ? { note: unshieldNote(ctx, lock.tokenId, p.withdrawTo), unshield: { recipient: p.withdrawTo, token: { tokenId: lock.tokenId } } }
            : { note: lockToNote(ctx, refund) };
    const tx = await proveTx(ctx, {
        selector: SWAP_TOAD_SELECTOR,
        owner: { keyIndex: lock.keyIndex },
        spends: [
            { note: lockToNote(ctx, lock), token: isFly(lock) ? FLIES : { tokenId: lock.tokenId }, secret: lockSecret(ctx.keys, lock.lockIndex) },
            ...fakes(3),
        ],
        recipients: [slot, ...fakes(3)],
        messages: randomMessages(4),
        auth: noAuth(),
    });
    return { tx, refund: p.withdrawTo ? null : refund };
}

/** plain card -> the real ERC721 at `recipient`. Only after the cutoff, the vault refuses before */
export async function buildWithdraw(ctx: TxContext, p: { card: CardNote; recipient: Address }): Promise<{ tx: ShieldedTx }> {
    const { card } = p;
    if (card.lockIndex !== undefined) return buildCancel(ctx, { lock: card, refundNonce: 0n, withdrawTo: p.recipient });
    const tx = await proveTx(ctx, {
        selector: JOIN_SPLIT_SELECTOR,
        owner: { keyIndex: card.keyIndex },
        spends: [{ note: cardToNote(ctx, card), token: { tokenId: card.tokenId }, secret: nullifierSecret(ctx.keys, card.keyIndex) }, ...fakes(3)],
        recipients: [
            { note: unshieldNote(ctx, card.tokenId, p.recipient), unshield: { recipient: p.recipient, token: { tokenId: card.tokenId } } },
            ...fakes(3),
        ],
        messages: randomMessages(4),
        auth: noAuth(),
    });
    return { tx };
}

/** an unshield is a recipient note whose owner hash is the eth address */
function unshieldNote(ctx: AssetContext, tokenId: number, recipient: Address): Note {
    return { ownerHash: BigInt(recipient), sharedNonce: 0n, assetId: assetIdOf(ctx, tokenId), amount: 1n };
}

// ---------- Flies ----------

function flySpends(ctx: TxContext, notes: FlyNote[]): Spend[] {
    if (notes.length === 0 || notes.length > 4) throw new Error("1 to 4 Flies notes per proof");
    const keyIndex = notes[0].keyIndex;
    if (notes.some((n) => n.keyIndex !== keyIndex)) throw new Error("Flies notes of one proof need the same owner");
    return [
        ...notes.map((n) => ({ note: flyToNote(ctx, n), token: FLIES, secret: nullifierSecret(ctx.keys, keyIndex) })),
        ...fakes(4 - notes.length),
    ];
}

/** up to 4 Flies notes of one owner -> a single note, so it can pay a fill on its own */
export async function buildMerge(ctx: TxContext, p: { notes: FlyNote[]; nonce: bigint }): Promise<{ tx: ShieldedTx; merged: FlyNote }> {
    const keyIndex = p.notes[0].keyIndex;
    const merged: FlyNote = { amount: p.notes.reduce((n, x) => n + x.amount, 0n), keyIndex, sharedNonce: p.nonce };
    const tx = await proveTx(ctx, {
        selector: JOIN_SPLIT_SELECTOR,
        owner: { keyIndex },
        spends: flySpends(ctx, p.notes),
        recipients: [{ note: flyToNote(ctx, merged) }, ...fakes(3)],
        messages: randomMessages(4),
        auth: noAuth(),
    });
    return { tx, merged };
}

/**
 * `amount` Flies from up to 4 notes of one owner into a note for someone else's pre-commitment, the rest comes back
 * as `change`. The recipient made the pre-commitment, so only they can spend it, and they find it by its leaf
 */
export async function buildSend(
    ctx: TxContext,
    p: { notes: FlyNote[]; to: bigint; amount: bigint; changeNonce: bigint },
): Promise<{ tx: ShieldedTx; change: FlyNote }> {
    const keyIndex = p.notes[0].keyIndex;
    const total = p.notes.reduce((n, x) => n + x.amount, 0n);
    if (total < p.amount) throw new Error("not enough Flies");
    const change: FlyNote = { amount: total - p.amount, keyIndex, sharedNonce: p.changeNonce };
    const tx = await proveTx(ctx, {
        selector: JOIN_SPLIT_SELECTOR,
        owner: { keyIndex },
        spends: flySpends(ctx, p.notes),
        recipients: [{ pre: p.to, assetId: fliesAssetId(ctx), amount: p.amount }, { note: flyToNote(ctx, change) }, ...fakes(2)],
        messages: randomMessages(4),
        auth: noAuth(),
    });
    return { tx, change };
}

/**
 * `amount` Flies from up to 4 notes of one owner to someone's toad address (address.ts). The note goes to their
 * owner with a random nonce, and its message tells them everything they need to spend it: they find it by trying
 * every message, nothing to accept. The rest comes back as `change` on key `changeKey`, its message encrypted to
 * ourselves so a restore finds it the same way. Slots 3 and 4 are noise
 */
export async function buildSendTo(
    ctx: TxContext,
    p: { notes: FlyNote[]; to: { ownerKeysHash: bigint; recipient: Recipient }; amount: bigint; changeKey: number; self: Recipient },
): Promise<{ tx: ShieldedTx; change: FlyNote; sent: Note }> {
    if (p.amount <= 0n) throw new Error("send at least something");
    const keyIndex = p.notes[0].keyIndex;
    if (p.notes.some((n) => n.keyIndex !== keyIndex || n.lockIndex !== undefined)) throw new Error("one owner's plain notes per send");
    const total = p.notes.reduce((n, x) => n + x.amount, 0n);
    if (total < p.amount) throw new Error("not enough Flies");
    const sent: Note = {
        ownerHash: hashOwner({ ownerKeysHash: p.to.ownerKeysHash, gigaIndex: ctx.gigaIndex }),
        sharedNonce: randomField(),
        assetId: fliesAssetId(ctx),
        amount: p.amount,
    };
    // random, not a derived nonce: the restore finds it through its message, the counters stay out of it
    const change: FlyNote = { amount: total - p.amount, keyIndex: p.changeKey, sharedNonce: randomField() };
    const changeNote = flyToNote(ctx, change);
    const tx = await proveTx(ctx, {
        selector: JOIN_SPLIT_SELECTOR,
        owner: { keyIndex },
        spends: flySpends(ctx, p.notes),
        recipients: [{ note: sent }, { note: changeNote }, ...fakes(2)],
        messages: [sealNote(sent, p.to.recipient), sealNote(changeNote, p.self), ...randomMessages(2)],
        auth: noAuth(),
    });
    return { tx, change, sent };
}

/**
 * a bid: `amount` Flies out of up to 4 notes of one owner into a swaptoad lock owned by a fresh `lockKeyIndex`, the
 * rest back as `change`. The lock holds exactly the bid, an order on it then asks for a card
 */
export async function buildFliesLock(
    ctx: TxContext,
    p: { notes: FlyNote[]; amount: bigint; lockIndex: number; lockKeyIndex: number; lockNonce: bigint; changeNonce: bigint },
): Promise<{ tx: ShieldedTx; lock: FlyNote; change: FlyNote }> {
    const keyIndex = p.notes[0].keyIndex;
    const total = p.notes.reduce((n, x) => n + x.amount, 0n);
    if (total < p.amount) throw new Error("not enough Flies");
    const lock: FlyNote = { amount: p.amount, keyIndex: p.lockKeyIndex, sharedNonce: p.lockNonce, lockIndex: p.lockIndex };
    const change: FlyNote = { amount: total - p.amount, keyIndex, sharedNonce: p.changeNonce };
    const tx = await proveTx(ctx, {
        selector: JOIN_SPLIT_SELECTOR,
        owner: { keyIndex },
        spends: flySpends(ctx, p.notes),
        recipients: [{ note: flyToNote(ctx, lock) }, { note: flyToNote(ctx, change) }, ...fakes(2)],
        messages: randomMessages(4),
        auth: noAuth(),
    });
    return { tx, lock, change };
}

/**
 * a plain card to someone's toad address, like `buildSendTo` for Flies. Nothing comes back, so slots 2 to 4 are
 * noise
 */
export async function buildSendCardTo(
    ctx: TxContext,
    p: { card: CardNote; to: { ownerKeysHash: bigint; recipient: Recipient } },
): Promise<{ tx: ShieldedTx; sent: Note }> {
    const { card } = p;
    if (card.lockIndex !== undefined) throw new Error("take the card off the table first");
    const sent: Note = {
        ownerHash: hashOwner({ ownerKeysHash: p.to.ownerKeysHash, gigaIndex: ctx.gigaIndex }),
        sharedNonce: randomField(),
        assetId: assetIdOf(ctx, card.tokenId),
        amount: 1n,
    };
    const tx = await proveTx(ctx, {
        selector: JOIN_SPLIT_SELECTOR,
        owner: { keyIndex: card.keyIndex },
        spends: [{ note: cardToNote(ctx, card), token: { tokenId: card.tokenId }, secret: nullifierSecret(ctx.keys, card.keyIndex) }, ...fakes(3)],
        recipients: [{ note: sent }, ...fakes(3)],
        messages: [sealNote(sent, p.to.recipient), ...randomMessages(3)],
        auth: noAuth(),
    });
    return { tx, sent };
}

/** a plain card into a note for someone else's pre-commitment. Gifts use it, see `giftCard` in wallet.ts */
export async function buildGive(ctx: TxContext, p: { card: CardNote; to: bigint }): Promise<{ tx: ShieldedTx }> {
    const { card } = p;
    if (card.lockIndex !== undefined) throw new Error("take the card off the table first");
    const tx = await proveTx(ctx, {
        selector: JOIN_SPLIT_SELECTOR,
        owner: { keyIndex: card.keyIndex },
        spends: [{ note: cardToNote(ctx, card), token: { tokenId: card.tokenId }, secret: nullifierSecret(ctx.keys, card.keyIndex) }, ...fakes(3)],
        recipients: [{ pre: p.to, assetId: assetIdOf(ctx, card.tokenId), amount: 1n }, ...fakes(3)],
        messages: randomMessages(4),
        auth: noAuth(),
    });
    return { tx };
}
