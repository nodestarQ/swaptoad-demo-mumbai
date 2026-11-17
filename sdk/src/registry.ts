/**
 * The toad address registry on the relayer, see relayer/src/registry.ts. A phone registers its bundle once and
 * downloads all of them to send: the relayer can't tell whose address someone looks up, and a bundle it hands out
 * gets checked against the address (findBundle), so it can't swap in keys of its own.
 */
import { decodeBundle, encodeBundle, findBundle, bundleFromText, bundleToText, type Bundle } from "./address.ts";

export type RegistryAnswer = { from: number; total: number; bundles: string[] };

export type Registry = {
    /** puts our bundle up. Again is fine, the relayer keeps one copy */
    register(bundle: Bundle): Promise<void>;
    /** the bundle for `address`, null when nobody registered it */
    lookup(address: string): Promise<Bundle | null>;
};

export function httpRegistry(baseUrl: string): Registry {
    // the downloaded part: only what's new goes over the wire on the next lookup
    const known: Uint8Array[] = [];
    let pulling: Promise<void> | null = null;
    const pull = async () => {
        for (;;) {
            const res = await fetch(`${baseUrl}/registry?from=${known.length}`, { signal: AbortSignal.timeout(60_000) });
            const json = (await res.json().catch(() => ({}))) as RegistryAnswer & { error?: string };
            if (!res.ok) throw new Error(json.error ?? `the registry said ${res.status}`);
            // a relayer that started over with fewer: take it from the top
            if (json.from !== known.length) known.length = 0;
            for (const b of json.bundles) known.push(bundleFromText(b));
            if (known.length >= json.total || json.bundles.length === 0) return;
        }
    };
    return {
        async register(bundle) {
            // the same checks the relayer makes, before it goes anywhere
            decodeBundle(encodeBundle(bundle));
            const res = await fetch(`${baseUrl}/registry`, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ bundle: bundleToText(bundle) }),
            });
            if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `the registry said ${res.status}`);
        },
        async lookup(address) {
            // a typo fails here, before any download
            findBundle(address, []);
            await (pulling ??= pull().finally(() => (pulling = null)));
            return findBundle(address, known);
        },
    };
}
