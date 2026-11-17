/**
 * Note encryption, message v2: secp256k1 ECDH and ML-KEM-768 (FIPS 203) together. The AES key needs both secrets,
 * so a message stays closed as long as one of the two holds. Someone who records the chain today and gets a quantum
 * computer later still can't read who received what.
 *
 * That's all of it that is post-quantum. The proofs (BN254) and the spend signature (Baby Jubjub) are not.
 *
 * blob, MESSAGE_SIZE bytes. Every message is one of these, fakes too, built the same way, so nothing tells them apart:
 *   [0]            version, 2
 *   [1..34)        ephemeral secp256k1 public key, compressed
 *   [34..1122)     ML-KEM-768 ciphertext
 *   [1122..1134)   AES-GCM nonce
 *   [1134..)       AES-256-GCM of the note as JSON padded to PLAINTEXT_SIZE, 16 byte tag at the end
 *
 * key = SHA3-256(label, ML-KEM secret, ECDH x, ephemeral public key, recipient's ECDH public key)
 *
 * No note tags of any kind, on purpose: a recipient tries every message and only the GCM tag says "mine". Tags
 * would let whoever learns them link notes.
 */
import { gcm } from "@noble/ciphers/aes";
import { secp256k1 } from "@noble/curves/secp256k1";
import { sha3_256 } from "@noble/hashes/sha3";
import { ml_kem768 } from "@noble/post-quantum/ml-kem";
import { bytesToHex, concat, encodeAbiParameters, hexToBytes, keccak256, stringToBytes, toHex, type Hex } from "viem";
import { CIRCUIT_COMP_STORAGE_EMPTY, JOIN_SPLIT_SELECTOR } from "./constants.ts";
import type { CircuitCompStorage } from "./hashing.ts";
import type { Note } from "./types.ts";

export const MESSAGE_VERSION = 2;
const EPH_SIZE = 33;
export const KEM_PUB_SIZE = 1184;
const KEM_CT_SIZE = 1088;
const IV_SIZE = 12;
const GCM_TAG_SIZE = 16;
const HEADER_SIZE = 1 + EPH_SIZE + KEM_CT_SIZE + IV_SIZE;
const LABEL = stringToBytes("SWAPTOAD_NOTE_V2");

const MAX_FIELD = (1n << 254n) - 1n;
/** the JSON of the biggest note: every plaintext is padded to this, so a ciphertext's length says nothing */
export const PLAINTEXT_SIZE = noteToJson({
    ownerHash: MAX_FIELD,
    sharedNonce: MAX_FIELD,
    assetId: MAX_FIELD,
    amount: MAX_FIELD,
    circuitCompSelector: MAX_FIELD,
    circuitCompStorage: [MAX_FIELD, MAX_FIELD, MAX_FIELD],
}).length;
export const MESSAGE_SIZE = HEADER_SIZE + PLAINTEXT_SIZE + GCM_TAG_SIZE;

/** what a sender needs to encrypt to someone, the public half of ViewKeys */
export type Recipient = { ecdhPub: Uint8Array; kemPub: Uint8Array };
/** what a recipient needs to open a message. From the 12 words, see `viewKeysFrom` */
export type ViewKeys = Recipient & { ecdhPriv: Uint8Array; kemSecret: Uint8Array };

/** n bytes of randomness. Default: the system's. Seeded: the same bytes for everyone with the seed, see `seededRng` */
export type Rng = (n: number) => Uint8Array;
const systemRng: Rng = (n) => crypto.getRandomValues(new Uint8Array(n));

/** keccak in counter mode: everyone with `seed` gets the same stream */
export function seededRng(seed: Hex): Rng {
    let i = 0n;
    let buf: Uint8Array = new Uint8Array(0);
    return (n) => {
        while (buf.length < n) {
            const block = hexToBytes(keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [seed, i++])));
            buf = concat([buf, block]);
        }
        const out = buf.slice(0, n);
        buf = buf.slice(n);
        return out;
    };
}

/** a secp256k1 scalar from 48 bytes: mod n-1, plus 1. The bias is below 2^-128 */
function scalarFrom(bytes: Uint8Array): Uint8Array {
    const n = secp256k1.CURVE.n;
    const x = (BigInt(bytesToHex(bytes)) % (n - 1n)) + 1n;
    return hexToBytes(toHex(x, { size: 32 }));
}

/**
 * view keys from 96 bytes of secret: 48 for the secp256k1 key, 64 for the ML-KEM seed (FIPS 203 keygen takes d||z).
 * The wallet feeds this from the 12 words, see `viewKeys` in keys.ts
 */
export function viewKeysFrom(secret: Uint8Array): ViewKeys {
    if (secret.length < 48 + 64) throw new Error("view key secret too short");
    const ecdhPriv = scalarFrom(secret.slice(0, 48));
    const kem = ml_kem768.keygen(secret.slice(48, 112));
    return { ecdhPriv, ecdhPub: secp256k1.getPublicKey(ecdhPriv, true), kemSecret: kem.secretKey, kemPub: kem.publicKey };
}

