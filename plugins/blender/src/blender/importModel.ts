import { extname, isAbsolute } from "node:path";

/** Imports a glb, gltf, fbx, obj or stl model into a new or existing .blend file and reports what is inside.
 *
 * Use to bring a model from Meshy or another tool into a Blender scene. The model is scaled to `height` metres,
 * centred and put with its lowest point on the floor, under one empty named `name` — move or animate that empty.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Absolute path of the model file. */
    model: string;
    /** Absolute .blend path to write. */
    save: string;
    /** Absolute .blend file to add the model to; omitted = an empty scene. */
    blend?: string;
    /** Name of the parent empty. @default "model" */
    name?: string;
    /** Height in metres after scaling. @default 1.7 */
    height?: number;
}): Promise<{ saved: string; name: string; meshes: number; vertices: number; bones: number; animations: string[]; size: number[] }> {
    const ext = extname(opts.model).toLowerCase();
    if (!isAbsolute(opts.model) || ![".glb", ".gltf", ".fbx", ".obj", ".stl"].includes(ext))
        throw new Error("blender.importModel: model must be an absolute path to glb, gltf, fbx, obj or stl");
    if (!(await Bun.file(opts.model).exists())) throw new Error(`blender.importModel: model not found: ${opts.model}`);
    const height = opts.height ?? 1.7;
    if (!(height > 0)) throw new Error("blender.importModel: height must be positive");
    const name = opts.name ?? "model";
    const script = `
import bpy
from mathutils import Vector
if ARGS['fresh']: bpy.ops.wm.read_factory_settings(use_empty=True)
before, actions = set(bpy.data.objects), set(bpy.data.actions)
path, ext = ARGS['model'], ARGS['ext']
if ext in ('.glb', '.gltf'): bpy.ops.import_scene.gltf(filepath=path)
elif ext == '.fbx': bpy.ops.wm.fbx_import(filepath=path)
elif ext == '.obj': bpy.ops.wm.obj_import(filepath=path)
else: bpy.ops.wm.stl_import(filepath=path)
new = [o for o in bpy.data.objects if o not in before]
meshes = [o for o in new if o.type == 'MESH' and len(o.users_collection) and not o.hide_render]
if not meshes: raise RuntimeError('the model has no meshes')
bpy.context.view_layer.update()
def bounds():
    dg = bpy.context.evaluated_depsgraph_get()
    pts = [o.evaluated_get(dg).matrix_world @ Vector(c) for o in meshes for c in o.evaluated_get(dg).bound_box]
    return Vector([min(p[i] for p in pts) for i in range(3)]), Vector([max(p[i] for p in pts) for i in range(3)])
lo, hi = bounds()
if hi.z - lo.z <= 0: raise RuntimeError('the model is flat: zero height')
root = bpy.data.objects.new(ARGS['name'], None)
bpy.context.scene.collection.objects.link(root)
k = ARGS['height'] / (hi.z - lo.z)
for o in new:
    if o.parent is None: o.parent = root
root.scale = (k, k, k)
root.location = (-k * (lo.x + hi.x) / 2, -k * (lo.y + hi.y) / 2, -k * lo.z)
bpy.context.view_layer.update()
lo, hi = bounds()
result({'name': root.name, 'meshes': len(meshes), 'vertices': sum(len(o.data.vertices) for o in meshes),
        'bones': sum(len(o.data.bones) for o in new if o.type == 'ARMATURE'),
        'animations': [a.name for a in bpy.data.actions if a not in actions],
        'size': [round(v, 3) for v in (hi - lo)]})
`;
    const run = await ctx.fns.blender.run({
        script, save: opts.save, ...(opts.blend ? { blend: opts.blend } : {}),
        args: { model: opts.model, ext, name, height, fresh: !opts.blend },
    });
    return { saved: opts.save, ...(run.result as { name: string; meshes: number; vertices: number; bones: number; animations: string[]; size: number[] }) };
}
