/**
 * Batch links, see sdk/src/batch.ts. The codes an admin signed for one link, and who holds which. One JSON file next
 * to the shop file, mode 600: the codes in it are bearer codes, anyone with the file could join with them.
 *
 * Chain reads: one isAdmin when a batch gets made or closed, one codeUsed before a code goes out (the staff phone may
 * have handed that code out itself), and codeUsed for the held codes when someone asks for the numbers. A code seen
 * used stays used, that one isn't asked again.
 */
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { getAddress, recoverMessageAddress, recoverTypedDataAddress, type Address, type Hex, type PublicClient } from "viem";
import { BATCH_HOLD_MS, BATCH_MAX, batchCloseMessage, decodeInvite, gachaAbi, type BatchPost, type BatchStatus, type BatchTake, type Deployment } from "@swaptoad/sdk";

type Code = { payload: string; code: Hex; used?: boolean; holder?: string; heldAt?: number };
type Batch = { id: string; tier: 1 | 2; by: Address; at: number; closed?: boolean; codes: Code[] };
type BatchFile = { savedAt: number; batches: Batch[] };

/** a refusal the phone shows as it is */
export class BatchRefused extends Error {
    readonly status: number;
    constructor(message: string, status: number) {
        super(message);
        this.status = status;
    }
}

export class Batches {
    private batches: Batch[] = [];
    private readonly path: string;
    private readonly deployment: Deployment;
    private readonly client: PublicClient;
    /** one change at a time: two phones asking at once must not get the same code */
    private queue: Promise<unknown> = Promise.resolve();

    constructor(p: { deployment: Deployment; client: PublicClient; path: string }) {
        this.path = p.path;
        this.deployment = p.deployment;
        this.client = p.client;
        if (existsSync(this.path)) this.batches = (JSON.parse(readFileSync(this.path, "utf8")) as BatchFile).batches;
    }

    get size() {
        return this.batches.filter((b) => !b.closed).length;
    }

    private save() {
        mkdirSync(dirname(this.path), { recursive: true });
        const tmp = `${this.path}.tmp`;
        writeFileSync(tmp, JSON.stringify({ savedAt: Date.now(), batches: this.batches } satisfies BatchFile), { mode: 0o600 });
        renameSync(tmp, this.path);
        chmodSync(this.path, 0o600);
    }

    private get gacha() {
        return { address: this.deployment.contracts.gacha, abi: gachaAbi } as const;
    }

    private isAdmin(a: Address) {
        return this.client.readContract({ ...this.gacha, functionName: "isAdmin", args: [a] });
    }

    private async used(c: Code): Promise<boolean> {
        if (!c.used) c.used = await this.client.readContract({ ...this.gacha, functionName: "codeUsed", args: [c.code] });
        return c.used;
    }

    private find(id: string): Batch {
        const b = this.batches.find((x) => x.id === id);
        if (!b) throw new BatchRefused("That link doesn't exist (anymore).", 404);
        return b;
    }

    /** a new link from codes an admin signed. Only admin codes: a member's code would count against their invites */
    create(post: BatchPost): Promise<BatchStatus> {
        return this.one(() => this.createNow(post));
    }

    private async createNow(post: BatchPost): Promise<BatchStatus> {
        const payloads = [...new Set(post.codes ?? [])];
        if (payloads.length === 0 || payloads.length > BATCH_MAX) throw new BatchRefused(`A batch holds 1 to ${BATCH_MAX} codes.`, 400);
        const invites = payloads.map((p) => {
            try {
                return { payload: p, ...decodeInvite(p) };
            } catch {
                throw new BatchRefused("One of those isn't an invite code.", 400);
            }
        });
        const tier = invites[0].tier;
        if (invites.some((i) => i.tier !== tier)) throw new BatchRefused("All codes in a batch need the same tier.", 400);
        // signatures checked here, no chain call per code
        const signers = new Set<Address>();
        for (const i of invites) {
            signers.add(
                await recoverTypedDataAddress({
                    domain: { name: "SwaptoadGacha", version: "1", chainId: this.deployment.chainId, verifyingContract: this.deployment.contracts.gacha },
                    types: { Invite: [{ name: "code", type: "bytes32" }, { name: "tier", type: "uint8" }] },
                    primaryType: "Invite",
                    message: { code: i.code, tier: i.tier },
                    signature: i.signature,
                }),
            );
        }
        if (signers.size !== 1) throw new BatchRefused("The codes come from more than one wallet.", 400);
        const [by] = signers;
        if (!(await this.isAdmin(by))) throw new BatchRefused("Only staff codes can go into a batch link.", 403);
        const known = new Set(this.batches.flatMap((b) => b.codes.map((c) => c.code)));
        if (invites.some((i) => known.has(i.code))) throw new BatchRefused("Some of those codes are in another batch already.", 409);
        // used ones can't be handed out: staff words on a second phone sign codes the first one gave away
        const fresh = await Promise.all(invites.map(async (i) => !(await this.client.readContract({ ...this.gacha, functionName: "codeUsed", args: [i.code] }))));
        if (fresh.includes(false)) throw new BatchRefused("Some of those codes were used already.", 409);

        const b: Batch = { id: randomBytes(9).toString("base64url"), tier, by: getAddress(by), at: Date.now(), codes: invites.map((i) => ({ payload: i.payload, code: i.code })) };
        this.batches.push(b);
        this.save();
        return this.view(b);
    }

