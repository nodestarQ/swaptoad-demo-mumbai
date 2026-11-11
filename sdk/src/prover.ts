/**
 * bb.js UltraHonk, in the browser or node. The circuit is ~55k gates, so this is fine on a phone.
 * Threads need SharedArrayBuffer, which browsers only give cross-origin isolated pages (COOP + COEP headers,
 * see web/vite.config.ts). Without it bb.js runs single threaded, slower but it works
 */
import { Barretenberg, UltraHonkBackend } from "@aztec/bb.js";
import type { CompiledCircuit } from "@noir-lang/noir_js";
import type { Hex } from "viem";
import { prove } from "./proving.ts";
import type { CircuitInputs } from "./types.ts";
import type { Prover } from "./txs.ts";

export class BbProver implements Prover {
    private bb: Barretenberg;
    private backend: UltraHonkBackend;
    private circuit: CompiledCircuit;
    /** ms the last proof took, for the UI and for benchmarking phones */
    lastMs = 0;

    private constructor(bb: Barretenberg, circuit: CompiledCircuit) {
        this.bb = bb;
        this.circuit = circuit;
        this.backend = new UltraHonkBackend(circuit.bytecode, bb);
    }

    static async create({ threads }: { threads?: number } = {}): Promise<BbProver> {
        const { default: circuit } = await import("#circuit");
        const bb = await Barretenberg.new({ threads: threads ?? defaultThreads() });
        return new BbProver(bb, circuit as unknown as CompiledCircuit);
    }

    async prove(inputs: CircuitInputs): Promise<{ proof: Hex }> {
        const t = performance.now();
        const { proof } = await prove(this.backend, this.circuit, inputs);
        this.lastMs = Math.round(performance.now() - t);
        return { proof };
    }

    async destroy() {
        await this.bb.destroy();
    }
}

function defaultThreads(): number {
    const g = globalThis as { crossOriginIsolated?: boolean; navigator?: { hardwareConcurrency?: number } };
    const cores = g.navigator?.hardwareConcurrency ?? 4;
    // node has no crossOriginIsolated and doesn't need it
    if (g.crossOriginIsolated === false) return 1;
    return Math.max(1, Math.min(cores, 16));
}
