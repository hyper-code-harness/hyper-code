/**
 * Builds what a model gets instead of an image a person attached: its name, size and path, and a small thumbnail
 *
 * The agent decides itself whether to open the path with read, whole or in part. Used by attachments.resolveContent;
 * the text depends only on the stored file and the chat's machine, so it stays the same in every request.
 * @param opts.path Absolute path of the stored original.
 * @param opts.fileName Name the person gave the file.
 * @param opts.bytes Size of the original in bytes.
 * @param opts.width Width of the original in pixels.
 * @param opts.height Height of the original in pixels.
 * @param opts.index Number of the image inside its message, from 1.
 * @param opts.remote The chat works on another machine, so the path is marked as local. @default false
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
    /** The chat works on another machine, so the path is marked as local. @default false */
    remote?: boolean;
}): Promise<{ parts: types.tools.Content[] }> {
    const thumb = await ctx.fns.images.thumb({ path: opts.path });
    const weight = opts.bytes >= 1_000_000 ? `${(opts.bytes / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(opts.bytes / 1000))} KB`;
    // Nothing more on purpose: hints about sizes, prices and images.ask did not make any model read better (docs/images.md).
    const text = `[Image ${opts.index}] ${opts.fileName} · ${opts.width}×${opts.height} · ${weight}\nPath: ${opts.path}${opts.remote ? " (host: local)" : ""}`;
    return { parts: [{ type: "text", text }, thumb.image] };
}
