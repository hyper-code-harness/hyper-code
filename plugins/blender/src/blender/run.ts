import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";

/** Runs a Python script in headless Blender, optionally on a .blend file, and returns its result and log tail.
 *
 * Use to build or change a 3D scene: geometry, materials, armatures, keyframes, camera and light through `bpy`.
 * The script sees `ARGS` (the JSON passed in `args`) and may call `result(value)` to return JSON. Blender starts
 * with factory settings, without a window, and scripts embedded in the opened .blend do not run by themselves.
 * The Python itself has full access to the machine, like bash: read a script you did not write before running it.
 * Without `blend` the scene is Blender's default one (cube, camera, light); the script clears it when needed.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Python source to run. Give either `script` or `file`. */
    script?: string;
    /** Absolute path of a .py file to run; keep scene scripts in the project as the source of the scene. */
    file?: string;
    /** Absolute path of a .blend file to open first. */
    blend?: string;
    /** Absolute .blend path to save the scene to after the script succeeds. */
    save?: string;
    /** JSON value the script reads as `ARGS`. */
    args?: Record<string, unknown>;
    /** Kill Blender after this many seconds. @default 600 */
    timeoutSeconds?: number;
}): Promise<{ result: unknown; saved: string | null; durationMs: number; log: string }> {
    if (!opts.script === !opts.file) throw new Error("blender.run: give exactly one of script or file");
    for (const [name, path, ext] of [["file", opts.file, ".py"], ["blend", opts.blend, ".blend"], ["save", opts.save, ".blend"]] as const) {
        if (path === undefined) continue;
        if (!isAbsolute(path) || !path.endsWith(ext)) throw new Error(`blender.run: ${name} must be an absolute ${ext} path`);
        if (name !== "save" && !(await Bun.file(path).exists())) throw new Error(`blender.run: ${name} not found: ${path}`);
    }
    const status = await ctx.fns.blender.status({});
    if (!status.executable) throw new Error(`blender.run: Blender is not installed; install: ${status.install}`);

    const dir = await mkdtemp(join(tmpdir(), "hyper-blender-"));
    try {
        const source = opts.file ?? join(dir, "script.py");
        if (opts.script) await Bun.write(source, opts.script);
        if (opts.save) await mkdir(dirname(opts.save), { recursive: true });
        const job = { source, args: opts.args ?? {}, save: opts.save ?? null, result: join(dir, "result.json") };
        await Bun.write(join(dir, "job.json"), JSON.stringify(job));
        await Bun.write(join(dir, "main.py"), [
            "import json, os, sys",
            `JOB = json.load(open(${JSON.stringify(join(dir, "job.json"))}, encoding="utf-8"))`,
            "def result(value):",
            "    with open(JOB['result'], 'w', encoding='utf-8') as f: json.dump(value, f, ensure_ascii=False, default=str)",
            "sys.path.insert(0, os.path.dirname(JOB['source']))",
            "with open(JOB['source'], encoding='utf-8') as f: code = compile(f.read(), JOB['source'], 'exec')",
            "exec(code, {'__name__': '__main__', '__file__': JOB['source'], 'ARGS': JOB['args'], 'result': result})",
            "if JOB['save']:",
            "    import bpy",
            "    bpy.context.preferences.filepaths.save_version = 0",
            "    bpy.ops.wm.save_as_mainfile(filepath=JOB['save'])",
        ].join("\n"));
        const started = Date.now();
        const seconds = Math.max(1, opts.timeoutSeconds ?? 600);
        const proc = Bun.spawn([
            status.executable, "--background", "--factory-startup", "--disable-autoexec",
            ...(opts.blend ? [opts.blend] : []),
            "--python-exit-code", "3", "--python", join(dir, "main.py"),
        ], { stdout: "pipe", stderr: "pipe", stdin: "ignore" });
        let timedOut = false;
        const timer = setTimeout(() => { timedOut = true; proc.kill("SIGKILL"); }, seconds * 1000);
        const [stdout, stderr, code] = await Promise.all([
            new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited,
        ]).finally(() => clearTimeout(timer));
        const log = `${stdout}\n${stderr}`.trim().slice(-4000);
        if (timedOut) throw new Error(`blender.run: killed after ${seconds} s\n${log}`);
        if (code !== 0) throw new Error(`blender.run: Blender exited with code ${code}\n${log}`);
        const out = Bun.file(job.result);
        return { result: (await out.exists()) ? await out.json() : null, saved: opts.save ?? null, durationMs: Date.now() - started, log };
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
}
