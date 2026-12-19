/**
 * Runs a local AppleScript through macOS osascript with positional arguments and returns stdout.
 *
 * Low-level transport for apple.* write functions (Messages, Reminders, Calendar, Notes). Never
 * interpolates user strings into script source — callers pass values in `args` and read them via
 * `on run argv`. Refuses on non-macOS and surfaces Automation TCC errors (-1743) with a clear hint.
 */
export default async function (_ctx: Context, _session: Session | null, opts: {
    /** AppleScript source text (executed via `osascript - ...args`). */
    script: string;
    /** Positional string arguments passed to `on run argv`. @default [] */
    args?: string[];
    /** Execution timeout in milliseconds. @default 15000 @minimum 1000 @maximum 60000 */
    timeoutMs?: number;
}): Promise<{ stdout: string }> {
    if (process.platform !== "darwin") throw new Error("apple.osascript: only available on macOS");
    const script = opts.script?.trim();
    if (!script) throw new Error("apple.osascript: script is required");
    const args = (opts.args ?? []).map(a => String(a));
    const timeoutMs = Math.max(1000, Math.min(opts.timeoutMs ?? 15_000, 60_000));
    const proc = Bun.spawn(["osascript", "-", ...args], {
        stdin: new Response(script),
        stdout: "pipe",
        stderr: "pipe",
    });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; try { proc.kill(); } catch {} }, timeoutMs);
    try {
        const [stdout, stderr, code] = await Promise.all([
            new Response(proc.stdout).text(),
            new Response(proc.stderr).text(),
            proc.exited,
        ]);
        if (timedOut) throw new Error(`apple.osascript: timed out after ${timeoutMs}ms (check if macOS is showing an Automation permission dialog)`);
        if (code !== 0) {
            const msg = stderr.trim() || `exit ${code}`;
            const hint = /-1743|not authorized/i.test(msg)
                ? " — grant Automation permission in System Settings → Privacy & Security → Automation"
                : "";
            throw new Error(`apple.osascript: ${msg}${hint}`);
        }
        return { stdout: stdout.trim() };
    } finally {
        clearTimeout(timer);
    }
}
