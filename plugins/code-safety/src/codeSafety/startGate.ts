import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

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

const DEFAULT_COOLDOWN_MS = 500;

/**
 * Starts a Wingbox quality gate scan in the background for a workspace and returns immediately
 * with the live `running` snapshot (deduplicated per workspace if a scan is already in flight
 * or completed within the rapid-click cooldown window).
 *
 * @param opts.workspace Optional workspace root directory; defaults to the Hyper project root.
 * @param opts.base Optional git base ref passed to `--diff`.
 * @param opts.fullRepo When true, runs a full-repository scan without defaulting to `--diff HEAD`.
 * @param opts.checks Optional Wingbox check families (array or comma-separated string).
 * @param opts.failOn Optional minimum severity threshold (`"error"` or `"warning"`).
 * @param opts.noRefresh Optional explicit override for `--no-refresh`.
 * @param opts.timeoutMs Optional CLI timeout in milliseconds.
 * @param opts.cooldownMs Optional server-side cooldown window in milliseconds after a finished scan (default 500).
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts?: {
        /** Optional workspace root directory; defaults to the Hyper project root. */
        workspace?: string;
        /** Optional git base ref passed to `--diff`. */
        base?: string;
        /** When true, scan the full repository instead of defaulting to `--diff HEAD`. */
        fullRepo?: boolean;
        /** Optional Wingbox check families to run (array or comma-separated string). */
        checks?: string[] | string;
        /** Minimum severity considered blocking (`"error"` or `"warning"`). */
        failOn?: "error" | "warning";
        /** Explicit override for `--no-refresh`. */
        noRefresh?: boolean;
        /** Optional subprocess timeout in milliseconds. */
        timeoutMs?: number;
        /** Optional server-side cooldown in milliseconds after a finished scan (default 500). */
        cooldownMs?: number;
    },
): Promise<{ started: boolean; running: types.codeSafety.RunningGate; throttled?: boolean }> {
    const workspace = resolveWorkspace(ctx, opts?.workspace);
    const st = ((ctx.state.codeSafety ??= {}) as types.codeSafety.State);
    st.runningByWorkspace ??= {};
    const wasCancelled = Boolean(st.cancelledByWorkspace?.[workspace]);
    if (wasCancelled && st.cancelledByWorkspace) {
        delete st.cancelledByWorkspace[workspace];
        if (st.lastCompletedAtByWorkspace) {
            delete st.lastCompletedAtByWorkspace[workspace];
        }
    }

    const existing = st.runningByWorkspace[workspace];
    if (existing) {
        return { started: false, running: existing };
    }

    const isFullRepo = Boolean(opts?.fullRepo);
    const explicitBase = opts?.base?.trim() ? opts.base.trim() : null;
    const base = explicitBase ?? (!isFullRepo && existsSync(join(workspace, ".git")) ? "HEAD" : null);

    const cooldownMs = opts?.cooldownMs !== undefined ? Math.max(0, opts.cooldownMs) : DEFAULT_COOLDOWN_MS;
    const lastCompletedAt = st.lastCompletedAtByWorkspace?.[workspace];
    if (!wasCancelled && cooldownMs > 0 && typeof lastCompletedAt === "number" && (Date.now() - lastCompletedAt) < cooldownMs) {
        return {
            started: false,
            throttled: true,
            running: {
                workspace,
                mode: isFullRepo ? "full" : "diff",
                base,
                startedAt: lastCompletedAt,
                stage: "Completed",
                logs: [],
            },
        };
    }

    const hasGraph = existsSync(join(workspace, ".wingbox", "index.sexp"));
    const shouldNoRefresh = opts?.noRefresh !== undefined ? opts.noRefresh : (isFullRepo && hasGraph);
    const initialStage = !hasGraph || !shouldNoRefresh
        ? "Indexing code graph..."
        : "Running Wingbox checks...";

    const running: types.codeSafety.RunningGate = {
        workspace,
        mode: isFullRepo ? "full" : "diff",
        base,
        startedAt: Date.now(),
        stage: initialStage,
        logs: [],
    };
    st.runningByWorkspace[workspace] = running;

    const gateFn = (ctx.fns.codeSafety as { gate?: (o: Record<string, unknown>) => Promise<types.codeSafety.GateResult> })?.gate;
    if (typeof gateFn === "function") {
        void Promise.resolve()
            .then(() => gateFn({
                workspace,
                ...(opts?.base ? { base: opts.base } : {}),
                ...(opts?.fullRepo ? { fullRepo: true } : {}),
                ...(opts?.checks ? { checks: opts.checks } : {}),
                ...(opts?.failOn ? { failOn: opts.failOn } : {}),
                ...(opts?.noRefresh !== undefined ? { noRefresh: opts.noRefresh } : {}),
                ...(opts?.timeoutMs !== undefined ? { timeoutMs: opts.timeoutMs } : {}),
            }))
            .then((result) => {
                const cur = (ctx.state.codeSafety as types.codeSafety.State | undefined);
                const active = cur?.runningByWorkspace?.[workspace];
                if (
                    cur
                    && result
                    && typeof result === "object"
                    && result.status !== "cancelled"
                    && (!active || active === running)
                    && !cur.cancelledByWorkspace?.[workspace]
                    && !cur.byWorkspace?.[workspace]
                ) {
                    cur.byWorkspace = { ...(cur.byWorkspace ?? {}), [workspace]: result };
                    cur.lastGate = result;
                }
            })
            .catch((err: unknown) => {
                const cur = (ctx.state.codeSafety as types.codeSafety.State | undefined);
                const active = cur?.runningByWorkspace?.[workspace];
                if (cur && (!active || active === running) && !cur.cancelledByWorkspace?.[workspace]) {
                    const msg = err instanceof Error ? err.message : String(err);
                    const fallback: types.codeSafety.GateResult = {
                        ok: false,
                        status: "unavailable",
                        workspace,
                        ranAt: new Date().toISOString(),
                        elapsedMs: Date.now() - running.startedAt,
                        failOn: opts?.failOn ?? "error",
                        base,
                        checksRun: [],
                        checkedFiles: 0,
                        counts: { total: 0, error: 0, warning: 0, info: 0 },
                        findingsByFamily: {},
                        findings: [],
                        quality: null,
                        deadCount: null,
                        exitCode: null,
                        error: msg,
                    };
                    cur.byWorkspace = { ...(cur.byWorkspace ?? {}), [workspace]: fallback };
                    cur.lastGate = fallback;
                }
            })
            .finally(() => {
                const cur = (ctx.state.codeSafety as types.codeSafety.State | undefined);
                if (!cur) return;
                const active = cur.runningByWorkspace?.[workspace];
                if (active === running && cur.runningByWorkspace) {
                    delete cur.runningByWorkspace[workspace];
                }
                if ((!active || active === running) && !cur.cancelledByWorkspace?.[workspace]) {
                    cur.lastCompletedAtByWorkspace = {
                        ...(cur.lastCompletedAtByWorkspace ?? {}),
                        [workspace]: Date.now(),
                    };
                }
            });
    } else {
        delete st.runningByWorkspace[workspace];
    }

    return { started: true, running };
}
