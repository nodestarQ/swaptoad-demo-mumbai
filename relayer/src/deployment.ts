/**
 * The deployment the relayer works with: sdk/src/deployments/<DEPLOYMENT>.json (default `local`), or DEPLOYMENT_FILE
 * for a test deploy that runs next to the usual one (see DEPLOYMENT_OUT in contracts/scripts/deploy.ts)
 */
import { readFileSync } from "node:fs";
import type { Deployment } from "@swaptoad/sdk";

const file =
    process.env.DEPLOYMENT_FILE ?? new URL(`../../sdk/src/deployments/${process.env.DEPLOYMENT ?? "local"}.json`, import.meta.url).pathname;

export const deployment: Deployment = JSON.parse(readFileSync(file, "utf8")) as Deployment;

/** hardhat's chain: the well-known dev keys are fine here and nowhere else */
export const isLocal = deployment.chainId === 31337;
