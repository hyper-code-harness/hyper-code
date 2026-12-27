/**
 * Reads a .glb file into its glTF JSON and binary chunk.
 *
 * Low-level helper for mergeClips and packWeb; also handy to look at bones, clips and textures of a model.
 * @param opts.path Absolute path of the .glb file.
 */
export default async function (_ctx: Context, _session: Session | null, opts: {
    /** Absolute path of the .glb file. */
    path: string;
}): Promise<{ json: any; bin: Uint8Array }> {
    const file = Bun.file(opts.path);
    if (!(await file.exists())) throw new Error(`blender.readGlb: file not found: ${opts.path}`);
    const buf = await file.arrayBuffer(), view = new DataView(buf);
    if (buf.byteLength < 20 || view.getUint32(0, true) !== 0x46546c67) throw new Error(`blender.readGlb: not a glb file: ${opts.path}`);
    const n = view.getUint32(12, true), at = 20 + n;
    const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, n)));
    const bin = at + 8 <= buf.byteLength ? new Uint8Array(buf, at + 8, view.getUint32(at, true)) : new Uint8Array(0);
    return { json, bin };
}
