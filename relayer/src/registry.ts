/**
 * The toad address registry: the key bundles behind the 64 character addresses (sdk/src/address.ts). A phone puts
 * its bundle up once and downloads all of them to send, so there's no lookup by address here on purpose: the
 * relayer never hears whose address someone is about to send to. It can't swap keys either, a sender checks the
 * bundle against the hash in the address.
 *
 * A bundle says nothing about whose it is, and anyone may register any valid one. Kept one line per bundle in
 * `path`, appended, so a restart has them all again.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { addressOf, BUNDLE_SIZE, bundleFromText, bundleToText, decodeBundle, type Deployment, type RegistryAnswer } from "@swaptoad/sdk";

/** bundles per page, 1.7 kB each as base64 */
const PAGE = 500;
/** 20 000 bundles are 33 MB: plenty for the testnet, and a script filling it can't grow the file without end */
const MAX = Number(process.env.REGISTRY_MAX ?? 20_000);

export class RegistryRefused extends Error {}

export class Registry {
    private readonly path: string;
    private readonly bundles: string[] = [];
    private readonly seen = new Set<string>();

    constructor(path: string) {
        this.path = path;
        if (existsSync(path)) {
            for (const line of readFileSync(path, "utf8").split("\n")) {
                const t = line.trim();
                if (!t || this.seen.has(t)) continue;
                this.seen.add(t);
                this.bundles.push(t);
            }
        }
    }

    get size(): number {
        return this.bundles.length;
    }

    /** takes a bundle as base64url. Returns its address, the same whether it was new or not */
    register(text: unknown): { address: string } {
        if (typeof text !== "string" || text.length > 2 * BUNDLE_SIZE) throw new RegistryRefused("that isn't a toad address bundle");
        let bundle;
        try {
            bundle = decodeBundle(bundleFromText(text));
        } catch {
            throw new RegistryRefused("that isn't a toad address bundle");
        }
        // one spelling per bundle, whatever the phone sent
        const canon = bundleToText(bundle);
        if (!this.seen.has(canon)) {
            if (this.bundles.length >= MAX) throw new RegistryRefused("the address registry is full");
            mkdirSync(dirname(this.path), { recursive: true });
            appendFileSync(this.path, `${canon}\n`, { mode: 0o600 });
            this.seen.add(canon);
            this.bundles.push(canon);
        }
        return { address: addressOf(bundle) };
    }

    answer(from: number): RegistryAnswer {
        const at = from >= 0 && from <= this.bundles.length ? from : 0;
        return { from: at, total: this.bundles.length, bundles: this.bundles.slice(at, at + PAGE) };
    }
}

/** next to the shop file. SHOP_DIR moves it too */
export function registryStatePath(shopPath: string, deployment: Deployment): string {
    return shopPath.replace(/[^/]+\.json$/, `registry-${deployment.chainId}-${deployment.contracts.gacha}.txt`);
}
