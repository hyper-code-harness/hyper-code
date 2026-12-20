import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const DEFAULT_TIMEOUT_MS = 60_000;
const FULL_REPO_TIMEOUT_MS = 180_000;
const MAX_PROGRESS_LOGS = 6;
const MAX_LOG_LINE_LEN = 240;
const MAX_PERSISTED_FINDINGS = 500;

type RawFinding = {
    rule_id?: unknown;
    family?: unknown;
    severity?: unknown;
    file?: unknown;
    line?: unknown;
    end_line?: unknown;
    symbol?: unknown;
    message?: unknown;
    hint?: unknown;
};

type RawGatePayload = {
    status?: unknown;
    root?: unknown;
    diff_ref?: unknown;
    checked_files?: unknown;
    checks_run?: unknown;
    metrics?: {
        findings_by_family?: unknown;
        elapsed_ms?: unknown;
    };
    findings?: unknown;
    error?: unknown;
};

type RawQualityPayload = {
    summary?: {
        complexity_hotspots?: unknown;
        duplicate_blocks?: unknown;
        dead_symbols?: unknown;
    };
};

type RawDeadPayload = {
    summary?: {
        dead_count?: unknown;
    };
};

async function readSetting(ctx: Context, key: string): Promise<unknown> {
    const settingsGet = (ctx.fns as { settings?: { get?: (o: { module: string; scopeType: string; key: string }) => Promise<unknown> } })?.settings?.get;
    if (typeof settingsGet === "function") {
        try {
            return await settingsGet({ module: "codeSafety", scopeType: "global", key });
        } catch {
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

function extractJsonObject(raw: string): Record<string, unknown> | null {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            return parsed as Record<string, unknown>;
        }
        // Best-effort: fallback to brace slicing if Wingbox prefixed a warning line.
    } catch {
        // ignore
    }
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start === -1 || end <= start) return null;
    try {
        const parsed = JSON.parse(trimmed.slice(start, end + 1)) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            return parsed as Record<string, unknown>;
        }
        // Optional JSON payload unparseable; caller handles null.
    } catch {
        // ignore
    }
    return null;
}

function stripAnsi(raw: string): string {
    return raw.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, "");
}

function isJsonPayloadLine(trimmed: string): boolean {
    if (!trimmed) return true;
    if (trimmed.startsWith("{") || trimmed.startsWith("}")) return true;
    if (trimmed === "[" || trimmed === "]" || trimmed === "]," || trimmed === "[]") return true;
    if (/^"[^"]+"\s*:/.test(trimmed)) return true;
    if (trimmed.startsWith('[{"') || trimmed.startsWith('["')) return true;
    return false;
}

function recordProgressLine(tracker: types.codeSafety.RunningGate | null, rawLine: string): void {
    if (!tracker) return;
    const clean = stripAnsi(rawLine).trim();
    if (!clean || isJsonPayloadLine(clean)) return;
    const clipped = clean.length > MAX_LOG_LINE_LEN ? `${clean.slice(0, MAX_LOG_LINE_LEN)}…` : clean;
    if (/index|build|syntax pass|resolution pass|parse|parsing|code-graph|dispatch root|loaded/i.test(clipped)) {
        tracker.stage = "Indexing code graph...";
    } else if (/check|gate|rule|arch|security|quality|wiring|dead|analyz|scan/i.test(clipped)) {
        tracker.stage = "Running Wingbox checks...";
    }
    if (tracker.logs[tracker.logs.length - 1] !== clipped) {
        tracker.logs.push(clipped);
        if (tracker.logs.length > MAX_PROGRESS_LOGS) {
            tracker.logs.splice(0, tracker.logs.length - MAX_PROGRESS_LOGS);
        }
    }
}

async function readStreamText(
    stream: ReadableStream<Uint8Array> | number | null | undefined,
    onLine?: (line: string) => void,
    signal?: AbortSignal,
): Promise<string> {
    if (!stream || typeof stream === "number") return "";
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let full = "";
    let pending = "";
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
            if (value) {
                const chunk = decoder.decode(value, { stream: true });
                full += chunk;
                if (onLine) {
                    pending += chunk;
                    const parts = pending.split(/\r?\n/);
                    pending = parts.pop() ?? "";
                    for (const part of parts) onLine(part);
                }
            }
        }
        const tail = decoder.decode();
        if (tail) {
            full += tail;
            if (onLine) pending += tail;
        }
        if (onLine && pending) onLine(pending);
    } catch {
        // Stream aborted/cancelled after timeout; return partial buffered text.
        return full;
    } finally {
        if (signal) signal.removeEventListener("abort", onAbort);
        reader.releaseLock();
    }
    return full;
}

