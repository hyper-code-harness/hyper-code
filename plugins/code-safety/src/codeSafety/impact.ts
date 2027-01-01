import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const DEFAULT_TIMEOUT_MS = 20_000;

type RawImpactRow = {
    file?: unknown;
    depth?: unknown;
    via?: unknown;
    through?: unknown;
};

type RawImpactEntry = {
    file?: unknown;
    direct?: unknown;
    total?: unknown;
    rows?: unknown;
    error?: unknown;
    suggestions?: unknown;
};

type RawCallerRow = {
    caller_qualified?: unknown;
    caller_module?: unknown;
    caller_fn?: unknown;
    target_qualified?: unknown;
    file?: unknown;
    line?: unknown;
    col?: unknown;
    depth?: unknown;
    via?: unknown;
    snippet?: unknown;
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

async function runCli(
    cmd: string[],
    args: string[],
    env: Record<string, string | undefined>,
    timeoutMs: number,
): Promise<{ stdout: string; stderr: string; exitCode: number | null; error?: string }> {
    try {
        const proc = Bun.spawn([...cmd, ...args], {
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
                    // Best-effort SIGKILL so stalled children cannot hold pipes open.
                    proc.kill("SIGKILL");
                } catch {
                    // Process may have already exited.
                }
                resolveTimeout({ kind: "timeout" });
            }, timeoutMs);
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
            return { stdout: "", stderr: "", exitCode: null, error: `Wingbox command timed out after ${timeoutMs}ms.` };
        }
        return { stdout: settled.stdout, stderr: settled.stderr, exitCode: settled.exitCode };
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return { stdout: "", stderr: "", exitCode: null, error: `Failed to spawn Wingbox: ${msg}` };
    }
}

function hasDispatchRootsInConfig(workspace: string): boolean {
    const configPath = join(workspace, ".wingbox", "config.yaml");
    if (!existsSync(configPath)) return false;
    try {
        const text = readFileSync(configPath, "utf8");
        return /^\s*dispatch_roots\s*:/m.test(text);
    } catch {
        // Optional config file unreadable; treat as unconfigured.
        return false;
    }
}

function resolveTargets(
    rawTarget: string,
    workspace: string,
    dispatchRoots: string[],
): { normalized: string; impactTarget: string | null; callersTarget: string | null } {
    let stripped = rawTarget.trim();
    let matchedDispatchRoot = false;
    for (const root of dispatchRoots) {
        if (stripped.startsWith(root + ".")) {
            stripped = stripped.slice(root.length + 1);
            matchedDispatchRoot = true;
            break;
        }
    }

    if (stripped.includes("::")) {
        const [filePart] = stripped.split("::");
        const hasPath = Boolean(filePart && (filePart.includes("/") || /\.[a-z0-9]+$/i.test(filePart)));
        return {
            normalized: stripped,
            impactTarget: hasPath ? filePart! : null,
            callersTarget: stripped,
        };
    }

    const looksLikeFile = stripped.includes("/") || /\.[a-z0-9]{1,8}$/i.test(stripped);
    if (looksLikeFile && !matchedDispatchRoot) {
        return {
            normalized: stripped,
            impactTarget: stripped,
            callersTarget: null,
        };
    }

    // Dotted dispatch target such as `agent.run` or `codeSafety.gate` -> try matching file + symbol callers.
    if (stripped.includes(".")) {
        const segments = stripped.split(".").filter(Boolean);
        const fnName = segments[segments.length - 1]!;
        const modPath = segments.slice(0, -1).join("/");
        const candidates = [
            `src/${modPath}/${fnName}.ts`,
            `src/${modPath}/${fnName}.tsx`,
            `${modPath}/${fnName}.ts`,
            `${modPath}/${fnName}.py`,
        ];
        const existingFile = candidates.find(rel => existsSync(join(workspace, rel))) ?? null;
        return {
            normalized: stripped,
            impactTarget: existingFile,
            callersTarget: `${modPath}::${fnName}`,
        };
    }

    return {
        normalized: stripped,
        impactTarget: null,
        callersTarget: stripped,
    };
}

