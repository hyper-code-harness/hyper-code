import { mkdir } from "node:fs/promises";
import { dirname, isAbsolute } from "node:path";

/**
 * Writes glTF JSON and one binary chunk as a .glb file.
 *
 * Counterpart of blender.readGlb: pads both chunks and sets the buffer length.
 * @param opts.path Absolute destination path; parent folders are created.
 * @param opts.json glTF JSON.
 * @param opts.bin Binary chunk that the buffer views point into.
 */
export default async function (_ctx: Context, _session: Session | null, opts: {
    /** Absolute destination path; parent folders are created. */
    path: string;
    /** glTF JSON. */
    json: any;
    /** Binary chunk that the buffer views point into. */
    bin: Uint8Array;
}): Promise<{ path: string; bytes: number }> {
    if (!isAbsolute(opts.path)) throw new Error("blender.writeGlb: path must be absolute");
    const pad = (n: number) => (4 - n % 4) % 4;
    const binLength = opts.bin.length + pad(opts.bin.length);
    const text = new TextEncoder().encode(JSON.stringify({ ...opts.json, buffers: [{ byteLength: binLength }] }));
    const textLength = text.length + pad(text.length), out = new Uint8Array(28 + textLength + binLength), view = new DataView(out.buffer);
    [0x46546c67, 2, out.length, textLength, 0x4e4f534a].forEach((v, i) => view.setUint32(i * 4, v, true));
    out.fill(0x20, 20, 20 + textLength); out.set(text, 20);
    view.setUint32(20 + textLength, binLength, true); view.setUint32(24 + textLength, 0x004e4942, true);
    out.set(opts.bin, 28 + textLength);
    await mkdir(dirname(opts.path), { recursive: true });
    await Bun.write(opts.path, out);
    return { path: opts.path, bytes: out.length };
}