async function runCli(
    cmd: string[],
    args: string[],
    env: Record<string, string | undefined>,
    timeoutMs: number,
    onLine?: (line: string) => void,
    cancelSignal?: AbortSignal,
): Promise<{ stdout: string; stderr: string; exitCode: number | null; cancelled?: boolean; error?: string }> {
    if (cancelSignal?.aborted) {
        return { stdout: "", stderr: "", exitCode: null, cancelled: true, error: "Wingbox scan cancelled." };
    }
    try {
        const proc = Bun.spawn([...cmd, ...args], {
            stdout: "pipe",
            stderr: "pipe",
            env,
        });
        const controller = new AbortController();
        let timedOut = false;
        let cancelled = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let onCancel: (() => void) | undefined;
        const stopPromise = new Promise<{ kind: "timeout" | "cancelled" }>((resolveStop) => {
            timer = setTimeout(() => {
                timedOut = true;
                controller.abort();
                try {
                    // Best-effort SIGKILL so stalled children cannot hold pipes open.
                    proc.kill("SIGKILL");
                } catch {
                    // Process may have already exited.
                }
                resolveStop({ kind: "timeout" });
            }, timeoutMs);
            if (cancelSignal) {
                onCancel = () => {
                    cancelled = true;
                    controller.abort();
                    try {
                        // Immediately stop subprocess on explicit user cancel.
                        proc.kill("SIGKILL");
                    } catch {
                        // Process may have already exited.
                        resolveStop({ kind: "cancelled" });
                        return;
                    }
                    resolveStop({ kind: "cancelled" });
                };
                cancelSignal.addEventListener("abort", onCancel, { once: true });
            }
        });
        const stdoutPromise = readStreamText(proc.stdout, onLine, controller.signal);
        const stderrPromise = readStreamText(proc.stderr, onLine, controller.signal);
        const runPromise = Promise.all([stdoutPromise, stderrPromise, proc.exited]).then(
            ([stdout, stderr, exitCode]) => ({ kind: "done" as const, stdout, stderr, exitCode }),
        );
        const settled = await Promise.race([runPromise, stopPromise]);
        if (timer) clearTimeout(timer);
        if (cancelSignal && onCancel) cancelSignal.removeEventListener("abort", onCancel);
        if (settled.kind === "cancelled" || cancelled || cancelSignal?.aborted) {
            void runPromise.catch(() => {
                // Ignore late cleanup rejections after cancel.
            });
            return { stdout: "", stderr: "", exitCode: null, cancelled: true, error: "Wingbox scan cancelled." };
        }
        if (settled.kind !== "done" || timedOut) {
            void runPromise.catch(() => {
                // Ignore late cleanup rejections after timeout.
            });
            return { stdout: "", stderr: "", exitCode: null, error: `Wingbox command timed out after ${timeoutMs}ms.` };
        }
        return { stdout: settled.stdout, stderr: settled.stderr, exitCode: settled.exitCode };
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return { stdout: "", stderr: "", exitCode: null, error: `Failed to spawn Wingbox: ${msg}` };
    }
}

function normalizeSeverity(raw: unknown): "error" | "warning" | "info" {
    const val = String(raw ?? "").toLowerCase();
    if (val === "error" || val === "critical" || val === "high") return "error";
    if (val === "warning" || val === "warn" || val === "medium") return "warning";
    return "info";
}

function normalizeChecks(raw: string[] | string | undefined): string[] {
    if (Array.isArray(raw)) {
        return raw.flatMap(item => String(item).split(",")).map(s => s.trim()).filter(Boolean);
    }
    if (typeof raw === "string") {
        return raw.split(",").map(s => s.trim()).filter(Boolean);
    }
    return [];
}

