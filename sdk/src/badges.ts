/**
 * Badges: "this wallet held these cards", proven without saying which notes (contracts/badges/src/main.nr). The
 * relayer checks the proof off-chain and pays the badge's Flies through StaffFlies. Nothing of this is on chain
 * besides that payout, the deployed contracts and the Warptoad circuit stay as they are.
 *
 * A badge is a set of (asset id, tag) leaves and a number of slots, see main.nr. Phones and the relayer build the
 * same sets from the catalogue (catalogue.ts) and the deployment's asset ids.
 */
import { Barretenberg, UltraHonkBackend } from "@aztec/bb.js";
import { Noir, type CompiledCircuit, type InputMap } from "@noir-lang/noir_js";
import { poseidon2Hash } from "@zkpassport/poseidon2";
import { hexToBytes, toHex, type Hex } from "viem";
import { signMessage } from "#eddsa";
import { assetIdOf, type AssetContext } from "./assets.ts";
import { cardOf, DESIGNS, type CardDef, type Variant } from "./catalogue.ts";
import { CIRCUIT_COMP_STORAGE_EMPTY, JOIN_SPLIT_SELECTOR } from "./constants.ts";
import { hashCircuitComponentStorage, type CircuitCompStorage, type PubKey } from "./hashing.ts";
import { nullifierSecret, type Keys } from "./keys.ts";
import { alignSiblings, hashNote, toNoirInputs } from "./proving.ts";
import { cardToNote, type CardNote, type TreeLike } from "./txs.ts";

/** ascii "SWAPTOAD_BADGE", as in main.nr */
export const BADGE_DOMAIN = 0x53574150544f41445f4241444745n;
export const BADGE_SLOTS = 10;
export const BADGE_SET_DEPTH = 11;

const VARIANT_INDEX: Record<Variant, number> = { standard: 0, foil: 1, ultra: 2, fullart: 3 };

export type BadgeDef = {
    id: number;
    name: string;
    /** what to do for it, shown under the name */
    goal: string;
    emoji: string;
    /** Flies it pays, whole */
    flies: number;
    /** cards the proof shows */
    count: number;
    /** 0: any cards of the set. 1: one per slot, tag base + i */
    step: 0 | 1;
    /** a card's tag in this badge's set, null when the card doesn't count */
    tag: (c: CardDef) => number | null;
    /** weekly badges only: when it stops paying, ms since epoch */
    until?: number;
};

/** the badges. Ids are in the proofs and in the relayer's records, never reuse one */
export const BADGES: BadgeDef[] = [
    { id: 7, name: "First swap", goal: "Collect 2 different cards", emoji: "🔁", flies: 15, count: 2, step: 0, tag: () => 0 },
    { id: 1, name: "Collector I", goal: "Collect 3 different cards", emoji: "🃏", flies: 5, count: 3, step: 0, tag: () => 0 },
    { id: 2, name: "Collector II", goal: "Collect 6 different cards", emoji: "🗂️", flies: 5, count: 6, step: 0, tag: () => 0 },
    { id: 3, name: "Collector III", goal: "Collect 10 different cards", emoji: "🏛️", flies: 5, count: 10, step: 0, tag: () => 0 },
    { id: 4, name: "Rare find", goal: "Get a Rare", emoji: "💎", flies: 5, count: 1, step: 0, tag: (c) => (c.rarity === "rare" ? 0 : null) },
    { id: 5, name: "Epic find", goal: "Get an Epic", emoji: "👑", flies: 5, count: 1, step: 0, tag: (c) => (c.rarity === "epic" ? 0 : null) },
    {
        id: 6,
        name: "Full set",
        goal: "Collect 3 variants of one design",
        emoji: "🌈",
        flies: 5,
        count: 3,
        step: 1,
        // 8 apart per design, so three tags in a row are always one design
        tag: (c) => c.id * 8 + VARIANT_INDEX[c.variant],
    },
];

/** weekly badges: a new design every Monday 00:00 UTC, week 0 starts 2026-11-16. Ids WEEKLY_BASE + week */
export const WEEKLY_BASE = 1000;
const WEEK_ZERO = Date.UTC(2026, 10, 16);
const WEEK = 7 * 24 * 3600 * 1000;
// commons and uncommons only, there are enough copies to go round. 7 is prime to 24: every design once in 24 weeks
const WEEKLY_DESIGNS = DESIGNS.filter((d) => d.rarity === "common" || d.rarity === "uncommon");

