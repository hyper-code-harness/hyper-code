/**
 * Lists phone and FaceTime call history synced to this Mac, newest first, with contact names.
 *
 * Direction (incoming/outgoing), status (answered/missed), duration and address per call.
 * Read-only.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Window start: duration ("30d") or ISO date. @default "30d" */
    since?: string;
    /** Maximum calls. @default 50 @minimum 1 @maximum 1000 */
    limit?: number;
    /** Only missed calls. @default false */
    missed?: boolean;
    /** Substring filter on number or contact name. */
    q?: string;
}): Promise<{ since: string; count: number; calls: Array<{ at: string; atLocal: string; direction: "incoming" | "outgoing"; status: "answered" | "missed" | "connected" | "not-connected"; durationSec: number; address: string | null; name: string | null; service: string }> }> {
    return await ctx.fns.apple.request({ path: "/calls", query: { since: opts.since, limit: opts.limit, missed: opts.missed ? "true" : undefined, q: opts.q } }) as any;
}
