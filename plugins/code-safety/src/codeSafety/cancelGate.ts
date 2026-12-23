import { resolve } from "node:path";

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
 * Cancels an in-flight Wingbox quality gate scan for a workspace and clears its running state.
 *
 * Kills the active Wingbox subprocess (when registered) and removes `runningByWorkspace[workspace]`
 * so the dashboard stops polling immediately and can run a new scan.
 *
 * @param opts.workspace Optional workspace directory; defaults to the Hyper project root.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts?: {
        /** Optional workspace directory; defaults to the Hyper project root. */
        workspace?: string;
    },
): Promise<{ cancelled: boolean; workspace: string }> {
    const workspace = resolveWorkspace(ctx, opts?.workspace);
    const st = (ctx.state.codeSafety as types.codeSafety.State | undefined);
    if (!st) {
        return { cancelled: false, workspace };
    }

    const hadRunning = Boolean(st.runningByWorkspace?.[workspace]);
    const cancelFn = st.cancelByWorkspace?.[workspace];
    st.cancelledByWorkspace = { ...(st.cancelledByWorkspace ?? {}), [workspace]: true };
    if (st.runningByWorkspace) delete st.runningByWorkspace[workspace];
    if (st.cancelByWorkspace) delete st.cancelByWorkspace[workspace];

    if (typeof cancelFn === "function") {
        try {
            cancelFn();
        } catch {
            // Process may already have terminated before cancel ran.
            return { cancelled: true, workspace };
        }
        return { cancelled: true, workspace };
    }

    return { cancelled: hadRunning, workspace };
}
