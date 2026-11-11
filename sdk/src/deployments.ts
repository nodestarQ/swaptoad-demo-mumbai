import local from "./deployments/local.json" with { type: "json" };
import type { Deployment } from "./wallet.ts";

/** written by `pnpm deploy:local` */
export const localDeployment = local as unknown as Deployment;
