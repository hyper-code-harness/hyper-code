import { existsSync, realpathSync } from "node:fs";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";

const WINGBOX_TIMEOUT_MS = 15_000;

type TranspilerLoader = "ts" | "tsx" | "js" | "jsx";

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

function loaderForPath(filePath: string): TranspilerLoader | null {
    switch (extname(filePath).toLowerCase()) {
        case ".ts":
        case ".mts":
        case ".cts":
            return "ts";
        case ".tsx":
            return "tsx";
        case ".js":
        case ".mjs":
        case ".cjs":
            return "js";
        case ".jsx":
            return "jsx";
        default:
            return null;
    }
}

function isInsideRoot(rootDir: string, candidatePath: string): boolean {
    const rel = relative(rootDir, candidatePath);
    return rel !== "" && rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel);
}

function checkSymlinkContainment(workspace: string, absTarget: string): boolean {
    if (!existsSync(workspace)) return true;
    let realWorkspace: string;
    try {
        realWorkspace = realpathSync(workspace);
    } catch {
        // Workspace realpath unreadable; fall back to lexical check already performed.
        return true;
    }
    let current = existsSync(absTarget) ? absTarget : dirname(absTarget);
    while (!existsSync(current)) {
        const parent = dirname(current);
        if (parent === current) break;
        current = parent;
    }
    if (!existsSync(current)) return true;
    try {
        const realCurrent = realpathSync(current);
        return realCurrent === realWorkspace || isInsideRoot(realWorkspace, realCurrent);
    } catch {
        // Ancestor realpath unreadable; deny conservatively.
        return false;
    }
}

function parseSyntaxErrorLine(err: unknown): number {
    if (err && typeof err === "object") {
        const pos = (err as { position?: { line?: unknown }; line?: unknown }).position;
        if (pos && typeof pos.line === "number" && Number.isFinite(pos.line) && pos.line > 0) {
            return pos.line;
        }
        const directLine = (err as { line?: unknown }).line;
        if (typeof directLine === "number" && Number.isFinite(directLine) && directLine > 0) {
            return directLine;
        }
    }
    const text = err instanceof Error ? err.message : String(err);
    const colonMatch = /:(\d+):\d+/.exec(text);
    if (colonMatch) return Number(colonMatch[1]);
    const wordMatch = /line\s+(\d+)/i.exec(text);
    if (wordMatch) return Number(wordMatch[1]);
    return 1;
}

