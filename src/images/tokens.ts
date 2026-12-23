/**
 * Estimates how many tokens an image costs in a request, by Claude's rule of 28×28 px patches
 *
 * Use to show an agent the price of a size before it opens an image, and to count images already in a context.
 * Measured on Opus 5.5 (2026-12): 800×500 is 525, 1200×750 is 1164, 2000×1250 is 3243. A larger picture is scaled
 * down by the provider, so the cost stops at 4784. Other providers count differently, but in the same order.
 * @param opts.width Width in pixels.
 * @param opts.height Height in pixels.
 */
export default function (_ctx: Context, _session: Session | null, opts: {
    /** Width in pixels. */
    width: number;
    /** Height in pixels. */
    height: number;
}): number {
    return Math.min(4784, Math.ceil(Math.max(1, opts.width) / 28) * Math.ceil(Math.max(1, opts.height) / 28));
}
