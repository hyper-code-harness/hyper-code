import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";

function resolveDefaultWorkspace(ctx: Context): string {
    const projectRootFn = (ctx.fns as {
        procs?: { project?: { projectRoot?: (o: Record<string, never>) => string } };
    })?.procs?.project?.projectRoot;
    if (typeof projectRootFn === "function") {
        try {
            const root = projectRootFn({});
            if (typeof root === "string" && root.trim()) return resolve(root.trim());
            // Best-effort projectRoot lookup; fall back to state root or cwd.
        } catch {
            // ignore
        }
    }
    if (typeof ctx.state?.root === "string" && ctx.state.root.trim()) {
        return resolve(ctx.state.root.trim());
    }
    return resolve(process.cwd());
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
            // Best-effort runtime dir lookup; skip disk cache hydration when unavailable.
            return null;
        }
    }
    return null;
}

function hydrateCacheWorkspaces(ctx: Context, state: types.codeSafety.State, addAllowed: (raw: unknown) => void): void {
    const cachePath = resolveCachePath(ctx);
    if (!cachePath || !existsSync(cachePath)) return;
    try {
        const parsed = JSON.parse(readFileSync(cachePath, "utf8")) as {
            lastGate?: { workspace?: unknown } | null;
            byWorkspace?: Record<string, unknown>;
        };
        if (!parsed || typeof parsed !== "object") return;
        if (parsed.byWorkspace && typeof parsed.byWorkspace === "object") {
            for (const ws of Object.keys(parsed.byWorkspace)) {
                addAllowed(ws);
            }
        }
        addAllowed(parsed.lastGate?.workspace);
        // Best-effort disk cache read; corrupt or unreadable cache files are ignored.
    } catch {
        // ignore
    }
    void state;
}

/**
 * Validates an HTTP-supplied `workspace` parameter against registered Hyper workspaces.
 *
 * When `opts.workspace` is omitted or blank, resolves to the default runtime workspace.
 * When supplied, only accepts paths matching the runtime cwd/project root, known agent
 * `workspaceDir`s, registered Hyper project directories, or workspaces already tracked in
 * `ctx.state.codeSafety` (including persisted cache entries).
 *
 * @param opts.workspace Optional user-supplied workspace directory path from query/body.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts?: {
        /** Optional user-supplied workspace directory path from query/body. */
        workspace?: string;
    },
): Promise<{ ok: boolean; workspace: string; error?: string }> {
    const defaultWorkspace = resolveDefaultWorkspace(ctx);
    const raw = typeof opts?.workspace === "string" ? opts.workspace.trim() : "";
    if (!raw) {
        return { ok: true, workspace: defaultWorkspace };
    }
    if (raw.includes("\u0000")) {
        return { ok: false, workspace: "", error: "Invalid workspace path." };
    }

    const candidate = resolve(raw);
    let candidateReal: string | null = null;
    if (existsSync(candidate)) {
        try {
            candidateReal = realpathSync(candidate);
            // Best-effort symlink normalization on candidate path.
        } catch {
            // ignore
        }
    }

    const allowed = new Set<string>();
    const isMatched = (): boolean => allowed.has(candidate) || (candidateReal !== null && allowed.has(candidateReal));
    const addAllowed = (value: unknown): void => {
        if (typeof value !== "string") return;
        const trimmed = value.trim();
        if (!trimmed || trimmed.includes("\u0000")) return;
        const abs = resolve(trimmed);
        allowed.add(abs);
        if (existsSync(abs)) {
            try {
                allowed.add(realpathSync(abs));
                // Best-effort symlink normalization for macOS /tmp -> /private/tmp.
            } catch {
                // ignore
            }
        }
    };

    // 1. Runtime cwd / project root / workdir.
    addAllowed(defaultWorkspace);
    addAllowed(process.cwd());
    addAllowed(ctx.state?.root);
    const projectNs = (ctx.fns as {
        procs?: {
            project?: {
                projectRoot?: (o: Record<string, never>) => string;
                workdir?: (o: Record<string, never>) => string;
            };
        };
    })?.procs?.project;
    if (typeof projectNs?.projectRoot === "function") {
        try {
            addAllowed(projectNs.projectRoot({}));
            // Best-effort project root lookup.
        } catch {
            // ignore
        }
    }
    if (typeof projectNs?.workdir === "function") {
        try {
            addAllowed(projectNs.workdir({}));
            // Best-effort project workdir lookup.
        } catch {
            // ignore
        }
    }

    // 2. Active request session workspace (when local).
    if (session?.agent && !String(session.agent.workspaceHost ?? "").trim()) {
        addAllowed(session.agent.workspaceDir);
    }

    // 3. Cached / running / cancelled workspaces in codeSafety in-memory state.
    const state = (ctx.state as { codeSafety?: types.codeSafety.State }).codeSafety;
    if (state) {
        for (const ws of Object.keys(state.byWorkspace ?? {})) addAllowed(ws);
        for (const ws of Object.keys(state.runningByWorkspace ?? {})) addAllowed(ws);
        for (const ws of Object.keys(state.cancelledByWorkspace ?? {})) addAllowed(ws);
        for (const ws of Object.keys(state.targetIndexByWorkspace ?? {})) addAllowed(ws);
        addAllowed(state.lastGate?.workspace);
    }

    // 4a. Live in-memory agent map.
    const agentState = (ctx.state as {
        agent?: Record<string, { workspaceDir?: string; workspaceHost?: string }>;
    }).agent;
    if (agentState && typeof agentState === "object") {
        for (const agent of Object.values(agentState)) {
            if (!String(agent?.workspaceHost ?? "").trim()) {
                addAllowed(agent?.workspaceDir);
            }
        }
    }

    // Fast-path return when matched in memory to avoid DB/disk queries on keystroke typeahead.
    if (isMatched()) {
        return { ok: true, workspace: candidate };
    }

    // 3b. Persisted disk cache workspaces.
    if (state) {
        hydrateCacheWorkspaces(ctx, state, addAllowed);
        if (isMatched()) {
            return { ok: true, workspace: candidate };
        }
    }

    // 4b. Known agent workspaces from DB session list.
    const sessionList = (ctx.fns as {
        session?: {
            list?: (o: { includeArchived?: boolean }) => Promise<Array<{ workspaceDir?: string; workspaceHost?: string }>>;
        };
    })?.session?.list;
    if (typeof sessionList === "function") {
        try {
            const agents = await sessionList({ includeArchived: true });
            for (const agent of agents) {
                if (!String(agent?.workspaceHost ?? "").trim()) {
                    addAllowed(agent?.workspaceDir);
                }
            }
            // Best-effort agent workspace discovery.
        } catch {
            // ignore
        }
    }

    if (isMatched()) {
        return { ok: true, workspace: candidate };
    }

    // 5. Registered Hyper project paths.
    const projectList = (ctx.fns as {
        project?: {
            list?: (o: { includeArchived?: boolean }) => Promise<Array<{ defaultDir?: string | null; defaultHost?: string }>>;
        };
    })?.project?.list;
    if (typeof projectList === "function") {
        try {
            const projects = await projectList({ includeArchived: true });
            for (const project of projects) {
                if (!String(project?.defaultHost ?? "").trim()) {
                    addAllowed(project?.defaultDir);
                }
            }
            // Best-effort project directory discovery.
        } catch {
            // ignore
        }
    }

    if (!isMatched()) {
        return {
            ok: false,
            workspace: "",
            error: "Workspace is not registered in Hyper.",
        };
    }

    return { ok: true, workspace: candidate };
}
