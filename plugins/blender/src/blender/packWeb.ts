import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";

/**
 * Compresses a .glb for the browser: colour textures only, as JPEG, and meshopt-packed geometry and animation.
 *
 * Bone, node and material names are kept. In three.js load it with GLTFLoader().setMeshoptDecoder(MeshoptDecoder).
 * Needs ffmpeg; gltfpack comes from npm on the first call. Normal, roughness and emissive maps are dropped, transparent
 * textures stay as they are.
 * @param opts.model Absolute path of the .glb.
 * @param opts.out Absolute path of the .glb to write.
 * @param opts.textureSize Longest texture side in pixels. @default 1024
 * @param opts.simplify Share of triangles to keep, 0..1; 1 keeps all. @default 1
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Absolute path of the .glb. */
    model: string;
    /** Absolute path of the .glb to write. */
    out: string;
    /** Longest texture side in pixels. @default 1024 */
    textureSize?: number;
    /** Share of triangles to keep, 0..1; 1 keeps all. @default 1 */
    simplify?: number;
}): Promise<{ path: string; before: number; bytes: number }> {
    const side = Math.floor(opts.textureSize ?? 1024), keep = opts.simplify ?? 1;
    if (!isAbsolute(opts.out) || opts.model === opts.out) throw new Error("blender.packWeb: out must be an absolute path different from model");
    if (!(side > 0) || !(keep > 0 && keep <= 1)) throw new Error("blender.packWeb: textureSize must be positive, simplify from 0 to 1");
    const { json: j, bin } = await ctx.fns.blender.readGlb({ path: opts.model });
    for (const m of j.materials ?? []) { for (const k of ["normalTexture", "occlusionTexture", "emissiveTexture", "extensions"]) delete m[k]; delete m.pbrMetallicRoughness?.metallicRoughnessTexture; }
    // drop textures and images nobody uses any more
    const slots = (j.materials ?? []).map((m: any) => m.pbrMetallicRoughness?.baseColorTexture).filter(Boolean);
    const clear = new Set((j.materials ?? []).filter((m: any) => m.alphaMode && m.alphaMode !== "OPAQUE").map((m: any) => m.pbrMetallicRoughness?.baseColorTexture?.index));
    const used = [...new Set<number>(slots.map((s: any) => s.index))], sources = [...new Set<number>(used.map(t => j.textures[t].source))];
    if (sources.some(s => s === undefined)) throw new Error("blender.packWeb: only PNG and JPEG textures are supported");
    const keepAlpha = new Set(used.filter(t => clear.has(t)).map(t => sources.indexOf(j.textures[t].source)));
    if (j.textures) j.textures = used.map(t => ({ ...j.textures[t], source: sources.indexOf(j.textures[t].source) }));
    if (j.images) j.images = sources.map(s => j.images[s]);
    for (const s of slots) s.index = used.indexOf(s.index);
    for (const k of ["textures", "images"]) if (j[k] && !j[k].length) delete j[k];
    const dir = await mkdtemp(join(tmpdir(), "hyper-pack-"));
    const run = async (cmd: string[]) => {
        const p = Bun.spawn(cmd, { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
        const [o, e, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
        if (code) throw new Error(`blender.packWeb: ${cmd[0]!.split("/").pop()} failed: ${(e || o).slice(-600)}`);
    };
    try {
        const views = (j.bufferViews ?? []).map((v: any) => bin.slice(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength));
        for (const [i, image] of (j.images ?? []).entries()) {
            if (image.bufferView === undefined || keepAlpha.has(i)) continue;
            const from = join(dir, `${i}.in`), to = join(dir, `${i}.jpg`);
            await Bun.write(from, views[image.bufferView]);
            await run(["ffmpeg", "-v", "error", "-y", "-i", from, "-vf", `scale=w='min(${side},iw)':h='min(${side},ih)':force_original_aspect_ratio=decrease`, "-q:v", "5", "-frames:v", "1", to]);
            views[image.bufferView] = new Uint8Array(await Bun.file(to).arrayBuffer()); image.mimeType = "image/jpeg";
        }
        let length = 0; const parts: [number, Uint8Array][] = [];
        views.forEach((d: Uint8Array, i: number) => { length += (4 - length % 4) % 4; Object.assign(j.bufferViews[i], { buffer: 0, byteOffset: length, byteLength: d.length }); parts.push([length, d]); length += d.length; });
        const all = new Uint8Array(length); for (const [at, d] of parts) all.set(d, at);
        const slim = join(dir, "slim.glb"); await ctx.fns.blender.writeGlb({ path: slim, json: j, bin: all });
        await mkdir(dirname(opts.out), { recursive: true });
        const local = Bun.which("gltfpack");
        await run([...(local ? [local] : [process.execPath, "x", "--bun", "gltfpack@1.3.0"]), "-i", slim, "-o", opts.out, "-c", "-kn", "-km", ...(keep < 1 ? ["-si", String(keep)] : [])]);
        return { path: opts.out, before: Bun.file(opts.model).size, bytes: Bun.file(opts.out).size };
    } finally { await rm(dir, { recursive: true, force: true }); }
}
