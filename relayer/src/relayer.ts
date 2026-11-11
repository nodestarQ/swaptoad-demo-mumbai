/**
 * Pays the gas for everything members do. Two kinds of jobs:
 *
 *   forward   an ERC2771 ForwardRequest, only towards SwaptoadGacha. The member's signature is checked by the
 *             forwarder, so the relayer can't act as anyone
 *   shielded  `Warptoad.transactPrivate`. The proof is the authorisation, the relayer can't change a byte
 *
 * Every job is simulated first so a failing one costs nothing and the app gets a readable reason.
 * Jobs run one at a time, which keeps the sponsor's nonce simple.
 *
 * Privacy: the relayer sees every shielded tx it submits and the IP it came from. It learns nothing the chain
 * doesn't show, apart from that IP
 */
import {
    BaseError,
    ContractFunctionRevertedError,
    concatHex,
    createPublicClient,
    createWalletClient,
    decodeErrorResult,
    http,
    type Address,
    type Hex,
    type PublicClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { upstreamFetchWith } from "./upstream.ts";
import { fliesVaultAbi, forwarderAbi, gachaAbi, staffFliesAbi, vaultAbi, warptoadAbi, type Deployment, type ForwardRequest, type ShieldedTx, type Submitter } from "@swaptoad/sdk";

/** hardhat's default account #1, the deployer is #0. LOCAL ONLY */
export const HARDHAT_RELAYER_KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as const;

// every error a job can revert with, so viem can name it
const ERRORS_ABI = [...gachaAbi, ...warptoadAbi, ...vaultAbi, ...fliesVaultAbi, ...forwarderAbi, ...staffFliesAbi].filter((x) => x.type === "error");

export type Relayer = Submitter & { address: Address; client: PublicClient };

export function createRelayer({
    rpcUrl,
    privateKey,
    deployment,
    onBlock,
}: {
    rpcUrl: string;
    privateKey: Hex;
    deployment: Deployment;
    /** told the block of every tx that landed, the /rpc cache drops its reads from before */
    onBlock?: (block: bigint) => void;
}): Relayer {
    const account = privateKeyToAccount(privateKey);
    // urgent: trades and packs skip the line behind the phones' polling. 30 s: a busy provider is slow, not gone
    const fetchFn = upstreamFetchWith({ urgent: true });
    const client = createPublicClient({ transport: http(rpcUrl, { fetchFn, timeout: 30_000 }) }) as PublicClient;
    const wallet = createWalletClient({ account, transport: http(rpcUrl, { fetchFn, timeout: 30_000 }) });
    const { forwarder, gacha, warptoad, staffFlies } = deployment.contracts;
    // what the forwarder may call on our dime: the gacha, and the staff's Flies gifts where the deployment has them
    const sponsored = new Set([gacha, ...(staffFlies ? [staffFlies] : [])].map((a) => a.toLowerCase()));

    /**
     * waits for the tx to land, so the next one in the queue sees it. Once it's sent the phone has to get its hash,
     * whatever waiting does: an error here used to tell the phone "refused" for a tx that went through, and its
     * wallet kept the card it had just spent
     */
    async function landed(hash: Hex): Promise<Hex> {
        try {
            const receipt = await client.waitForTransactionReceipt({ hash, timeout: 45_000, retryCount: 10 });
            onBlock?.(receipt.blockNumber);
        } catch (e) {
            console.log(`sent     ${hash}, no receipt yet: ${reasonOf(e)}`);
        }
        return hash;
    }

    let queue: Promise<unknown> = Promise.resolve();
    function serial<T>(job: () => Promise<T>): Promise<T> {
        const run = queue.then(job, job);
        queue = run.catch(() => {});
        return run;
    }

    async function forward(request: ForwardRequest): Promise<Hex> {
        if (!sponsored.has(request.to.toLowerCase())) throw new RelayError("only gacha and staff gift calls get sponsored");
        if (request.value !== 0n) throw new RelayError("no value transfers");
        return serial(async () => {
            // the forwarder swallows the inner revert reason, so ask the target directly, as the forwarder would
            await explain(() =>
                client.call({ account: forwarder, to: request.to, data: concatHex([request.data, request.from]), gas: request.gas }),
            );
            const valid = await client.readContract({ address: forwarder, abi: forwarderAbi, functionName: "verify", args: [request] });
            if (!valid) throw new RelayError("bad signature, nonce or deadline on the forward request");
            const { request: tx } = await explain(() =>
                client.simulateContract({ account, address: forwarder, abi: forwarderAbi, functionName: "execute", args: [request] }),
            );
            return landed(await sending(() => wallet.writeContract(tx)));
        });
    }

    async function shielded(tx: ShieldedTx): Promise<Hex> {
        return serial(async () => {
            const { request } = await explain(() =>
                client.simulateContract({ account, address: warptoad, abi: warptoadAbi, functionName: "transactPrivate", args: [tx] }),
            );
            return landed(await sending(() => wallet.writeContract(request)));
        });
    }

    return { address: account.address, client, forward, shielded };
}

export class RelayError extends Error {}

/**
 * sending the tx itself failed: it may still have reached the network (a timeout after the provider took it). The
 * app must not forget what it prepared for this tx, a gift link above all. Everything thrown before this point is a
 * plain refusal, nothing went out
 */
export class MaybeSent extends Error {}

async function sending<T>(f: () => Promise<T>): Promise<T> {
    try {
        return await f();
    } catch (e) {
        throw new MaybeSent(reasonOf(e));
    }
}

/** turns a revert into "NoInvitesLeft" instead of a wall of hex */
async function explain<T>(f: () => Promise<T>): Promise<T> {
    try {
        return await f();
    } catch (e) {
        throw new RelayError(reasonOf(e));
    }
}

export function reasonOf(e: unknown): string {
    if (e instanceof BaseError) {
        const reverted = e.walk((x) => x instanceof ContractFunctionRevertedError);
        if (reverted instanceof ContractFunctionRevertedError) {
            if (reverted.data?.errorName) return reverted.data.errorName;
            if (reverted.raw) return decodeKnown(reverted.raw);
            return reverted.reason ?? reverted.shortMessage;
        }
        const data = findRevertData(e);
        if (data) return decodeKnown(data);
        return e.shortMessage;
    }
    return e instanceof Error ? e.message : String(e);
}

/** errors of a contract further down the call, like the vault under Warptoad, aren't in the called contract's abi */
function decodeKnown(data: Hex): string {
    try {
        return decodeErrorResult({ abi: ERRORS_ABI, data }).errorName;
    } catch {
        return `reverted with ${data.slice(0, 10)}`;
    }
}

function findRevertData(e: BaseError): Hex | undefined {
    let found: Hex | undefined;
    e.walk((x) => {
        const d = (x as { data?: unknown }).data;
        if (typeof d === "string" && d.startsWith("0x") && d.length >= 10) found = d as Hex;
        return false;
    });
    return found;
}
