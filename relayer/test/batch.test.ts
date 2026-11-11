/**
 * Batch links against a running local chain: an admin's codes behind one link, one per person, full after the last.
 * Needs `pnpm chain` and `pnpm deploy:local` first, like e2e.test.ts. Its own state file in a temp dir
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { batchCloseMessage, BATCH_HOLD_MS, newMnemonic, newWalletState, SwaptoadWallet, type WalletState } from "@swaptoad/sdk";
import { deployment } from "../src/deployment.ts";
import { createRelayer, HARDHAT_RELAYER_KEY } from "../src/relayer.ts";
import { Batches, BatchRefused } from "../src/batch.ts";

const RPC = process.env.RPC_URL ?? "http://127.0.0.1:8545";
const ADMIN_MNEMONIC = process.env.ADMIN_MNEMONIC ?? deployment.dev?.adminMnemonic;

describe("batch links", () => {
    const relayer = createRelayer({ rpcUrl: RPC, privateKey: HARDHAT_RELAYER_KEY, deployment });
    if (!ADMIN_MNEMONIC) throw new Error("no admin words: set ADMIN_MNEMONIC for a deployment without `dev`");
    const wallet = (mnemonic: string, handle: string) => {
        const state: WalletState = newWalletState(mnemonic, { handle, avatar: "🐸" });
        return new SwaptoadWallet({ deployment, client: relayer.client, submitter: relayer, prover: async () => assert.fail("no proofs here"), state });
    };
    const admin = wallet(ADMIN_MNEMONIC, "staff");
    const path = join(mkdtempSync(join(tmpdir(), "swaptoad-batch-")), "batches.json");
    const batches = new Batches({ deployment, client: relayer.client, path });
    const refused = (status: number, re: RegExp) => (e: unknown) => e instanceof BatchRefused && e.status === status && re.test(e.message);

    it("hands out one code per person, the same one again on asking twice, and is full after the last", async () => {
        const codes = [];
        for (let i = 0; i < 3; i++) codes.push((await admin.adminInvite(2)).payload);
        const b = await batches.create({ codes });
        assert.deepEqual([b.size, b.tier, b.joined, b.held, b.closed], [3, 2, 0, 0, false]);
        assert.equal(statSync(path).mode & 0o777, 0o600, "the file holds bearer codes");
        await assert.rejects(batches.create({ codes }), refused(409, /another batch/));

        const a = await batches.take(b.id, "holder-aaaa");
        assert.equal((await batches.take(b.id, "holder-aaaa")).payload, a.payload, "a reload gets the same spot");
        const c = await batches.take(b.id, "holder-cccc");
        assert.notEqual(c.payload, a.payload);

        // someone joins with theirs: it counts, and asking again gets them a new one instead of the used code
        const joiner = wallet(newMnemonic(), "ann");
        await joiner.join(a.payload);
        assert.equal((await joiner.member()).tier, "tier2");
        const s = await batches.status(b.id);
        assert.deepEqual([s.joined, s.held], [1, 1]);

        const d = await batches.take(b.id, "holder-dddd");
        assert.ok(![a.payload, c.payload].includes(d.payload));
        await assert.rejects(batches.take(b.id, "holder-eeee"), refused(410, /taken right now/));

        // c never joined: after BATCH_HOLD_MS their spot goes back to the batch
        const file = JSON.parse(readFileSync(path, "utf8"));
        for (const code of file.batches[0].codes) if (code.payload === c.payload) code.heldAt -= BATCH_HOLD_MS + 1000;
        writeFileSync(path, JSON.stringify(file));
        const later = new Batches({ deployment, client: relayer.client, path });
        assert.equal((await later.take(b.id, "holder-eeee")).payload, c.payload);

        // everyone joins: full
        await wallet(newMnemonic(), "dan").join(d.payload);
        await wallet(newMnemonic(), "eve").join(c.payload);
        assert.equal((await later.status(b.id)).joined, 3);
        await assert.rejects(later.take(b.id, "holder-ffff"), refused(410, /full: all 3/));
    });

    it("skips a code the staff phone handed out itself", async () => {
        const one = await admin.adminInvite(1);
        const two = await admin.adminInvite(1);
        const b = await batches.create({ codes: [one.payload, two.payload] });
        await wallet(newMnemonic(), "direct").join(one.payload);
        assert.equal((await batches.take(b.id, "holder-gggg")).payload, two.payload);
    });

    it("takes staff codes only, and only staff can close a link", async () => {
        const member = wallet(newMnemonic(), "mia");
        await member.join((await admin.adminInvite(1)).payload);
        const [mine] = await member.myInvites();
        await assert.rejects(batches.create({ codes: [mine.payload] }), refused(403, /Only staff/));
        await assert.rejects(batches.create({ codes: ["nope"] }), refused(400, /isn't an invite/));
        await assert.rejects(batches.create({ codes: [] }), refused(400, /1 to/));

        const code = (await admin.adminInvite(2)).payload;
        const b = await batches.create({ codes: [code] });
        const stranger = privateKeyToAccount(generatePrivateKey());
        await assert.rejects(batches.close(b.id, await stranger.signMessage({ message: batchCloseMessage(b.id) })), refused(403, /Only staff/));
        const closed = await batches.close(b.id, await admin.signBatchClose(b.id));
        assert.equal(closed.closed, true);
        await assert.rejects(batches.take(b.id, "holder-hhhh"), refused(410, /closed/));
        // a closed link lets go of its codes: the same words on another phone sign them again
        assert.equal((await batches.create({ codes: [code] })).size, 1);
        await assert.rejects(batches.take("nothing-here", "holder-hhhh"), refused(404, /doesn't exist/));
    });
});