function resolveCachePath(ctx: Context): string | null {
    const explicit = ctx.env?.CODE_SAFETY_CACHE_FILE?.trim();
    if (explicit) return resolve(explicit);
    const runtimeDirFn = (ctx.fns as {
        procs?: { project?: { runtimeDir?: (o: Record<string, never>) => string } };
    })?.procs?.project?.runtimeDir;
    if (typeof runtimeDirFn === "function") {
        try {
            const dir = runtimeDirFn({});
            if (typeof dir === "string" && dir.trim()) {
                return join(resolve(dir.trim()), "code-safety-cache.json");
            }
        } catch {
            // Best-effort runtime dir lookup; skip disk cache when unavailable.
            return null;
        }
    }
    return null;
}

function isCancelledLike(entry: types.codeSafety.GateResult | null | undefined): boolean {
    if (!entry) return false;
    return entry.status === "cancelled"
        || (entry.status === "unavailable" && /cancelled/i.test(entry.error ?? ""));
}

function hydrateCache(ctx: Context, state: types.codeSafety.State): void {
    if (state.hydratedFromDisk) return;
    state.hydratedFromDisk = true;
    const cachePath = resolveCachePath(ctx);
    if (!cachePath || !existsSync(cachePath)) return;
    try {
        const parsed = JSON.parse(readFileSync(cachePath, "utf8")) as {
            lastGate?: types.codeSafety.GateResult | null;
            byWorkspace?: Record<string, types.codeSafety.GateResult>;
        };
        if (!parsed || typeof parsed !== "object") return;
        const merged: Record<string, types.codeSafety.GateResult> = {};
        if (parsed.byWorkspace && typeof parsed.byWorkspace === "object") {
            for (const [ws, entry] of Object.entries(parsed.byWorkspace)) {
                if (entry && typeof entry === "object" && !isCancelledLike(entry)) {
                    merged[resolve(ws)] = entry;
                }
            }
        }
        if (state.byWorkspace) {
            for (const [ws, entry] of Object.entries(state.byWorkspace)) {
                merged[resolve(ws)] = entry;
            }
        }
        if (Object.keys(merged).length > 0) {
            state.byWorkspace = merged;
        }
        if (!state.lastGate && parsed.lastGate && !isCancelledLike(parsed.lastGate)) {
            state.lastGate = parsed.lastGate;
        }
        // Best-effort disk cache hydration; corrupt or unreadable files are ignored.
    } catch {
        // ignore
    }
}

function persistCache(ctx: Context, state: types.codeSafety.State): void {
    const cachePath = resolveCachePath(ctx);
    if (!cachePath) return;
    try {
        const compact = (entry: types.codeSafety.GateResult): types.codeSafety.GateResult => (
            entry.findings.length > MAX_PERSISTED_FINDINGS
                ? { ...entry, findings: entry.findings.slice(0, MAX_PERSISTED_FINDINGS) }
                : entry
        );
        const byWorkspace: Record<string, types.codeSafety.GateResult> = {};
        for (const [ws, entry] of Object.entries(state.byWorkspace ?? {})) {
            if (entry && !isCancelledLike(entry)) {
                byWorkspace[ws] = compact(entry);
            }
        }
        const lastGate = state.lastGate && !isCancelledLike(state.lastGate)
            ? compact(state.lastGate)
            : null;
        mkdirSync(dirname(cachePath), { recursive: true });
        const tmpPath = `${cachePath}.${process.pid}.${Date.now()}.tmp`;
        writeFileSync(tmpPath, JSON.stringify({ version: 1, lastGate, byWorkspace }), "utf8");
        renameSync(tmpPath, cachePath);
        // Best-effort cache persistence; disk write errors never fail a gate run.
    } catch {
        // ignore
    }
}

function cacheResult(
    ctx: Context,
    result: types.codeSafety.GateResult,
    shouldCache: boolean,
    cancelSignal?: AbortSignal,
): types.codeSafety.GateResult {
    if (cancelSignal?.aborted) {
        return {
            ...result,
            ok: false,
            status: "cancelled",
            error: "Wingbox scan cancelled.",
        };
    }
    if (shouldCache && !isCancelledLike(result)) {
        const st = ((ctx.state.codeSafety ??= {}) as types.codeSafety.State);
        hydrateCache(ctx, st);
        if (st.cancelledByWorkspace?.[result.workspace]) {
            delete st.cancelledByWorkspace[result.workspace];
        }
        st.lastGate = result;
        st.byWorkspace = {
            ...(st.byWorkspace ?? {}),
            [result.workspace]: result,
        };
        persistCache(ctx, st);
    }
    return result;
}

