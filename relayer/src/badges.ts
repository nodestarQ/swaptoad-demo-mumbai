/**
 * The badge desk: a phone proves it held the cards a badge asks for (contracts/badges, sdk/src/badges.ts), this
 * checks the proof and pays the badge's Flies through StaffFlies, with a staff key of its own (BADGE_KEY).
 *
 * What it learns: that someone holding a valid proof wants Flies for badge N, into a note it can't open. The proof
 * doesn't say which notes, and the badge nullifier only repeats for the same wallet and the same badge.
 *
 * One line per paid badge in `path` (nullifier, badge, tx), so a restart still refuses a second claim.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { parseEther, type Hash, type Hex } from "viem";
import { badgeById, badgePublicInputs, badgeSet, MESSAGE_SIZE, WEEKLY_BASE, weekOf, type BadgeClaim, type BadgeProver, type Deployment } from "@swaptoad/sdk";

const WEEK_GRACE = 15 * 60 * 1000;

/** the field the proof's numbers live in */
const P = 0x30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001n;

export class BadgeRefused extends Error {
    status: number;
    constructor(message: string, status = 400) {
        super(message);
        this.status = status;
    }
}

export function badgeStatePath(shopPath: string, deployment: Deployment): string {
    return shopPath.replace(/[^/]+\.json$/, `badges-${deployment.chainId}-${deployment.contracts.gacha}.txt`);
}

const isHex = (v: unknown, max: number): v is Hex => typeof v === "string" && /^0x[0-9a-fA-F]*$/.test(v) && v.length <= max;
const field = (v: unknown): bigint => {
    if (!isHex(v, 66)) throw new BadgeRefused("that isn't a badge claim");
    const n = BigInt(v);
    if (n >= P) throw new BadgeRefused("that isn't a badge claim");
    return n;
};

export class BadgeDesk {
    private readonly deployment: Deployment;
    private readonly path: string;
    private readonly knownRoot: (root: bigint, size: number) => boolean;
    private readonly verifier: () => Promise<BadgeProver>;
    private readonly pay: (amount: bigint, pre: bigint, message: Hex) => Promise<Hash>;
    private readonly now: () => number;
    private readonly paid = new Set<string>();
    private readonly working = new Set<string>();
    // one check at a time: a proof check is a second of CPU, a burst of claims waits instead of piling up
    private queue: Promise<unknown> = Promise.resolve();

    constructor(p: {
        deployment: Deployment;
        path: string;
        /** the feed's: did the tree have this root at this size */
        knownRoot: (root: bigint, size: number) => boolean;
        verifier: () => Promise<BadgeProver>;
        /** StaffFlies.gift through the forwarder, signed by the desk's staff key. Resolves with the mined tx */
        pay: (amount: bigint, pre: bigint, message: Hex) => Promise<Hash>;
        /** for tests */
        now?: () => number;
    }) {
        this.now = p.now ?? Date.now;
        this.deployment = p.deployment;
        this.path = p.path;
        this.knownRoot = p.knownRoot;
        this.verifier = p.verifier;
        this.pay = p.pay;
        if (existsSync(p.path)) {
            for (const line of readFileSync(p.path, "utf8").split("\n")) {
                const n = line.split(" ")[0];
                if (n) this.paid.add(n);
            }
        }
    }

    get size(): number {
        return this.paid.size;
    }

    claim(body: unknown): Promise<{ tx: Hash }> {
        const run = this.queue.then(() => this.check(body));
        this.queue = run.catch(() => {});
        return run;
    }

    private async check(body: unknown): Promise<{ tx: Hash }> {
        const c = (body ?? {}) as Partial<BadgeClaim>;
        const badge = typeof c.badge === "number" ? badgeById(c.badge) : undefined;
        if (!badge) throw new BadgeRefused("no such badge");
        // a weekly badge pays in its week, and a few minutes after for a phone that was proving at midnight
        const now = this.now();
        if (badge.until !== undefined && (now > badge.until + WEEK_GRACE || badge.id > WEEKLY_BASE + weekOf(now))) {
            throw new BadgeRefused("That week's badge is over. There's a new one.", 409);
        }
        if (typeof c.size !== "number" || !Number.isInteger(c.size) || c.size < 1) throw new BadgeRefused("that isn't a badge claim");
        const root = field(c.root);
        const recipient = field(c.recipient);
        const nullifier = field(c.nullifier);
        if (!isHex(c.proof, 40_000) || !isHex(c.message, 2 + 2 * MESSAGE_SIZE) || c.message.length !== 2 + 2 * MESSAGE_SIZE || !c.message.startsWith("0x02")) {
            throw new BadgeRefused("that isn't a badge claim");
        }
        const key = nullifier.toString(16);
        if (this.paid.has(key) || this.working.has(key)) throw new BadgeRefused("This wallet got that badge already.", 409);
        if (!this.knownRoot(root, c.size)) throw new BadgeRefused("The cards moved on while your phone was proving. Try again.", 409);

        const set = badgeSet(
            {
                factory: this.deployment.contracts.vault,
                cards: this.deployment.contracts.cards,
                fliesVault: this.deployment.contracts.fliesVault,
                flies: this.deployment.contracts.flies,
                gigaIndex: BigInt(this.deployment.gigaIndex),
            },
            this.deployment.totalSupply,
            badge,
        );
        const inputs = badgePublicInputs({ root, size: c.size, gigaIndex: BigInt(this.deployment.gigaIndex), badge, setRoot: set.root, recipient, nullifier });
        if (!(await (await this.verifier()).verify(c.proof, inputs))) throw new BadgeRefused("That badge proof doesn't check out.");

        this.working.add(key);
        try {
            const tx = await this.pay(parseEther(String(badge.flies)), recipient, c.message);
            this.paid.add(key);
            mkdirSync(dirname(this.path), { recursive: true });
            appendFileSync(this.path, `${key} ${badge.id} ${tx}\n`, { mode: 0o600 });
            return { tx };
        } finally {
            this.working.delete(key);
        }
    }
}
