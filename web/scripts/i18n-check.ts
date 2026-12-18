/**
 * pnpm i18n: every t('...') in src with a fixed English text, checked against lib/i18n/zh. Lists what has no Chinese,
 * and Chinese that no t() asks for anymore (with --unused). Exit 1 if anything is missing
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const root = new URL("../src/", import.meta.url).pathname;
const files: string[] = [];
const walk = (d: string) => {
    for (const f of readdirSync(d)) {
        const p = join(d, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(svelte|ts)$/.test(f) && !p.includes("/i18n")) files.push(p);
    }
};
walk(root);

const zhDir = join(root, "lib/i18n/zh");
const zh: Record<string, string> = {};
for (const f of readdirSync(zhDir).filter((f) => f.endsWith(".ts") && f !== "index.ts")) {
    Object.assign(zh, (await import(join(zhDir, f))).default);
}

// t('..'), t("..") and t(`..`) without ${}: the first argument up to its closing quote
const re = /\bt\(\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1/g;
const used = new Map<string, string>();
for (const f of files) {
    const src = readFileSync(f, "utf8");
    for (const m of src.matchAll(re)) {
        if (m[1] === "`" && m[2].includes("${")) {
            console.log(`dynamic t(\`...\${}\`) in ${f.slice(root.length)}: ${m[2].slice(0, 60)}`);
            continue;
        }
        const key = m[2].replace(/\\(['"`\\])/g, "$1").replace(/\\n/g, "\n");
        if (!used.has(key)) used.set(key, f.slice(root.length));
    }
}
const missing = [...used].filter(([k]) => zh[k] === undefined);
for (const [k, f] of missing) console.log(`missing  ${f}: ${JSON.stringify(k)}`);
// placeholders must match
for (const [k] of used) {
    const v = zh[k];
    if (v === undefined) continue;
    const a = [...k.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join();
    const b = [...v.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join();
    if (a !== b) console.log(`placeholders differ: ${JSON.stringify(k)} -> ${JSON.stringify(v)}`);
}
if (process.argv.includes("--unused")) for (const k of Object.keys(zh)) if (!used.has(k)) console.log(`unused   ${JSON.stringify(k)}`);
console.log(`${used.size} strings, ${missing.length} without Chinese`);
process.exit(missing.length ? 1 : 0);
