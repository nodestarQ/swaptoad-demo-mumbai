/**
 * Rate limits per client IP, token buckets: `perMinute` tokens refill evenly, a burst can use up to `burst`. Enough to
 * keep one phone (or one script) from draining the sponsor wallet or the RPC quota, generous for a person at a booth.
 *
 * Behind Caddy every request comes from 127.0.0.1, so with TRUST_PROXY=1 the first X-Forwarded-For entry counts.
 */
import type { IncomingMessage } from "node:http";

type Bucket = { tokens: number; at: number };

export function limiter(rules: Record<string, { perMinute: number; burst: number }>) {
    const buckets = new Map<string, Bucket>();
    // forget idle clients now and then, the map would only grow otherwise
    setInterval(() => {
        const old = Date.now() - 10 * 60_000;
        for (const [k, b] of buckets) if (b.at < old) buckets.delete(k);
    }, 60_000).unref();

    return function allow(rule: string, ip: string, cost = 1): boolean {
        const r = rules[rule];
        if (!r) return true;
        const key = `${rule}:${ip}`;
        const now = Date.now();
        const b = buckets.get(key) ?? { tokens: r.burst, at: now };
        b.tokens = Math.min(r.burst, b.tokens + ((now - b.at) / 60_000) * r.perMinute);
        b.at = now;
        buckets.set(key, b);
        if (b.tokens < cost) return false;
        b.tokens -= cost;
        return true;
    };
}

export function clientIp(req: IncomingMessage): string {
    if (process.env.TRUST_PROXY === "1") {
        const fwd = req.headers["x-forwarded-for"];
        const first = (Array.isArray(fwd) ? fwd[0] : fwd)?.split(",")[0]?.trim();
        if (first) return first;
    }
    return req.socket.remoteAddress ?? "?";
}
