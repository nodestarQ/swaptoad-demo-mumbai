/**
 * Rebuilds a wallet's notes from the 12 words and public chain data only. Nothing new goes onchain for this, and
 * the phone asks nobody "is this mine": it downloads the same table everyone gets (NoteTable, from the relayer's log
 * index) and computes everything here.
 *
 * Every note of ours comes from indexed derivations (keys.ts): nonce i, key k, lock l. What's unknown is which card
 * or how many Flies a note holds. The scan follows our notes along the chain instead of guessing blindly:
 *
 *   roots      our join and invite Flies are in the public Shielded events, the shop's 15 Fly refunds go to one of
 *              our pre-commitments. Both are a hash or two per nonce index
 *   follow     a note of ours whose nullifier shows up was spent in that tx. Its 2-4 new notes get checked against
 *              our next few nonces, with the amounts the tx type implies: a pack takes 30, a merge is the sum, a lock
 *              keeps the asset. Only a price or a gift amount the user typed needs a search, coarse values first
 *   leftovers  nonces nothing explained (a gift link someone gave us) get a scan over all cards
 *   received   notes sent to our toad address, and the change of our own sends: random nonces, nothing to derive.
 *              The caller finds them by trying every message (inbox.ts) and hands them in, they are roots too
 *
 * Builders create notes in a fixed nonce order (see wallet.ts), the scan relies on it: buyPack takes the refund's
 * nonce, then the card's, then the change's; a lock takes its key k = l + 1 together with lock l.
 *
 * Not recoverable: open gift links we made (their keys were random), offer payloads (re-sign them), the swap history.
 */
import type { AssetContext } from "./assets.ts";
import { assetIdOf, fliesAssetId } from "./assets.ts";
import { hashCommitment, hashNullifier, hashSharedNonceSwaptoad } from "./hashing.ts";
import { deriveField, nullifierSecret, ownerHash, type Keys } from "./keys.ts";
import { preCommitmentHashOf } from "./proving.ts";
import { lockSecret, lockToNote, type CardNote, type FlyNote, type TreeLike } from "./txs.ts";
import type { Note } from "./types.ts";

/** public data, the same for everyone: every tx's nullifiers and new commitments, and the shield events */
export type NoteTable = {
    /** private txs and shields in chain order. n: nullifiers, c: commitments, hex */
    txs: { n: string[]; c: string[] }[];
    /** Shielded events: commitment, assetId, amount, hex */
    shielded: [string, string, string][];
};

/** `inbox`: trying the messages for ones sent to our toad address, before the rest (wallet.ts) */
export type RebuildProgress = { phase: "inbox" | "roots" | "follow" | "leftovers"; done: number; total: number };

export type Rebuilt = {
    cards: { note: CardNote; via: "pack" | "swap" | "refund" | "lock" | "gift" | "received"; spent: boolean }[];
    flies: { note: FlyNote; via: "join" | "invite" | "refund" | "change" | "merge" | "swap" | "lock" | "gift" | "received"; spent: boolean }[];
    /** at least this, so new notes never reuse what the scan found */
    counters: { nonce: number; key: number; lock: number };
    /** nonces of pack refunds the shop hasn't sent yet: the pack's card is there, the 15 Flies before it aren't */
    pendingRefunds: number[];
};

type Ctx = AssetContext & { keys: Keys };
type Found = {
    commitment: bigint;
    nonceIdx?: number;
    card?: CardNote;
    fly?: FlyNote;
    via: string;
    spent: boolean;
};

const FLIES_KEY = 0;
// how far past the last note found a nonce can still be ours: failed attempts and Flies-free change eat a few
const WINDOW = 16;
// beyond the last nonce of ours, where the scan stops looking
const SCAN_AHEAD = 300;

const ONE = 10n ** 18n;
/** a price nothing bounds: offers and bids, up to this, in tenths at the finest */
const PRICE_MAX = 1000n * ONE;

/** amounts a person types, likely ones first: whole, halves, tenths, hundredths, up to `max` (wei) */
function* niceAmounts(max: bigint, finest: bigint = ONE / 100n): Generator<bigint> {
    for (const step of [ONE, ONE / 2n, ONE / 10n, ONE / 100n].filter((s) => s >= finest)) {
        for (let x = step; x <= max; x += step) {
            // already tried with a coarser step
            if (step !== ONE && x % (step * (step === ONE / 2n ? 2n : step === ONE / 10n ? 5n : 10n)) === 0n) continue;
            yield x;
        }
    }
}

