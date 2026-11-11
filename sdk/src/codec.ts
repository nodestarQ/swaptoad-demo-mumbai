/**
 * What travels through QR codes and links. Packed binary, base64url, so the codes stay scannable.
 *
 *   invite  #/join/<payload>   code (32) + inviter's EIP-712 signature (65)            -> 130 chars
 *   offer   #/t/<payload>      one signed swaptoad order + the lock preimage            -> ~400 chars
 *   binder  #/b/<payload>      a handle, avatar and the token ids someone has on offer  -> short
 *
 * An offer carries the lock's shared secret: whoever scans it can fill it and can watch that lock.
 * That is inherent to swaptoad orders, see WALLET_SDK_MINDFULLNESS.md "Orders are public once shared".
 */
import { bytesToHex, hexToBytes, type Hex } from "viem";
import type { Offer } from "./txs.ts";

// 3: a Flies amount after each token id, 0 where that side is a card
const OFFER_VERSION = 3;
const BINDER_VERSION = 1;
const GIFT_VERSION = 1;

export function b64url(bytes: Uint8Array): string {
    let s = "";
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function unb64url(text: string): Uint8Array {
    const s = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

class Writer {
    private parts: number[] = [];
    u8(n: number) {
        this.parts.push(n & 0xff);
    }
    u32(n: number) {
        for (let i = 3; i >= 0; i--) this.parts.push((n >>> (i * 8)) & 0xff);
    }
    u64(n: bigint) {
        for (let i = 7; i >= 0; i--) this.parts.push(Number((n >> BigInt(i * 8)) & 0xffn));
    }
    f(n: bigint) {
        for (let i = 31; i >= 0; i--) this.parts.push(Number((n >> BigInt(i * 8)) & 0xffn));
    }
    bytes(b: Uint8Array) {
        for (const x of b) this.parts.push(x);
    }
    str(s: string) {
        const b = new TextEncoder().encode(s).slice(0, 255);
        this.u8(b.length);
        this.bytes(b);
    }
    done() {
        return Uint8Array.from(this.parts);
    }
}

class Reader {
    private at = 0;
    private b: Uint8Array;
    constructor(b: Uint8Array) {
        this.b = b;
    }
    private need(n: number) {
        if (this.at + n > this.b.length) throw new Error("payload too short");
    }
    u8() {
        this.need(1);
        return this.b[this.at++];
    }
    u32() {
        let n = 0;
        for (let i = 0; i < 4; i++) n = n * 256 + this.u8();
        return n;
    }
    u64() {
        let n = 0n;
        for (let i = 0; i < 8; i++) n = (n << 8n) | BigInt(this.u8());
        return n;
    }
    f() {
        let n = 0n;
        for (let i = 0; i < 32; i++) n = (n << 8n) | BigInt(this.u8());
        return n;
    }
    bytes(n: number) {
        this.need(n);
        const out = this.b.slice(this.at, this.at + n);
        this.at += n;
        return out;
    }
    str() {
        return new TextDecoder().decode(this.bytes(this.u8()));
    }
    rest() {
        return this.b.length - this.at;
    }
}

// ---------- invites ----------

/** 1 or 2. Staff pick it, members can only make 2. It's part of what got signed */
export type InviteTier = 1 | 2;
export type Invite = { code: Hex; tier: InviteTier; signature: Hex };

/** code (32 bytes), tier (1), signature (65) */
export function encodeInvite(invite: Invite): string {
    return b64url(new Uint8Array([...hexToBytes(invite.code), invite.tier, ...hexToBytes(invite.signature)]));
}

export function decodeInvite(payload: string): Invite {
    const b = unb64url(payload);
    if (b.length !== 98 || (b[32] !== 1 && b[32] !== 2)) throw new Error("not an invite code");
    return { code: bytesToHex(b.slice(0, 32)), tier: b[32] as InviteTier, signature: bytesToHex(b.slice(33)) };
}

// ---------- offers ----------

/** `from` is cosmetic: the maker's handle and avatar, so the taker sees who they're trading with */
export type OfferMessage = { offer: Offer; from: { handle: string; avatar: string } };

export function encodeOffer({ offer, from }: OfferMessage): string {
    const w = new Writer();
    w.u8(OFFER_VERSION);
    w.u32(offer.listingTokenId);
    w.f(offer.listingFlies ?? 0n);
    w.u32(offer.paymentTokenId);
    w.f(offer.paymentFlies ?? 0n);
    w.u64(offer.expiry);
    w.f(offer.ownerKeysHash);
    w.f(offer.lockNonce);
    w.f(offer.lockSecret);
    w.f(offer.orderPubKey.x);
    w.f(offer.orderPubKey.y);
    w.f(offer.signature.x);
    w.f(offer.signature.y);
    w.f(offer.signature.s);
    w.str(from.handle);
    w.str(from.avatar);
    return b64url(w.done());
}

export function decodeOffer(payload: string): OfferMessage {
    const r = new Reader(unb64url(payload));
    if (r.u8() !== OFFER_VERSION) throw new Error("unknown offer version");
    const listingTokenId = r.u32();
    const listingFlies = r.f();
    const paymentTokenId = r.u32();
    const paymentFlies = r.f();
    const offer: Offer = {
        listingTokenId,
        ...(listingFlies > 0n ? { listingFlies } : {}),
        paymentTokenId,
        ...(paymentFlies > 0n ? { paymentFlies } : {}),
        expiry: r.u64(),
        ownerKeysHash: r.f(),
        lockNonce: r.f(),
        lockSecret: r.f(),
        orderPubKey: { x: r.f(), y: r.f() },
        signature: { x: r.f(), y: r.f(), s: r.f() },
    };
    const from = { handle: r.str(), avatar: r.str() };
    return { offer, from };
}

// ---------- gifts ----------

/**
 * a gift link: what's in it, and the one-time wallet that holds it. Whoever has the link can claim it, so it's
 * shown or sent to one person only. `tokenId` 0 means Flies, `flies` in wei
 */
export type Gift = { tokenId: number; flies: bigint; mnemonic: string; from: { handle: string; avatar: string } };

export function encodeGift(g: Gift): string {
    const w = new Writer();
    w.u8(GIFT_VERSION);
    w.u32(g.tokenId);
    w.f(g.flies);
    w.str(g.mnemonic);
    w.str(g.from.handle);
    w.str(g.from.avatar);
    return b64url(w.done());
}

export function decodeGift(payload: string): Gift {
    const r = new Reader(unb64url(payload));
    if (r.u8() !== GIFT_VERSION) throw new Error("unknown gift version");
    return { tokenId: r.u32(), flies: r.f(), mnemonic: r.str(), from: { handle: r.str(), avatar: r.str() } };
}

// ---------- binder: "here is what I'd trade" ----------

export type Binder = { handle: string; avatar: string; tokenIds: number[] };

export function encodeBinder(b: Binder): string {
    const w = new Writer();
    w.u8(BINDER_VERSION);
    w.str(b.handle);
    w.str(b.avatar);
    for (const id of b.tokenIds.slice(0, 64)) w.u32(id);
    return b64url(w.done());
}

export function decodeBinder(payload: string): Binder {
    const r = new Reader(unb64url(payload));
    if (r.u8() !== BINDER_VERSION) throw new Error("unknown binder version");
    const handle = r.str();
    const avatar = r.str();
    const tokenIds: number[] = [];
    while (r.rest() >= 4) tokenIds.push(r.u32());
    return { handle, avatar, tokenIds };
}

/** pulls the payload out of a full link or takes the raw payload */
export function payloadFrom(text: string, route: "join" | "t" | "b" | "g"): string | null {
    const m = text.match(new RegExp(`#/${route}/([A-Za-z0-9_-]+)`));
    if (m) return m[1];
    return /^[A-Za-z0-9_-]+$/.test(text.trim()) ? text.trim() : null;
}
