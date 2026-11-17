/**
 * Toad addresses: where someone sends Flies or cards so they arrive without the recipient doing anything.
 *
 * The bundle is what a sender needs, 1250 bytes:
 *   [0]          bundle version, 1
 *   [1..33)      ownerKeysHash of the recipient's key 0, the owner the notes get. The chain only ever sees it inside
 *                a hash with a fresh nonce, so it links nothing onchain
 *   [33..66)     secp256k1 view key, compressed
 *   [66..1250)   ML-KEM-768 public key
 *
 * The address is "toad1…", bech32m of [address version 1, SHA3-256(label, bundle)], 64 characters. Too short to hold
 * the keys, so the bundle sits in a registry (the relayer). A sender checks the bundle against the hash in the
 * address: the registry can lose a bundle, it can't swap in keys of its own.
 *
 * One address per wallet, reusable. Two people comparing notes can tell it's the same person, the chain can't.
 */
import { bech32m, base64urlnopad } from "@scure/base";
import { secp256k1 } from "@noble/curves/secp256k1";
import { sha3_256 } from "@noble/hashes/sha3";
import { ml_kem768 } from "@noble/post-quantum/ml-kem";
import { bytesToHex, concat, hexToBytes, stringToBytes, toHex } from "viem";
import { ownerKeysHash, viewKeys, type Keys } from "./keys.ts";
import { KEM_PUB_SIZE, type Recipient } from "./pq.ts";

export const BUNDLE_VERSION = 1;
export const ADDRESS_VERSION = 1;
export const ADDRESS_PREFIX = "toad";
export const BUNDLE_SIZE = 1 + 32 + 33 + KEM_PUB_SIZE;
const LABEL = stringToBytes("SWAPTOAD_ADDRESS_V1");
// bn254's scalar field, as in txs.ts
const FIELD_MODULUS = 21888242871839275222246405745257275088548364400416034343698204186575808495617n;

/** everything a sender needs. `ownerKeysHash` with the chain's giga index gives the notes' owner_hash */
export type Bundle = Recipient & { ownerKeysHash: bigint };

/** the key a wallet receives on: its Flies key, so what comes in can be spent together with the rest */
export const RECEIVE_KEY = 0;

export function bundleOf(keys: Keys): Bundle {
    const v = viewKeys(keys);
    return { ownerKeysHash: ownerKeysHash(keys, RECEIVE_KEY), ecdhPub: v.ecdhPub, kemPub: v.kemPub };
}

export function encodeBundle(b: Bundle): Uint8Array {
    return concat([new Uint8Array([BUNDLE_VERSION]), hexToBytes(toHex(b.ownerKeysHash, { size: 32 })), b.ecdhPub, b.kemPub]);
}

/** checks every part: a broken bundle fails here, not in the middle of a send */
export function decodeBundle(bytes: Uint8Array): Bundle {
    if (bytes.length !== BUNDLE_SIZE || bytes[0] !== BUNDLE_VERSION) throw new Error("not a toad address bundle");
    const ownerKeysHash = BigInt(bytesToHex(bytes.slice(1, 33)));
    if (ownerKeysHash >= FIELD_MODULUS) throw new Error("not a toad address bundle");
    const ecdhPub = bytes.slice(33, 66);
    const kemPub = bytes.slice(66);
    try {
        secp256k1.ProjectivePoint.fromHex(ecdhPub);
        // FIPS 203's check on the key: encapsulating refuses one that isn't valid
        ml_kem768.encapsulate(kemPub);
    } catch {
        throw new Error("not a toad address bundle");
    }
    return { ownerKeysHash, ecdhPub, kemPub };
}

function bundleHash(bytes: Uint8Array): Uint8Array {
    return sha3_256(concat([LABEL, bytes]));
}

export function addressOf(b: Bundle): string {
    const data = concat([new Uint8Array([ADDRESS_VERSION]), bundleHash(encodeBundle(b))]);
    return bech32m.encode(ADDRESS_PREFIX, bech32m.toWords(data));
}

/** the hash in a toad address, hex. Throws on a typo: bech32m's checksum catches it */
export function parseAddress(address: string): { hash: string } {
    let decoded: { prefix: string; words: number[] };
    try {
        decoded = bech32m.decode(address.trim().toLowerCase() as `${string}1${string}`);
    } catch {
        throw new Error("that isn't a toad address, check for a typo");
    }
    const data = bech32m.fromWords(decoded.words);
    if (decoded.prefix !== ADDRESS_PREFIX || data.length !== 33) throw new Error("that isn't a toad address");
    if (data[0] !== ADDRESS_VERSION) throw new Error("that toad address is from a newer app, update first");
    return { hash: bytesToHex(data.slice(1)) };
}

/** the bundle behind `address`, or an error if `bytes` isn't it. What a registry hands out goes through here */
export function bundleFor(address: string, bytes: Uint8Array): Bundle {
    const { hash } = parseAddress(address);
    if (bytesToHex(bundleHash(bytes)) !== hash) throw new Error("the keys for that address don't match it");
    return decodeBundle(bytes);
}

/**
 * the bundle behind `address` among `candidates`, every bundle the registry has. Looked up on the phone, so the
 * registry never hears which address someone is about to send to. null when it isn't there (not registered yet)
 */
export function findBundle(address: string, candidates: readonly Uint8Array[]): Bundle | null {
    const { hash } = parseAddress(address);
    for (const bytes of candidates) if (bytes.length === BUNDLE_SIZE && bytesToHex(bundleHash(bytes)) === hash) return decodeBundle(bytes);
    return null;
}

/** for the registry and links: base64url, no padding */
export function bundleToText(b: Bundle): string {
    return base64urlnopad.encode(encodeBundle(b));
}

export function bundleFromText(text: string): Uint8Array {
    return base64urlnopad.decode(text.trim());
}