/**
 * Validates a candidate file edit before writing to disk.
 *
 * Runs deterministic checks in order:
 * 1. Workspace path containment (lexical traversal + symlink escape check).
 * 2. `Bun.Transpiler` syntax verification for TS/TSX/JS/JSX files.
 * 3. Hyper `ctx.fns.code.rules` static checks when mounted.
 * 4. Scoped Wingbox gate checks when a workspace `.wingbox/index.sexp` graph is present.
 *
 * Never mutates files on disk.
 *
 * @param opts.path Target file path (relative to workspace or absolute inside workspace).
 * @param opts.content Candidate full file text to validate.
 * @param opts.workspace Optional workspace root directory; defaults to the Hyper project root.
 * @param opts.failOn Optional severity threshold (`"error"` or `"warning"`); defaults to setting `codeSafety.failOn`.
 * @param opts.runWingbox When false, skips the optional Wingbox gate stage (default true).
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Target file path (workspace-relative or absolute inside workspace). */
        path: string;
        /** Candidate full text content to validate before writing. */
        content: string;
        /** Optional workspace root directory; defaults to the Hyper project root. */
        workspace?: string;
        /** Minimum severity considered blocking (`"error"` or `"warning"`). */
        failOn?: "error" | "warning";
        /** Whether to include the Wingbox gate check when a graph exists (default true). */
        runWingbox?: boolean;
    },
): Promise<types.codeSafety.CheckEditResult> {
    const workspace = resolveWorkspace(ctx, opts?.workspace);
    const rawPath = String(opts?.path ?? "");
    const content = typeof opts?.content === "string" ? opts.content : "";
    const checksRun: string[] = [];
    const violations: types.codeSafety.CheckEditResult["violations"] = [];

    const rawFailOn = opts?.failOn ?? await readSetting(ctx, "failOn") ?? ctx.env?.CODE_SAFETY_FAIL_ON ?? "error";
    const failOn: "error" | "warning" = rawFailOn === "warning" ? "warning" : "error";

    // 1. Workspace containment check (blocks path traversal and symlink escapes).
    checksRun.push("containment");
    if (!rawPath.trim() || rawPath.includes("\0")) {
        violations.push({
            source: "containment",
            rule: "workspace-containment",
            severity: "error",
            blocking: true,
            line: 1,
            message: "Target path is empty or contains invalid null bytes.",
        });
        return { ok: false, blocking: true, path: rawPath, relativePath: null, workspace, violations, checksRun };
    }

    const absTarget = isAbsolute(rawPath) ? resolve(rawPath) : resolve(workspace, rawPath);
    if (!isInsideRoot(workspace, absTarget) || !checkSymlinkContainment(workspace, absTarget)) {
        violations.push({
            source: "containment",
            rule: "workspace-containment",
            severity: "error",
            blocking: true,
            line: 1,
            message: `Target path '${rawPath}' escapes workspace root '${workspace}'.`,
        });
        return { ok: false, blocking: true, path: rawPath, relativePath: null, workspace, violations, checksRun };
    }

    const relativePath = relative(workspace, absTarget).split(sep).join("/");

    // 2. Bun.Transpiler syntax check for TS/TSX/JS/JSX.
    const loader = loaderForPath(relativePath);
    if (loader) {
        checksRun.push("syntax");
        try {
            const transpiler = new Bun.Transpiler({ loader });
            transpiler.transformSync(content);
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            violations.push({
                source: "syntax",
                rule: "syntax-error",
                severity: "error",
                blocking: true,
                line: parseSyntaxErrorLine(err),
                message,
            });
        }
    }

    // 3. Hyper built-in `code.rules` check when available.
    const rulesFn = (ctx.fns as {
        code?: {
            rules?: (o: { text: string; rel: string }) =>
                | Array<{ line: number; rule: string; severity: "error" | "warn"; detail: string }>
                | Promise<Array<{ line: number; rule: string; severity: "error" | "warn"; detail: string }>>;
        };
    })?.code?.rules;

    if (typeof rulesFn === "function" && /\.(ts|tsx|js|mjs)$/i.test(relativePath)) {
        checksRun.push("hyper-rules");
        // Optional Hyper code.rules check; keep syntax and containment results intact on failure.
        try {
            const found = await rulesFn({ text: content, rel: relativePath });
            if (Array.isArray(found)) {
                for (const item of found) {
                    const severity: "error" | "warning" = item.severity === "error" ? "error" : "warning";
                    const isBlocking = severity === "error" || (failOn === "warning" && severity === "warning");
                    violations.push({
                        source: "hyper-rules",
                        rule: String(item.rule ?? "hyper-rule"),
                        severity,
                        blocking: isBlocking,
                        line: typeof item.line === "number" && item.line > 0 ? item.line : 1,
                        message: String(item.detail ?? ""),
                    });
                }
            }
            // Best-effort optional rule pass complete.
        } catch {
            // ignore
        }
    }

    // 4. Scoped Wingbox gate check when workspace graph exists and enabled.
    const rawEnabled = await readSetting(ctx, "enabled");
    const enabled = rawEnabled === undefined
        ? (ctx.env?.CODE_SAFETY_ENABLED === undefined ? true : ctx.env.CODE_SAFETY_ENABLED !== "false" && ctx.env.CODE_SAFETY_ENABLED !== "0")
        : Boolean(rawEnabled);

    if (opts?.runWingbox !== false && enabled && existsSync(join(workspace, ".wingbox", "index.sexp"))) {
        checksRun.push("wingbox-gate");
        const gateRes = await ctx.fns.codeSafety.gate({
            workspace,
            files: [relativePath],
            failOn,
            noRefresh: true,
            cache: false,
            timeoutMs: WINGBOX_TIMEOUT_MS,
        });
        if (gateRes.status !== "unavailable" && gateRes.status !== "disabled") {
            for (const f of gateRes.findings) {
                const severity: "error" | "warning" = f.severity === "error" ? "error" : "warning";
                const isBlocking = severity === "error" || (failOn === "warning" && severity === "warning");
                violations.push({
                    source: "wingbox-gate",
                    rule: f.ruleId,
                    severity,
                    blocking: isBlocking,
                    line: f.line,
                    message: f.message,
                    ...(f.hint ? { hint: f.hint } : {}),
                });
            }
        }
    }

    const blocking = violations.some(v => v.blocking);
    return {
        ok: !blocking,
        blocking,
        path: rawPath,
        relativePath,
        workspace,
        violations,
        checksRun,
    };
}
