/**
 * Fresh deployment: Warptoad + verifier + ChainConfig, SwaptoadForwarder, SwaptoadCards, Flies, SwaptoadGacha,
 * ERC721VaultFactory, FliesVault, StaffFlies. Mints SUPPLY cards to the gacha. They become the shop's listings with
 * `pnpm --filter @swaptoad/relayer stock`, which the root `deploy:local` / `deploy:sepolia` run right after this.
 *
 *   local (chain 31337, `pnpm chain`): the upstream fixtures etch Poseidon2 and deploy the IMT library, and a fresh
 *     admin mnemonic goes into the file under `dev` for the app's dev panel. LOCAL ONLY
 *   live (Sepolia): Poseidon2, the CREATE2 factory and the SkinnyIMT library already sit at their fixed addresses,
 *     this only checks. ChainConfig holds the real chain lists. The admin is ADMIN_ADDRESS, nothing secret goes into
 *     the file: it gets bundled into the web app
 *
 * Env: SUPPLY, CUTOFF (ISO date) or CUTOFF_DAYS, ADMIN_ADDRESS (live), MINT_CHUNK, DEPLOYMENT_OUT, STAFF_BUDGET.
 * A deployment from before StaffFlies gets it with scripts/addStaffFlies.ts.
 * Writes sdk/src/deployments/<local|sepolia>.json, which the relayer and the web app read.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { network } from "hardhat";
import { getAddress, toHex, type Address, type Hex } from "viem";
import { english, generateMnemonic, mnemonicToAccount } from "viem/accounts";
import { create2MiningTarget, deployCreate2, DEFAULT_CREATE2_FACTORY, predictCreate2Address, type Create2Artifact } from "@warptoad/skinny-fat-imt-js/create2";
import skinnyIMTArtifact from "@warptoad/skinny-fat-imt-js/create2/evm-artifacts/SkinnyIMTPoseidon2WriteStorage" with { type: "json" };
import IMTSalts from "@warptoad/skinny-fat-imt-js/create2/evm-artifacts/create2-salts.json" with { type: "json" };
import { chainConfigArgs } from "../src/config.js";
import { CIRCUIT_SIZE } from "../src/constants.js";
import { deployInfra, deployWarptoad, POSEIDON2_YUL } from "../test/fixtures.js";
import { exportAbis } from "./exportAbis.js";

// 1060 = the card sheet (assets/Cardos.xlsx), see web/src/lib/pool.ts. Token ids past that wrap around in the app
const SUPPLY = Number(process.env.SUPPLY ?? 1060);
/** Flies the staff may hand out as gifts in all, see StaffFlies.sol. The owner can change it later */
const STAFF_BUDGET = BigInt(process.env.STAFF_BUDGET ?? 2000) * 10n ** 18n;
// a deployment file per chain. Only these two exist so far
const NAMES: Record<number, string> = { 31337: "local", 11155111: "sepolia" };

const sepolia = process.argv.includes("swaptoadSepolia");
if (sepolia && (!process.env.SEPOLIA_RPC_URL || !process.env.SWAPTOAD_DEPLOYER_KEY)) {
    throw new Error("SEPOLIA_RPC_URL and SWAPTOAD_DEPLOYER_KEY aren't set: fill in secrets/sepolia.env and run `pnpm deploy:sepolia` from the repo root");
}
const { viem } = await network.connect();
const publicClient = await viem.getPublicClient();
const [deployer] = await viem.getWalletClients();
const owner = deployer.account.address;
const chainId = await publicClient.getChainId();
// a mainnet URL in the Sepolia slot would spend real ETH
if (sepolia && chainId !== 11155111) throw new Error(`SEPOLIA_RPC_URL points at chain ${chainId}, not Sepolia (11155111). Use the eth-sepolia URL`);
const local = chainId === 31337;
const name = NAMES[chainId];
if (!name) throw new Error(`no deployment name for chain ${chainId}, add it to NAMES`);
const MINT_CHUNK = Number(process.env.MINT_CHUNK ?? (local ? 60 : 300));

async function send(hash: Promise<Hex>) {
    const receipt = await publicClient.waitForTransactionReceipt({ hash: await hash });
    if (receipt.status !== "success") throw new Error(`tx ${receipt.transactionHash} reverted`);
}

/** live chains: what the upstream fixtures etch locally must already be there */
async function liveInfra(): Promise<Address> {
    const has = async (a: Address) => ((await publicClient.getCode({ address: a })) ?? "0x").length > 2;
    if (!(await has(DEFAULT_CREATE2_FACTORY))) throw new Error(`no CREATE2 factory at ${DEFAULT_CREATE2_FACTORY} on chain ${chainId}`);
    if (!(await has(POSEIDON2_YUL))) throw new Error(`no Poseidon2 at ${POSEIDON2_YUL} on chain ${chainId}, it can't be deployed from here`);
    const artifact = skinnyIMTArtifact as Create2Artifact;
    const salt = IMTSalts.SkinnyIMTPoseidon2WriteStorage[0] as Hex;
    const imt = predictCreate2Address({ initCodeHash: create2MiningTarget(artifact).initCodeHash, salt });
    if (!(await has(imt))) {
        console.log(`deploying the SkinnyIMT library to ${imt}`);
        await deployCreate2({ artifact, salt, walletClient: deployer, publicClient });
    }
    return imt;
}