function cacheImpact(ctx: Context, result: types.codeSafety.ImpactResult): types.codeSafety.ImpactResult {
    const st = ((ctx.state.codeSafety ??= {}) as types.codeSafety.State);
    st.lastImpact = result;
    return result;
}

function isNoMatchError(message: string): boolean {
    return /no[-_\s]?match|not found|unknown (?:file|target|symbol)/i.test(message);
}

function findExactBasenameMatches(
    target: string,
    candidates: types.codeSafety.TargetSuggestion[],
): string[] {
    if (!target || target.includes("/") || target.includes("::")) return [];
    const needle = target.toLowerCase();
    const hasExt = /\.[a-z0-9]{1,8}$/i.test(needle);
    const matches: string[] = [];
    const seen = new Set<string>();
    for (const candidate of candidates) {
        if (candidate.kind !== "file" && candidate.kind !== "finding") continue;
        const rel = candidate.target;
        const slash = rel.lastIndexOf("/");
        const base = (slash >= 0 ? rel.slice(slash + 1) : rel).toLowerCase();
        const dot = base.lastIndexOf(".");
        const stem = dot > 0 ? base.slice(0, dot) : base;
        if (base === needle || (!hasExt && stem === needle)) {
            if (!seen.has(rel)) {
                seen.add(rel);
                matches.push(rel);
            }
        }
    }
    return matches;
}

function parseImpactRun(
    impactRun: { stdout: string; stderr: string; exitCode: number | null; error?: string },
): {
    ok: boolean;
    directCount: number;
    totalCount: number;
    impactedFiles: types.codeSafety.ImpactResult["impactedFiles"];
    suggestions: string[];
    error?: string;
    noMatch: boolean;
} {
    const impactedFiles: types.codeSafety.ImpactResult["impactedFiles"] = [];
    const suggestions: string[] = [];
    if (impactRun.error) {
        return { ok: false, directCount: 0, totalCount: 0, impactedFiles, suggestions, error: impactRun.error, noMatch: false };
    }
    const payload = extractJsonObject(impactRun.stdout);
    const entries = Array.isArray(payload?.impact) ? (payload.impact as RawImpactEntry[]) : [];
    const first = entries[0];
    if (first) {
        if (typeof first.error === "string" && first.error) {
            if (Array.isArray(first.suggestions)) {
                for (const s of first.suggestions) suggestions.push(String(s));
            }
            return {
                ok: false,
                directCount: 0,
                totalCount: 0,
                impactedFiles,
                suggestions,
                error: `impact: ${first.error}`,
                noMatch: isNoMatchError(first.error),
            };
        }
        const directCount = typeof first.direct === "number" ? first.direct : 0;
        const totalCount = typeof first.total === "number" ? first.total : 0;
        if (Array.isArray(first.rows)) {
            for (const row of first.rows as RawImpactRow[]) {
                impactedFiles.push({
                    file: String(row.file ?? ""),
                    depth: typeof row.depth === "number" ? row.depth : 1,
                    via: String(row.via ?? "imports"),
                    through: typeof row.through === "string" ? row.through : null,
                });
            }
        }
        return { ok: true, directCount, totalCount, impactedFiles, suggestions, noMatch: false };
    }
    if (impactRun.exitCode !== 0) {
        const detail = impactRun.stderr.trim() || impactRun.stdout.trim() || `impact exited ${impactRun.exitCode}`;
        return {
            ok: false,
            directCount: 0,
            totalCount: 0,
            impactedFiles,
            suggestions,
            error: detail,
            noMatch: isNoMatchError(detail),
        };
    }
    return { ok: false, directCount: 0, totalCount: 0, impactedFiles, suggestions, noMatch: false };
}

