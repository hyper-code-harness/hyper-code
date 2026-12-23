import { resolve } from "node:path";

type SettingsFns = {
    get?: (o: { module: string; scopeType: string; key: string }) => Promise<unknown>;
    set?: (o: { module: string; scopeType: string; key: string; value: unknown }) => Promise<unknown>;
};

async function readGuardWrites(ctx: Context): Promise<boolean> {
    const settingsGet = (ctx.fns as { settings?: SettingsFns })?.settings?.get;
    if (typeof settingsGet === "function") {
        try {
            const val = await settingsGet({ module: "codeSafety", scopeType: "global", key: "guardWrites" });
            if (val !== undefined) return Boolean(val);
        } catch {
            // Best-effort fallback to state/env when settings module is absent.
        }
    }
    const cached = (ctx.state?.codeSafety as types.codeSafety.State | undefined)?.guardWrites;
    if (typeof cached === "boolean") return cached;
    if (ctx.env?.CODE_SAFETY_GUARD_WRITES !== undefined) {
        return ctx.env.CODE_SAFETY_GUARD_WRITES !== "false" && ctx.env.CODE_SAFETY_GUARD_WRITES !== "0";
    }
    return false;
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

/**
 * Persists or toggles the global `codeSafety.guardWrites` setting.
 *
 * When `opts.enabled` is omitted, reads the current boolean value and flips it.
 * Updates `ctx.state.codeSafety.guardWrites` alongside persisted settings so UI surfaces reflect
 * the change immediately. When enabling Write guard (and `opts.autoRun !== false`), automatically
 * starts a background Wingbox gate scan for `opts.workspace` (or the default workspace) via
 * `ctx.fns.codeSafety.startGate`.
 *
 * @param opts.enabled Optional explicit boolean state; omit to flip the current setting.
 * @param opts.workspace Optional workspace directory to scan when Write guard is enabled.
 * @param opts.autoRun When false, skips auto-starting a background gate scan (default true).
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts?: {
        /** Explicit target state for `codeSafety.guardWrites`; omit to flip the current value. */
        enabled?: boolean;
        /** Optional workspace directory for the automatic gate scan when Write guard turns ON. */
        workspace?: string;
        /** When false, skips auto-starting a background gate scan when turning Write guard ON. */
        autoRun?: boolean;
    },
): Promise<{
    guardWrites: boolean;
    scanStarted?: boolean;
    running?: types.codeSafety.RunningGate;
}> {
    const prevValue = await readGuardWrites(ctx);
    const nextValue = typeof opts?.enabled === "boolean"
        ? opts.enabled
        : !prevValue;

    const settingsSet = (ctx.fns as { settings?: SettingsFns })?.settings?.set;
    if (typeof settingsSet === "function") {
        await settingsSet({
            module: "codeSafety",
            scopeType: "global",
            key: "guardWrites",
            value: nextValue,
        });
    }

    const st = ((ctx.state.codeSafety ??= {}) as types.codeSafety.State);
    st.guardWrites = nextValue;

    if (nextValue && opts?.autoRun !== false) {
        const workspace = resolveWorkspace(ctx, opts?.workspace);
        const hasExistingGate = Boolean(st.byWorkspace?.[workspace]);
        const shouldAutoRun = !prevValue || !hasExistingGate;
        const startGateFn = (ctx.fns.codeSafety as {
            startGate?: (o: { workspace?: string }) => Promise<{ started: boolean; running: types.codeSafety.RunningGate; throttled?: boolean }>;
        })?.startGate;
        if (shouldAutoRun && typeof startGateFn === "function") {
            const scan = await startGateFn({ workspace });
            if (scan.throttled) {
                return {
                    guardWrites: nextValue,
                    scanStarted: false,
                };
            }
            return {
                guardWrites: nextValue,
                scanStarted: scan.started,
                running: scan.running,
            };
        }
    }

    return { guardWrites: nextValue };
}
