import { isAbsolute } from "node:path";

/** Exports a .blend scene to one GLB file with its animation, for the interactive 3D viewer on the canvas.
 *
 * Open the result with `canvas.show({ args: { path } })`: drag rotates, wheel zooms, the bar below plays and scrubs.
 * All object animation goes into one clip. Procedural colours are baked into textures, since glTF has none.
 * Lights and cameras are left out; the viewer has its own light. The .blend itself is not changed.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Absolute path of the .blend file. */
    blend: string;
    /** Absolute .glb path to write. */
    out: string;
    /** Names of objects to leave out, for example a huge floor that would make the subject tiny. */
    exclude?: string[];
    /** Side of a baked texture in pixels. @default 1024 */
    textureSize?: number;
    /** @default 600 */
    timeoutSeconds?: number;
}): Promise<{ path: string; bytes: number; meshes: number; baked: string[]; frames: number; durationMs: number }> {
    if (!isAbsolute(opts.blend) || !opts.blend.endsWith(".blend")) throw new Error("blender.exportModel: blend must be an absolute .blend path");
    if (!isAbsolute(opts.out) || !opts.out.endsWith(".glb")) throw new Error("blender.exportModel: out must be an absolute .glb path");
    const script = `
import bpy
S = bpy.context.scene
for name in ARGS['exclude']:
    o = bpy.data.objects.get(name)
    if o is None: raise RuntimeError('no object named ' + name)
    bpy.data.objects.remove(o)

def procedural(m):
    if not m or not m.node_tree: return None
    b = next((n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    if not b or not b.inputs['Base Color'].is_linked: return None
    return b if b.inputs['Base Color'].links[0].from_node.type != 'TEX_IMAGE' else None

S.frame_set(S.frame_start)
baked = []
todo = [o for o in S.objects if o.type == 'MESH' and not o.hide_render and any(procedural(s.material) for s in o.material_slots)]
if todo:
    S.render.engine = 'CYCLES'; S.cycles.samples = 1
    if bpy.context.object and bpy.context.object.mode != 'OBJECT': bpy.ops.object.mode_set(mode='OBJECT')
for o in todo:
    for q in list(bpy.context.selected_objects): q.select_set(False)
    o.hide_viewport = False; o.hide_set(False); o.select_set(True); bpy.context.view_layer.objects.active = o
    if o.data.users > 1: o.data = o.data.copy()
    old = o.data.uv_layers.active
    old_name = old.name if old else None
    uv = o.data.uv_layers.new(name='bake')
    if uv is None: raise RuntimeError('no free UV layer on ' + o.name)
    uv_name = uv.name
    o.data.uv_layers[uv_name].active = True
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(island_margin=.01); bpy.ops.object.mode_set(mode='OBJECT')
    img = bpy.data.images.new('bake_' + o.name, ARGS['size'], ARGS['size'])
    swap = []
    for slot in o.material_slots:
        if not slot.material or not slot.material.node_tree: continue
        slot.material = m = slot.material.copy()
        t = m.node_tree; n = t.nodes.new('ShaderNodeTexImage'); n.image = img; t.nodes.active = n
        b = procedural(m)
        if b: swap.append((t, n, b))
    bpy.ops.object.bake(type='DIFFUSE', pass_filter={'COLOR'}, margin=8)
    for t, n, b in swap:
        u = t.nodes.new('ShaderNodeUVMap'); u.uv_map = uv_name
        t.links.new(u.outputs[0], n.inputs[0]); t.links.new(n.outputs[0], b.inputs['Base Color'])
    if old_name: o.data.uv_layers[old_name].active = True
    img.pack(); baked.append(o.name)

bpy.ops.export_scene.gltf(filepath=ARGS['out'], export_format='GLB', use_renderable=True, export_apply=True,
    export_animation_mode='SCENE', export_anim_scene_split_object=False, export_cameras=False, export_lights=False)
result({'meshes': sum(o.type == 'MESH' and not o.hide_render for o in S.objects), 'baked': baked, 'frames': S.frame_end - S.frame_start + 1})
`;
    const started = Date.now();
    const run = await ctx.fns.blender.run({
        script, blend: opts.blend, timeoutSeconds: opts.timeoutSeconds ?? 600,
        args: { out: opts.out, exclude: opts.exclude ?? [], size: opts.textureSize ?? 1024 },
    });
    const file = Bun.file(opts.out);
    if (!(await file.exists()) || file.size === 0 || file.lastModified < started - 2000) throw new Error(`blender.exportModel: no output was written\n${run.log}`);
    return { path: opts.out, bytes: file.size, ...(run.result as { meshes: number; baked: string[]; frames: number }), durationMs: run.durationMs };
}
