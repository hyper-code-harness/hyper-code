import { mkdir } from "node:fs/promises";
import { dirname, extname, isAbsolute } from "node:path";

/**
 * Makes a heavy generated model light: fewer triangles, smaller textures, feet on the floor, one unit tall.
 *
 * For static models, e.g. straight from Meshy: joins all meshes and drops skeletons and animation, so run it before
 * blender.rigHuman. The source file is not changed.
 * @param opts.model Absolute path of the .glb model.
 * @param opts.out Absolute path of the .glb to write.
 * @param opts.faces Target number of triangles. @default 9000
 * @param opts.textureSize Longest texture side in pixels. @default 512
 * @param opts.height Height of the result in metres. @default 1
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Absolute path of the .glb model. */
    model: string;
    /** Absolute path of the .glb to write. */
    out: string;
    /** Target number of triangles. @default 9000 */
    faces?: number;
    /** Longest texture side in pixels. @default 512 */
    textureSize?: number;
    /** Height of the result in metres. @default 1 */
    height?: number;
}): Promise<{ path: string; bytes: number; faces: number }> {
    for (const p of [opts.model, opts.out]) if (!isAbsolute(p) || extname(p) !== ".glb") throw new Error("blender.lighten: model and out must be absolute .glb paths");
    if (opts.model === opts.out) throw new Error("blender.lighten: out must differ from model");
    if (!(await Bun.file(opts.model).exists())) throw new Error(`blender.lighten: model not found: ${opts.model}`);
    const args = { model: opts.model, out: opts.out, faces: opts.faces ?? 9000, side: opts.textureSize ?? 512, height: opts.height ?? 1 };
    if (!(args.faces > 0 && args.side > 0 && args.height > 0)) throw new Error("blender.lighten: faces, textureSize and height must be positive");
    await mkdir(dirname(opts.out), { recursive: true });
    const run = await ctx.fns.blender.run({ args, script: `
import bpy
from mathutils import Vector as V, Matrix as Mx
bpy.ops.wm.read_factory_settings(use_empty=True); bpy.ops.import_scene.gltf(filepath=ARGS['model']); S=bpy.context.scene
shapes={b.custom_shape for a in S.objects if a.type=='ARMATURE' for b in a.pose.bones}   # the importer's own bone markers
ms=[o for o in S.objects if o.type=='MESH' and not o.hide_render and o not in shapes]
if not ms: raise RuntimeError('the model has no meshes')
for o in ms: M=o.matrix_world.copy(); o.modifiers.clear(); o.parent=None; o.data=o.data.copy(); o.data.transform(M); o.matrix_world.identity()
for o in list(S.objects):
    if o not in ms: bpy.data.objects.remove(o)
bpy.ops.object.select_all(action='DESELECT')
for o in ms: o.select_set(True)
o=ms[0]; bpy.context.view_layer.objects.active=o
if len(ms)>1: bpy.ops.object.join()
tris=sum(len(p.vertices)-2 for p in o.data.polygons)
if tris>ARGS['faces']:
    m=o.modifiers.new('d','DECIMATE'); m.ratio=ARGS['faces']/tris; m.use_collapse_triangulate=True; bpy.ops.object.modifier_apply(modifier='d')
P=[v.co for v in o.data.vertices]; lo=V([min(p[k] for p in P) for k in range(3)]); hi=V([max(p[k] for p in P) for k in range(3)])
if hi.z-lo.z<=0: raise RuntimeError('the model is flat: zero height')
o.data.transform(Mx.Scale(ARGS['height']/(hi.z-lo.z),4)@Mx.Translation((-(lo.x+hi.x)/2,-(lo.y+hi.y)/2,-lo.z)))
for i in bpy.data.images:
    w,h=i.size
    if max(w,h)>ARGS['side']: k=ARGS['side']/max(w,h); i.scale(max(1,round(w*k)),max(1,round(h*k)))
bpy.ops.export_scene.gltf(filepath=ARGS['out'],export_format='GLB',export_image_format='JPEG',export_animations=False)
result(sum(len(p.vertices)-2 for p in o.data.polygons))` });
    return { path: opts.out, bytes: Bun.file(opts.out).size, faces: run.result as number };
}