    /**
     * a code for whoever opened the link. `holder` is a random id the phone keeps for this link: asking again gets
     * the same code, so a reload or a lost answer doesn't use up a second spot
     */
    take(id: string, holder: string): Promise<BatchTake> {
        return this.one(() => this.takeNow(id, holder));
    }

    private one<T>(f: () => Promise<T>): Promise<T> {
        const run = this.queue.then(f, f);
        this.queue = run.catch(() => {});
        return run;
    }

    private async takeNow(id: string, holder: string): Promise<BatchTake> {
        const b = this.find(id);
        if (b.closed) throw new BatchRefused("This link was closed.", 410);
        if (!/^[A-Za-z0-9_-]{8,64}$/.test(holder)) throw new BatchRefused("bad request", 400);
        const now = Date.now();
        const mine = b.codes.find((c) => c.holder === holder && !c.used);
        if (mine && !(await this.used(mine))) {
            mine.heldAt = now;
            this.save();
            return { payload: mine.payload };
        }
        for (const c of b.codes) {
            if (c.used) continue;
            const free = !c.holder || now - (c.heldAt ?? 0) > BATCH_HOLD_MS;
            // held too long without a join: back in the batch. Whoever had it can still join first, a code works once
            if (!free || (await this.used(c))) continue;
            c.holder = holder;
            c.heldAt = now;
            this.save();
            return { payload: c.payload };
        }
        this.save();
        const held = b.codes.some((c) => !c.used && c.holder && now - (c.heldAt ?? 0) <= BATCH_HOLD_MS);
        throw new BatchRefused(
            held ? "Every spot on this link is taken right now. Someone may still drop out: try again in a while." : `This link is full: all ${b.codes.length} spots are taken.`,
            410,
        );
    }

    /** the numbers for the link and the staff page. Reads codeUsed for the codes out there that aren't used yet */
    async status(id: string): Promise<BatchStatus> {
        const b = this.find(id);
        const before = b.codes.filter((c) => c.used).length;
        await Promise.all(b.codes.filter((c) => c.holder && !c.used).map((c) => this.used(c)));
        if (b.codes.filter((c) => c.used).length !== before) this.save();
        return this.view(b);
    }

    /** any admin can close a link early, the codes still in it are thrown away */
    close(id: string, signature: Hex): Promise<BatchStatus> {
        return this.one(() => this.closeNow(id, signature));
    }

    private async closeNow(id: string, signature: Hex): Promise<BatchStatus> {
        const b = this.find(id);
        const who = await recoverMessageAddress({ message: batchCloseMessage(id), signature });
        if (!(await this.isAdmin(who))) throw new BatchRefused("Only staff can close a link.", 403);
        if (!b.closed) {
            b.closed = true;
            // the unused codes are worth nothing to anyone now: not kept around in the file
            // and free to go into a new batch: staff words on a second phone sign the same codes again
            b.codes = b.codes.map((c) => (c.used ? c : { payload: "", code: "0x" }));
            this.save();
        }
        return this.view(b);
    }

    private view(b: Batch): BatchStatus {
        const now = Date.now();
        return {
            id: b.id,
            tier: b.tier,
            size: b.codes.length,
            joined: b.codes.filter((c) => c.used).length,
            held: b.codes.filter((c) => !c.used && c.holder && now - (c.heldAt ?? 0) <= BATCH_HOLD_MS).length,
            closed: !!b.closed,
            at: b.at,
        };
    }
}

/** next to the shop file. SHOP_DIR moves it too */
export function batchStatePath(shopPath: string, deployment: Deployment): string {
    return shopPath.replace(/[^/]+\.json$/, `batches-${deployment.chainId}-${deployment.contracts.gacha}.json`);
}
