/**
 * Adds StaffFlies to a deployment from before it existed (Sepolia since 2026-11-01): deploys it, makes it a Flies
 * minter and writes its address into the deployment file. Nothing else changes, the cards and every note stay.
 *
 *   pnpm add-staff-flies:sepolia     from the repo root, with secrets/sepolia.env (the owner's key: only the Flies
 *                                    owner may add a minter)
 *
 * Env: STAFF_BUDGET (Flies, default 2000), DEPLOYMENT_FILE (default sdk/src/deployments/<name>.json).
 * Run it once. A second run would deploy a second one and leave the first a minter: it says no instead.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { network } from "hardhat";
import { getAddress, type Address, type Hex } from "viem";
import { exportAbis } from "./exportAbis.js";

const NAMES: Record<number, string> = { 31337: "local", 11155111: "sepolia" };
const STAFF_BUDGET = BigInt(process.env.STAFF_BUDGET ?? 2000) * 10n ** 18n;

const { viem } = await network.connect();
const publicClient = await viem.getPublicClient();
const [deployer] = await viem.getWalletClients();
const chainId = await publicClient.getChainId();
const name = NAMES[chainId];
if (!name) throw new Error(`no deployment name for chain ${chainId}`);
const file = process.env.DEPLOYMENT_FILE ?? new URL(`../../sdk/src/deployments/${name}.json`, import.meta.url).pathname;
const deployment = JSON.parse(readFileSync(file, "utf8")) as { chainId: number; contracts: Record<string, Address> };
if (deployment.chainId !== chainId) throw new Error(`${file} is for chain ${deployment.chainId}, connected to ${chainId}`);
if (deployment.contracts.staffFlies) throw new Error(`${file} has StaffFlies already at ${deployment.contracts.staffFlies}`);
const c = deployment.contracts;

async function send(hash: Promise<Hex>) {
    const receipt = await publicClient.waitForTransactionReceipt({ hash: await hash });
    if (receipt.status !== "success") throw new Error(`tx ${receipt.transactionHash} reverted`);
}

const flies = await viem.getContractAt("Flies", c.flies);
const owner = getAddress(await flies.read.owner());
if (owner !== getAddress(deployer.account.address)) throw new Error(`Flies belongs to ${owner}, this key is ${deployer.account.address}: only the owner can add a minter`);

const staffFlies = await viem.deployContract("StaffFlies", [owner, c.forwarder, c.gacha, c.warptoad, c.flies, c.fliesVault, STAFF_BUDGET]);
await send(flies.write.setMinter([staffFlies.address, true]));

deployment.contracts.staffFlies = staffFlies.address;
writeFileSync(file, JSON.stringify(deployment, null, 2) + "\n");
exportAbis();
console.log(`StaffFlies ${staffFlies.address}, a Flies minter, budget ${STAFF_BUDGET / 10n ** 18n} Flies`);
console.log(`wrote ${file}: rebuild and deploy the app and the relayer so they know it`);
