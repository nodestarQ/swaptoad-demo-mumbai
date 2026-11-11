/**
 * Stocks the shop: every card the gacha holds goes into Warptoad as one of the shop's swaptoad locks, in batches of
 * STOCK_BATCH. Run once after `deploy:local` (the root `pnpm deploy:local` does). Repeatable: it skips listings the
 * shop file already has.
 *
 * Signs with DEPLOYER_KEY, the gacha's owner (the key that ran the deploy). Locally that's hardhat's account #0,
 * anywhere else DEPLOYER_KEY and RPC_URL are required. The shop key it creates lands in relayer/.shop/: copy that
 * file to the server that runs the relayer, it owns every unsold card.
 */
import { createWalletClient, http, type Hex } from "viem";
import { generatePrivateKey, mnemonicToAccount, privateKeyToAccount } from "viem/accounts";
import { gachaAbi } from "@swaptoad/sdk";
import { deployment, isLocal } from "./deployment.ts";
import { createRelayer, HARDHAT_RELAYER_KEY } from "./relayer.ts";
import { PackShop } from "./shop.ts";

// the names the contracts deploy reads work here too, so one set of env vars covers `pnpm deploy:sepolia`
const DEPLOYER_KEY = process.env.DEPLOYER_KEY ?? process.env.SWAPTOAD_DEPLOYER_KEY;
const RPC = process.env.RPC_URL ?? process.env.SEPOLIA_RPC_URL;
if (!isLocal && (!DEPLOYER_KEY || !RPC)) {
    throw new Error(`chain ${deployment.chainId} needs DEPLOYER_KEY (or SWAPTOAD_DEPLOYER_KEY) and RPC_URL (or SEPOLIA_RPC_URL)`);
}
const RPC_URL = RPC ?? "http://127.0.0.1:8545";
// gas per card: ~326k on hardhat, ~865k measured on Sepolia (2026-11-01, ~35M per 40-card batch). 40 went through
// there, keep batches about this size
const BATCH = Number(process.env.STOCK_BATCH ?? 40);
// hardhat's default mnemonic, account #0 deployed everything. LOCAL ONLY
const account = DEPLOYER_KEY
    ? privateKeyToAccount(DEPLOYER_KEY as Hex)
    : mnemonicToAccount("test test test test test test test test test test test junk");

// only its client and the shop's tree sync get used here, nothing gets sent with this key
const relayer = createRelayer({ rpcUrl: RPC_URL, privateKey: isLocal ? HARDHAT_RELAYER_KEY : generatePrivateKey(), deployment });
const shop = new PackShop({ deployment, client: relayer.client, submitter: relayer, prover: () => Promise.reject(new Error("stocking proves nothing")) });
if (await shop.dropIfStale()) console.log("the shop file was from an older chain, starting over");
const wallet = createWalletClient({ account, transport: http(RPC_URL) });

const have = shop.stockedIds();
const todo = Array.from({ length: deployment.totalSupply }, (_, i) => i + 1).filter((id) => !have.has(id));
console.log(`stocking ${todo.length} cards in batches of ${BATCH}, signer ${account.address}`);

const started = Date.now();
let gas = 0n;
for (let i = 0; i < todo.length; i += BATCH) {
    const ids = todo.slice(i, i + BATCH);
    const hash = await wallet.writeContract({
        chain: null,
        address: deployment.contracts.gacha,
        abi: gachaAbi,
        functionName: "stock",
        args: [ids.map(BigInt), ids.map((id) => shop.lockPreCommitment(id)), ids.map(() => "0x" as Hex)],
    });
    const receipt = await relayer.client.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new Error(`stock batch at #${ids[0]} reverted`);
    gas += receipt.gasUsed;
    shop.markStocked(ids);
    console.log(`  #${ids[0]}-#${ids[ids.length - 1]}  ${receipt.gasUsed} gas`);
}
const secs = ((Date.now() - started) / 1000).toFixed(1);
const per = todo.length ? gas / BigInt(todo.length) : 0n;
console.log(`stocked ${todo.length} cards in ${secs}s, ${gas} gas total, ~${per} gas per card`);
