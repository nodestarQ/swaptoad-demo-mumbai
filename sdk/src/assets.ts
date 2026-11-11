/**
 * ERC721 tokens as Warptoad assets, see contracts/swaptoad/ERC721VaultFactory.sol
 *
 *   wrapperAssetHash = keccak31(abi.encode(collection, tokenId))
 *   wrapperId        = keccak31(abi.encode(factory, wrapperAssetHash))
 *   assetId          = Poseidon2(gigaIndex, gigaIndex, wrapperId)
 *
 * The collection is small and known, so the wallet hashes every token id once and looks assetIds up locally.
 *
 * Flies are one asset, see contracts/swaptoad/FliesVault.sol: the same scheme with
 * wrapperAssetHash = keccak31(abi.encode(flies)) under the Flies vault.
 */
import { encodeAbiParameters, type Address, type Hex } from "viem";
import { hashAssetId, keccak31Byte } from "./hashing.ts";
import type { Asset } from "./types.ts";

export type AssetContext = { factory: Address; cards: Address; fliesVault: Address; flies: Address; gigaIndex: bigint };

/** what a note holds: one card, or some Flies (18 decimals) */
export type Token = { tokenId: number } | { flies: true };

export const FLIES: Token = { flies: true };

export function wrapperAssetHash(collection: Address, tokenId: bigint): bigint {
    return keccak31Byte(encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [collection, tokenId]));
}

export function wrapperId(factory: Address, assetHash: bigint): bigint {
    return keccak31Byte(encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [factory, assetHash]));
}

export function assetOf(ctx: AssetContext, tokenId: number | bigint): Asset {
    return {
        firstGigaIndex: ctx.gigaIndex,
        lastGigaIndex: ctx.gigaIndex,
        wrapperId: wrapperId(ctx.factory, wrapperAssetHash(ctx.cards, BigInt(tokenId))),
    };
}

export function assetIdOf(ctx: AssetContext, tokenId: number | bigint): bigint {
    return hashAssetId(assetOf(ctx, tokenId));
}

/** what the factory decodes on shield and unshield */
export function vaultArgs(ctx: AssetContext, tokenId: number | bigint): Hex {
    return encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [ctx.cards, BigInt(tokenId)]);
}

export function fliesAsset(ctx: AssetContext): Asset {
    const hash = keccak31Byte(encodeAbiParameters([{ type: "address" }], [ctx.flies]));
    return { firstGigaIndex: ctx.gigaIndex, lastGigaIndex: ctx.gigaIndex, wrapperId: wrapperId(ctx.fliesVault, hash) };
}

export function fliesAssetId(ctx: AssetContext): bigint {
    return hashAssetId(fliesAsset(ctx));
}

export function fliesArgs(ctx: AssetContext): Hex {
    return encodeAbiParameters([{ type: "address" }], [ctx.flies]);
}

/** the preimage the circuit needs to spend a note of `token` */
export function tokenAsset(ctx: AssetContext, token: Token): Asset {
    return "flies" in token ? fliesAsset(ctx) : assetOf(ctx, token.tokenId);
}

export function tokenAssetId(ctx: AssetContext, token: Token): bigint {
    return "flies" in token ? fliesAssetId(ctx) : assetIdOf(ctx, token.tokenId);
}

/** which vault takes `token` out of Warptoad, and the args it decodes */
export function unshieldTarget(ctx: AssetContext, token: Token): { wrapperFactory: Address; wrapperArgs: Hex } {
    return "flies" in token
        ? { wrapperFactory: ctx.fliesVault, wrapperArgs: fliesArgs(ctx) }
        : { wrapperFactory: ctx.factory, wrapperArgs: vaultArgs(ctx, token.tokenId) };
}

/** assetId -> tokenId for token ids 1..totalSupply, built lazily (one Poseidon2 + two keccaks per token) */
export class AssetBook {
    private byAsset: Map<bigint, number> | null = null;
    readonly ctx: AssetContext;
    readonly totalSupply: number;
    constructor(ctx: AssetContext, totalSupply: number) {
        this.ctx = ctx;
        this.totalSupply = totalSupply;
    }

    tokenIdOf(assetId: bigint): number | undefined {
        if (this.byAsset === null) {
            this.byAsset = new Map();
            for (let id = 1; id <= this.totalSupply; id++) this.byAsset.set(assetIdOf(this.ctx, id), id);
        }
        return this.byAsset.get(assetId);
    }

    assetIdOf(tokenId: number): bigint {
        return assetIdOf(this.ctx, tokenId);
    }
}
