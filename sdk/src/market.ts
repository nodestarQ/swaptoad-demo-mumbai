/**
 * The market: offers that anyone at the event can take, kept by the relayer. A maker posts the very payload a QR code
 * would carry, minus who made it. The board shows what's open right now and nothing else: a listing whose lock got
 * spent just isn't there anymore, the board never says whether it was taken or taken back.
 *
 *   members only, signed like pack requests, MARKET_MAX_PER_MEMBER open listings each
 *   no reservations: anyone can go for any listing, the first fill wins. `busy` only says someone opened it lately
 */
import { keccak256, toBytes, type Address, type Hex } from "viem";
import { decodeOffer, encodeOffer } from "./codec.ts";

export const MARKET_MAX_PER_MEMBER = 5;
/** how long a "someone's going for it" hint stays up after someone opened a listing */
export const MARKET_BUSY_MS = 90_000;
/** who a market offer says it's from: nobody in particular */
export const MARKET_FROM = { handle: "someone", avatar: "🛒" };

export type MarketPost = { payload: string; member: Address; signature: Hex };
export type MarketListing = { id: string; payload: string; postedAt: number; busy: boolean };

/** what a member signs to post `payload` */
export function marketPostMessage(payload: string): string {
    return `swaptoad market, list ${keccak256(toBytes(payload))}`;
}

/** the same offer without the maker's name and avatar */
export function anonymousPayload(payload: string): string {
    const { offer } = decodeOffer(payload);
    return encodeOffer({ offer, from: MARKET_FROM });
}

/** a listing's id: the offer itself, so posting the same one twice is one listing */
export const marketId = (payload: string): string => keccak256(toBytes(anonymousPayload(payload))).slice(0, 18);
