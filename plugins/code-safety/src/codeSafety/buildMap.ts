import { existsSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";

const DEFAULT_BUILD_TIMEOUT_MS = 120_000;
const SIGKILL_GRACE_MS = 200;

async function readSetting(ctx: Context, key: string): Promise<unknown> {
    const settingsGet = (ctx.fns as { settings?: { get?: (o: { module: string; scopeType: string; key: string }) => Promise<unknown> } })?.settings?.get;
    if (typeof settingsGet === "function") {
        try {
            return await settingsGet({ module: "codeSafety", scopeType: "global", key });
        } catch {
            // Best-effort settings lookup; fall back to env defaults.
            return undefined;
        }
    }
    return undefined;
}

function resolveWorkspace(ctx: Context, explicit?: string): string {
    if (explicit && explicit.trim()) return resolve(explicit.trim());
    const projectRootFn = (ctx.fns as { procs?: { project?: { projectRoot?: (o: Record<string, never>) => string } } })?.procs?.project?.projectRoot;
    if (typeof projectRootFn === "function") {
        try {
            const root = projectRootFn({});
            if (typeof root === "string" && root.trim()) return resolve(root);
        } catch {
            return typeof ctx.state?.root === "string" && ctx.state.root.trim() ? resolve(ctx.state.root) : resolve(process.cwd());
        }
    }
    if (typeof ctx.state?.root === "string" && ctx.state.root.trim()) return resolve(ctx.state.root);
    return resolve(process.cwd());
}

function resolveSafeMapPath(workspace: string): string | null {
    const wingboxDir = join(workspace, ".wingbox");
    const candidate = join(wingboxDir, "map.html");
    if (!existsSync(wingboxDir) || !existsSync(candidate)) return null;
    try {
        const realDir = realpathSync(wingboxDir);
        const realMap = realpathSync(candidate);
        const rel = relative(realDir, realMap);
        if (!rel || rel === "." || rel.startsWith("..") || isAbsolute(rel)) {
            return null;
        }
        const st = statSync(realMap);
        if (!st.isFile()) return null;
        return realMap;
    } catch {
        // Unreadable or dangling symlink; treat map as unavailable.
        return null;
    }
}

async function readStreamText(
    stream: ReadableStream<Uint8Array> | number | null | undefined,
    signal?: AbortSignal,
): Promise<string> {
    if (!stream || typeof stream === "number") return "";
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let full = "";
    const onAbort = (): void => {
        void reader.cancel().catch(() => {
            // Best-effort cancellation on timeout.
        });
    };
    if (signal) {
        if (signal.aborted) {
            onAbort();
            reader.releaseLock();
            return "";
        }
        signal.addEventListener("abort", onAbort, { once: true });
    }
    try {
        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            if (value) full += decoder.decode(value, { stream: true });
        }
        full += decoder.decode();
    } catch {
        // Stream aborted/cancelled after timeout; return partial buffered text.
        return full;
    } finally {
        if (signal) signal.removeEventListener("abort", onAbort);
        reader.releaseLock();
    }
    return full;
}

async function runBuildCli(
    cmd: string[],
    workspace: string,
    env: Record<string, string | undefined>,
    timeoutMs: number,
): Promise<{ stdout: string; stderr: string; exitCode: number | null; error?: string }> {
    try {
        const proc = Bun.spawn([...cmd, "build", workspace], {
            stdout: "pipe",
            stderr: "pipe",
            env,
        });
        const controller = new AbortController();
        let timedOut = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let killTimer: ReturnType<typeof setTimeout> | undefined;

        const timeoutPromise = new Promise<{ kind: "timeout" }>((resolveTimeout) => {
            timer = setTimeout(() => {
                timedOut = true;
                controller.abort();
                try {
                    // Best-effort SIGTERM first, then escalate to SIGKILL if the child stays alive.
                    proc.kill("SIGTERM");
                } catch {
                    // Process may have already exited.
                }
                const graceMs = Math.min(SIGKILL_GRACE_MS, Math.max(25, Math.floor(timeoutMs / 4)));
                killTimer = setTimeout(() => {
                    try {
                        // Best-effort SIGKILL escalation so stalled children cannot hold pipes open.
                        proc.kill("SIGKILL");
                    } catch {
                        // Process may have already exited.
                    }
                    resolveTimeout({ kind: "timeout" });
                }, graceMs);
            }, timeoutMs);
        });

        const runPromise = Promise.all([
            readStreamText(proc.stdout, controller.signal),
            readStreamText(proc.stderr, controller.signal),
            proc.exited,
        ]).then(([stdout, stderr, exitCode]) => ({ kind: "done" as const, stdout, stderr, exitCode }));

        const settled = await Promise.race([runPromise, timeoutPromise]);
        if (timer) clearTimeout(timer);
        if (killTimer) clearTimeout(killTimer);

        if (settled.kind !== "done" || timedOut) {
            void runPromise.catch(() => {
                // Ignore late cleanup rejections after timeout.
            });
            return {
                stdout: "",
                stderr: "",
                exitCode: null,
                error: `Wingbox build timed out after ${timeoutMs}ms.`,
            };
        }
        return {
            stdout: settled.stdout,
            stderr: settled.stderr,
            exitCode: settled.exitCode,
        };
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return {
            stdout: "",
            stderr: "",
            exitCode: null,
            error: `Failed to spawn Wingbox build: ${msg}`,
        };
    }
}

