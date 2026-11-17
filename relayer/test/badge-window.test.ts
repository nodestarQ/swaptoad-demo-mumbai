/**
 * The badge desk's weekly window, without a chain: a claim for a week that's over, or one that hasn't started, is
 * refused before any proof check
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { WEEKLY_BASE, weeklyBadge } from "@swaptoad/sdk";
import { deployment } from "../src/deployment.ts";
import { BadgeDesk, BadgeRefused } from "../src/badges.ts";

const desk = (now: number) =>
    new BadgeDesk({
        deployment,
        path: "/nonexistent/badges.txt",
        knownRoot: () => true,
        verifier: () => Promise.reject(new Error("no proof check expected")),
        pay: () => Promise.reject(new Error("no payout expected")),
        now: () => now,
    });
const refused = (status: number, re: RegExp) => (e: unknown) => e instanceof BadgeRefused && e.status === status && re.test(e.message);

describe("weekly badges at the desk", () => {
    const end = weeklyBadge(3).until!;
    it("a week that's over is refused, a few minutes after midnight still goes to the proof check", async () => {
        await assert.rejects(desk(end + 16 * 60_000).claim({ badge: WEEKLY_BASE + 3 }), refused(409, /over/));
        // inside the grace: on to the field checks, which this empty claim fails
        await assert.rejects(desk(end + 5 * 60_000).claim({ badge: WEEKLY_BASE + 3 }), refused(400, /isn't a badge claim/));
    });
    it("next week's badge isn't open yet", async () => {
        await assert.rejects(desk(end - 60_000).claim({ badge: WEEKLY_BASE + 4 }), refused(409, /over/));
    });
});
