import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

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
            // Best-effort runtime dir lookup; skip disk hydration when unavailable.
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

// Chat panel card in the ⋯ menu: Wingbox Write Guard ON/OFF switch, Run Wingbox Gate action,
// and Code Safety dashboard link — all scoped to context.agent.workspaceDir.
// When Write guard is ON and Wingbox is available, auto-starts a non-blocking deduplicated gate
// for unscanned workspaces so the menu shows "scanning…" instead of "not run".
export default {
    title: "Code Safety",
    icon: "ph-shield-check",
    order: 60,
    size: "S",
    async render(
        ctx: Context,
        _session: Session | null,
        context: types.chat.RenderContext,
    ): Promise<{ html: string; rows: types.chat.CardRow[] }> {
        const w = ctx.fns.w;
        const state = ((ctx.state.codeSafety ??= {}) as types.codeSafety.State);
        hydrateCache(ctx, state);
        const rawWorkspace = String(context.agent.workspaceDir ?? "").trim();
        const workspace = rawWorkspace ? resolve(rawWorkspace) : "";

        let running = workspace ? (state.runningByWorkspace?.[workspace] ?? null) : null;
        const fallback = state.lastGate ?? null;
        const rawGate = workspace
            ? (state.byWorkspace?.[workspace]
                ?? (fallback && (!fallback.workspace || resolve(fallback.workspace) === workspace) ? fallback : null))
            : fallback;
        const wasCancelled = Boolean(
            (workspace && state.cancelledByWorkspace?.[workspace])
            || isCancelledLike(rawGate),
        );
        const gate = isCancelledLike(rawGate) ? null : rawGate;

        let guardWrites = true;
        let enabled = state.lastMeta?.enabled
            ?? (ctx.env?.CODE_SAFETY_ENABLED === undefined
                ? true
                : ctx.env.CODE_SAFETY_ENABLED !== "false" && ctx.env.CODE_SAFETY_ENABLED !== "0");
        try {
            const rawGuard = await ctx.fns.settings?.get?.({
                module: "codeSafety",
                scopeType: "global",
                key: "guardWrites",
            });
            if (typeof rawGuard === "boolean") guardWrites = rawGuard;
            const rawEnabled = await ctx.fns.settings?.get?.({
                module: "codeSafety",
                scopeType: "global",
                key: "enabled",
            });
            if (typeof rawEnabled === "boolean") enabled = rawEnabled;
        } catch {
            // Best-effort settings read for chat panel toggle; default ON.
            guardWrites = true;
        }
        state.guardWrites = guardWrites;

        if (!running && !gate && workspace && enabled && guardWrites && !wasCancelled) {
            let binAvailable: boolean | undefined = state.lastBin?.available;
            const resolveBinFn = (ctx.fns.codeSafety as {
                resolveBin?: (o: Record<string, never>) => Promise<{ available: boolean; version: string | null; source: "setting" | "path" | "venv" | "none" }>;
            })?.resolveBin;
            if (binAvailable === undefined && typeof resolveBinFn === "function") {
                try {
                    const bin = await resolveBinFn({});
                    binAvailable = bin.available;
                    state.lastBin = {
                        available: bin.available,
                        version: bin.version,
                        binSource: bin.source,
                    };
                } catch {
                    // Best-effort binary probe from chat card; do not block render.
                    binAvailable = false;
                }
            }
            const startGateFn = (ctx.fns.codeSafety as {
                startGate?: (o: { workspace?: string }) => Promise<{ started: boolean; running: types.codeSafety.RunningGate }>;
            })?.startGate;
            if (binAvailable === true && typeof startGateFn === "function") {
                try {
                    const started = await startGateFn({ workspace });
                    running = started.running;
                    // Best-effort non-blocking auto-start when Write guard is ON.
                } catch {
                    // ignore
                }
            }
        }

        const inputId = "code-safety-chat-guard-input";
        const switchRow = `<label for="${inputId}" class="w-switch chat-row flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1 text-left text-xs text-muted hover:bg-base-200 hover:text-base-content" title="Pre-check agent code edits before saving to disk"><i class="ph ph-shield-check shrink-0 text-sm" aria-hidden="true"></i><span class="w-switch-text min-w-0 truncate">Write guard</span><input id="${inputId}" type="checkbox" switch role="switch" data-field="enabled" name="enabled" value="1"${guardWrites ? " checked" : ""}><span class="w-switch-track" aria-hidden="true"></span></label>`;

        const guardToggle = w.form({
            id: "code-safety-chat-guard-toggle",
            form: "code-safety-chat-guard",
            post: "/codeSafety/toggle",
            target: "#code-safety-chat-guard-toggle",
            swap: "outerHTML",
            trigger: "change",
            layout: "row",
            vals: {
                submitted: "1",
                surface: "chatcard",
                ...(workspace ? { workspace } : {}),
            },
            body: switchRow,
        });

        const statusHint = running
            ? "scanning…"
            : wasCancelled && !gate
                ? "cancelled"
                : !gate
                    ? "not run"
                    : gate.status === "pass"
                        ? `pass (${gate.checkedFiles} files)`
                        : gate.status === "fail"
                            ? `${gate.counts.error} err`
                            : gate.status === "warn"
                                ? `${gate.counts.warning} warn`
                                : gate.status;

        const dashboardHref = workspace
            ? `/codeSafety?workspace=${encodeURIComponent(workspace)}`
            : "/codeSafety";

        return {
            html: guardToggle,
            rows: [
                {
                    icon: running ? "ph-spinner" : "ph-play",
                    label: "Run gate",
                    hint: running ? "scanning…" : (workspace ? "this workspace" : "check"),
                    post: "/codeSafety/run",
                    vals: workspace ? { workspace } : {},
                },
                {
                    icon: "ph-shield-check",
                    label: "Open Code Safety",
                    hint: statusHint,
                    href: dashboardHref,
                },
            ],
        };
    },
} satisfies types.chat.Card;
