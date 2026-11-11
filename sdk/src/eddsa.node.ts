// the ESM build of @zk-kit/eddsa-poseidon imports named exports from CJS blakejs, which node refuses. Bundlers don't mind
import { createRequire } from "node:module";
import type * as Eddsa from "@zk-kit/eddsa-poseidon";

const eddsa = createRequire(import.meta.url)("@zk-kit/eddsa-poseidon") as typeof Eddsa;
export const derivePublicKey = eddsa.derivePublicKey;
export const signMessage = eddsa.signMessage;
export const verifySignature = eddsa.verifySignature;
