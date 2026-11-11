/**
 * The side quest survey: what people miss in privacy tools like Warptoad, and how they feel about fully private
 * NFT and token swaps. The answers go onchain as they are (`SwaptoadGacha.completeSurvey`), so this file is both the
 * questionnaire and the codec the staff page decodes with.
 *
 * Encoding, all in one bytes value:
 *   u8 version, then one entry per question, in order:
 *   one, scale  u8 option index
 *   many        u16 bitmask of option indexes
 *   text        u8 length + utf8 bytes, 0 for skipped
 *
 * Questions can change between events: bump `version` and keep the old survey in SURVEYS, so older answers still
 * decode.
 */
import { bytesToHex, hexToBytes, type Hex } from "viem";

export type Option = { emoji: string; label: string };
export type Question =
    | { id: string; kind: "one"; q: string; options: Option[] }
    | { id: string; kind: "many"; q: string; max: number; options: Option[] }
    | { id: string; kind: "scale"; q: string; low: string; high: string; options: Option[] }
    | { id: string; kind: "text"; q: string; max: number; placeholder: string };

/** per question: an option index, a list of them, text, or null for a skipped text */
export type Answer = number | number[] | string | null;
export type Survey = { version: number; questions: Question[] };

const scale = (emojis: string[]): Option[] => emojis.map((emoji, i) => ({ emoji, label: String(i + 1) }));

export const SURVEY: Survey = {
    version: 1,
    questions: [
        {
            id: "vibe",
            kind: "scale",
            q: "Fully private NFT and token swaps. Gut feeling?",
            low: "sketchy",
            high: "finally",
            options: scale(["😬", "🤨", "😐", "🙂", "🤩"]),
        },
        {
            id: "visibility",
            kind: "one",
            q: "Who should be able to see what's in your wallet?",
            options: [
                { emoji: "🙈", label: "Nobody" },
                { emoji: "🤝", label: "Only who I trade with" },
                { emoji: "👯", label: "People I pick" },
                { emoji: "📢", label: "Everyone, I'm an open book" },
            ],
        },
        {
            id: "bundle",
            kind: "one",
            q: "How many NFTs should fit into one shielded swap?",
            options: [
                { emoji: "1️⃣", label: "One for one is plenty" },
                { emoji: "3️⃣", label: "Up to 3" },
                { emoji: "🔟", label: "Up to 10" },
                { emoji: "♾️", label: "As many as I want" },
            ],
        },
        {
            id: "nft_token_use",
            kind: "scale",
            q: "Swapping NFTs for tokens privately, like a card for USDC. How often would you use it?",
            low: "never",
            high: "all the time",
            options: scale(["🙅", "🤏", "🙂", "👍", "🔁"]),
        },
        {
            id: "nft_token_fee",
            kind: "one",
            q: "For private NFT ↔ token swaps, what fee per trade would you pay?",
            options: [
                { emoji: "🙅", label: "Nothing, it has to be free" },
                { emoji: "🪙", label: "Up to 0.05% (5 bps)" },
                { emoji: "💵", label: "Up to 0.1% (10 bps)" },
                { emoji: "💶", label: "Up to 0.3% (30 bps)" },
                { emoji: "💰", label: "Up to 1% (100 bps)" },
            ],
        },
        {
            id: "tokens",
            kind: "many",
            q: "What would you swap privately? Pick up to 3",
            max: 3,
            options: [
                { emoji: "💎", label: "ETH" },
                { emoji: "💵", label: "Stablecoins" },
                { emoji: "🐸", label: "Memecoins" },
                { emoji: "🗳️", label: "Governance tokens" },
                { emoji: "🖼️", label: "NFTs from other collections" },
                { emoji: "🎟️", label: "Event points and tickets" },
            ],
        },
        {
            id: "missing",
            kind: "many",
            q: "What's missing in privacy tools today? Pick up to 3",
            max: 3,
            options: [
                { emoji: "📱", label: "Good mobile apps" },
                { emoji: "🧭", label: "Simple UX" },
                { emoji: "⛽", label: "Low fees" },
                { emoji: "🔌", label: "Support in my wallet" },
                { emoji: "🌉", label: "Cross-chain" },
                { emoji: "🧾", label: "Proving I'm clean when asked" },
                { emoji: "💾", label: "Easy backups" },
                { emoji: "⚡", label: "Faster proofs" },
            ],
        },
        {
            id: "blockers",
            kind: "many",
            q: "What keeps you from using them? Pick up to 3",
            max: 3,
            options: [
                { emoji: "🤯", label: "Too complicated" },
                { emoji: "🚩", label: "Looking suspicious" },
                { emoji: "⚖️", label: "Legal worries" },
                { emoji: "💸", label: "Fees" },
                { emoji: "🦗", label: "Nobody I know uses them" },
                { emoji: "🔍", label: "Trusting the code" },
                { emoji: "😌", label: "I don't need privacy" },
            ],
        },
        {
            id: "proof_wait",
            kind: "one",
            q: "Your phone is making a proof. How long will you wait?",
            options: [
                { emoji: "⚡", label: "Under 5 seconds" },
                { emoji: "☕", label: "5 to 15 seconds" },
                { emoji: "🍿", label: "Up to 30 seconds" },
                { emoji: "🧘", label: "A minute is fine" },
            ],
        },
        {
            id: "disclosure",
            kind: "scale",
            q: "Proving you own something without showing what. How useful is that to you?",
            low: "useless",
            high: "must have",
            options: scale(["🥱", "🤔", "🙂", "🙌", "🔐"]),
        },
        {
            id: "cross_chain",
            kind: "scale",
            q: "Private swaps between chains, L2 to L2. How much do you care?",
            low: "meh",
            high: "need it",
            options: scale(["🥱", "😶", "🙂", "😍", "🔥"]),
        },
        {
            id: "wish",
            kind: "text",
            q: "One wish for Warptoad. Go.",
            max: 140,
            placeholder: "optional, 140 characters",
        },
    ],
};

