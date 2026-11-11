/**
 * Message blobs. Every inserted commitment gets one, fakes too, so all of them must look alike.
 *
 * This demo never needs to read a message: claim notes are found through the Shielded event, both sides of a swap
 * build the notes they receive themselves, and restoring scans for derived candidates. So every blob here is
 * opaque bytes, the same length as upstream's ECIES blob (contracts/src/messages.ts) and with its version byte,
 * so the chain sees one shape.
 *
 * The maker's two fill messages are signed into the order through first_message_hash. They are derived from the
 * lock's shared secret, which the taker gets with the order, so the QR code doesn't have to carry them.
 */
import { bytesToHex, concat, encodeAbiParameters, hexToBytes, keccak256, toHex, type Hex } from "viem";
import { hashPublic, keccak31Byte } from "./hashing.ts";

const VERSION = 1;
const MAX_FIELD = (1n << 254n) - 1n;
// mirrors upstream: header (version, tag, ephemeral key, iv) + padded JSON note + GCM tag
const PLAINTEXT_SIZE = JSON.stringify({
    ownerHash: toHex(MAX_FIELD),
    sharedNonce: toHex(MAX_FIELD),
    circuitCompSelector: toHex(MAX_FIELD),
    circuitCompStorage: [toHex(MAX_FIELD), toHex(MAX_FIELD), toHex(MAX_FIELD)],
    assetId: toHex(MAX_FIELD),
    amount: toHex(MAX_FIELD),
}).length;
export const MESSAGE_SIZE = 1 + 32 + 33 + 12 + PLAINTEXT_SIZE + 16;

function expand(seed: Hex, size: number): Uint8Array {
    const parts: Hex[] = [];
    for (let i = 0; parts.length * 32 < size; i++) {
        parts.push(keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [seed, BigInt(i)])));
    }
    return concat(parts.map((p) => hexToBytes(p))).slice(0, size);
}

function withVersion(body: Uint8Array): Hex {
    const out = new Uint8Array(MESSAGE_SIZE);
    out[0] = VERSION;
    out.set(body.slice(0, MESSAGE_SIZE - 1), 1);
    return bytesToHex(out);
}

export function randomMessage(): Hex {
    return withVersion(crypto.getRandomValues(new Uint8Array(MESSAGE_SIZE - 1)));
}

/** same bytes for maker and taker, from the lock's shared secret. Slot 0 maker change, slot 1 maker payment */
export function makerMessage(sharedNullifierSecret: bigint, slot: 0 | 1): Hex {
    const seed = keccak256(
        encodeAbiParameters(
            [{ type: "string" }, { type: "uint256" }, { type: "uint256" }],
            ["SWAPTOAD_MAKER_MESSAGE", sharedNullifierSecret, BigInt(slot)],
        ),
    );
    return withVersion(expand(seed, MESSAGE_SIZE - 1));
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
