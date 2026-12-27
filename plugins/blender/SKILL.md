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

## Characters for a game or a web page

Path: drawing (one figure, full height, A-pose, limbs clear of the body, white background) -> Meshy -> skeleton -> browser.

1. `blender.lighten({ model, out, faces: 9000 })`: fewer triangles, small textures, feet at zero, one unit tall. Static models only.
2. Skeleton, one of two:
   - `blender.rigHuman({ model, out, shoulder, crotch, neck })`: free and offline, 11 bones, for nods and simple moves from code.
     Heights are fractions of the whole figure, so a tall hat lowers them all.
   - `meshy.rig` (plugin meshy): 50+ bones with fingers, for library walks and dances. Start from the textured Meshy model, not the light one.
3. `blender.mergeClips({ model, clips: [{ file, name }], out, travel })`: one file with all motions. `travel` below 1 keeps a dancer
   from walking through walls. It does not retarget: the clips must be made for the same skeleton.
4. `blender.packWeb({ model, out, textureSize: 512, simplify })`: the last step, usually many times smaller. Load it in three.js with
   `new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)`. Compressed files cannot go back into `mergeClips`.

`blender.readGlb` shows bones, clips and textures of a file. A complete example, from the drawing to the game:
https://github.com/niquola/desert-game. To move in time with music see `animator.beat`.

## Pitfalls

- Stills do not show whether motion is smooth or on the beat: say so and let a person watch it.
- Procedural materials do not survive glTF; `exportModel` bakes them. Keep ink outlines as separate objects, or they bake in as black.
- Automatic weights fail on torn generated meshes; `rigHuman` solves them on a closed voxel shell and copies them back.
- The canvas opens files up to 10 MB, larger ones need a link in a browser.

- Each call is a new Blender process: state lives only in the saved `.blend`.
- Without `blend` the default cube, camera and light are present; start with `bpy.ops.wm.read_factory_settings(use_empty=True)` for an empty scene.
- A render needs an active camera (`scene.camera`) and light.
- Blender 5: the EEVEE engine id is `BLENDER_EEVEE`; for video set `image_settings.media_type = 'VIDEO'` before `file_format`; actions are layered, so do not rely on `action.fcurves`.
- For joints parent rigid parts to empties at the joints, or use an armature. Automatic weights on dense generated meshes often crush elbows and shoulders: check bent poses.
- The Python has full access to the machine. Read scripts from other people first; scripts embedded in a `.blend` are not run on opening.
