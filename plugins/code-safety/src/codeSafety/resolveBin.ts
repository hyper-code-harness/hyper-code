import { existsSync } from "node:fs";
import { join } from "node:path";

const PROBE_TIMEOUT_MS = 5_000;

function defaultFallbackPython(ctx: Context): string | null {
    const venv = typeof ctx.env?.VIRTUAL_ENV === "string"
        ? ctx.env.VIRTUAL_ENV.trim()
        : "";
    if (!venv) return null;
    return join(venv, "bin", "python");
}

type BinSource = "setting" | "path" | "venv" | "none";

type ResolveBinResult = {
    available: boolean;
    cmd: string[];
    display: string | null;
    source: BinSource;
    version: string | null;
    error?: string;
};

function splitCommand(raw: string): string[] {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    if (existsSync(trimmed)) return [trimmed];
    return trimmed.split(/\s+/).filter(Boolean);
}

async function probeVersion(
    cmd: string[],
    env: Record<string, string | undefined>,
): Promise<{ ok: boolean; version: string | null; error?: string }> {
    try {
        const proc = Bun.spawn([...cmd, "--version"], {
            stdout: "pipe",
            stderr: "pipe",
            env,
        });
        let timedOut = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const timeoutPromise = new Promise<{ kind: "timeout" }>((resolveTimeout) => {
            timer = setTimeout(() => {
                timedOut = true;
                try {
                    // Best-effort SIGKILL so stalled probes cannot hold pipes open.
                    proc.kill("SIGKILL");
                } catch {
                    // Process may have already exited.
                }
                resolveTimeout({ kind: "timeout" });
            }, PROBE_TIMEOUT_MS);
        });
        const runPromise = Promise.all([
            new Response(proc.stdout).text(),
            new Response(proc.stderr).text(),
            proc.exited,
        ]).then(([stdout, stderr, exitCode]) => ({ kind: "done" as const, stdout, stderr, exitCode }));
        const settled = await Promise.race([runPromise, timeoutPromise]);
        if (timer) clearTimeout(timer);
        if (settled.kind === "timeout" || timedOut) {
            void runPromise.catch(() => {
                // Ignore late cleanup rejections after timeout.
            });
            return { ok: false, version: null, error: `Timed out probing '${cmd.join(" ")} --version'` };
        }
        const combined = `${settled.stdout}\n${settled.stderr}`.trim();
        if (settled.exitCode !== 0) {
            return {
                ok: false,
                version: null,
                error: combined || `Command '${cmd.join(" ")} --version' exited with code ${settled.exitCode}`,
            };
        }
        const match = /wingbox\s+([0-9]+(?:\.[0-9]+)+(?:[^\s]*)?)/i.exec(combined);
        const version = match?.[1] ?? (combined.split("\n")[0]?.trim() || null);
        return { ok: true, version };
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return { ok: false, version: null, error: `Failed to execute '${cmd.join(" ")}': ${msg}` };
    }
}

async function readConfiguredBin(ctx: Context): Promise<string> {
    const settingsGet = (ctx.fns as { settings?: { get?: (o: { module: string; scopeType: string; key: string }) => Promise<unknown> } })?.settings?.get;
    if (typeof settingsGet === "function") {
        try {
            const val = await settingsGet({ module: "codeSafety", scopeType: "global", key: "wingboxBin" });
            if (typeof val === "string") return val.trim();
        } catch {
            return String(ctx.env?.CODE_SAFETY_WINGBOX_BIN ?? "").trim();
        }
    }
    return String(ctx.env?.CODE_SAFETY_WINGBOX_BIN ?? "").trim();
}

/**
 * Resolves the Wingbox CLI command from plugin settings, PATH, or an active virtualenv.
 *
 * Probes `--version` to confirm the resolved command is runnable and returns structured metadata
 * without throwing when Wingbox is missing.
 *
 * @param opts.bin Optional explicit command override (binary path or command prefix like `python -m wingbox`).
 * @param opts.fallbackPython Optional override for the fallback virtualenv Python path; pass `null` to disable fallback.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts?: {
        /** Optional explicit command override (binary path or command prefix). */
        bin?: string;
        /** Optional fallback Python executable path; set to `null` to skip virtualenv fallback. */
        fallbackPython?: string | null;
    },
): Promise<ResolveBinResult> {
    const spawnEnv: Record<string, string | undefined> = { ...process.env, ...(ctx.env ?? {}) };

    const explicitRaw = typeof opts?.bin === "string" ? opts.bin.trim() : await readConfiguredBin(ctx);
    if (explicitRaw) {
        const cmd = splitCommand(explicitRaw);
        const probe = await probeVersion(cmd, spawnEnv);
        if (probe.ok) {
            return {
                available: true,
                cmd,
                display: cmd.join(" "),
                source: "setting",
                version: probe.version,
            };
        }
        return {
            available: false,
            cmd,
            display: cmd.join(" "),
            source: "setting",
            version: null,
            error: probe.error ?? `Configured Wingbox binary '${explicitRaw}' is not runnable.`,
        };
    }

    const pathOverride = typeof ctx.env?.PATH === "string" ? ctx.env.PATH : undefined;
    const pathBin = pathOverride !== undefined
        ? Bun.which("wingbox", { PATH: pathOverride })
        : Bun.which("wingbox");

    if (pathBin) {
        const cmd = [pathBin];
        const probe = await probeVersion(cmd, spawnEnv);
        if (probe.ok) {
            return {
                available: true,
                cmd,
                display: pathBin,
                source: "path",
                version: probe.version,
            };
        }
    }

    const fallbackPython = opts?.fallbackPython === undefined ? defaultFallbackPython(ctx) : opts.fallbackPython;
    if (fallbackPython && existsSync(fallbackPython)) {
        const cmd = [fallbackPython, "-m", "wingbox"];
        const probe = await probeVersion(cmd, spawnEnv);
        if (probe.ok) {
            return {
                available: true,
                cmd,
                display: cmd.join(" "),
                source: "venv",
                version: probe.version,
            };
        }
        return {
            available: false,
            cmd,
            display: cmd.join(" "),
            source: "venv",
            version: null,
            error: probe.error ?? "Fallback Wingbox virtualenv probe failed.",
        };
    }

    return {
        available: false,
        cmd: [],
        display: null,
        source: "none",
        version: null,
        error: "Wingbox binary not found on PATH; install from https://wingbox.dev or set codeSafety.wingboxBin.",
    };
}
