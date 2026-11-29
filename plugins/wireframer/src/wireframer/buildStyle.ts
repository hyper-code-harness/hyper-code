/**
 * Runs the stylesheet build command a design names in studio.json and returns the CSS it printed, kept until its sources change.
 *
 * Called by wireframer.document for a `styles` entry of the form { build: [command, …args], cwd, watch }: another project compiles its own stylesheet (a Tailwind build that also scans the boards) and prints it. The command is run without a shell, with `--source <design folder>` appended, a short environment (PATH, HOME and the like — none of the server's settings), 60 s and 4 MB of output at most; what it started is stopped with it. The result is kept per command and returned without running anything while `key` is the same; two callers with the same key share one run. A run that fails — non-zero exit, nothing printed, too long, too much — is not kept: the answer carries the error and the last CSS that was built, so a tab does not go unstyled, and the next drawing tries again. Trusted like the boards of the design: do not call it with a command from anywhere else.
 * @param opts.build The command and its arguments, as an argv array (no shell).
 * @param opts.cwd Absolute folder the command runs in.
 * @param opts.source Absolute design folder, passed to the command as `--source <folder>`: its boards and parts are to be scanned for classes.
 * @param opts.key Identity of what the stylesheet is built from; the same key returns the kept result.
 * @param opts.timeoutMs How long the command may run before it is stopped. @default 60000 @minimum 100 @maximum 600000
 * @param opts.force Run the command even when the kept result has this key (a person pressed Refresh). @default false
 * @param opts.maxBytes How much the command may print before it is stopped. @default 4000000 @minimum 1000 @maximum 16000000
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** The command and its arguments, as an argv array (no shell). */
        build: string[];
        /** Absolute folder the command runs in. */
        cwd: string;
        /** Absolute design folder, passed to the command as `--source <folder>`: its boards and parts are to be scanned for classes. */
        source: string;
        /** Identity of what the stylesheet is built from; the same key returns the kept result. */
        key: string;
        /** How long the command may run before it is stopped. @default 60000 @minimum 100 @maximum 600000 */
        timeoutMs?: number;
        /** Run the command even when the kept result has this key (a person pressed Refresh). @default false */
        force?: boolean;
        /** How much the command may print before it is stopped. @default 4000000 @minimum 1000 @maximum 16000000 */
        maxBytes?: number;
    },
): Promise<{ ok: boolean; css: string; cached: boolean; ms: number; error?: string; stale?: boolean }> {
    type Result = { ok: boolean; css: string; cached: boolean; ms: number; error?: string; stale?: boolean };
        const { spawn } = await import("node:child_process"); const path = await import("node:path");
        if (!Array.isArray(opts.build) || !opts.build.length || opts.build.some(arg => typeof arg !== "string" || !arg)) throw new Error("Expected build as a non-empty array of strings");
        if (!path.isAbsolute(String(opts.cwd)) || !path.isAbsolute(String(opts.source))) throw new Error("Expected absolute cwd and source");
        const state = ((ctx.state as any).wireframer ??= {});
        // the last stylesheet each command built, the runs in flight, and how to stop them (the plugin's $stop does)
        const good: Map<string, { key: string; css: string }> = (state.styleGood ??= new Map());
        const running: Map<string, Promise<Result>> = (state.styleRunning ??= new Map());
        const kills: Set<() => void> = (state.styleKills ??= new Set());
        const id = Bun.hash(JSON.stringify([opts.build, opts.cwd, opts.source])).toString(36);
        const last = good.get(id);
        if (last && last.key === opts.key && !opts.force) return { ok: true, css: last.css, cached: true, ms: 0 };
        const slot = id + ":" + opts.key;
        const already = running.get(slot);
        if (already) return already;
        const within = (value: unknown, min: number, max: number, fallback: number) => Math.max(min, Math.min(max, Math.round(Number(value) || fallback)));
        const limitMs = within(opts.timeoutMs, 100, 600_000, 60_000), limitBytes = within(opts.maxBytes, 1000, 16_000_000, 4_000_000);
        const started = Date.now();
        const failed = (error: string): Result => { const kept = good.get(id); return { ok: false, css: kept?.css ?? "", cached: false, ms: Date.now() - started, error, ...(kept ? { stale: true } : {}) }; };
        const run = new Promise<Result>(done => {
            // What a build needs to find its tools, and nothing of the server's own settings.
            const env: Record<string, string> = {};
            for (const name of ["HOME", "USER", "LOGNAME", "SHELL", "TMPDIR", "LANG", "LC_ALL", "TERM", "BUN_INSTALL"]) { const value = process.env[name]; if (value) env[name] = value; }
            // this server's own bun first: "bun" is found whatever PATH the service was started with
            env.PATH = [path.dirname(process.execPath), process.env.PATH || "/usr/bin:/bin"].join(path.delimiter);
            let child: any;
            // a process group of its own: stopping the command stops what it started too (bunx, a compiler)
            try { child = spawn(opts.build[0]!, [...opts.build.slice(1), "--source", opts.source], { cwd: opts.cwd, env, stdio: ["ignore", "pipe", "pipe"], detached: true }); }
            catch (error: any) { done(failed("could not start " + opts.build[0] + ": " + String(error?.message ?? error).slice(0, 200))); return; }
            const chunks: Buffer[] = [];
            let size = 0, said = "", over = false, late = false, settled = false;
            const kill = () => { try { process.kill(-child.pid, "SIGKILL"); } catch { try { child.kill("SIGKILL"); } catch {} } };
            kills.add(kill);
            const timer = setTimeout(() => { late = true; kill(); }, limitMs);
            const end = (result: Result) => { if (settled) return; settled = true; clearTimeout(timer); kills.delete(kill); done(result); };
            child.stdout.on("data", (data: Buffer) => { size += data.length; if (size > limitBytes) { if (!over) { over = true; kill(); } } else chunks.push(data); });
            child.stderr.on("data", (data: Buffer) => { if (said.length < 4000) said += data.toString("utf8"); });
            child.on("error", (error: any) => end(failed("could not start " + opts.build[0] + ": " + String(error?.message ?? error).slice(0, 200))));
            child.on("close", (code: number | null, signal: string | null) => {
                const why = said.trim().split("\n").map(line => line.trim()).filter(Boolean).slice(0, 3).join(" / ").slice(0, 300);
                if (late) return end(failed(`did not finish in ${limitMs / 1000} s and was stopped`));
                if (over) return end(failed(`printed more than ${Math.round(limitBytes / 100_000) / 10} MB and was stopped`));
                if (code !== 0) return end(failed(`exited with ${code ?? signal}${why ? ": " + why : ""}`));
                const css = Buffer.concat(chunks).toString("utf8");
                if (!css.trim()) return end(failed("printed no CSS" + (why ? ": " + why : "")));
                good.delete(id);
                good.set(id, { key: opts.key, css });
                for (const old of [...good.keys()].slice(0, Math.max(0, good.size - 24))) good.delete(old);
                end({ ok: true, css, cached: false, ms: Date.now() - started });
            });
        }).finally(() => { running.delete(slot); });
        running.set(slot, run);
        return run;
}