/**
 * Analyzes Wingbox blast radius, impact, dependents, and static callers for a file or symbol in the code graph.
 *
 * Runs `wingbox impact` and `wingbox callers` against the local `.wingbox` code graph to list affected
 * files, reverse dependencies, dependents, and call sites before editing shared code. Recognizes
 * configured `codeSafety.dispatchRoots` prefixes (such as `ctx.fns.agent.run`) and reports whether
 * `.wingbox/config.yaml` declares `dispatch_roots` for registry-dispatched call graphs.
 *
 * @param opts.target File path, symbol name, `file::symbol`, or dispatch-prefixed call such as `ctx.fns.codeSafety.gate`.
 * @param opts.workspace Optional workspace root directory; defaults to the Hyper project root.
 * @param opts.depth Optional traversal hop depth (1-6, default 2).
 * @param opts.timeoutMs Optional CLI timeout in milliseconds (default 20000).
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** File path, symbol name, `file::symbol`, or dispatch-prefixed target. */
        target: string;
        /** Optional workspace root directory; defaults to the Hyper project root. */
        workspace?: string;
        /** Optional traversal hop depth (1-6, default 2). */
        depth?: number;
        /** Optional subprocess timeout in milliseconds (default 20000). */
        timeoutMs?: number;
    },
): Promise<types.codeSafety.ImpactResult> {
    const workspace = resolveWorkspace(ctx, opts?.workspace);
    const target = String(opts?.target ?? "").trim();
    const rawDepth = typeof opts?.depth === "number" && Number.isFinite(opts.depth) ? Math.floor(opts.depth) : 2;
    const depth = Math.max(1, Math.min(6, rawDepth));
    const timeoutMs = typeof opts?.timeoutMs === "number" && opts.timeoutMs > 0 ? opts.timeoutMs : DEFAULT_TIMEOUT_MS;

    const rawRoots = await readSetting(ctx, "dispatchRoots");
    const rootsStr = typeof rawRoots === "string" ? rawRoots : (ctx.env?.CODE_SAFETY_DISPATCH_ROOTS ?? "ctx.fns");
    const dispatchRoots = rootsStr.split(",").map(s => s.trim()).filter(Boolean);
    const dispatchRootsInConfig = hasDispatchRootsInConfig(workspace);

    if (!target) {
        return cacheImpact(ctx, {
            ok: false,
            target: "",
            normalizedTarget: "",
            workspace,
            depth,
            dispatchRoots,
            dispatchRootsInConfig,
            directCount: 0,
            totalCount: 0,
            impactedFiles: [],
            callers: [],
            suggestions: [],
            error: "Target file or symbol is required.",
        });
    }

    const bin = await ctx.fns.codeSafety.resolveBin({});
    const resolved = resolveTargets(target, workspace, dispatchRoots);

    if (!bin.available || bin.cmd.length === 0) {
        return cacheImpact(ctx, {
            ok: false,
            target,
            normalizedTarget: resolved.normalized,
            workspace,
            depth,
            dispatchRoots,
            dispatchRootsInConfig,
            directCount: 0,
            totalCount: 0,
            impactedFiles: [],
            callers: [],
            suggestions: [],
            error: bin.error ?? "Wingbox binary not found.",
        });
    }

    const spawnEnv: Record<string, string | undefined> = { ...process.env, ...(ctx.env ?? {}) };

    const [impactRun, callersRun] = await Promise.all([
        resolved.impactTarget
            ? runCli(bin.cmd, ["impact", resolved.impactTarget, String(depth), "--root", workspace, "--json"], spawnEnv, timeoutMs)
            : Promise.resolve(null),
        resolved.callersTarget
            ? runCli(bin.cmd, ["callers", resolved.callersTarget, "--depth", String(depth), "--root", workspace, "--format", "json", "--no-refresh"], spawnEnv, timeoutMs)
            : Promise.resolve(null),
    ]);

    let normalizedTarget = resolved.normalized;
    let directCount = 0;
    let totalCount = 0;
    let impactedFiles: types.codeSafety.ImpactResult["impactedFiles"] = [];
    const suggestions: string[] = [];
    const errors: string[] = [];
    let anySuccess = false;
    let hadNoMatch = false;

    if (impactRun) {
        const parsed = parseImpactRun(impactRun);
        if (parsed.ok) {
            anySuccess = true;
            directCount = parsed.directCount;
            totalCount = parsed.totalCount;
            impactedFiles = parsed.impactedFiles;
        } else {
            if (parsed.error) errors.push(parsed.error);
            if (parsed.noMatch) hadNoMatch = true;
            for (const s of parsed.suggestions) suggestions.push(s);
        }
    }

    const callers: types.codeSafety.ImpactResult["callers"] = [];
    if (callersRun) {
        if (callersRun.error) {
            errors.push(callersRun.error);
        } else {
            const payload = extractJsonObject(callersRun.stdout);
            if (payload && Array.isArray(payload.callers)) {
                anySuccess = true;
                for (const row of payload.callers as RawCallerRow[]) {
                    callers.push({
                        callerQualified: String(row.caller_qualified ?? ""),
                        callerModule: String(row.caller_module ?? ""),
                        callerFn: String(row.caller_fn ?? ""),
                        targetQualified: String(row.target_qualified ?? ""),
                        file: String(row.file ?? ""),
                        line: typeof row.line === "number" ? row.line : 1,
                        col: typeof row.col === "number" ? row.col : 1,
                        depth: typeof row.depth === "number" ? row.depth : 1,
                        via: String(row.via ?? "static"),
                        snippet: String(row.snippet ?? ""),
                    });
                }
            } else if (callersRun.exitCode !== 0) {
                const detail = callersRun.stderr.trim() || callersRun.stdout.trim() || `callers exited ${callersRun.exitCode}`;
                if (isNoMatchError(detail)) hadNoMatch = true;
                errors.push(detail);
            }
        }
    }

    if (!anySuccess && hadNoMatch) {
        const suggestFn = (ctx.fns.codeSafety as {
            suggestTargets?: (o: {
                workspace?: string;
                query?: string;
                limit?: number;
            }) => Promise<types.codeSafety.TargetSuggestion[]>;
        })?.suggestTargets;

        let indexedCandidates: types.codeSafety.TargetSuggestion[] = [];
        if (typeof suggestFn === "function") {
            try {
                indexedCandidates = await suggestFn({ workspace, query: target, limit: 12 });
            } catch {
                // Optional target autocomplete lookup failed; fall back to Wingbox suggestions.
                indexedCandidates = [];
            }
        }

        const exactMatches = findExactBasenameMatches(target, indexedCandidates);
        if (exactMatches.length === 1 && exactMatches[0] !== resolved.impactTarget) {
            const retryPath = exactMatches[0]!;
            const retryRun = await runCli(
                bin.cmd,
                ["impact", retryPath, String(depth), "--root", workspace, "--json"],
                spawnEnv,
                timeoutMs,
            );
            const retryParsed = parseImpactRun(retryRun);
            if (retryParsed.ok) {
                anySuccess = true;
                normalizedTarget = retryPath;
                directCount = retryParsed.directCount;
                totalCount = retryParsed.totalCount;
                impactedFiles = retryParsed.impactedFiles;
                errors.length = 0;
                suggestions.length = 0;
            }
        }

        if (!anySuccess) {
            const merged = new Set<string>();
            for (const m of exactMatches) merged.add(m);
            for (const c of indexedCandidates) {
                if (merged.size >= 12) break;
                merged.add(c.target);
            }
            for (const s of suggestions) {
                if (merged.size >= 12) break;
                merged.add(s);
            }
            suggestions.length = 0;
            for (const item of merged) suggestions.push(item);

            errors.length = 0;
            if (suggestions.length > 0) {
                errors.push(`Multiple matches for "${target}".`);
            } else {
                errors.push(`No matching file or symbol found for "${target}".`);
            }
        }
    }

    const error = !anySuccess && errors.length > 0 ? errors.join("; ") : undefined;
    return cacheImpact(ctx, {
        ok: anySuccess,
        target,
        normalizedTarget,
        workspace,
        depth,
        dispatchRoots,
        dispatchRootsInConfig,
        directCount,
        totalCount,
        impactedFiles,
        callers,
        suggestions,
        ...(error ? { error } : {}),
    });
}
