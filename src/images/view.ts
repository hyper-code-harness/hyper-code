/**
 * Prepares an image file for a model: whole, as a smaller copy, or a part cut from the original
 *
 * Returns the image part plus a caption that names the file, both sizes and the scale, so the agent can turn what it
 * sees into pixels of the original for the next crop. Without size and crop the original bytes are returned; only an
 * image over the 4.5 MB request limit is shrunk to 2000 px instead of failing. A phone photo stored sideways is
 * written upright in every case, so coordinates are those of the picture as people see it.
 * @param opts.path Absolute path of a local image.
 * @param opts.size Longest side of the returned copy in pixels; an image is never enlarged. @minimum 50 @maximum 4000
 * @param opts.crop Part to cut out, in pixels of the original, or of the copy whose longest side is crop.of; it is trimmed to the image borders.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Absolute path of a local image. */
    path: string;
    /** Longest side of the returned copy in pixels; an image is never enlarged. @minimum 50 @maximum 4000 */
    size?: number;
    /** Part to cut out, in pixels of the original, or of the copy whose longest side is crop.of; it is trimmed to the image borders. */
    crop?: types.images.Rect;
}): Promise<{ image: Extract<types.tools.Content, { type: "image" }>; caption: string; width: number; height: number; original: { width: number; height: number } }> {
    const { basename } = await import("node:path");
    const file = Bun.file(opts.path);
    if (!await file.exists()) throw new Error(`image not found: ${opts.path}`);
    if (file.size > 100 * 1024 * 1024) throw new Error("image file is over 100 MB");
    const size = opts.size === undefined ? undefined : Math.floor(Number(opts.size));
    if (size !== undefined && !(size >= 50 && size <= 4000)) throw new Error("image size must be between 50 and 4000 pixels");
    const Image = (Bun as any).Image;
    const LIMIT = 4.5 * 1024 * 1024;
    let bytes: Uint8Array = new Uint8Array(await file.arrayBuffer());
    const read = async (b: Uint8Array): Promise<{ width: number; height: number; format: string }> => {
        try { return await new Image(b).metadata(); } catch { throw new Error("unsupported image (expected PNG, JPEG, GIF, or WebP)"); }
    };
    const meta = await read(bytes);
    const original = { width: meta.width, height: meta.height };
    if (original.width * original.height > 100_000_000) throw new Error(`image is too large to open: ${original.width}×${original.height}`);
    let shown = original, format = meta.format, part = "";
    if (opts.crop) {
        if (original.width * original.height > 50_000_000) throw new Error(`cannot cut a part out of an image over 50 megapixels (${original.width}×${original.height}); open it with size`);
        const of = opts.crop.of === undefined ? undefined : Number(opts.crop.of);
        if (of !== undefined && !(of >= 50)) throw new Error("crop.of is the longest side of the copy the numbers were measured on, at least 50 pixels");
        // A copy is never enlarged, so a side above the original's means the original itself.
        const k = of === undefined ? 1 : Math.max(1, Math.max(original.width, original.height) / of);
        const x = Math.floor(Number(opts.crop.x) * k), y = Math.floor(Number(opts.crop.y) * k);
        const right = Math.min(original.width, Math.ceil((Number(opts.crop.x) + Number(opts.crop.width)) * k)), bottom = Math.min(original.height, Math.ceil((Number(opts.crop.y) + Number(opts.crop.height)) * k));
        const crop = { x: Math.max(0, x), y: Math.max(0, y), width: right - Math.max(0, x), height: bottom - Math.max(0, y) };
        if (!(crop.width >= 1 && crop.height >= 1)) throw new Error(`crop is outside the image: it is ${original.width}×${original.height}, and x, y, width, height are pixels of the original unless crop.of names a smaller copy`);
        // Unpacked pixels take hundreds of megabytes: one cut at a time in the whole process.
        const state: any = ((ctx.state as any).images ??= {});
        const source = bytes;
        const cut = Promise.resolve(state.crop).then(async () => await ctx.fns.images.crop({ png: new Uint8Array(await new Image(source).png().bytes()), crop }));
        state.crop = cut.catch(() => {});
        bytes = await cut;
        shown = { width: crop.width, height: crop.height };
        format = "png";
        part = ` · part x ${crop.x}, y ${crop.y}, ${crop.width}×${crop.height}`;
    }
    const whole = shown;
    const encoded = (b: Uint8Array) => Math.ceil(b.length / 3) * 4;
    const known = ["png", "jpeg", "gif", "webp"].includes(format);
    const side = size ?? (encoded(bytes) > LIMIT || !known ? 2000 : undefined);
    if (side !== undefined && (Math.max(shown.width, shown.height) > side || encoded(bytes) > LIMIT || !known)) {
        const small = () => { const image = new Image(bytes); return Math.max(shown.width, shown.height) > side ? image.resize(side, side, { fit: "inside" }) : image; };
        let next = new Uint8Array(format === "jpeg" ? await small().jpeg({ quality: 85 }).bytes() : await small().png().bytes());
        format = format === "jpeg" ? "jpeg" : "png";
        if (encoded(next) > LIMIT) { next = new Uint8Array(await small().jpeg({ quality: 80 }).bytes()); format = "jpeg"; }
        bytes = next;
        const made = await read(bytes);
        shown = { width: made.width, height: made.height };
    }
    else if (format === "jpeg" && !opts.crop && ctx.fns.images.orientation({ bytes }) !== 1) {
        // A phone photo stores its pixels sideways with a note how to turn them. The caption and crop count upright
        // pixels, so the bytes are written upright too: a reader that ignores the note would see another picture.
        let next = new Uint8Array(await new Image(bytes).jpeg({ quality: 90 }).bytes());
        if (encoded(next) > LIMIT) next = new Uint8Array(await new Image(bytes).jpeg({ quality: 80 }).bytes());
        bytes = next;
    }
    if (encoded(bytes) > LIMIT) throw new Error("image exceeds the 4.5 MB inline limit; ask for a smaller size");
    const scale = whole.width / shown.width;
    const caption = `${basename(opts.path)} · original ${original.width}×${original.height}${part}`
        + (scale > 1.001 ? ` · shown ${shown.width}×${shown.height}, 1 px here = ${Number(scale.toFixed(3))} px of the original` : "");
    return { image: { type: "image", data: Buffer.from(bytes).toString("base64"), mimeType: `image/${format}`, ...shown }, caption, ...shown, original };
}
