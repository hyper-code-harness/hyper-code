import { mkdir } from "node:fs/promises";
import { dirname, extname, isAbsolute } from "node:path";

/**
 * Gives a standing human model a simple skeleton: hips, spine, head, two-part arms and legs.
 *
 * Works offline and free, good for idle poses, nods and simple moves driven from code. For real dances and walks a Meshy
 * skeleton is better (meshy.rig). The model must be static, in an A-pose, facing -Y in Blender (+Z in glTF). The result
 * is one metre tall with its arms lowered. Weights are solved on a closed voxel shell and copied back, because automatic
 * weights fail on torn generated meshes. Check bent poses in a render.
 * @param opts.model Absolute path of a light .glb (see blender.lighten).
 * @param opts.out Absolute path of the .glb to write.
 * @param opts.shoulder Shoulder height as a fraction of the figure, tall hats and hair included. @default 0.8
 * @param opts.crotch Crotch height as a fraction of the figure. @default 0.46
 * @param opts.neck Neck height as a fraction of the figure. @default 0.85
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Absolute path of a light .glb (see blender.lighten). */
    model: string;
    /** Absolute path of the .glb to write. */
    out: string;
    /** Shoulder height as a fraction of the figure, tall hats and hair included. @default 0.8 */
    shoulder?: number;
    /** Crotch height as a fraction of the figure. @default 0.46 */
    crotch?: number;
    /** Neck height as a fraction of the figure. @default 0.85 */
    neck?: number;
}): Promise<{ path: string; bytes: number; bones: string[]; weighted: number }> {
    for (const p of [opts.model, opts.out]) if (!isAbsolute(p) || extname(p) !== ".glb") throw new Error("blender.rigHuman: model and out must be absolute .glb paths");
    if (opts.model === opts.out) throw new Error("blender.rigHuman: out must differ from model");
    const args = { model: opts.model, out: opts.out, sh: opts.shoulder ?? 0.8, cr: opts.crotch ?? 0.46, nk: opts.neck ?? 0.85 };
    if (!(0 < args.cr && args.cr < args.sh && args.sh < args.nk && args.nk < 0.97)) throw new Error("blender.rigHuman: need 0 < crotch < shoulder < neck < 0.97");
    if (!(await Bun.file(opts.model).exists())) throw new Error(`blender.rigHuman: model not found: ${opts.model}`);
    await mkdir(dirname(opts.out), { recursive: true });
    const run = await ctx.fns.blender.run({ args, script: `
import bpy, bmesh
import numpy as np
from mathutils import Vector as V, Matrix as Mx
from mathutils.kdtree import KDTree
sh,cr,nk=ARGS['sh'],ARGS['cr'],ARGS['nk']
bpy.ops.wm.read_factory_settings(use_empty=True); bpy.ops.import_scene.gltf(filepath=ARGS['model']); S=bpy.context.scene
if any(o.type=='ARMATURE' for o in S.objects): raise RuntimeError('the model already has a skeleton')
ms=[o for o in S.objects if o.type=='MESH' and not o.hide_render]
if len(ms)!=1: raise RuntimeError('expected one mesh, run blender.lighten first')
o=ms[0]; M=o.matrix_world.copy(); o.parent=None; o.data.transform(M); o.matrix_world.identity()
for x in list(S.objects):
    if x is not o: bpy.data.objects.remove(x)
P=np.array([v.co for v in o.data.vertices]); lo,hi=P.min(0),P.max(0)
o.data.transform(Mx.Scale(1/(hi[2]-lo[2]),4)@Mx.Translation((-(lo[0]+hi[0])/2,-(lo[1]+hi[1])/2,-lo[2]))); P=np.array([v.co for v in o.data.vertices])
arm=bpy.data.objects.new('rig',bpy.data.armatures.new('rig')); S.collection.objects.link(arm)
bpy.context.view_layer.objects.active=arm; bpy.ops.object.mode_set(mode='EDIT'); eb=arm.data.edit_bones
def bone(name,a,b,par=None):
    e=eb.new(name); e.head=a; e.tail=b
    if par: e.parent=eb[par]
q=P[(np.abs(P[:,2]-(cr+sh)/2)<.05)&(np.abs(P[:,0])<.08)]; cy=float(q[:,1].mean()) if len(q) else 0
bone('hips',(0,cy,cr+.02),(0,cy,cr+.1)); bone('spine',(0,cy,cr+.1),(0,cy,nk),'hips'); bone('head',(0,cy,nk),(0,cy,.97),'spine')
for s,k in ((1,'L'),(-1,'R')):
    c=P[(P[:,2]>cr-.12)&(P[:,2]<sh)]; f=P[(P[:,2]<.05)&(P[:,0]*s>0)]
    if not len(c) or not len(f): raise RuntimeError('no arm or foot found, check the height fractions')
    hand=V(c[np.argsort(-s*c[:,0])[:40]].mean(0)); a=V((s*.085,cy,sh-.015)); e=a.lerp(hand,.5); fx=float(f[:,0].mean())
    bone('arm'+k,a,e,'spine'); bone('fore'+k,e,hand,'arm'+k)
    bone('leg'+k,(s*.05,cy,cr),(fx*.95,cy-.004,cr*.53),'hips'); bone('shin'+k,(fx*.95,cy-.004,cr*.53),(fx,cy,.03),'leg'+k)
bpy.ops.object.mode_set(mode='OBJECT')
# weights are solved on a closed voxel shell without loose crumbs: bone heat fails on torn or nested surfaces
w=o.copy(); w.data=o.data.copy(); S.collection.objects.link(w)
bpy.ops.object.select_all(action='DESELECT'); w.select_set(True); bpy.context.view_layer.objects.active=w
bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.remove_doubles(threshold=.0004); bpy.ops.object.mode_set(mode='OBJECT')
m=w.modifiers.new('r','REMESH'); m.mode='VOXEL'; m.voxel_size=.009; bpy.ops.object.modifier_apply(modifier='r')
bm=bmesh.new(); bm.from_mesh(w.data); left=set(bm.verts); parts=[]
while left:
    st=[left.pop()]; part=list(st)
    while st:
        for e in st.pop().link_edges:
            for v in e.verts:
                if v in left: left.remove(v); st.append(v); part.append(v)
    parts.append(part)
parts.sort(key=len); bmesh.ops.delete(bm,geom=[v for p in parts[:-1] for v in p],context='VERTS'); bm.to_mesh(w.data); bm.free()
arm.select_set(True); bpy.context.view_layer.objects.active=arm; bpy.ops.object.parent_set(type='ARMATURE_AUTO')
names=[g.name for g in w.vertex_groups]; good=[v for v in w.data.vertices if sum(g.weight for g in v.groups)>.2]
share=len(good)/max(1,len(w.data.vertices))
if share<.5: raise RuntimeError('automatic weights failed, check the pose and the height fractions')
kd=KDTree(len(good))
for i,v in enumerate(good): kd.insert(v.co,i)
kd.balance(); o.vertex_groups.clear()
for x in names: o.vertex_groups.new(name=x)
for v in o.data.vertices:
    _,i,_=kd.find(v.co); t=sum(g.weight for g in good[i].groups)
    for g in good[i].groups:
        if g.weight/t>.01: o.vertex_groups[names[g.group]].add([v.index],g.weight/t,'REPLACE')
bpy.data.objects.remove(w); o.parent=arm; o.modifiers.new('a','ARMATURE').object=arm; pb=arm.pose.bones
def aim(b,d):
    bpy.context.view_layer.update(); p=pb[b]; h=p.head.copy(); r=(p.tail-p.head).rotation_difference(V(d))
    p.matrix=Mx.Translation(h)@r.to_matrix().to_4x4()@Mx.Translation(-h)@p.matrix; bpy.context.view_layer.update()
for s,k in ((1,'L'),(-1,'R')): aim('arm'+k,(s*.24,.02,-1)); aim('fore'+k,(s*.12,-.16,-1))
# the lowered arms become the rest pose, so code can turn bones from it
bpy.context.view_layer.objects.active=o; dg=bpy.context.evaluated_depsgraph_get()
me=bpy.data.meshes.new_from_object(o.evaluated_get(dg),preserve_all_data_layers=True,depsgraph=dg); o.modifiers.clear(); o.data=me
bpy.ops.object.select_all(action='DESELECT'); arm.select_set(True); bpy.context.view_layer.objects.active=arm
bpy.ops.object.mode_set(mode='POSE'); bpy.ops.pose.armature_apply(); bpy.ops.object.mode_set(mode='OBJECT')
o.modifiers.new('a','ARMATURE').object=arm
bpy.ops.export_scene.gltf(filepath=ARGS['out'],export_format='GLB',export_image_format='JPEG',export_animations=False)
result({'bones':[b.name for b in arm.data.bones],'weighted':round(share,3)})` });
    return { path: opts.out, bytes: Bun.file(opts.out).size, ...(run.result as { bones: string[]; weighted: number }) };
}
