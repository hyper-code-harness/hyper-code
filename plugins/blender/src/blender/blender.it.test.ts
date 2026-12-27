import { test, expect, describe, afterAll } from "bun:test";
import { testCtx } from "../../../../src/$test";
import { mkdir, rm } from "node:fs/promises";

const dir = `${process.cwd()}/.test-tmp/blender-${process.pid}`;
const installed = !!Bun.which("blender") || await Bun.file("/Applications/Blender.app/Contents/MacOS/Blender").exists();
const mk = async () => { await mkdir(dir, { recursive: true }); return await testCtx({ env: { PROCS_PLUGINS: "./plugins" } }) as any; };
afterAll(() => rm(dir, { recursive: true, force: true }));

test("run refuses bad input before starting Blender", async () => {
    const ctx = await mk();
    expect(ctx.fns.blender.run({})).rejects.toThrow("exactly one");
    expect(ctx.fns.blender.run({ script: "1", save: "x.blend" })).rejects.toThrow("absolute");
    expect(ctx.fns.blender.render({ blend: "/a.blend", out: "/a.gif" })).rejects.toThrow(".png or .mp4");
});

describe.skipIf(!installed)("with Blender", () => {
    test("a script gets ARGS and returns a result; a Python error is reported", async () => {
        const ctx = await mk();
        const r = await ctx.fns.blender.run({ script: "result({'n': ARGS['n'] + 1})", args: { n: 2 } });
        expect(r.result).toEqual({ n: 3 });
        expect(ctx.fns.blender.run({ script: "raise ValueError('boom')" })).rejects.toThrow("boom");
    }, 60_000);

    test("import puts a model on the floor at the asked height; it renders to png and mp4", async () => {
        const ctx = await mk();
        const obj = `${dir}/box.obj`, blend = `${dir}/box.blend`;
        await Bun.write(obj, "v 5 0 0\nv 7 0 0\nv 7 4 0\nv 5 4 0\nv 5 0 2\nv 7 0 2\nv 7 4 2\nv 5 4 2\nf 1 2 3 4\nf 5 6 7 8\nf 1 2 6 5\nf 4 3 7 8\n");
        const m = await ctx.fns.blender.importModel({ model: obj, save: blend, height: 2 });
        expect(m.size[2]).toBeCloseTo(2, 2);
        expect(ctx.fns.blender.render({ blend, out: `${dir}/none.png` })).rejects.toThrow("no active camera");
        await ctx.fns.blender.run({ blend, save: blend, script: "import bpy\nbpy.ops.object.camera_add(location=(0,-8,1), rotation=(1.57,0,0))\nbpy.context.scene.camera = bpy.context.object\nbpy.context.scene.frame_end = 3" });
        const png = await ctx.fns.blender.render({ blend, out: `${dir}/a.png`, width: 64, height: 64, samples: 1 });
        expect(png.bytes).toBeGreaterThan(0);
        const mp4 = await ctx.fns.blender.render({ blend, out: `${dir}/a.mp4`, width: 64, height: 64, samples: 1 });
        expect(mp4.frames).toBe(3);
        expect(await Bun.file(mp4.path).slice(4, 8).text()).toBe("ftyp");
    }, 120_000);

    test("export writes one clip and bakes a procedural colour, leaving the .blend alone", async () => {
        const ctx = await mk();
        const blend = `${dir}/anim.blend`, out = `${dir}/anim.glb`;
        await ctx.fns.blender.run({ save: blend, script: `
import bpy
c = bpy.data.objects['Cube']; bpy.ops.mesh.primitive_uv_sphere_add(); b = bpy.context.object
bpy.ops.mesh.primitive_plane_add(size=200)
for o in (c, b):
    for f in (1, 24): o.location.x = f; o.keyframe_insert('location', frame=f)
m = bpy.data.materials.new('checks'); m.use_nodes = True; t = m.node_tree
t.links.new(t.nodes.new('ShaderNodeTexChecker').outputs[0], next(n for n in t.nodes if n.type == 'BSDF_PRINCIPLED').inputs['Base Color'])
c.data.materials.clear(); c.data.materials.append(m)` });
        const before = Bun.file(blend).lastModified;
        const r = await ctx.fns.blender.exportModel({ blend, out, exclude: ["Plane"], textureSize: 64 });
        expect(r).toMatchObject({ meshes: 2, baked: ["Cube"] });
        expect(Bun.file(blend).lastModified).toBe(before);
        const b = await Bun.file(out).arrayBuffer();
        const gltf = JSON.parse(new TextDecoder().decode(new Uint8Array(b, 20, new DataView(b).getUint32(12, true))));
        expect(gltf.animations).toHaveLength(1);
        expect(gltf.animations[0].channels).toHaveLength(2);
        expect(gltf.materials.find((x: any) => x.name.startsWith("checks")).pbrMetallicRoughness.baseColorTexture).toBeDefined();
        expect(ctx.fns.blender.exportModel({ blend, out, exclude: ["Nope"] })).rejects.toThrow("no object named Nope");
    }, 120_000);

    test("a heavy figure is lightened, rigged and packed", async () => {
        const ctx = await mk();
        const raw = `${dir}/man.glb`, lite = `${dir}/lite.glb`, rigged = `${dir}/rig.glb`, packed = `${dir}/web.glb`;
        // a man of rounded boxes in an A-pose, two metres tall
        await ctx.fns.blender.run({ args: { out: raw }, script: `
import bpy, math
bpy.ops.wm.read_factory_settings(use_empty=True)
def box(x, z, sx, sz, turn=0):
    bpy.ops.mesh.primitive_cube_add(location=(x, 0, z), rotation=(0, turn, 0)); o = bpy.context.object; o.scale = (sx, .1, sz)
    m = o.modifiers.new('s', 'SUBSURF'); m.levels = 4; m.subdivision_type = 'SIMPLE'
box(0, 1.25, .2, .37); box(0, 1.8, .12, .2)
for s in (1, -1): box(s * .12, .47, .08, .47); box(s * .38, 1.3, .06, .32, -s * .6)
bpy.ops.export_scene.gltf(filepath=ARGS['out'], export_format='GLB', export_apply=True)` });
        const l = await ctx.fns.blender.lighten({ model: raw, out: lite, faces: 3000 });
        expect(l.faces).toBeGreaterThan(1000); expect(l.faces).toBeLessThanOrEqual(3100);
        const r = await ctx.fns.blender.rigHuman({ model: lite, out: rigged });
        expect(r.bones).toHaveLength(11); expect(r.weighted).toBeGreaterThan(0.9);
        expect((await ctx.fns.blender.readGlb({ path: rigged })).json.skins).toHaveLength(1);
        await expect(ctx.fns.blender.rigHuman({ model: rigged, out: `${dir}/again.glb` })).rejects.toThrow("already has a skeleton");
        await expect(ctx.fns.blender.lighten({ model: lite, out: lite })).rejects.toThrow("differ");
        if (Bun.which("ffmpeg")) {
            const w = await ctx.fns.blender.packWeb({ model: rigged, out: packed });
            expect(w.bytes).toBeLessThan(w.before);
            expect((await ctx.fns.blender.readGlb({ path: packed })).json.nodes.map((n: any) => n.name)).toContain("armL");
        }
    }, 120_000);
});