export async function rebuildNotes(p: {
    ctx: Ctx;
    totalSupply: number;
    table: NoteTable;
    tree: TreeLike;
    packPrice: bigint;
    packRefund: bigint;
    onProgress?: (p: RebuildProgress) => void;
    /** from the messages, see inbox.ts. The change of our own sends is among them and comes back as "received" too */
    received?: readonly { commitment: bigint; card?: CardNote; fly?: FlyNote }[];
}): Promise<Rebuilt> {
    const { ctx, table, tree } = p;
    const { keys } = ctx;
    const FLY = fliesAssetId(ctx);
    const cardAsset = Array.from({ length: p.totalSupply }, (_, i) => assetIdOf(ctx, i + 1));

    // ---- yielding, so the phone's UI keeps moving while this hashes ----
    let work = 0;
    let phase: RebuildProgress["phase"] = "roots";
    let done = 0;
    let total = 1;
    const report = () => p.onProgress?.({ phase, done, total });
    const tick = async (n = 1) => {
        work += n;
        if (work >= 2500) {
            work = 0;
            report();
            await new Promise((r) => setTimeout(r, 0));
        }
    };
    const H = (pre: bigint, assetId: bigint, amount: bigint) => hashCommitment({ preCommitmentHash: pre, assetId, amount });

    // ---- derivations, cached ----
    const nonces = new Map<number, bigint>();
    const nonceAt = (i: number) => {
        let v = nonces.get(i);
        if (v === undefined) nonces.set(i, (v = deriveField(keys, "nonce", i)));
        return v;
    };
    const owners = new Map<number, bigint>();
    const ownerOf = (k: number) => {
        let v = owners.get(k);
        if (v === undefined) owners.set(k, (v = ownerHash(keys, k, ctx.gigaIndex)));
        return v;
    };
    const pres = new Map<string, bigint>();
    /** the pre-commitment of a plain note: no asset or amount in it, so one per key and nonce */
    const preOf = (k: number, sharedNonce: bigint) => {
        const key = `${k}:${sharedNonce}`;
        let v = pres.get(key);
        if (v === undefined) {
            v = preCommitmentHashOf({ ownerHash: ownerOf(k), sharedNonce, assetId: 0n, amount: 0n } as Note);
            pres.set(key, v);
        }
        return v;
    };
    const prePlain = (k: number, i: number) => preOf(k, nonceAt(i));
    /** a lock's pre-commitment carries its order key and secret */
    const preLock = (k: number, i: number, l: number) =>
        preCommitmentHashOf(lockToNote(ctx, { tokenId: 1, keyIndex: k, sharedNonce: nonceAt(i), lockIndex: l }));

    // ---- the public table ----
    const leaves = new Set<bigint>();
    for (const t of table.txs) for (const c of t.c) leaves.add(BigInt(c));
    const flyShields = new Map<bigint, bigint>();
    for (const [c, asset, amount] of table.shielded) if (BigInt(asset) === FLY) flyShields.set(BigInt(c), BigInt(amount));
    const shieldAmounts = [...new Set(flyShields.values())];

    let assigned = new Set<number>();
    let found: Found[] = [];
    let seen = new Set<bigint>();
    let maxLock = -1;
    // the roots, kept to start each follow pass from
    const roots: Found[] = [];
    const refundIdx: number[] = [];
    const add = (f: Found) => {
        if (seen.has(f.commitment)) return;
        seen.add(f.commitment);
        found.push(f);
        if (f.nonceIdx !== undefined) assigned.add(f.nonceIdx);
        const l = f.card?.lockIndex ?? f.fly?.lockIndex;
        if (l !== undefined) maxLock = Math.max(maxLock, l);
    };
    const flyNote = (amount: bigint, k: number, i: number, lockIndex?: number): FlyNote => ({ amount, keyIndex: k, sharedNonce: nonceAt(i), lockIndex });
    const cardNote = (tokenId: number, k: number, i: number, lockIndex?: number): CardNote => ({ tokenId, keyIndex: k, sharedNonce: nonceAt(i), lockIndex });

    /** which card, if any, sits at `pre` among `set`. One hash per card */
    const findCard = async (pre: bigint, set: Set<bigint>): Promise<number | null> => {
        for (let t = 0; t < cardAsset.length; t++) {
            if (set.has(H(pre, cardAsset[t], 1n))) return t + 1;
            if ((t & 63) === 63) await tick(64);
        }
        return null;
    };

    // ---- roots: join, invite rewards, refunds. A few hashes per nonce index ----
    let hi = SCAN_AHEAD;
    let joined = false;
    const scanRoots = async (from: number, to: number) => {
        phase = "roots";
        total = to;
        for (let i = from; i < to; i++) {
            done = i;
            const pre = prePlain(FLIES_KEY, i);
            for (const amt of shieldAmounts) {
                const c = H(pre, FLY, amt);
                if (flyShields.get(c) === amt) {
                    add({ commitment: c, nonceIdx: i, fly: flyNote(amt, FLIES_KEY, i), via: joined ? "invite" : "join", spent: false });
                    joined = true;
                }
            }
            const r = H(pre, FLY, p.packRefund);
            if (leaves.has(r)) {
                add({ commitment: r, nonceIdx: i, fly: flyNote(p.packRefund, FLIES_KEY, i), via: "refund", spent: false });
                refundIdx.push(i);
            }
            await tick(shieldAmounts.length + 3);
        }
    };
    await scanRoots(0, hi);
    for (const r of p.received ?? []) {
        if (leaves.has(r.commitment)) add({ commitment: r.commitment, card: r.card, fly: r.fly, via: "received", spent: false });
    }
    roots.push(...found);

    // ---- follow: every tx that spent a note of ours, in chain order ----
    const nullifierOfFound = (f: Found): bigint | null => {
        const leaf = tree.indexOf(f.commitment);
        if (leaf < 0) return null;
        const n = (f.card ?? f.fly)!;
        const secret = n.lockIndex !== undefined ? lockSecret(keys, n.lockIndex) : nullifierSecret(keys, n.keyIndex);
        return hashNullifier({ nullifierSecret: secret, gigaLeafIndex: ctx.gigaIndex, localLeafIndex: BigInt(leaf) });
    };

    const follow = async () => {
        // from the roots only: a second pass must see the txs in order again
        found = roots.map((f) => ({ ...f, spent: false }));
        seen = new Set(found.map((f) => f.commitment));
        assigned = new Set(found.flatMap((f) => (f.nonceIdx === undefined ? [] : [f.nonceIdx])));
        maxLock = -1;
        phase = "follow";
        total = table.txs.length;
        const watch = new Map<bigint, Found>();
        const watchAll = () => {
            for (const f of found) {
                if (f.spent || [...watch.values()].includes(f)) continue;
                const n = nullifierOfFound(f);
                if (n !== null) watch.set(n, f);
            }
        };
        watchAll();
        // nonces before this belong to txs we went past
        let low = 0;
        for (const f of found) if (f.via === "join" && f.nonceIdx !== undefined) low = Math.max(low, f.nonceIdx + 1);

        for (let ti = 0; ti < table.txs.length; ti++) {
            done = ti;
            const tx = table.txs[ti];
            const inputs = tx.n.map((n) => watch.get(BigInt(n))).filter((f): f is Found => !!f);
            if (inputs.length === 0) continue;
            for (const f of inputs) f.spent = true;
            const outs = new Set(tx.c.map((c) => BigInt(c)));
            const window = Array.from({ length: WINDOW }, (_, j) => low + j).filter((i) => !assigned.has(i));
            const before = found.length;
            await explain(inputs, outs, window);
            for (const f of found.slice(before)) if (f.nonceIdx !== undefined) low = Math.max(low, f.nonceIdx + 1);
            watchAll();
            await tick(1);
        }
    };

    const explain = async (inputs: Found[], C: Set<bigint>, window: number[]) => {
        const first = inputs[0];
        const k = (first.card ?? first.fly)!.keyIndex;
        const lockIdx = (first.card ?? first.fly)!.lockIndex;

        // one of our locks: we took it back, or someone filled it
        if (lockIdx !== undefined) {
            const K = k;
            for (const i of window) {
                const pre = prePlain(K, i);
                const c = first.card ? H(pre, assetIdOf(ctx, first.card.tokenId), 1n) : H(pre, FLY, first.fly!.amount);
                await tick();
                if (!C.has(c)) continue;
                if (first.card) add({ commitment: c, nonceIdx: i, card: cardNote(first.card.tokenId, K, i), via: "refund", spent: false });
                else add({ commitment: c, nonceIdx: i, fly: flyNote(first.fly!.amount, K, i), via: "change", spent: false });
                return;
            }
            // filled: the payment note's nonce comes from the lock secret, it's a card or some Flies
            const s = hashSharedNonceSwaptoad({ sharedNullifierSecret: lockSecret(keys, lockIdx), commitmentType: 0n });
            const pre = preOf(K, s);
            const t = await findCard(pre, C);
            if (t !== null) return add({ commitment: H(pre, cardAsset[t - 1], 1n), card: { tokenId: t, keyIndex: K, sharedNonce: s }, via: "swap", spent: false });
            for (const amt of niceAmounts(PRICE_MAX, ONE / 10n)) {
                const c = H(pre, FLY, amt);
                await tick();
                if (C.has(c)) return add({ commitment: c, fly: { amount: amt, keyIndex: K, sharedNonce: s }, via: "swap", spent: false });
            }
            return; // withdrawn after the cutoff, nothing comes back in the pool
        }

        if (first.card) {
            const t = first.card.tokenId;
            // put on offer: a lock of the same card, key l + 1
            for (let l = maxLock + 1; l <= maxLock + 3; l++) {
                for (const i of window) {
                    const c = H(preLock(l + 1, i, l), assetIdOf(ctx, t), 1n);
                    await tick(2);
                    if (C.has(c)) return add({ commitment: c, nonceIdx: i, card: cardNote(t, l + 1, i, l), via: "lock", spent: false });
                }
            }
            // paid for someone's offer: the card or Flies we got sit at the same key
            for (const i of window) {
                const pre = prePlain(k, i);
                const got = await findCard(pre, C);
                if (got !== null) return add({ commitment: H(pre, cardAsset[got - 1], 1n), nonceIdx: i, card: cardNote(got, k, i), via: "swap", spent: false });
            }
            for (const i of window.slice(0, 3)) {
                const pre = prePlain(k, i);
                for (const amt of niceAmounts(PRICE_MAX, ONE / 10n)) {
                    const c = H(pre, FLY, amt);
                    await tick();
                    if (C.has(c)) return add({ commitment: c, nonceIdx: i, fly: flyNote(amt, k, i), via: "swap", spent: false });
                }
            }
            return; // gifted or withdrawn
        }

        // Flies in
        const A = inputs.reduce((n, f) => n + (f.fly?.amount ?? 0n), 0n);
        // merged into one note, or moved to the Flies key
        for (const i of window) {
            for (const kk of k === FLIES_KEY ? [k] : [k, FLIES_KEY]) {
                const c = H(prePlain(kk, i), FLY, A);
                await tick();
                if (C.has(c)) return add({ commitment: c, nonceIdx: i, fly: flyNote(A, kk, i), via: "merge", spent: false });
            }
        }
        // a pack: the card at one nonce, the change at the next
        const cardAt = async (i: number) => {
            if (i < 0) return false;
            const pre = prePlain(k, i);
            const t = await findCard(pre, C);
            if (t !== null) add({ commitment: H(pre, cardAsset[t - 1], 1n), nonceIdx: i, card: cardNote(t, k, i), via: "pack", spent: false });
            return t !== null;
        };
        // buyPack hands out the refund's nonce right before the card's: the refund is a root, so look there first
        for (const r of refundIdx) {
            if (!window.includes(r + 1)) continue;
            if (!(await cardAt(r + 1))) continue;
            if (A > p.packPrice) {
                const c = H(prePlain(k, r + 2), FLY, A - p.packPrice);
                if (C.has(c)) add({ commitment: c, nonceIdx: r + 2, fly: flyNote(A - p.packPrice, k, r + 2), via: "change", spent: false });
            }
            return;
        }
        if (A > p.packPrice) {
            for (const i of window) {
                const c = H(prePlain(k, i), FLY, A - p.packPrice);
                await tick();
                if (!C.has(c)) continue;
                add({ commitment: c, nonceIdx: i, fly: flyNote(A - p.packPrice, k, i), via: "change", spent: false });
                if (await cardAt(i - 1)) return;
                return; // the change fit, but no card before it: not a pack after all, the change is ours either way
            }
        }
        // whatever we paid or locked, the change came back: search what we paid, likely amounts first
        const changeWin = window.slice(0, 6);
        for (const x of niceAmounts(A)) {
            const rest = A - x;
            if (rest === 0n) continue;
            for (const i of changeWin) {
                const c = H(prePlain(k, i), FLY, rest);
                await tick();
                if (!C.has(c)) continue;
                add({ commitment: c, nonceIdx: i, fly: flyNote(rest, k, i), via: "change", spent: false });
                // a bid: the lock took the nonce before the change
                for (let l = maxLock + 1; l <= maxLock + 3; l++) {
                    const lc = H(preLock(l + 1, i - 1, l), FLY, x);
                    if (C.has(lc)) return add({ commitment: lc, nonceIdx: i - 1, fly: flyNote(x, l + 1, i - 1, l), via: "lock", spent: false });
                }
                // paid for an offer, a pack included: the card took the nonce before the change
                await cardAt(i - 1);
                return;
            }
        }
        // spent all of it: a pack or an offer paid exactly, a bid of everything, or a gift
        for (const i of window) if (await cardAt(i)) return;
        for (let l = maxLock + 1; l <= maxLock + 3; l++) {
            for (const i of window) {
                const c = H(preLock(l + 1, i, l), FLY, A);
                await tick(2);
                if (C.has(c)) return add({ commitment: c, nonceIdx: i, fly: flyNote(A, l + 1, i, l), via: "lock", spent: false });
            }
        }
    };

    // ---- leftovers: nonces nothing explained, a gift link someone gave us lands on one of those ----
    const leftovers = async () => {
        const maxIdx = Math.max(-1, ...assigned);
        const open = Array.from({ length: maxIdx + 4 }, (_, i) => i).filter((i) => !assigned.has(i));
        phase = "leftovers";
        total = open.length;
        let added = 0;
        for (const [j, i] of open.entries()) {
            done = j;
            const pre = prePlain(FLIES_KEY, i);
            const t = await findCard(pre, leaves);
            if (t !== null) {
                add({ commitment: H(pre, cardAsset[t - 1], 1n), nonceIdx: i, card: cardNote(t, FLIES_KEY, i), via: "gift", spent: false });
                added++;
                continue;
            }
            // gifted Flies: only whole and half amounts up to 100, a full search per nonce would take too long
            for (let x = 10n ** 18n / 2n; x <= 100n * 10n ** 18n; x += 10n ** 18n / 2n) {
                const c = H(pre, FLY, x);
                if (leaves.has(c)) {
                    add({ commitment: c, nonceIdx: i, fly: flyNote(x, FLIES_KEY, i), via: "gift", spent: false });
                    added++;
                    break;
                }
            }
            await tick(200);
        }
        return added;
    };

    // roots far enough ahead, then follow; gifts found among the leftovers can have been spent too, so once more
    await follow();
    const maxIdx = () => Math.max(-1, ...assigned);
    if (maxIdx() + WINDOW > hi) {
        const to = maxIdx() + SCAN_AHEAD;
        const before = found.length;
        await scanRoots(hi, to);
        roots.push(...found.slice(before));
        hi = to;
        await follow();
    }
    const gifts = found.length;
    if ((await leftovers()) > 0) {
        roots.push(...found.slice(gifts));
        await follow();
    }
    p.onProgress?.({ phase: "leftovers", done: 1, total: 1 });

    const lock = maxLock + 1;
    // buyPack takes the refund's nonce right before the card's
    const pendingRefunds = found
        .filter((f) => f.via === "pack" && f.nonceIdx !== undefined && f.nonceIdx > 0)
        .map((f) => f.nonceIdx! - 1)
        .filter((i) => !assigned.has(i));
    return {
        pendingRefunds,
        cards: found.filter((f) => f.card).map((f) => ({ note: f.card!, via: f.via as Rebuilt["cards"][number]["via"], spent: f.spent })),
        flies: found.filter((f) => f.fly).map((f) => ({ note: f.fly!, via: f.via as Rebuilt["flies"][number]["via"], spent: f.spent })),
        // past everything found plus the window, so new notes land where the next rebuild still looks
        counters: { nonce: maxIdx() + 1 + 4, key: lock + 1, lock },
    };
}