function aesKey(kemSecret: Uint8Array, ecdhX: Uint8Array, ephPub: Uint8Array, recipientEcdhPub: Uint8Array): Uint8Array {
    return sha3_256(concat([LABEL, kemSecret, ecdhX, ephPub, recipientEcdhPub]));
}

/** `plaintext` must be PLAINTEXT_SIZE bytes */
function sealBytes(plaintext: Uint8Array, to: Recipient, rng: Rng): Hex {
    const ephPriv = scalarFrom(rng(48));
    const ephPub = secp256k1.getPublicKey(ephPriv, true);
    const ecdhX = secp256k1.getSharedSecret(ephPriv, to.ecdhPub, true).slice(1);
    const { cipherText, sharedSecret } = ml_kem768.encapsulate(to.kemPub, rng(32));
    const iv = rng(IV_SIZE);
    const body = gcm(aesKey(sharedSecret, ecdhX, ephPub, to.ecdhPub), iv).encrypt(plaintext);
    const out = concat([new Uint8Array([MESSAGE_VERSION]), ephPub, cipherText, iv, body]);
    if (out.length !== MESSAGE_SIZE) throw new Error(`message came out ${out.length} bytes, not ${MESSAGE_SIZE}`);
    return bytesToHex(out);
}

/** a note for `to`. Only `to`'s view keys open it */
export function sealNote(note: Note, to: Recipient, rng: Rng = systemRng): Hex {
    const json = noteToJson(note);
    if (json.length > PLAINTEXT_SIZE) throw new Error("note doesn't fit, a field is over 2^254?");
    // JSON.parse doesn't mind trailing spaces
    return sealBytes(stringToBytes(json.padEnd(PLAINTEXT_SIZE, " ")), to, rng);
}

/** null when it isn't for these keys, or isn't a v2 message at all. Never throws */
export function openNote(message: Hex, keys: ViewKeys): Note | null {
    let bytes: Uint8Array;
    try {
        bytes = hexToBytes(message);
    } catch {
        return null;
    }
    if (bytes.length !== MESSAGE_SIZE || bytes[0] !== MESSAGE_VERSION) return null;
    try {
        const ephPub = bytes.slice(1, 1 + EPH_SIZE);
        const cipherText = bytes.slice(1 + EPH_SIZE, 1 + EPH_SIZE + KEM_CT_SIZE);
        const iv = bytes.slice(HEADER_SIZE - IV_SIZE, HEADER_SIZE);
        const ecdhX = secp256k1.getSharedSecret(keys.ecdhPriv, ephPub, true).slice(1);
        // ML-KEM never fails here: a ciphertext for someone else gives a key that doesn't match, the GCM tag catches it
        const kemSecret = ml_kem768.decapsulate(cipherText, keys.kemSecret);
        const plain = gcm(aesKey(kemSecret, ecdhX, ephPub, keys.ecdhPub), iv).decrypt(bytes.slice(HEADER_SIZE));
        return jsonToNote(new TextDecoder().decode(plain));
    } catch {
        // not ours (bad tag), or garbage: the ephemeral key isn't a point, the JSON doesn't parse
        return null;
    }
}

let throwaway: Recipient | null = null;

/**
 * a message for a slot nobody receives: random bytes encrypted to keys nobody keeps. Built exactly like a real one,
 * so it looks like one. `rng` seeded: the same bytes for everyone with the seed, keys included
 */
export function sealNoise(rng?: Rng): Hex {
    let to: Recipient;
    if (rng) {
        to = viewKeysFrom(rng(112));
    } else {
        // nobody ever opens these, one set of keys per session does
        throwaway ??= viewKeysFrom(systemRng(112));
        to = throwaway;
    }
    const r = rng ?? systemRng;
    return sealBytes(r(PLAINTEXT_SIZE), to, r);
}

// ------ note <-> JSON, bigints as hex strings. The same JSON upstream's contracts/src/messages.ts uses ------

function noteToJson(n: Note): string {
    return JSON.stringify({
        ownerHash: toHex(n.ownerHash),
        sharedNonce: toHex(n.sharedNonce),
        circuitCompSelector: toHex(n.circuitCompSelector ?? JOIN_SPLIT_SELECTOR),
        circuitCompStorage: (n.circuitCompStorage ?? CIRCUIT_COMP_STORAGE_EMPTY).map((x) => toHex(x)),
        assetId: toHex(n.assetId),
        amount: toHex(n.amount),
    });
}

function jsonToNote(json: string): Note | null {
    const j = JSON.parse(json) as Record<string, unknown>;
    const big = (v: unknown) => {
        if (typeof v !== "string" || !/^0x[0-9a-fA-F]{1,64}$/.test(v)) throw new Error("not a field");
        return BigInt(v);
    };
    const storage = j.circuitCompStorage;
    if (!Array.isArray(storage) || storage.length !== 3) return null;
    return {
        ownerHash: big(j.ownerHash),
        sharedNonce: big(j.sharedNonce),
        circuitCompSelector: big(j.circuitCompSelector),
        circuitCompStorage: storage.map(big) as CircuitCompStorage,
        assetId: big(j.assetId),
        amount: big(j.amount),
    };
}
