/**
 * Parse documented Brave rate-limit headers into bounded numeric window snapshots
 *
 * Reads only four documented X-RateLimit headers from the provider. Missing or malformed fields remain null. Vectors with mismatched lengths are not combined.
 * @param opts.headers Headers from a Brave Search HTTP response. All other headers are ignored.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Headers from a Brave Search HTTP response. All other headers are ignored. */
        headers: Headers;
    },
): Promise<Array<{ windowSeconds: number | null; limit: number | null; remaining: number | null; resetSeconds: number | null }>> {
    if (!(opts.headers instanceof Headers)) return [];
    const split = (name: string) => {
        const header = opts.headers.get(name);
        if (!header || header.length > 512) return [];
        const parts = header.split(',').map(p => p.trim());
        return parts.length <= 16 ? parts : [];
    };
    const integer = (value: string) => /^\d{1,12}$/.test(value) ? Number(value) : null;
    const policy = split('x-ratelimit-policy').map(part => {
        const match = /^(\d{1,12});\s*w=(\d{1,12})$/i.exec(part);
        return match && Number(match[2]) > 0 ? { limit: Number(match[1]), windowSeconds: Number(match[2]) } : null;
    });
    const limit = split('x-ratelimit-limit').map(integer);
    const remaining = split('x-ratelimit-remaining').map(integer);
    const reset = split('x-ratelimit-reset').map(integer);
    const size = (policy.some(v => v !== null) && policy.length) ||
        (limit.some(v => v !== null) && limit.length) ||
        (remaining.some(v => v !== null) && remaining.length) || reset.length;
    return Array.from({ length: size }, (_, i) => {
        const spec = policy.length === size ? policy[i] : null;
        const count = limit.length === size ? limit[i] ?? null : null;
        const agrees = spec == null || count == null || spec.limit === count;
        return {
            windowSeconds: agrees ? spec?.windowSeconds ?? null : null,
            limit: agrees ? count ?? spec?.limit ?? null : null,
            remaining: agrees && remaining.length === size ? remaining[i] ?? null : null,
            resetSeconds: agrees && reset.length === size ? reset[i] ?? null : null,
        };
    }).filter(v => Object.values(v).some(n => n !== null));
}
