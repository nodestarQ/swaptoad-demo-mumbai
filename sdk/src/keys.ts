/**
 * Everything a phone wallet knows comes from one BIP39 mnemonic.
 *
 *   account          the EOA. Signs invite codes and forwarder requests, receives nothing onchain
 *   spend key        eddsa (Baby Jubjub), signs every shielded tx
 *   nullifier secret one per `keyIndex`. owner_keys_hash = h(spendPub, nullifierSecret), so every keyIndex is a
 *                    separate owner. A swaptoad order reveals owner_keys_hash to the taker, so each lock gets a fresh
 *                    keyIndex and a taker can't link it to the maker's other notes (WALLET_SDK_MINDFULLNESS.md)
 *   nonces, lock secrets, order keys, invite codes: all indexed derivations, so a restore from the mnemonic can
 *                    find its notes again by recomputing candidates
 */
import { concat, encodeAbiParameters, hexToBytes, keccak256, stringToBytes, toHex, type Hex } from "viem";
import { english, generateMnemonic, mnemonicToAccount, privateKeyToAccount, type LocalAccount } from "viem/accounts";
import { derivePublicKey } from "#eddsa";
import { hashOwner, hashOwnerKeys, type PubKey } from "./hashing.ts";
import { viewKeysFrom, type ViewKeys } from "./pq.ts";

export type Keys = {
    mnemonic: string;
    account: LocalAccount;
    /** eddsa private key, zk-kit takes it as a string */
    spendKey: string;
    spendPubKey: PubKey;
    master: Hex;
};

export type Purpose = "nullifier" | "nonce" | "lock" | "order-key" | "invite" | "message";

export function newMnemonic(): string {
    return generateMnemonic(english);
}

const PRIVATE_KEY = /^0x[0-9a-fA-F]{64}$/;

/** a raw private key instead of 12 words. Staff wallets made outside the app come like that */
export const isPrivateKey = (secret: string) => PRIVATE_KEY.test(secret.trim());

/**
 * the wallet behind 12 words, or behind a private key (staff wallets from elsewhere). With a key the account is that
 * key's address, everything else derives from the key the same way it would from words, so invite codes come out the
 * same on every login
 */
export function keysFromMnemonic(mnemonic: string): Keys {
    if (isPrivateKey(mnemonic)) {
        const key = mnemonic.trim().toLowerCase() as Hex;
        const master = keccak256(stringToBytes(`SWAPTOAD_MASTER_V1:key:${key}`));
        const spendKey = derive32(master, "spend-key" as Purpose, 0n);
        const [x, y] = derivePublicKey(spendKey);
        return { mnemonic: key, account: privateKeyToAccount(key), spendKey, spendPubKey: { x: BigInt(x), y: BigInt(y) }, master };
    }
    const words = mnemonic.trim().toLowerCase().split(/\s+/).join(" ");
    const account = mnemonicToAccount(words);
    const master = keccak256(stringToBytes(`SWAPTOAD_MASTER_V1:${words}`));
    const spendKey = derive32(master, "spend-key" as Purpose, 0n);
    const [x, y] = derivePublicKey(spendKey);
    return { mnemonic: words, account, spendKey, spendPubKey: { x: BigInt(x), y: BigInt(y) }, master };
}

function derive32(master: Hex, purpose: Purpose, index: bigint): Hex {
    return keccak256(
        encodeAbiParameters([{ type: "bytes32" }, { type: "string" }, { type: "uint256" }], [master, purpose, index]),
    );
}

/** a field element, keccak with the last byte dropped like keccak31Byte */
export function deriveField(keys: Keys, purpose: Purpose, index: number | bigint): bigint {
    return BigInt(derive32(keys.master, purpose, BigInt(index))) >> 8n;
}

export function deriveBytes32(keys: Keys, purpose: Purpose, index: number | bigint): Hex {
    return derive32(keys.master, purpose, BigInt(index));
}

export function nullifierSecret(keys: Keys, keyIndex: number): bigint {
    return deriveField(keys, "nullifier", keyIndex);
}

export function ownerKeysHash(keys: Keys, keyIndex: number): bigint {
    return hashOwnerKeys({ spendPubKey: keys.spendPubKey, nullifierSecret: nullifierSecret(keys, keyIndex) });
}

export function ownerHash(keys: Keys, keyIndex: number, gigaIndex: bigint): bigint {
    return hashOwner({ ownerKeysHash: ownerKeysHash(keys, keyIndex), gigaIndex });
}

/**
 * the keys that open notes sent to our toad address (pq.ts, address.ts). Purpose "message", indexes 0-3: 128 bytes,
 * the first 112 used. The same words give the same keys, so a restore reads its old messages again
 */
export function viewKeys(keys: Keys): ViewKeys {
    const secret = concat([0, 1, 2, 3].map((i) => hexToBytes(deriveBytes32(keys, "message", i))));
    return viewKeysFrom(secret);
}

/** the key that signs swaptoad orders on lock `lockIndex`, and its pubkey that goes in the lock's storage */
export function orderKey(keys: Keys, lockIndex: number): { key: string; pub: PubKey } {
    const key = toHex(deriveBytes32(keys, "order-key", lockIndex));
    const [x, y] = derivePublicKey(key);
    return { key, pub: { x: BigInt(x), y: BigInt(y) } };
}
