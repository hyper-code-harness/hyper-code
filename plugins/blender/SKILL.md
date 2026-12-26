---
name: blender
description: "Build and animate 3D scenes with Python (bpy) in headless Blender, import glb/fbx/obj/stl models (for example from Meshy), and render PNG stills and MP4 video. Use when the user asks for 3D scenes, 3D animation, camera fly-arounds, a Blender file, or a render of a 3D model."
---

# Blender

Drives the locally installed Blender without a window. Nothing is uploaded. Install: `brew install --cask blender`
(or set `BLENDER_PATH`); `blender.status({})` checks it.

## Workflow

1. Write the scene as a `.py` file in the project: the script is the source, the `.blend` is its result.
2. `blender.run({ file, save })` builds the `.blend`. The script reads `ARGS` and returns JSON with `result(value)`.
3. `blender.render({ blend, out: "/abs/still.png", frame })` — look at several frames before paying for a video.
4. `blender.render({ blend, out: "/abs/film.mp4" })`, then `canvas.show({ args: { path } })`.

To turn the scene around by hand: `blender.exportModel({ blend, out: "/abs/scene.glb", exclude: ["Plane"] })`, then
`canvas.show({ args: { path: "/abs/scene.glb" } })` — a 3D viewer with rotate, zoom, play and scrub. Exclude huge floors.
Its light is the viewer's own; the final look is only in a render.

`blender.importModel({ model, save, height })` puts a model on the floor under one empty; move that empty, not the meshes.
Long renders go to `eval({ background: true })`. Sound is added afterwards with ffmpeg.

## Pitfalls

- Each call is a new Blender process: state lives only in the saved `.blend`.
- Without `blend` the default cube, camera and light are present; start with `bpy.ops.wm.read_factory_settings(use_empty=True)` for an empty scene.
- A render needs an active camera (`scene.camera`) and light.
- Blender 5: the EEVEE engine id is `BLENDER_EEVEE`; for video set `image_settings.media_type = 'VIDEO'` before `file_format`; actions are layered, so do not rely on `action.fcurves`.
- For joints parent rigid parts to empties at the joints, or use an armature. Automatic weights on dense generated meshes often crush elbows and shoulders: check bent poses.
- The Python has full access to the machine. Read scripts from other people first; scripts embedded in a `.blend` are not run on opening.
