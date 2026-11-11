/**
 * A new staff wallet for a running deployment: fresh 12 words, registered as admin by the gacha's owner (the
 * deployer key). Prints the words once, they're stored nowhere. Staff log in with them under "staff access".
 *
 *   pnpm staff:sepolia                      new staff wallet
 *   REVOKE=0xabc... pnpm staff:sepolia      also takes admin away from that address
 *
 * Needs DEPLOYER_KEY (or SWAPTOAD_DEPLOYER_KEY) and RPC_URL (or SEPOLIA_RPC_URL), which `pnpm staff:sepolia` loads
 * from secrets/sepolia.env.
 */
import { createPublicClient, createWalletClient, getAddress, http, type Hex } from "viem";
import { english, generateMnemonic, mnemonicToAccount, privateKeyToAccount } from "viem/accounts";
import { gachaAbi } from "@swaptoad/sdk";
import { deployment } from "./deployment.ts";

const KEY = process.env.DEPLOYER_KEY ?? process.env.SWAPTOAD_DEPLOYER_KEY;
const RPC = process.env.RPC_URL ?? process.env.SEPOLIA_RPC_URL;
if (!KEY || !RPC) throw new Error("needs DEPLOYER_KEY (or SWAPTOAD_DEPLOYER_KEY) and RPC_URL (or SEPOLIA_RPC_URL)");

const owner = privateKeyToAccount(KEY as Hex);
const client = createPublicClient({ transport: http(RPC) });
if ((await client.getChainId()) !== deployment.chainId) throw new Error(`RPC is not chain ${deployment.chainId}`);
const wallet = createWalletClient({ account: owner, transport: http(RPC) });
const gacha = { address: deployment.contracts.gacha, abi: gachaAbi } as const;

const gachaOwner = await client.readContract({ ...gacha, functionName: "owner" });
if (gachaOwner.toLowerCase() !== owner.address.toLowerCase()) throw new Error(`the gacha's owner is ${gachaOwner}, not this key`);

async function setAdmin(admin: `0x${string}`, enabled: boolean) {
    const hash = await wallet.writeContract({ ...gacha, chain: null, functionName: "setAdmin", args: [admin, enabled] });
    const receipt = await client.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new Error(`setAdmin ${admin} reverted`);
}

const words = generateMnemonic(english);
const admin = mnemonicToAccount(words).address;
await setAdmin(admin, true);
console.log(`new staff wallet ${admin}, registered`);

if (process.env.REVOKE) {
    const old = getAddress(process.env.REVOKE);
    await setAdmin(old, false);
    console.log(`${old} is no longer staff`);
}

console.log(`\nSTAFF WORDS, write them down now, they're nowhere else:\n  ${words}\n`);