/**
 * Runs `wingbox build <workspace>` offline to generate or refresh `<workspace>/.wingbox/map.html`
 * (including interactive 3D Surfaces and 3D Layers) and `<workspace>/.wingbox/index.sexp`.
 *
 * Uses `ctx.fns.codeSafety.resolveBin` to locate the CLI, enforces a timeout with SIGTERM-to-SIGKILL
 * escalation, and verifies the resulting `map.html` stays strictly inside `<workspace>/.wingbox/`.
 *
 * @param opts.workspace Optional workspace root directory; defaults to the Hyper project root.
 * @param opts.timeoutMs Optional CLI timeout in milliseconds (default 120000).
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts?: {
        /** Optional workspace root directory; defaults to the Hyper project root. */
        workspace?: string;
        /** Optional subprocess timeout in milliseconds (default 120000). */
        timeoutMs?: number;
    },
): Promise<types.codeSafety.BuildMapResult> {
    const startedAt = Date.now();
    const workspace = resolveWorkspace(ctx, opts?.workspace);

    const rawEnabled = await readSetting(ctx, "enabled");
    const enabled = rawEnabled === undefined
        ? (ctx.env?.CODE_SAFETY_ENABLED === undefined ? true : ctx.env.CODE_SAFETY_ENABLED !== "false" && ctx.env.CODE_SAFETY_ENABLED !== "0")
        : Boolean(rawEnabled);

    if (!enabled) {
        const existingMap = resolveSafeMapPath(workspace);
        return {
            ok: false,
            workspace,
            mapPath: existingMap,
            hasMap: existingMap !== null,
            elapsedMs: Date.now() - startedAt,
            exitCode: null,
            error: "Code Safety is disabled in settings.",
        };
    }

    const bin = await ctx.fns.codeSafety.resolveBin({});
    if (!bin.available || bin.cmd.length === 0) {
        const existingMap = resolveSafeMapPath(workspace);
        return {
            ok: false,
            workspace,
            mapPath: existingMap,
            hasMap: existingMap !== null,
            elapsedMs: Date.now() - startedAt,
            exitCode: null,
            error: bin.error ?? "Wingbox binary not available.",
        };
    }

    const timeoutMs = typeof opts?.timeoutMs === "number" && opts.timeoutMs > 0
        ? opts.timeoutMs
        : DEFAULT_BUILD_TIMEOUT_MS;
    const spawnEnv: Record<string, string | undefined> = { ...process.env, ...(ctx.env ?? {}) };
    const run = await runBuildCli(bin.cmd, workspace, spawnEnv, timeoutMs);
    const elapsedMs = Date.now() - startedAt;
    const mapPath = resolveSafeMapPath(workspace);

    if (run.error) {
        return {
            ok: false,
            workspace,
            mapPath,
            hasMap: mapPath !== null,
            elapsedMs,
            exitCode: run.exitCode,
            error: run.error,
        };
    }

    if (run.exitCode !== 0) {
        const detail = (run.stderr.trim() || run.stdout.trim()).slice(0, 500);
        return {
            ok: false,
            workspace,
            mapPath,
            hasMap: mapPath !== null,
            elapsedMs,
            exitCode: run.exitCode,
            error: detail || `Wingbox build exited with code ${run.exitCode}.`,
        };
    }

    if (!mapPath) {
        return {
            ok: false,
            workspace,
            mapPath: null,
            hasMap: false,
            elapsedMs,
            exitCode: run.exitCode,
            error: "Wingbox build completed without producing a valid .wingbox/map.html file.",
        };
    }

    return {
        ok: true,
        workspace,
        mapPath,
        hasMap: true,
        elapsedMs,
        exitCode: run.exitCode,
    };
}