export const weekOf = (now: number) => Math.max(0, Math.floor((now - WEEK_ZERO) / WEEK));

export function weeklyBadge(week: number): BadgeDef {
    const design = WEEKLY_DESIGNS[(week * 7) % WEEKLY_DESIGNS.length];
    return {
        id: WEEKLY_BASE + week,
        name: "Toad of the week",
        goal: `Get a "${design.name}" card`,
        emoji: "📅",
        flies: 5,
        count: 1,
        step: 0,
        tag: (c) => (c.id === design.id ? 0 : null),
        until: WEEK_ZERO + (week + 1) * WEEK,
    };
}

/** what's on offer right now: the fixed ones and this week's */
export const liveBadges = (now = Date.now()): BadgeDef[] => [...BADGES, weeklyBadge(weekOf(now))];

export const badgeById = (id: number): BadgeDef | undefined =>
    id >= WEEKLY_BASE && Number.isInteger(id) && id < WEEKLY_BASE + 100_000 ? weeklyBadge(id - WEEKLY_BASE) : BADGES.find((b) => b.id === id);

/** the badge's set: its leaves by token id and the tree over them */
export type BadgeSet = { root: bigint; indexOf: Map<number, number>; levels: bigint[][]; tags: Map<number, number> };

const sets = new Map<string, BadgeSet>();
const assetIds = new Map<string, bigint[]>();

/** asset ids of token 1..supply, once per deployment: two keccaks and a Poseidon2 each */
function assetsOf(ctx: AssetContext, supply: number): bigint[] {
    const key = `${ctx.factory}:${ctx.cards}:${ctx.gigaIndex}:${supply}`;
    let ids = assetIds.get(key);
    if (!ids) {
        ids = Array.from({ length: supply }, (_, i) => assetIdOf(ctx, i + 1));
        assetIds.set(key, ids);
    }
    return ids;
}

/** the leaves are poseidon2(asset id, tag) in token id order, empty ones 0 */
export function badgeSet(ctx: AssetContext, supply: number, badge: BadgeDef): BadgeSet {
    const key = `${ctx.factory}:${ctx.cards}:${ctx.gigaIndex}:${supply}:${badge.id}`;
    const cached = sets.get(key);
    if (cached) return cached;
    const ids = assetsOf(ctx, supply);
    const leaves: bigint[] = [];
    const indexOf = new Map<number, number>();
    const tags = new Map<number, number>();
    for (let tokenId = 1; tokenId <= supply; tokenId++) {
        const tag = badge.tag(cardOf(tokenId));
        if (tag === null) continue;
        indexOf.set(tokenId, leaves.length);
        tags.set(tokenId, tag);
        leaves.push(poseidon2Hash([ids[tokenId - 1], BigInt(tag)]));
    }
    if (leaves.length > 2 ** BADGE_SET_DEPTH) throw new Error("the catalogue outgrew the badge sets");
    const levels: bigint[][] = [[...leaves, ...new Array<bigint>(2 ** BADGE_SET_DEPTH - leaves.length).fill(0n)]];
    for (let d = 0; d < BADGE_SET_DEPTH; d++) {
        const below = levels[d];
        const up: bigint[] = [];
        for (let i = 0; i < below.length; i += 2) up.push(poseidon2Hash([below[i], below[i + 1]]));
        levels.push(up);
    }
    const set = { root: levels[BADGE_SET_DEPTH][0], indexOf, levels, tags };
    sets.set(key, set);
    return set;
}

function setProof(set: BadgeSet, tokenId: number): { index: bigint; siblings: bigint[] } {
    const index = set.indexOf.get(tokenId);
    if (index === undefined) throw new Error(`#${tokenId} isn't in this badge`);
    const siblings = set.levels.slice(0, BADGE_SET_DEPTH).map((level, d) => level[(index >> d) ^ 1]);
    return { index: BigInt(index), siblings };
}

/** one claim per badge and wallet: the spend key is the same on every keyIndex of a wallet */
export function badgeNullifier(spendPubKey: PubKey, badgeId: number): bigint {
    return poseidon2Hash([spendPubKey.x, spendPubKey.y, BADGE_DOMAIN, BigInt(badgeId)]);
}

