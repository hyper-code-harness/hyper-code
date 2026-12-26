import { mkdir } from "node:fs/promises";
import { dirname, extname, isAbsolute } from "node:path";

/** Renders a .blend file to a PNG still or an MP4 video with the scene's own camera, light and frame range.
 *
 * Use a still first to check the picture, then the video. The output extension decides: `.png` renders one frame,
 * `.mp4` renders the frame range as H.264 without sound. Show the file with `canvas.show({ args: { path } })`.
 * EEVEE is fast; Cycles is slower and physically accurate. Call long renders from a background eval.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Absolute path of the .blend file. */
    blend: string;
    /** Absolute output path ending in .png or .mp4. */
    out: string;
    /** Frame of a still; omitted = the scene's current frame. */
    frame?: number;
    /** First frame of a video; omitted = the scene's start. */
    from?: number;
    /** Last frame of a video; omitted = the scene's end. */
    to?: number;
    /** Render engine; omitted = the one set in the scene. */
    engine?: "eevee" | "cycles";
    /** Width in pixels; omitted = the scene's. Use an even number for video. */
    width?: number;
    /** Height in pixels; omitted = the scene's. Use an even number for video. */
    height?: number;
    /** Samples per pixel; omitted = the scene's. */
    samples?: number;
    /** Kill Blender after this many seconds. @default 1800 */
    timeoutSeconds?: number;
}): Promise<{ path: string; bytes: number; frames: number; width: number; height: number; engine: string; durationMs: number }> {
    const ext = extname(opts.out).toLowerCase();
    if (!isAbsolute(opts.out) || ![".png", ".mp4"].includes(ext)) throw new Error("blender.render: out must be an absolute .png or .mp4 path");
    await mkdir(dirname(opts.out), { recursive: true });
    const script = `
import bpy
s, r = bpy.context.scene, bpy.context.scene.render
if not s.camera: raise RuntimeError('the scene has no active camera')
if ARGS.get('engine'): r.engine = {'eevee': 'BLENDER_EEVEE', 'cycles': 'CYCLES'}[ARGS['engine']]
if ARGS.get('width'): r.resolution_x = ARGS['width']
if ARGS.get('height'): r.resolution_y = ARGS['height']
r.resolution_percentage = 100
if r.engine == 'CYCLES':
    if ARGS.get('samples'): s.cycles.samples = ARGS['samples']
    prefs = bpy.context.preferences.addons['cycles'].preferences
    for kind in ('METAL', 'OPTIX', 'CUDA', 'HIP'):
        try: prefs.compute_device_type = kind
        except TypeError: continue
        prefs.get_devices()
        if any(d.type == kind for d in prefs.devices):
            for d in prefs.devices: d.use = d.type == kind
            s.cycles.device = 'GPU'
            break
elif ARGS.get('samples'): s.eevee.taa_render_samples = ARGS['samples']
im, video = r.image_settings, ARGS['video']
if hasattr(im, 'media_type'): im.media_type = 'VIDEO' if video else 'IMAGE'
im.file_format = 'FFMPEG' if video else 'PNG'
r.filepath = ARGS['out']
if video:
    if ARGS.get('from') is not None: s.frame_start = ARGS['from']
    if ARGS.get('to') is not None: s.frame_end = ARGS['to']
    if s.frame_end < s.frame_start: raise RuntimeError('empty frame range')
    r.ffmpeg.format, r.ffmpeg.codec, r.ffmpeg.constant_rate_factor = 'MPEG4', 'H264', 'HIGH'
    r.ffmpeg.audio_codec = 'NONE'
    bpy.ops.render.render(animation=True)
else:
    if ARGS.get('frame') is not None: s.frame_set(ARGS['frame'])
    bpy.ops.render.render(write_still=True)
result({'frames': s.frame_end - s.frame_start + 1 if video else 1, 'width': r.resolution_x, 'height': r.resolution_y, 'engine': r.engine})
`;
    const { blend, timeoutSeconds, ...args } = opts;
    const started = Date.now();
    const run = await ctx.fns.blender.run({ script, blend, args: { ...args, video: ext === ".mp4" }, timeoutSeconds: timeoutSeconds ?? 1800 });
    const file = Bun.file(opts.out);
    if (!(await file.exists()) || file.size === 0 || file.lastModified < started - 2000) throw new Error(`blender.render: no output was written\n${run.log}`);
    return { path: opts.out, bytes: file.size, ...(run.result as { frames: number; width: number; height: number; engine: string }), durationMs: run.durationMs };
}
