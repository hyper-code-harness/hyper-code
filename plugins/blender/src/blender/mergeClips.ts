/**
 * Joins a rigged .glb with animation clips from other files that use the same bone names.
 *
 * For Meshy and Mixamo style files: one with the model and skeleton, others with bones only. Keeps bone rotations and
 * the movement of the root bone. Does not retarget: both files must be made for the same skeleton.
 * @param opts.model Absolute path of the rigged .glb.
 * @param opts.clips Clips to add; the first animation of every file is taken.
 * @param opts.out Absolute path of the .glb to write.
 * @param opts.travel Share of the sideways movement of the root to keep, 0..1; below 1 the clip is also centred. @default 1
 * @param opts.root End of the root bone's name. @default Hips
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Absolute path of the rigged .glb. */
    model: string;
    /** Clips to add; the first animation of every file is taken. */
    clips: { /** Absolute path of the .glb with the clip. */ file: string; /** Name of the clip in the result. */ name: string; /** Overrides travel for this clip. */ travel?: number }[];
    /** Absolute path of the .glb to write. */
    out: string;
    /** Share of the sideways movement of the root to keep, 0..1; below 1 the clip is also centred. @default 1 */
    travel?: number;
    /** End of the root bone's name. @default Hips */
    root?: string;
}): Promise<{ path: string; bytes: number; clips: { name: string; seconds: number; bones: number; missing: string[] }[] }> {
    if (!opts.clips?.length) throw new Error("blender.mergeClips: no clips given");
    const { json: J, bin } = await ctx.fns.blender.readGlb({ path: opts.model });
    if (!J.skins?.length) throw new Error("blender.mergeClips: the model has no skeleton");
    const ids = new Map<string, number>(J.nodes.map((n: any, i: number) => [n.name, i])), parts: Uint8Array[] = [bin], done = [];
    let length = bin.length;
    const append = (d: Uint8Array) => { const gap = (4 - length % 4) % 4; if (gap) parts.push(new Uint8Array(gap)); length += gap; const at = length; parts.push(d); length += d.length; return at; };
    const put = (v: Float32Array, size: number) => {
        const min = Array(size).fill(Infinity), max = Array(size).fill(-Infinity);
        v.forEach((x, i) => { const k = i % size; min[k] = Math.min(min[k], x); max[k] = Math.max(max[k], x); });
        J.bufferViews.push({ buffer: 0, byteOffset: append(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)), byteLength: v.byteLength });
        J.accessors.push({ bufferView: J.bufferViews.length - 1, componentType: 5126, count: v.length / size, type: ({ 1: "SCALAR", 3: "VEC3", 4: "VEC4" } as any)[size], min, max });
        return J.accessors.length - 1;
    };
    J.animations ??= [];
    for (const clip of opts.clips) {
        const { json: j, bin: b } = await ctx.fns.blender.readGlb({ path: clip.file }), a = j.animations?.[0], travel = clip.travel ?? opts.travel ?? 1;
        if (!a) throw new Error(`blender.mergeClips: no animation in ${clip.file}`);
        if (!(travel >= 0 && travel <= 1)) throw new Error("blender.mergeClips: travel must be from 0 to 1");
        const read = (i: number) => {
            const c = j.accessors[i], v = j.bufferViews[c.bufferView], size = ({ SCALAR: 1, VEC3: 3, VEC4: 4 } as any)[c.type];
            if (c.componentType !== 5126 || v.byteStride && v.byteStride !== size * 4 || j.extensionsRequired?.length) throw new Error(`blender.mergeClips: ${clip.file} is compressed, use the original file`);
            const at = b.byteOffset + (v.byteOffset ?? 0) + (c.byteOffset ?? 0);
            return new Float32Array(b.buffer.slice(at, at + c.count * size * 4) as ArrayBuffer);
        };
        const samplers: any[] = [], channels: any[] = [], times = new Map<number, number>(), missing = new Set<string>(), bones = new Set<string>(); let seconds = 0;
        for (const c of a.channels) {
            const name: string = j.nodes[c.target.node].name, node = ids.get(name), path = c.target.path, s = a.samplers[c.sampler];
            if (node === undefined) { missing.add(name); continue; }
            if (path !== "rotation" && !(path === "translation" && name.endsWith(opts.root ?? "Hips"))) continue;
            const v = read(s.output);
            if (path === "translation" && travel < 1) for (const k of [0, 2]) {
                let lo = Infinity, hi = -Infinity; for (let i = k; i < v.length; i += 3) { lo = Math.min(lo, v[i]!); hi = Math.max(hi, v[i]!); }
                for (let i = k; i < v.length; i += 3) v[i] = (v[i]! - (lo + hi) / 2) * travel;
            }
            if (!times.has(s.input)) { const t = read(s.input), t0 = t[0]!; for (let i = 0; i < t.length; i++) t[i]! -= t0; seconds = Math.max(seconds, t[t.length - 1]!); times.set(s.input, put(t, 1)); }
            samplers.push({ input: times.get(s.input), output: put(v, path === "rotation" ? 4 : 3), interpolation: s.interpolation ?? "LINEAR" });
            channels.push({ sampler: samplers.length - 1, target: { node, path } }); bones.add(name);
        }
        if (!channels.length) throw new Error(`blender.mergeClips: bones of ${clip.file} do not match the model`);
        J.animations.push({ name: clip.name, samplers, channels });
        done.push({ name: clip.name, seconds: Math.round(seconds * 1000) / 1000, bones: bones.size, missing: [...missing] });
    }
    const all = new Uint8Array(length); let at = 0; for (const p of parts) { all.set(p, at); at += p.length; }
    return { ...(await ctx.fns.blender.writeGlb({ path: opts.out, json: J, bin: all })), clips: done };
}