/** what the spend key signs: the badge and where its Flies go */
export function badgeSigHash(badgeId: number, recipient: bigint): bigint {
    return poseidon2Hash([BADGE_DOMAIN, BigInt(badgeId), recipient]);
}

/** a note of ours in the tree, with what the circuit needs to hash it again */
export type HeldNote = {
    tokenId: number;
    nullifierSecret: bigint;
    sharedNonce: bigint;
    selector: bigint;
    storageHash: bigint;
    assetId: bigint;
    amount: bigint;
    leafIndex: bigint;
    /** aligned and padded, see alignSiblings */
    siblings: bigint[];
};

/** a card note of ours as a badge proof shows it, or null when the tree doesn't have it */
export function heldNoteOf(ctx: AssetContext & { keys: Keys }, card: CardNote, tree: TreeLike): HeldNote | null {
    const note = cardToNote(ctx, card);
    const index = tree.indexOf(hashNote(note));
    if (index < 0) return null;
    return {
        tokenId: card.tokenId,
        nullifierSecret: nullifierSecret(ctx.keys, card.keyIndex),
        sharedNonce: note.sharedNonce,
        selector: note.circuitCompSelector ?? JOIN_SPLIT_SELECTOR,
        storageHash: hashCircuitComponentStorage({ circuitCompStorage: (note.circuitCompStorage ?? [...CIRCUIT_COMP_STORAGE_EMPTY]) as CircuitCompStorage }),
        assetId: note.assetId,
        amount: note.amount,
        leafIndex: BigInt(index),
        siblings: alignSiblings(tree.generateProof(index).siblings, BigInt(index), BigInt(tree.size - 1)),
    };
}

/** the notes a badge proof shows, in slot order, or null when what we held isn't enough */
export function pickNotes(set: BadgeSet, badge: BadgeDef, held: HeldNote[]): HeldNote[] | null {
    const inSet = held.filter((n) => set.indexOf.has(n.tokenId));
    if (badge.step === 0) {
        // one note per card, the asset ids going up
        const byToken = new Map<number, HeldNote>();
        for (const n of inSet) if (!byToken.has(n.tokenId)) byToken.set(n.tokenId, n);
        const notes = [...byToken.values()].sort((a, b) => (a.assetId < b.assetId ? -1 : 1));
        return notes.length >= badge.count ? notes.slice(0, badge.count) : null;
    }
    // tags base, base + 1, ...: the first base we hold all of
    const byTag = new Map<number, HeldNote>();
    for (const n of inSet) byTag.set(set.tags.get(n.tokenId)!, n);
    for (const base of [...byTag.keys()].sort((a, b) => a - b)) {
        const run = Array.from({ length: badge.count }, (_, i) => byTag.get(base + i));
        if (run.every(Boolean)) return run as HeldNote[];
    }
    return null;
}

/** how far along a badge is: `have` of `need`. From the catalogue alone, no set to build: cheap enough for every render */
export function badgeProgress(badge: BadgeDef, heldTokens: number[], supply: number): { have: number; need: number } {
    const inSet = [...new Set(heldTokens.filter((t) => t >= 1 && t <= supply && badge.tag(cardOf(t)) !== null))];
    if (badge.step === 0) return { have: Math.min(inSet.length, badge.count), need: badge.count };
    const tags = new Set(inSet.map((t) => badge.tag(cardOf(t))!));
    let best = 0;
    for (const base of tags) {
        let run = 0;
        while (run < badge.count && tags.has(base + run)) run++;
        best = Math.max(best, run);
    }
    return { have: best, need: badge.count };
}

/** what a phone sends the relayer for a badge */
export type BadgeClaim = {
    badge: number;
    /** the tree the proof used: its root and its size, hex */
    root: Hex;
    size: number;
    /** the Flies note's pre-commitment, hex */
    recipient: Hex;
    nullifier: Hex;
    /** the note's v2 message, so the phone's inbox finds it like anything sent to its toad address */
    message: Hex;
    proof: Hex;
};

/** the circuit's public inputs, in its order. The relayer builds them itself from what it checked */
export function badgePublicInputs(p: {
    root: bigint;
    size: number;
    gigaIndex: bigint;
    badge: BadgeDef;
    setRoot: bigint;
    recipient: bigint;
    nullifier: bigint;
}): bigint[] {
    return [p.root, BigInt(p.size - 1), p.gigaIndex, BigInt(p.badge.id), p.setRoot, BigInt(p.badge.count), BigInt(p.badge.step), p.recipient, p.nullifier];
}