let core: { warptoad: { address: Address; read: { commitmentTreeId(): Promise<bigint> } }; verifier: { address: Address }; chainConfig: { address: Address }; gigaIndex: bigint };
if (local) {
    core = await deployWarptoad(viem, await deployInfra(viem, publicClient, deployer));
} else {
    const imt = await liveInfra();
    // both sets, like upstream: the chain finds its own giga index in there
    const chainConfig = await viem.deployContract("ChainConfig", chainConfigArgs(["mainnet", "sepolia"]));
    const verifier = await viem.deployContract("WarptoadVerifier");
    const warptoad = await viem.deployContract("Warptoad", [verifier.address, BigInt(CIRCUIT_SIZE), chainConfig.address], {
        libraries: { SkinnyIMTPoseidon2WriteStorage: imt },
    });
    core = { warptoad, verifier, chainConfig, gigaIndex: BigInt(await warptoad.read.gigaIndex()) };
}
const { warptoad, verifier, chainConfig, gigaIndex } = core;
const deployBlock = await publicClient.getBlockNumber();

const forwarder = await viem.deployContract("SwaptoadForwarder");
const cards = await viem.deployContract("SwaptoadCards", [owner]);
const flies = await viem.deployContract("Flies", [owner]);
const now = (await publicClient.getBlock()).timestamp;
const cutoff = process.env.CUTOFF
    ? BigInt(Math.floor(new Date(process.env.CUTOFF).getTime() / 1000))
    : now + BigInt(Number(process.env.CUTOFF_DAYS ?? 14) * 24 * 3600);
if (cutoff <= now) throw new Error(`CUTOFF ${process.env.CUTOFF} is in the past`);
const gacha = await viem.deployContract("SwaptoadGacha", [owner, forwarder.address, warptoad.address, cards.address, flies.address, cutoff]);
const vault = await viem.deployContract("ERC721VaultFactory", [warptoad.address, gacha.address]);
const fliesVault = await viem.deployContract("FliesVault", [warptoad.address, flies.address, gacha.address]);

await send(gacha.write.setFactory([vault.address]));
await send(gacha.write.setFliesVault([fliesVault.address]));
await send(flies.write.setMinter([gacha.address, true]));
await send(flies.write.setMinter([fliesVault.address, true]));
// staff hand out Flies as gift links, see StaffFlies.sol
const staffFlies = await viem.deployContract("StaffFlies", [owner, forwarder.address, gacha.address, warptoad.address, flies.address, fliesVault.address, STAFF_BUDGET]);
await send(flies.write.setMinter([staffFlies.address, true]));
for (let start = 1; start <= SUPPLY; start += MINT_CHUNK) {
    await send(cards.write.mintBatch([gacha.address, BigInt(Math.min(MINT_CHUNK, SUPPLY - start + 1))]));
}

// the staff wallet. Locally a fresh one the dev panel can log into, live whoever ADMIN_ADDRESS says
let adminMnemonic: string | undefined;
let admin: Address;
if (process.env.ADMIN_ADDRESS) {
    admin = getAddress(process.env.ADMIN_ADDRESS);
} else {
    adminMnemonic = generateMnemonic(english);
    admin = mnemonicToAccount(adminMnemonic).address;
}
await send(gacha.write.setAdmin([admin, true]));

const deployment = {
    // a fresh hardhat chain puts every contract at the same address again, this tells the deployments apart
    deployId: toHex(crypto.getRandomValues(new Uint8Array(8))),
    chainId,
    gigaIndex: Number(gigaIndex),
    deployBlock: Number(deployBlock),
    treeId: (await warptoad.read.commitmentTreeId()).toString(),
    totalSupply: SUPPLY,
    contracts: {
        warptoad: warptoad.address,
        verifier: verifier.address,
        chainConfig: chainConfig.address,
        forwarder: forwarder.address,
        cards: cards.address,
        gacha: gacha.address,
        vault: vault.address,
        flies: flies.address,
        fliesVault: fliesVault.address,
        staffFlies: staffFlies.address,
    },
    // LOCAL ONLY: the file ends up in the web app, a live admin's words must never be in here
    ...(local && adminMnemonic ? { dev: { adminMnemonic, admin } } : {}),
};

// DEPLOYMENT_OUT: a test deploy next to the usual one writes its own file, the app and relayer keep theirs
const file = process.env.DEPLOYMENT_OUT ?? new URL(`../../sdk/src/deployments/${name}.json`, import.meta.url).pathname;
mkdirSync(dirname(file), { recursive: true });
writeFileSync(file, JSON.stringify(deployment, null, 2) + "\n");
exportAbis();

console.log(JSON.stringify(deployment.contracts, null, 2));
console.log(`\n${SUPPLY} cards minted to the gacha, stock them next, cutoff ${new Date(Number(cutoff) * 1000).toISOString()}`);
console.log(`admin ${admin}`);
if (adminMnemonic) {
    console.log(local ? `admin mnemonic (local only): ${adminMnemonic}` : `ADMIN MNEMONIC, write it down now, it's nowhere else:\n  ${adminMnemonic}`);
}
console.log(`wrote ${file}`);
