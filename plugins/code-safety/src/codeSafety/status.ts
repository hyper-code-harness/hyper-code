import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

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

function resolveCachedGate(
    state: types.codeSafety.State,
    workspace: string,
): types.codeSafety.GateResult | null {
    const byWs = state.byWorkspace?.[workspace];
    if (byWs) return byWs;
    const fallback = state.lastGate ?? null;
    if (!fallback) return null;
    if (!fallback.workspace || resolve(fallback.workspace) === workspace) {
        return fallback;
    }
    return null;
}

/**
 * Reports Wingbox readiness, version, workspace metadata, and the latest cached gate summary.
 *
 * Performs a lightweight binary version probe and filesystem checks for `.wingbox/config.yaml`
 * and `.wingbox/index.sexp`. Reads per-workspace `byWorkspace[workspace]` and `runningByWorkspace[workspace]`
 * (with `lastGate` fallback) from `ctx.state.codeSafety` without running a gate.
 *
 * @param opts.workspace Optional workspace directory to inspect; defaults to the Hyper project root.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts?: {
        /** Optional workspace directory to inspect; defaults to the Hyper project root. */
        workspace?: string;
    },
): Promise<types.codeSafety.Status> {
    const workspace = resolveWorkspace(ctx, opts?.workspace);

    const rawEnabled = await readSetting(ctx, "enabled");
    const enabled = rawEnabled === undefined
        ? (ctx.env?.CODE_SAFETY_ENABLED === undefined ? true : ctx.env.CODE_SAFETY_ENABLED !== "false" && ctx.env.CODE_SAFETY_ENABLED !== "0")
        : Boolean(rawEnabled);

    const rawGuardWrites = await readSetting(ctx, "guardWrites");
    const guardWrites = rawGuardWrites === undefined
        ? (ctx.env?.CODE_SAFETY_GUARD_WRITES === undefined ? true : ctx.env.CODE_SAFETY_GUARD_WRITES !== "false" && ctx.env.CODE_SAFETY_GUARD_WRITES !== "0")
        : Boolean(rawGuardWrites);

    const rawFailOn = await readSetting(ctx, "failOn");
    const failOnStr = typeof rawFailOn === "string" ? rawFailOn : (ctx.env?.CODE_SAFETY_FAIL_ON ?? "error");
    const failOn: "error" | "warning" = failOnStr === "warning" ? "warning" : "error";

    const rawRoots = await readSetting(ctx, "dispatchRoots");
    const rootsStr = typeof rawRoots === "string" ? rawRoots : (ctx.env?.CODE_SAFETY_DISPATCH_ROOTS ?? "ctx.fns");
    const dispatchRoots = rootsStr.split(",").map(s => s.trim()).filter(Boolean);

    const bin = await ctx.fns.codeSafety.resolveBin({});
    const hasConfig = existsSync(join(workspace, ".wingbox", "config.yaml"));
    const hasGraph = existsSync(join(workspace, ".wingbox", "index.sexp"));
    const state = ((ctx.state.codeSafety ??= {}) as types.codeSafety.State);
    state.guardWrites = guardWrites;
    state.lastBin = {
        available: bin.available,
        version: bin.version,
        binSource: bin.source,
    };
    state.lastMeta = {
        enabled,
        failOn,
        dispatchRoots,
    };
    const lastGate = resolveCachedGate(state, workspace);
    const running = state.runningByWorkspace?.[workspace] ?? null;

    let error: string | undefined;
    if (!bin.available) {
        error = bin.error ?? "Wingbox binary not available.";
    } else if (!hasGraph) {
        error = "Code graph not found (.wingbox/index.sexp); run 'wingbox build' in workspace.";
    }

    return {
        enabled,
        guardWrites,
        available: bin.available,
        bin: bin.cmd,
        binDisplay: bin.display,
        binSource: bin.source,
        version: bin.version,
        workspace,
        hasConfig,
        hasGraph,
        failOn,
        dispatchRoots,
        lastGate,
        running,
        ...(error ? { error } : {}),
    };
}