export function badgeInputs(p: {
    root: bigint;
    size: number;
    gigaIndex: bigint;
    badge: BadgeDef;
    set: BadgeSet;
    recipient: bigint;
    spendKey: string;
    spendPubKey: PubKey;
    notes: HeldNote[];
}) {
    const sig = signMessage(p.spendKey, badgeSigHash(p.badge.id, p.recipient));
    const tagBase = p.badge.step === 0 ? 0 : p.set.tags.get(p.notes[0].tokenId)!;
    const zero = Array.from({ length: BADGE_SLOTS - p.notes.length }, () => ({
        nullifier_secret: 0n,
        shared_nonce: 0n,
        circuit_comp_selector: 0n,
        circuit_comp_storage_hash: 0n,
        asset_id: 0n,
        amount: 0n,
        leaf_index: 0n,
        siblings: new Array<bigint>(40).fill(0n),
        tag: 0n,
        set_index: 0n,
        set_siblings: new Array<bigint>(BADGE_SET_DEPTH).fill(0n),
    }));
    return {
        root: p.root,
        edge_index: BigInt(p.size - 1),
        giga_index: p.gigaIndex,
        badge_id: BigInt(p.badge.id),
        set_root: p.set.root,
        count: p.badge.count,
        tag_step: BigInt(p.badge.step),
        recipient: p.recipient,
        badge_nullifier: badgeNullifier(p.spendPubKey, p.badge.id),
        pub_x: p.spendPubKey.x,
        pub_y: p.spendPubKey.y,
        signature: { x: BigInt(sig.R8[0]), y: BigInt(sig.R8[1]), scalar: BigInt(sig.S) },
        tag_base: BigInt(tagBase),
        notes: [
            ...p.notes.map((n) => {
                const sp = setProof(p.set, n.tokenId);
                return {
                    nullifier_secret: n.nullifierSecret,
                    shared_nonce: n.sharedNonce,
                    circuit_comp_selector: n.selector,
                    circuit_comp_storage_hash: n.storageHash,
                    asset_id: n.assetId,
                    amount: n.amount,
                    leaf_index: n.leafIndex,
                    siblings: n.siblings,
                    tag: BigInt(p.set.tags.get(n.tokenId)!),
                    set_index: sp.index,
                    set_siblings: sp.siblings,
                };
            }),
            ...zero,
        ],
    };
}

/**
 * bb.js for the badge circuit, in the browser or node. Its own instance: a phone makes one for a claim and lets it
 * go after, the relayer keeps one to verify
 */
export class BadgeProver {
    private bb: Barretenberg;
    private circuit: CompiledCircuit;
    private backend: UltraHonkBackend;

    private constructor(bb: Barretenberg, circuit: CompiledCircuit, backend: UltraHonkBackend) {
        this.bb = bb;
        this.circuit = circuit;
        this.backend = backend;
    }

    static async create({ threads }: { threads?: number } = {}): Promise<BadgeProver> {
        const { default: circuit } = await import("#badges");
        const g = globalThis as { crossOriginIsolated?: boolean; navigator?: { hardwareConcurrency?: number } };
        const n = threads ?? (g.crossOriginIsolated === false ? 1 : Math.max(1, Math.min(g.navigator?.hardwareConcurrency ?? 4, 16)));
        const bb = await Barretenberg.new({ threads: n });
        const c = circuit as unknown as CompiledCircuit;
        return new BadgeProver(bb, c, new UltraHonkBackend(c.bytecode, bb));
    }

    async prove(inputs: ReturnType<typeof badgeInputs>): Promise<Hex> {
        const { witness } = await new Noir(this.circuit).execute(toNoirInputs(inputs) as InputMap);
        const { proof } = await this.backend.generateProof(witness, { verifierTarget: "evm" });
        return toHex(proof);
    }

    async verify(proof: Hex, publicInputs: bigint[]): Promise<boolean> {
        try {
            return await this.backend.verifyProof(
                { proof: hexToBytes(proof), publicInputs: publicInputs.map((x) => toHex(x, { size: 32 })) },
                { verifierTarget: "evm" },
            );
        } catch {
            return false;
        }
    }

    async destroy() {
        await this.bb.destroy();
    }
}
