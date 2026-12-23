/**
 * Builds what a model gets instead of an image a person attached: a description and a small thumbnail
 *
 * The agent sees the name, the path, the size and what opening the image costs, and decides itself whether to open it
 * whole, cut out a part, or ask a separate request. Used by attachments.resolveContent; the text depends only on the
 * stored file, so it stays the same in every request.
 * @param opts.path Absolute path of the stored original.
 * @param opts.fileName Name the person gave the file.
 * @param opts.bytes Size of the original in bytes.
 * @param opts.width Width of the original in pixels.
 * @param opts.height Height of the original in pixels.
 * @param opts.index Number of the image inside its message, from 1.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Absolute path of the stored original. */
    path: string;
    /** Name the person gave the file. */
    fileName: string;
    /** Size of the original in bytes. */
    bytes: number;
    /** Width of the original in pixels. */
    width: number;
    /** Height of the original in pixels. */
    height: number;
    /** Number of the image inside its message, from 1. */
    index: number;
}): Promise<{ parts: types.tools.Content[]; whole: boolean }> {
    const thumb = await ctx.fns.images.thumb({ path: opts.path });
    const long = Math.max(opts.width, opts.height);
    const cost = (side: number) => ctx.fns.images.tokens({ width: Math.round(opts.width * side / long), height: Math.round(opts.height * side / long) });
    const sizes = [800, 1200, 2000].filter(side => side < long).map(side => `size ${side} ≈ ${cost(side)} tokens`);
    if (long <= 2576) sizes.push(`original ≈ ${cost(long)} tokens`);
    const weight = opts.bytes >= 1_000_000 ? `${(opts.bytes / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(opts.bytes / 1000))} KB`;
    const text = `[Image ${opts.index}] ${opts.fileName} · ${opts.width}×${opts.height} · ${weight}\nPath: ${opts.path}\n`
        + (thumb.whole ? "Shown below in full." : `Below is only a ${thumb.width}×${thumb.height} thumbnail. To open it: ${sizes.join(", ")}.`);
    return { parts: [{ type: "text", text }, thumb.image], whole: thumb.whole };
}
