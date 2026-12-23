const SIDE = 400;

/**
 * Returns the 400 px thumbnail of a stored chat image, making it on first use
 *
 * The thumbnail lives in the folder `thumbs` beside the original and is never made twice: the model must receive the
 * same bytes in every request, or the prompt cache breaks. An image that already fits is returned as it is.
 * @param opts.path Absolute path of the stored original.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Absolute path of the stored original. */
    path: string;
}): Promise<{ image: Extract<types.tools.Content, { type: "image" }>; width: number; height: number; whole: boolean }> {
    const { basename, dirname, join } = await import("node:path");
    const { chmod, link, mkdir, unlink } = await import("node:fs/promises");
    const Image = (Bun as any).Image;
    const part = (bytes: Uint8Array, format: string, size: { width: number; height: number }) => ({ type: "image" as const, data: Buffer.from(bytes).toString("base64"), mimeType: `image/${format}`, width: size.width, height: size.height });
    const target = join(dirname(opts.path), "thumbs", basename(opts.path) + ".webp");
    const saved = async () => {
        const bytes = new Uint8Array(await Bun.file(target).arrayBuffer());
        const meta = await new Image(bytes).metadata();
        return { image: part(bytes, "webp", meta), width: meta.width, height: meta.height, whole: false };
    };
    if (await Bun.file(target).exists()) return await saved();
    const bytes = new Uint8Array(await Bun.file(opts.path).arrayBuffer());
    const meta = await new Image(bytes).metadata();
    if (meta.width * meta.height > 100_000_000) throw new Error(`image is too large to open: ${meta.width}×${meta.height}`);
    // A small photo stored sideways is not sent as it is: the thumbnail is written upright.
    if (Math.max(meta.width, meta.height) <= SIDE && bytes.length <= 200_000 && ["png", "jpeg", "gif", "webp"].includes(meta.format) && ctx.fns.images.orientation({ bytes }) === 1)
        return { image: part(bytes, meta.format, meta), width: meta.width, height: meta.height, whole: true };
    // Never enlarged: a small image comes here only to be written upright or in a format models take.
    const fits = Math.max(meta.width, meta.height) <= SIDE;
    const small = new Uint8Array(await (fits ? new Image(bytes) : new Image(bytes).resize(SIDE, SIDE, { fit: "inside" })).webp({ quality: 80 }).bytes());
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    const temp = `${target}.${crypto.randomUUID()}.tmp`;
    try {
        await Bun.write(temp, small);
        await chmod(temp, 0o600);
        // The first one made stays: everybody returns the stored bytes, also the one who lost the race.
        await link(temp, target).catch((error: any) => { if (error?.code !== "EEXIST") throw error; });
    } finally {
        await unlink(temp).catch(() => {});
    }
    return await saved();
}
