const SIDE = 400;

/**
 * Returns the 400 px thumbnail of a stored chat image, making it on first use
 *
 * The thumbnail lives in the folder `thumbs` beside the original and is never made twice: the model must receive the
 * same bytes in every request, or the prompt cache breaks. An image that already fits is returned as it is.
 * @param opts.path Absolute path of the stored original.
 */
export default async function (_ctx: Context, _session: Session | null, opts: {
    /** Absolute path of the stored original. */
    path: string;
}): Promise<{ image: Extract<types.tools.Content, { type: "image" }>; width: number; height: number; whole: boolean }> {
    const { basename, dirname, join } = await import("node:path");
    const { mkdir, rename } = await import("node:fs/promises");
    const Image = (Bun as any).Image;
    const part = (bytes: Uint8Array, format: string) => ({ type: "image" as const, data: Buffer.from(bytes).toString("base64"), mimeType: `image/${format}` });
    const target = join(dirname(opts.path), "thumbs", basename(opts.path) + ".webp");
    const stored = Bun.file(target);
    if (await stored.exists()) {
        const bytes = new Uint8Array(await stored.arrayBuffer());
        const meta = await new Image(bytes).metadata();
        return { image: part(bytes, "webp"), width: meta.width, height: meta.height, whole: false };
    }
    const bytes = new Uint8Array(await Bun.file(opts.path).arrayBuffer());
    const meta = await new Image(bytes).metadata();
    if (Math.max(meta.width, meta.height) <= SIDE && bytes.length <= 200_000 && ["png", "jpeg", "gif", "webp"].includes(meta.format))
        return { image: part(bytes, meta.format), width: meta.width, height: meta.height, whole: true };
    const small = new Uint8Array(await new Image(bytes).resize(SIDE, SIDE, { fit: "inside" }).webp({ quality: 80 }).bytes());
    await mkdir(dirname(target), { recursive: true });
    const temp = `${target}.${crypto.randomUUID().slice(0, 8)}.tmp`;
    await Bun.write(temp, small);
    await rename(temp, target);
    const made = await new Image(small).metadata();
    return { image: part(small, "webp"), width: made.width, height: made.height, whole: false };
}
