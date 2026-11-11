/**
 * Gacha, Flies and vault rules without proofs. Members call the gacha directly here, ERC2771Context falls back to
 * msg.sender for anyone who isn't the forwarder. The relayer path and the proofs are in relayer/test/e2e.test.ts
 */
import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { network } from "hardhat";
import { encodeAbiParameters, keccak256, parseEther, toHex, type Hex } from "viem";
import { deployInfra, deployWarptoad, type WalletClient } from "./fixtures.js";

const SUPPLY = 3;

describe("SwaptoadGacha", async function () {
    const { viem } = await network.create();
    const publicClient = await viem.getPublicClient();
    const [owner, alice, bob, carol, dave, eve, frank] = await viem.getWalletClients();

    let gacha: Awaited<ReturnType<typeof viem.deployContract<"SwaptoadGacha">>>;
    let cards: Awaited<ReturnType<typeof viem.deployContract<"SwaptoadCards">>>;
    let vault: Awaited<ReturnType<typeof viem.deployContract<"ERC721VaultFactory">>>;
    let flies: Awaited<ReturnType<typeof viem.deployContract<"Flies">>>;
    let fliesVault: Awaited<ReturnType<typeof viem.deployContract<"FliesVault">>>;
    let warptoad: Awaited<ReturnType<typeof deployWarptoad>>["warptoad"];
    let chainId: number;
    let codes = 0;

    async function invite(signer: WalletClient, tier = 0): Promise<{ code: Hex; tier: number; sig: Hex }> {
        // admins default to tier1, members can only make tier2
        const t = tier || (signer === owner ? 1 : 2);
        const code = keccak256(toHex(`code ${codes++}`));
        const sig = await signer.signTypedData({
            domain: { name: "SwaptoadGacha", version: "1", chainId, verifyingContract: gacha.address },
            types: { Invite: [{ name: "code", type: "bytes32" }, { name: "tier", type: "uint8" }] },
            primaryType: "Invite",
            message: { code, tier: t },
        });
        return { code, tier: t, sig };
    }

    async function join(who: WalletClient, inv: { code: Hex; tier: number; sig: Hex }) {
        return gacha.write.join([inv.code, inv.tier, inv.sig, BigInt(codes) + 1000n, "0x"], { account: who.account });
    }

    /** amounts of the Shielded events Warptoad emitted for the Flies vault, oldest first */
    async function fliesShielded(): Promise<bigint[]> {
        const logs = await publicClient.getContractEvents({ address: warptoad.address, abi: warptoad.abi, eventName: "Shielded", fromBlock: 0n });
        return logs
            .filter((l) => l.args.wrapper?.toLowerCase() === fliesVault.address.toLowerCase())
            .map((l) => l.args.amount!);
    }

    before(async () => {
        chainId = await publicClient.getChainId();
        ({ warptoad } = await deployWarptoad(viem, await deployInfra(viem, publicClient, owner)));
        const forwarder = await viem.deployContract("SwaptoadForwarder");
        cards = await viem.deployContract("SwaptoadCards", [owner.account.address]);
        flies = await viem.deployContract("Flies", [owner.account.address]);
        const now = (await publicClient.getBlock()).timestamp;
        gacha = await viem.deployContract("SwaptoadGacha", [
            owner.account.address,
            forwarder.address,
            warptoad.address,
            cards.address,
            flies.address,
            now + 3600n,
        ]);
        vault = await viem.deployContract("ERC721VaultFactory", [warptoad.address, gacha.address]);
        fliesVault = await viem.deployContract("FliesVault", [warptoad.address, flies.address, gacha.address]);
        await gacha.write.setFactory([vault.address]);
        await gacha.write.setFliesVault([fliesVault.address]);
        await flies.write.setMinter([gacha.address, true]);
        await flies.write.setMinter([fliesVault.address, true]);
        await cards.write.mintBatch([gacha.address, BigInt(SUPPLY)]);
    });

    it("stocking shields the cards into the vault, owner only", async () => {
        await assert.rejects(gacha.write.stock([[1n], [11n], ["0x"]], { account: alice.account }), /OwnableUnauthorizedAccount/);
        await assert.rejects(gacha.write.stock([[1n, 2n], [11n], ["0x"]]), /LengthMismatch/);
        await gacha.write.stock([[1n, 2n, 3n], [11n, 12n, 13n], ["0x", "0x", "0x"]]);
        assert.equal(await gacha.read.stocked(), BigInt(SUPPLY));
        for (const id of [1n, 2n, 3n]) assert.equal((await cards.read.ownerOf([id])).toLowerCase(), vault.address.toLowerCase());
    });

    it("admin code makes tier1 and shields 30 Flies into a note", async () => {
        await join(alice, await invite(owner));
        const [tier] = await gacha.read.members([alice.account.address]);
        assert.equal(tier, 1);
        assert.equal(await gacha.read.invitesAllowed([alice.account.address]), 2);
        assert.deepEqual(await fliesShielded(), [parseEther("30")]);
        // minted and burned again in the same call: the Flies only exist as the note
        assert.equal(await flies.read.totalSupply(), 0n);
    });

    it("codes from strangers and exhausted members don't work", async () => {
        await assert.rejects(join(bob, await invite(eve)), /InviterUnknown/);
        await join(bob, await invite(alice));
        // tier2 has no invites until the survey
        await assert.rejects(join(carol, await invite(bob)), /NoInvitesLeft/);
        await assert.rejects(gacha.write.completeSurvey(["0x01"], { account: bob.account }), /InvalidSurvey/);
        await gacha.write.completeSurvey(["0x0102"], { account: bob.account });
        const [ev] = await publicClient.getContractEvents({ address: gacha.address, abi: gacha.abi, eventName: "SurveyCompleted", fromBlock: 0n });
        assert.equal(ev.args.answers, "0x0102");
        await assert.rejects(gacha.write.completeSurvey(["0x0102"], { account: bob.account }), /SurveyAlreadyDone/);
        assert.equal(await gacha.read.invitesAllowed([bob.account.address]), 2);
    });

    it("staff pick the tier, members can only hand out tier2, and the tier can't be swapped", async () => {
        await join(frank, await invite(owner, 2));
        const [tier] = await gacha.read.members([frank.account.address]);
        assert.equal(tier, 2);
        assert.equal(await gacha.read.invitesAllowed([frank.account.address]), 0);
        // alice signs a tier1 code: refused
        await assert.rejects(join(eve, await invite(alice, 1)), /InvalidTier/);
        // a staff tier2 code turned into tier1 recovers some other signer, who isn't staff
        const t2 = await invite(owner, 2);
        await assert.rejects(join(eve, { ...t2, tier: 1 }), /InvalidTier|InviterUnknown/);
        await assert.rejects(join(eve, { ...t2, tier: 3 }), /InvalidTier/);
    });

    it("a code works once, a member joins once", async () => {
        const inv = await invite(alice);
        await join(carol, inv);
        await assert.rejects(join(dave, inv), /CodeAlreadyUsed/);
        await assert.rejects(join(carol, await invite(owner)), /AlreadyMember/);
    });

    it("every signup owes the inviter 7.5 Flies, claimed in one note", async () => {
        // bob and carol joined with alice's codes
        assert.equal((await gacha.read.members([alice.account.address]))[5], parseEther("15"));
        const before = (await fliesShielded()).length;
        await gacha.write.claimFlies([77n, "0x"], { account: alice.account });
        assert.deepEqual((await fliesShielded()).slice(before), [parseEther("15")]);
        assert.equal((await gacha.read.members([alice.account.address]))[5], 0n);
        await assert.rejects(gacha.write.claimFlies([78n, "0x"], { account: alice.account }), /NothingToClaim/);
        await assert.rejects(gacha.write.claimFlies([79n, "0x"], { account: eve.account }), /NotMember/);
    });

    it("only admins move the cutoff, and it closes sign-ups and opens withdrawals", async () => {
        await assert.rejects(gacha.write.setCutoff([1n], { account: alice.account }), /NotAdmin/);
        assert.equal(await gacha.read.withdrawOpen(), false);
        const now = (await publicClient.getBlock()).timestamp;
        await gacha.write.setCutoff([now]);
        assert.equal(await gacha.read.withdrawOpen(), true);
        await assert.rejects(join(dave, await invite(owner)), /AffiliateClosed/);
        await assert.rejects(gacha.write.completeSurvey(["0x0102"], { account: carol.account }), /AffiliateClosed/);
    });

    it("the vault takes exactly one token per note and only from Warptoad", async () => {
        await assert.rejects(
            vault.write.shield([owner.account.address, 1n, "0x"], { account: owner.account }),
            /OnlyWarptoad/,
        );
        await cards.write.mintBatch([eve.account.address, 1n]);
        await cards.write.approve([vault.address, 4n], { account: eve.account });
        const args = encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [cards.address, 4n]);
        await assert.rejects(
            warptoad.write.shield([vault.address, 1n, 2n, args, "0x"], { account: eve.account }),
            /AmountMustBeOne/,
        );
        // anyone can bring their own card into the pool
        await warptoad.write.shield([vault.address, 1n, 1n, args, "0x"], { account: eve.account });
        assert.equal((await cards.read.ownerOf([4n])).toLowerCase(), vault.address.toLowerCase());
    });

    it("only minters mint Flies, the Flies vault answers only Warptoad and only for Flies", async () => {
        await assert.rejects(flies.write.mint([eve.account.address, 1n], { account: eve.account }), /NotMinter/);
        await assert.rejects(flies.write.burn([eve.account.address, 1n], { account: eve.account }), /NotMinter/);
        const args = encodeAbiParameters([{ type: "address" }], [flies.address]);
        await assert.rejects(fliesVault.write.shield([eve.account.address, 1n, args], { account: eve.account }), /OnlyWarptoad/);
        await assert.rejects(fliesVault.write.unShield([eve.account.address, 1n, args], { account: eve.account }), /OnlyWarptoad/);
        // someone holding Flies (after a withdrawal) can shield them again, other tokens can't pose as Flies
        await flies.write.setMinter([owner.account.address, true]);
        await flies.write.mint([eve.account.address, parseEther("2")]);
        await warptoad.write.shield([fliesVault.address, 5n, parseEther("2"), args, "0x"], { account: eve.account });
        assert.equal(await flies.read.balanceOf([eve.account.address]), 0n);
        const fake = encodeAbiParameters([{ type: "address" }], [cards.address]);
        await assert.rejects(warptoad.write.shield([fliesVault.address, 6n, 1n, fake, "0x"], { account: eve.account }), /WrongAsset/);
    });
});
