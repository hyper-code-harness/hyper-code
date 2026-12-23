import { crc32, deflate, inflate } from "node:zlib";
import { promisify } from "node:util";

/**
 * Cuts a rectangle out of a PNG and returns it as a PNG
 *
 * Bun.Image cannot crop, macOS `sips` cuts the wrong place at offset 0,0 and ffmpeg is not everywhere, so the pixels
 * are copied here. Takes the 8-bit non-interlaced PNG that Bun.Image writes; images.view converts any other format
 * first. Gives the event loop a turn every 4 MB of pixels.
 * @param opts.png PNG bytes as written by Bun.Image.
 * @param opts.crop Rectangle in pixels; it must lie inside the image.
 */
export default async function (_ctx: Context, _session: Session | null, opts: {
    /** PNG bytes as written by Bun.Image. */
    png: Uint8Array;
    /** Rectangle in pixels; it must lie inside the image. */
    crop: types.images.Rect;
}): Promise<Uint8Array> {
    const src = Buffer.from(opts.png.buffer, opts.png.byteOffset, opts.png.byteLength);
    if (src.length < 33 || src.readUInt32BE(0) !== 0x89504e47) throw new Error("images.crop: not a PNG");
    let head: Buffer | null = null;
    const data: Buffer[] = [], keep: Buffer[] = [];
    for (let at = 8; at + 12 <= src.length;) {
        const size = src.readUInt32BE(at), type = src.toString("latin1", at + 4, at + 8), body = src.subarray(at + 8, at + 8 + size);
        if (type === "IHDR") head = body;
        else if (type === "IDAT") data.push(body);
        else if (type === "PLTE" || type === "tRNS") keep.push(chunk(type, body));
        at += 12 + size;
    }
    if (!head) throw new Error("images.crop: PNG has no header");
    const width = head.readUInt32BE(0), height = head.readUInt32BE(4);
    const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[head[9]!];
    if (head[8] !== 8 || !channels || head[12] !== 0) throw new Error("images.crop: unsupported PNG layout");
    const { x, y, width: w, height: h } = opts.crop;
    if (![x, y, w, h].every(Number.isInteger) || x < 0 || y < 0 || w < 1 || h < 1 || x + w > width || y + h > height)
        throw new Error(`images.crop: the rectangle must lie inside ${width}×${height}`);

    const stride = width * channels, expected = (stride + 1) * height;
    const raw = await promisify(inflate)(Buffer.concat(data), { maxOutputLength: expected }) as Buffer;
    if (raw.length !== expected) throw new Error("images.crop: damaged PNG");
    const pause = Math.max(1, Math.floor(4_000_000 / stride));
    const out = Buffer.alloc((w * channels + 1) * h);
    let above = Buffer.alloc(stride);
    for (let row = 0; row < y + h; row++) {
        const from = row * (stride + 1), filter = raw[from]!, line = raw.subarray(from + 1, from + 1 + stride);
        // Undo the row filter in place: every row is stored as a difference from its neighbours.
        if (filter === 1) for (let i = channels; i < stride; i++) line[i] = line[i]! + line[i - channels]!;
        else if (filter === 2) for (let i = 0; i < stride; i++) line[i] = line[i]! + above[i]!;
        else if (filter === 3) for (let i = 0; i < stride; i++) line[i] = line[i]! + (((i >= channels ? line[i - channels]! : 0) + above[i]!) >> 1);
        else if (filter === 4) for (let i = 0; i < stride; i++) {
            const a = i >= channels ? line[i - channels]! : 0, b = above[i]!, c = i >= channels ? above[i - channels]! : 0;
            const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
            line[i] = line[i]! + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
        }
        if (row >= y) line.copy(out, (row - y) * (w * channels + 1) + 1, x * channels, (x + w) * channels);
        above = line as any;
        if (row % pause === pause - 1) await new Promise<void>(resolve => setImmediate(resolve));
    }
    const header = Buffer.from(head);
    header.writeUInt32BE(w, 0);
    header.writeUInt32BE(h, 4);
    return new Uint8Array(Buffer.concat([src.subarray(0, 8), chunk("IHDR", header), ...keep, chunk("IDAT", await promisify(deflate)(out) as Buffer), chunk("IEND", Buffer.alloc(0))]));
}

function chunk(type: string, body: Buffer): Buffer {
    const out = Buffer.alloc(12 + body.length);
    out.writeUInt32BE(body.length, 0);
    out.write(type, 4, "latin1");
    body.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)) >>> 0, 8 + body.length);
    return out;
}