/**
 * Runs deterministic Wingbox quality gate checks against the workspace code graph and caches the normalized summary.
 *
 * Evaluates architecture, security, quality, risk, and wiring rules over git diffs or full repositories
 * using the local Wingbox code graph (including blast radius, dependents, and impact hotspots), caching
 * results in `ctx.state.codeSafety.byWorkspace[workspace]` and `ctx.state.codeSafety.lastGate`. Streams
 * Wingbox stdout/stderr incrementally into `ctx.state.codeSafety.runningByWorkspace[workspace]` so UI
 * surfaces can display live indexing and check progress. Handles missing binaries, unindexed workspaces,
 * and CLI failures gracefully without throwing.
 *
 * @param opts.workspace Optional workspace root directory; defaults to the Hyper project root.
 * @param opts.checks Optional list (or comma-separated string) of Wingbox check families (for example `["arch", "security", "quality"]`).
 * @param opts.failOn Optional severity threshold (`"error"` or `"warning"`); defaults to setting `codeSafety.failOn`.
 * @param opts.base Optional git ref for `--diff` scoping (for example `"main"` or `"HEAD"`). When neither `base` nor `files` is set in a git workspace and `fullRepo` is not true, defaults to `"HEAD"`.
 * @param opts.files Optional workspace-relative file paths to scope the gate run.
 * @param opts.fullRepo When true, scans the entire repository without defaulting to `--diff HEAD` (uses a 180s default timeout and passes `--no-refresh` when `.wingbox/index.sexp` exists unless `noRefresh: false` is set).
 * @param opts.includeQuality When true, also runs `wingbox quality --format json --no-refresh` for hotspot counts.
 * @param opts.includeDead When true, also runs `wingbox dead --format json --no-refresh` for unused export counts.
 * @param opts.noRefresh Explicit override for `--no-refresh` on `wingbox gate` (defaults to `true` for `fullRepo` when `.wingbox/index.sexp` exists).
 * @param opts.cache When false, skips writing `ctx.state.codeSafety` cache and live tracker (default true).
 * @param opts.timeoutMs Optional CLI timeout in milliseconds (default 60000, or 180000 for `fullRepo: true`).
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts?: {
        /** Optional workspace root directory; defaults to the Hyper project root. */
        workspace?: string;
        /** Optional Wingbox check families to run (array or comma-separated string). */
        checks?: string[] | string;
        /** Minimum severity considered blocking (`"error"` or `"warning"`). */
        failOn?: "error" | "warning";
        /** Optional git base ref passed to `--diff` (defaults to `"HEAD"` in git repos when unscoped). */
        base?: string;
        /** Optional file paths to scope the gate run. */
        files?: string[];
        /** When true, scan the full repository instead of defaulting to `--diff HEAD`. */
        fullRepo?: boolean;
        /** When true, also fetch `wingbox quality` summary counts. */
        includeQuality?: boolean;
        /** When true, also fetch `wingbox dead` unused-export count. */
        includeDead?: boolean;
        /** When true, skip Wingbox automatic graph refresh before running gates. */
        noRefresh?: boolean;
        /** When false, skip updating `ctx.state.codeSafety` cache and running tracker (default true). */
        cache?: boolean;
        /** Optional subprocess timeout in milliseconds (default 60000). */
        timeoutMs?: number;
    },
): Promise<types.codeSafety.GateResult> {
    const startedAt = Date.now();
    const workspace = resolveWorkspace(ctx, opts?.workspace);
    const shouldCache = opts?.cache !== false;

    const scopedFiles = (opts?.files ?? []).map(f => f.trim()).filter(Boolean);
    const explicitBase = opts?.base?.trim() ? opts.base.trim() : null;
    const isFullRepo = Boolean(opts?.fullRepo);
    const base = explicitBase
        ?? (scopedFiles.length === 0 && !isFullRepo && existsSync(join(workspace, ".git")) ? "HEAD" : null);
    const defaultTimeout = isFullRepo ? FULL_REPO_TIMEOUT_MS : DEFAULT_TIMEOUT_MS;
    const timeoutMs = typeof opts?.timeoutMs === "number" && opts.timeoutMs > 0 ? opts.timeoutMs : defaultTimeout;
    const hasGraph = existsSync(join(workspace, ".wingbox", "index.sexp"));
    const shouldNoRefresh = opts?.noRefresh !== undefined
        ? opts.noRefresh
        : (isFullRepo && hasGraph);

    const st = ((ctx.state.codeSafety ??= {}) as types.codeSafety.State);
    let tracker: types.codeSafety.RunningGate | null = null;
    const cancelController = new AbortController();
    const cancelRun = (): void => {
        cancelController.abort();
    };
    if (shouldCache) {
        st.runningByWorkspace ??= {};
        st.cancelByWorkspace ??= {};
        st.cancelByWorkspace[workspace] = cancelRun;
        const existing = st.runningByWorkspace[workspace];
        const initialStage = !hasGraph || !shouldNoRefresh
            ? "Indexing code graph..."
            : "Running Wingbox checks...";
        if (existing) {
            existing.mode = isFullRepo ? "full" : "diff";
            existing.base = base;
            existing.stage = initialStage;
            tracker = existing;
        } else {
            tracker = {
                workspace,
                mode: isFullRepo ? "full" : "diff",
                base,
                startedAt,
                stage: initialStage,
                logs: [],
            };
            st.runningByWorkspace[workspace] = tracker;
        }
    }

    try {
        const rawEnabled = await readSetting(ctx, "enabled");
        const enabled = rawEnabled === undefined
            ? (ctx.env?.CODE_SAFETY_ENABLED === undefined ? true : ctx.env.CODE_SAFETY_ENABLED !== "false" && ctx.env.CODE_SAFETY_ENABLED !== "0")
            : Boolean(rawEnabled);

        const rawFailOn = opts?.failOn ?? await readSetting(ctx, "failOn") ?? ctx.env?.CODE_SAFETY_FAIL_ON ?? "error";
        const failOn: "error" | "warning" = rawFailOn === "warning" ? "warning" : "error";

        if (!enabled) {
            return cacheResult(ctx, {
                ok: true,
                status: "disabled",
                workspace,
                ranAt: new Date().toISOString(),
                elapsedMs: Date.now() - startedAt,
                failOn,
                base,
                checksRun: [],
                checkedFiles: 0,
                counts: { total: 0, error: 0, warning: 0, info: 0 },
                findingsByFamily: {},
                findings: [],
                quality: null,
                deadCount: null,
                exitCode: null,
                error: "Code Safety plugin is disabled (codeSafety.enabled = false).",
            }, shouldCache, cancelController.signal);
        }

        const bin = await ctx.fns.codeSafety.resolveBin({});
        if (!bin.available || bin.cmd.length === 0) {
            return cacheResult(ctx, {
                ok: false,
                status: "unavailable",
                workspace,
                ranAt: new Date().toISOString(),
                elapsedMs: Date.now() - startedAt,
                failOn,
                base,
                checksRun: [],
                checkedFiles: 0,
                counts: { total: 0, error: 0, warning: 0, info: 0 },
                findingsByFamily: {},
                findings: [],
                quality: null,
                deadCount: null,
                exitCode: null,
                error: bin.error ?? "Wingbox binary not found.",
            }, shouldCache, cancelController.signal);
        }

        const args: string[] = ["gate"];
        if (scopedFiles.length > 0) args.push(...scopedFiles);
        if (base) args.push("--diff", base);
        const checks = normalizeChecks(opts?.checks);
        if (checks.length > 0) args.push("--checks", checks.join(","));
        if (shouldNoRefresh) args.push("--no-refresh");
        args.push("--fail-on", failOn, "--format", "json", "--root", workspace);

        const spawnEnv: Record<string, string | undefined> = {
            ...process.env,
            ...(ctx.env ?? {}),
            PYTHONUNBUFFERED: "1",
        };
        const run = await runCli(
            bin.cmd,
            args,
            spawnEnv,
            timeoutMs,
            (line) => recordProgressLine(tracker, line),
            cancelController.signal,
        );

        if (run.cancelled || cancelController.signal.aborted) {
            return {
                ok: false,
                status: "cancelled",
                workspace,
                ranAt: new Date().toISOString(),
                elapsedMs: Date.now() - startedAt,
                failOn,
                base,
                checksRun: [],
                checkedFiles: 0,
                counts: { total: 0, error: 0, warning: 0, info: 0 },
                findingsByFamily: {},
                findings: [],
                quality: null,
                deadCount: null,
                exitCode: run.exitCode,
                error: run.error ?? "Wingbox scan cancelled.",
            };
        }

        if (run.error) {
            return cacheResult(ctx, {
                ok: false,
                status: "unavailable",
                workspace,
                ranAt: new Date().toISOString(),
                elapsedMs: Date.now() - startedAt,
                failOn,
                base,
                checksRun: [],
                checkedFiles: 0,
                counts: { total: 0, error: 0, warning: 0, info: 0 },
                findingsByFamily: {},
                findings: [],
                quality: null,
                deadCount: null,
                exitCode: run.exitCode,
                error: run.error,
            }, shouldCache, cancelController.signal);
        }

        const parsed = extractJsonObject(run.stdout) as RawGatePayload | null;
        if (!parsed) {
            const detail = run.stderr.trim() || run.stdout.trim() || `Wingbox exited with code ${run.exitCode ?? "unknown"}.`;
            return cacheResult(ctx, {
                ok: false,
                status: run.exitCode === 3 ? "unavailable" : "fail",
                workspace,
                ranAt: new Date().toISOString(),
                elapsedMs: Date.now() - startedAt,
                failOn,
                base,
                checksRun: [],
                checkedFiles: 0,
                counts: { total: 0, error: 0, warning: 0, info: 0 },
                findingsByFamily: {},
                findings: [],
                quality: null,
                deadCount: null,
                exitCode: run.exitCode,
                error: detail,
            }, shouldCache, cancelController.signal);
        }

        const rawFindings = Array.isArray(parsed.findings) ? (parsed.findings as RawFinding[]) : [];
        const findings: types.codeSafety.GateResult["findings"] = rawFindings.map(item => ({
            ruleId: String(item.rule_id ?? "UNKNOWN"),
            family: String(item.family ?? "general"),
            severity: normalizeSeverity(item.severity),
            file: String(item.file ?? ""),
            line: typeof item.line === "number" && Number.isFinite(item.line) ? item.line : 1,
            ...(typeof item.end_line === "number" && Number.isFinite(item.end_line) ? { endLine: item.end_line } : {}),
            ...(typeof item.symbol === "string" && item.symbol ? { symbol: item.symbol } : {}),
            message: String(item.message ?? ""),
            ...(typeof item.hint === "string" && item.hint ? { hint: item.hint } : {}),
        }));

        const counts = { total: findings.length, error: 0, warning: 0, info: 0 };
        for (const f of findings) counts[f.severity]++;

        const checksRun = Array.isArray(parsed.checks_run) ? parsed.checks_run.map(String) : [];
        const checkedFiles = Array.isArray(parsed.checked_files) ? parsed.checked_files.length : 0;

        const findingsByFamily: Record<string, number> = {};
        const rawByFamily = parsed.metrics?.findings_by_family;
        if (rawByFamily && typeof rawByFamily === "object" && !Array.isArray(rawByFamily)) {
            for (const [family, count] of Object.entries(rawByFamily as Record<string, unknown>)) {
                if (typeof count === "number" && Number.isFinite(count)) findingsByFamily[family] = count;
            }
        }

        const payloadError = typeof parsed.error === "string" && parsed.error.trim() ? parsed.error.trim() : undefined;
        const missingGraph = run.exitCode === 3 || Boolean(payloadError && /missing code graph/i.test(payloadError));

        let status: types.codeSafety.GateResult["status"];
        let ok: boolean;
        let error: string | undefined = payloadError;

        if (missingGraph) {
            status = "unavailable";
            ok = false;
            error = error ?? (run.stderr.trim() || "Missing Wingbox code graph (.wingbox/index.sexp).");
        } else if (payloadError) {
            status = "fail";
            ok = false;
        } else {
            const hasBlocking = failOn === "warning"
                ? (counts.error > 0 || counts.warning > 0)
                : counts.error > 0;
            if (hasBlocking || run.exitCode === 1) {
                status = "fail";
                ok = false;
            } else if (run.exitCode !== 0) {
                status = "fail";
                ok = false;
                error = run.stderr.trim() || `Wingbox gate exited with code ${run.exitCode}.`;
            } else if (counts.total > 0 || parsed.status === "warn") {
                status = "warn";
                ok = true;
            } else {
                status = "pass";
                ok = true;
            }
        }

        let quality: types.codeSafety.GateResult["quality"] = null;
        let deadCount: number | null = null;

        if (status !== "unavailable") {
            if (opts?.includeQuality) {
                if (tracker) tracker.stage = "Running Wingbox checks...";
                const qArgs = ["quality", ...scopedFiles, "--root", workspace, "--format", "json", "--no-refresh"];
                const qRun = await runCli(bin.cmd, qArgs, spawnEnv, timeoutMs, undefined, cancelController.signal);
                if (qRun.cancelled || cancelController.signal.aborted) {
                    return {
                        ok: false,
                        status: "cancelled",
                        workspace,
                        ranAt: new Date().toISOString(),
                        elapsedMs: Date.now() - startedAt,
                        failOn,
                        base,
                        checksRun: [],
                        checkedFiles: 0,
                        counts: { total: 0, error: 0, warning: 0, info: 0 },
                        findingsByFamily: {},
                        findings: [],
                        quality: null,
                        deadCount: null,
                        exitCode: qRun.exitCode,
                        error: qRun.error ?? "Wingbox scan cancelled.",
                    };
                }
                const qJson = extractJsonObject(qRun.stdout) as RawQualityPayload | null;
                if (qJson?.summary) {
                    quality = {
                        complexityHotspots: Number(qJson.summary.complexity_hotspots ?? 0),
                        duplicateBlocks: Number(qJson.summary.duplicate_blocks ?? 0),
                        deadSymbols: Number(qJson.summary.dead_symbols ?? 0),
                    };
                }
            }
            if (opts?.includeDead) {
                if (tracker) tracker.stage = "Running Wingbox checks...";
                const dArgs = ["dead", ...scopedFiles, "--root", workspace, "--format", "json", "--no-refresh"];
                const dRun = await runCli(bin.cmd, dArgs, spawnEnv, timeoutMs, undefined, cancelController.signal);
                if (dRun.cancelled || cancelController.signal.aborted) {
                    return {
                        ok: false,
                        status: "cancelled",
                        workspace,
                        ranAt: new Date().toISOString(),
                        elapsedMs: Date.now() - startedAt,
                        failOn,
                        base,
                        checksRun: [],
                        checkedFiles: 0,
                        counts: { total: 0, error: 0, warning: 0, info: 0 },
                        findingsByFamily: {},
                        findings: [],
                        quality: null,
                        deadCount: null,
                        exitCode: dRun.exitCode,
                        error: dRun.error ?? "Wingbox scan cancelled.",
                    };
                }
                const dJson = extractJsonObject(dRun.stdout) as RawDeadPayload | null;
                if (dJson?.summary && typeof dJson.summary.dead_count === "number") {
                    deadCount = dJson.summary.dead_count;
                }
            }
        }

        const elapsedMs = typeof parsed.metrics?.elapsed_ms === "number" && Number.isFinite(parsed.metrics.elapsed_ms)
            ? Math.round(parsed.metrics.elapsed_ms)
            : Date.now() - startedAt;

        return cacheResult(ctx, {
            ok,
            status,
            workspace,
            ranAt: new Date().toISOString(),
            elapsedMs,
            failOn,
            base,
            checksRun,
            checkedFiles,
            counts,
            findingsByFamily,
            findings,
            quality,
            deadCount,
            exitCode: run.exitCode,
            ...(error ? { error } : {}),
        }, shouldCache, cancelController.signal);
    } finally {
        if (st.cancelByWorkspace?.[workspace] === cancelRun) {
            delete st.cancelByWorkspace[workspace];
        }
        if (tracker && st.runningByWorkspace?.[workspace] === tracker) {
            delete st.runningByWorkspace[workspace];
        }
    }
}
