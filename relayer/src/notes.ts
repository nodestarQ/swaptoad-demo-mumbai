/**
 * The table a wallet rebuilds its notes from (sdk/src/rebuild.ts): every Warptoad tx's nullifiers and new
 * commitments in chain order, and the Shielded events. Only public logs go in, and everyone gets all of it, so
 * fetching it says nothing about who's restoring what.
 */
import { keccak256, toBytes } from "viem";
import type { NoteTable } from "@swaptoad/sdk";

type Log = { topics: string[]; data: string; transactionHash: string };

const NULLIFIED = keccak256(toBytes("Nullified(uint256)"));
const MESSAGE = keccak256(toBytes("Message(uint256,bytes)"));
const SHIELDED = keccak256(toBytes("Shielded(address,uint256,uint256,uint256)"));

/** `logs`: Warptoad's, in chain order */
export function buildNoteTable(logs: readonly Log[]): NoteTable {
    const txs: NoteTable["txs"] = [];
    const shielded: NoteTable["shielded"] = [];
    let current = "";
    let row: NoteTable["txs"][number] = { n: [], c: [] };
    for (const l of logs) {
        if (l.transactionHash !== current) {
            current = l.transactionHash;
            row = { n: [], c: [] };
            txs.push(row);
        }
        // one 32 byte word of the data, as short hex
        const word = (i: number) => `0x${l.data.slice(2 + i * 64, 2 + (i + 1) * 64).replace(/^0+(?=.)/, "")}`;
        const topic = l.topics[0]?.toLowerCase();
        if (topic === NULLIFIED) row.n.push(l.topics[1]);
        else if (topic === MESSAGE) row.c.push(word(0));
        else if (topic === SHIELDED) shielded.push([word(2), word(0), word(1)]);
    }
    return { txs: txs.filter((t) => t.c.length > 0 || t.n.length > 0), shielded };
}
