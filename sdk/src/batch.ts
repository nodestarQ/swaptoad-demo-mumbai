/**
 * Batch links: one link that lets up to N people join, for posting somewhere public. The staff phone signs N
 * ordinary admin invite codes and hands them to the relayer, which keeps them and gives one to each person that
 * opens the link. After the Nth sign-up the link says it's full. A new batch is a new link.
 *
 *   #/j/<id>   the link. The app asks the relayer for a code, then it's the normal join
 *
 * A code handed out but not redeemed goes back after BATCH_HOLD_MS, so someone who opens the link and leaves doesn't
 * use up a spot. The codes are bearer codes like any other: whoever holds one can join with it.
 */
import { keccak256, toBytes } from "viem";

/** the most codes one batch holds */
export const BATCH_MAX = 100;
/** how long a code handed out stays with that person before it goes back to the batch */
export const BATCH_HOLD_MS = 20 * 60_000;

export type BatchPost = { codes: string[] };
export type BatchStatus = {
    id: string;
    tier: 1 | 2;
    size: number;
    /** redeemed onchain */
    joined: number;
    /** handed out, not redeemed yet, still held */
    held: number;
    closed: boolean;
    at: number;
};
export type BatchTake = { payload: string };

/** what an admin signs to close a batch link early */
export function batchCloseMessage(id: string): string {
    return `swaptoad batch, close ${keccak256(toBytes(id))}`;
}