test("mergeClips adds clips by bone name, reports missing bones and limits travel", async () => {
    const ctx = await mk();
    const f = (...v: number[]) => new Uint8Array(new Float32Array(v).buffer);
    const model = `${dir}/m.glb`, clip = `${dir}/c.glb`, out = `${dir}/o.glb`;
    await ctx.fns.blender.writeGlb({ path: model, bin: f(0), json: { asset: { version: "2.0" }, nodes: [{ name: "Hips" }], skins: [{ joints: [0] }], bufferViews: [{ buffer: 0, byteLength: 4 }], accessors: [] } });
    await ctx.fns.blender.writeGlb({ path: clip, bin: f(1, 2, 10, 5, 0, 14, 6, 0), json: {
        asset: { version: "2.0" }, nodes: [{ name: "Tail" }, { name: "Hips" }],
        bufferViews: [{ buffer: 0, byteLength: 8 }, { buffer: 0, byteOffset: 8, byteLength: 24 }],
        accessors: [{ bufferView: 0, componentType: 5126, count: 2, type: "SCALAR" }, { bufferView: 1, componentType: 5126, count: 2, type: "VEC3" }],
        animations: [{ samplers: [{ input: 0, output: 1 }], channels: [0, 1].map(node => ({ sampler: 0, target: { node, path: "translation" } })) }] } });
    const r = await ctx.fns.blender.mergeClips({ model, out, travel: 0.5, clips: [{ file: clip, name: "sway" }] });
    expect(r.clips).toEqual([{ name: "sway", seconds: 1, bones: 1, missing: ["Tail"] }]);
    const { json, bin } = await ctx.fns.blender.readGlb({ path: out });
    const a = json.accessors[json.animations[0].samplers[0].output], at = bin.byteOffset + json.bufferViews[a.bufferView].byteOffset;
    expect([...new Float32Array(bin.buffer.slice(at, at + 24))]).toEqual([-1, 5, 0, 1, 6, 0]);
    await expect(ctx.fns.blender.mergeClips({ model: clip, out, clips: [{ file: clip, name: "x" }] })).rejects.toThrow("no skeleton");
});
