/**
 * Message blobs. Every inserted commitment gets one, fakes too, so all of them must look alike.
 *
 * v2 (pq.ts) since shielded transfers: a real note for a recipient, or noise built exactly the same way. Most slots
 * are noise: claim notes are found through the Shielded event, both sides of a swap build the notes they receive
 * themselves, and restoring scans for derived candidates. Only transfers to a toad address (address.ts) carry notes.
 *
 * The maker's two fill messages are signed into the order through first_message_hash. They are derived from the
 * lock's shared secret, which the taker gets with the order, so the QR code doesn't have to carry them.
 *
 * v1 was random bytes the length of upstream's ECIES blob. It's kept for one thing: offers signed before v2 carry
 * v1 maker messages in their signature, a fill of one has to send exactly those (see `offerMessageVersion`)
 */
import { bytesToHex, concat, encodeAbiParameters, hexToBytes, keccak256, type Hex } from "viem";
import { hashPublic, keccak31Byte } from "./hashing.ts";
import { MESSAGE_VERSION, PLAINTEXT_SIZE, sealNoise, seededRng } from "./pq.ts";

export type MessageVersion = 1 | typeof MESSAGE_VERSION;

const V1_SIZE = 1 + 32 + 33 + 12 + PLAINTEXT_SIZE + 16;

function expand(seed: Hex, size: number): Uint8Array {
    const parts: Hex[] = [];
    for (let i = 0; parts.length * 32 < size; i++) {
        parts.push(keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [seed, BigInt(i)])));
    }
    return concat(parts.map((p) => hexToBytes(p))).slice(0, size);
}

function v1(body: Uint8Array): Hex {
    const out = new Uint8Array(V1_SIZE);
    out[0] = 1;
    out.set(body.slice(0, V1_SIZE - 1), 1);
    return bytesToHex(out);
}

/** a slot nobody receives. v1 only next to v1 maker messages, so one tx never mixes the two lengths */
export function randomMessage(version: MessageVersion = MESSAGE_VERSION): Hex {
    if (version === 1) return v1(crypto.getRandomValues(new Uint8Array(V1_SIZE - 1)));
    return sealNoise();
}

/** same bytes for maker and taker, from the lock's shared secret. Slot 0 maker change, slot 1 maker payment */
export function makerMessage(sharedNullifierSecret: bigint, slot: 0 | 1, version: MessageVersion = MESSAGE_VERSION): Hex {
    const seed = keccak256(
        encodeAbiParameters(
            [{ type: "string" }, { type: "uint256" }, { type: "uint256" }],
            [version === 1 ? "SWAPTOAD_MAKER_MESSAGE" : "SWAPTOAD_MAKER_MESSAGE_V2", sharedNullifierSecret, BigInt(slot)],
        ),
    );
    if (version === 1) return v1(expand(seed, V1_SIZE - 1));
    return sealNoise(seededRng(seed));
}

/** mirror of `Warptoad.hashMessages` */
export function hashMessages(messages: Hex[]): bigint {
    return keccak31Byte(encodeAbiParameters([{ type: "bytes" }, { type: "bytes" }], [messages[0], messages[1]]));
}

/** see upstream `publicHashOf`: the spend signature covers the first two messages through public_hash */
export function publicHashOf(messages: Hex[]): { publicHash: bigint; firstMessageHash: bigint } {
    const firstMessageHash = hashMessages(messages);
    return { publicHash: hashPublic({ messagesHash: firstMessageHash, otherHash: 0n }), firstMessageHash };
}