/** every survey this app has shipped, by version, so old answers keep decoding */
export const SURVEYS: Record<number, Survey> = { [SURVEY.version]: SURVEY };

export function encodeAnswers(answers: Answer[], survey: Survey = SURVEY): Hex {
    if (answers.length !== survey.questions.length) throw new Error("one answer per question");
    const out: number[] = [survey.version];
    survey.questions.forEach((q, i) => {
        const a = answers[i];
        if (q.kind === "text") {
            const bytes = new TextEncoder().encode(typeof a === "string" ? a.trim().slice(0, q.max) : "").slice(0, 255);
            out.push(bytes.length, ...bytes);
        } else if (q.kind === "many") {
            const picks = Array.isArray(a) ? a : [];
            if (picks.length > q.max) throw new Error(`at most ${q.max} picks for "${q.id}"`);
            const mask = picks.reduce((m, n) => m | (1 << n), 0);
            out.push(mask >> 8, mask & 0xff);
        } else {
            if (typeof a !== "number" || a < 0 || a >= q.options.length) throw new Error(`no answer for "${q.id}"`);
            out.push(a);
        }
    });
    return bytesToHex(new Uint8Array(out));
}

export function decodeAnswers(hex: Hex): { survey: Survey; answers: Answer[] } {
    const b = hexToBytes(hex);
    const survey = SURVEYS[b[0]];
    if (!survey) throw new Error(`unknown survey version ${b[0]}`);
    let at = 1;
    const answers = survey.questions.map((q): Answer => {
        if (q.kind === "text") {
            const n = b[at++];
            const text = new TextDecoder().decode(b.slice(at, at + n));
            at += n;
            return n ? text : null;
        }
        if (q.kind === "many") {
            const mask = (b[at] << 8) | b[at + 1];
            at += 2;
            return q.options.map((_, i) => i).filter((i) => mask & (1 << i));
        }
        return b[at++];
    });
    return { survey, answers };
}

/** an answer as words, for tables and exports */
export function answerText(q: Question, a: Answer): string {
    if (q.kind === "text") return typeof a === "string" ? a : "";
    if (q.kind === "many") return (Array.isArray(a) ? a : []).map((i) => q.options[i]?.label ?? "?").join("; ");
    if (typeof a !== "number") return "";
    return q.kind === "scale" ? String(a + 1) : (q.options[a]?.label ?? "?");
}
