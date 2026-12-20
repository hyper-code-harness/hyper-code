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

        let guardWrites = ctx.env?.CODE_SAFETY_GUARD_WRITES === undefined
            ? false
            : ctx.env.CODE_SAFETY_GUARD_WRITES !== "false" && ctx.env.CODE_SAFETY_GUARD_WRITES !== "0";
        let enabled = state.lastMeta?.enabled
            ?? (ctx.env?.CODE_SAFETY_ENABLED === undefined
                ? true
                : ctx.env.CODE_SAFETY_ENABLED !== "false" && ctx.env.CODE_SAFETY_ENABLED !== "0");
        try {
            const settingsGet = ctx.fns.settings?.get;
            if (typeof settingsGet === "function") {
                const [rawGuard, rawEnabled] = await Promise.all([
                    settingsGet({ module: "codeSafety", scopeType: "global", key: "guardWrites" }),
                    settingsGet({ module: "codeSafety", scopeType: "global", key: "enabled" }),
                ]);
                if (typeof rawGuard === "boolean") guardWrites = rawGuard;
                if (typeof rawEnabled === "boolean") enabled = rawEnabled;
            }
        } catch {
            // Best-effort settings read for chat panel toggle; default OFF.
            guardWrites = false;
        }
        state.guardWrites = guardWrites;

        if (!running && !gate && workspace && enabled && guardWrites && !wasCancelled) {
            const startGateFn = (ctx.fns.codeSafety as {
                startGate?: (o: { workspace?: string }) => Promise<{ started: boolean; running: types.codeSafety.RunningGate; throttled?: boolean }>;
            })?.startGate;
            const resolveBinFn = (ctx.fns.codeSafety as {
                resolveBin?: (o: Record<string, never>) => Promise<{ available: boolean; version: string | null; source: "setting" | "path" | "venv" | "none" }>;
            })?.resolveBin;
            if (state.lastBin?.available === true && typeof startGateFn === "function") {
                try {
                    const started = await startGateFn({ workspace });
                    if (!started.throttled) {
                        running = started.running;
                    }
                    // Best-effort non-blocking auto-start when Write guard is ON.
                } catch {
                    // ignore
                }
            } else if (state.lastBin === undefined && !state.probeInFlight && typeof resolveBinFn === "function") {
                // Never block panel render awaiting `wingbox --version`; probe in background and start gate once ready.
                state.probeInFlight = true;
                void (async () => {
                    try {
                        const bin = await resolveBinFn({});
                        state.lastBin = {
                            available: bin.available,
                            version: bin.version,
                            binSource: bin.source,
                        };
                        if (
                            bin.available
                            && typeof startGateFn === "function"
                            && !state.byWorkspace?.[workspace]
                            && !state.runningByWorkspace?.[workspace]
                            && !state.cancelledByWorkspace?.[workspace]
                        ) {
                            await startGateFn({ workspace });
                        }
                        // Best-effort cold-boot binary probe from chat card; never throw.
                    } catch {
                        // ignore
                    } finally {
                        state.probeInFlight = false;
                    }
                })();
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
            trigger: "change delay:250ms",
            layout: "row",
            vals: {
                submitted: "1",
                surface: "chatcard",
                ...(workspace ? { workspace } : {}),
            },
            body: switchRow,
        });

        const actionsHtml = renderCardActions(ctx, workspace, running, gate, wasCancelled);

        return {
            html: guardToggle + actionsHtml,
            rows: [],
        };
    },
} satisfies types.chat.Card;

type CardDotState = "scanning" | "pass" | "warn" | "fail" | "idle";

function describeCardStatus(
    running: types.codeSafety.RunningGate | null,
    gate: types.codeSafety.GateResult | null,
    wasCancelled: boolean,
): { state: CardDotState; count: string; title: string; ariaLabel: string } {
    if (running) {
        const elapsedSec = Math.max(0, Math.floor((Date.now() - running.startedAt) / 1000));
        return {
            state: "scanning",
            count: "",
            title: `${running.stage} (${elapsedSec}s)`,
            ariaLabel: `Open Code Safety — scanning (${elapsedSec}s)`,
        };
    }
    if (wasCancelled && !gate) {
        return {
            state: "idle",
            count: "",
            title: "Last scan cancelled",
            ariaLabel: "Open Code Safety — cancelled",
        };
    }
    if (!gate) {
        return {
            state: "idle",
            count: "",
            title: "Not run yet",
            ariaLabel: "Open Code Safety — not run",
        };
    }
    if (gate.status === "disabled") {
        return {
            state: "idle",
            count: "",
            title: "Code Safety disabled",
            ariaLabel: "Open Code Safety — disabled",
        };
    }
    if (gate.status === "unavailable") {
        return {
            state: "fail",
            count: "",
            title: gate.error ? `Unavailable: ${gate.error}` : "Wingbox unavailable",
            ariaLabel: "Open Code Safety — unavailable",
        };
    }
    if (gate.status === "fail" || gate.counts.error > 0) {
        const count = gate.counts.error > 0 ? String(gate.counts.error) : "";
        return {
            state: "fail",
            count,
            title: `Fail (${gate.counts.error} err, ${gate.counts.warning} warn, ${gate.checkedFiles} files)`,
            ariaLabel: `Open Code Safety — fail (${gate.counts.error} errors)`,
        };
    }
    if (gate.status === "warn" || gate.counts.warning > 0) {
        const count = gate.counts.warning > 0 ? String(gate.counts.warning) : "";
        return {
            state: "warn",
            count,
            title: `Warn (${gate.counts.warning} warnings, ${gate.checkedFiles} files)`,
            ariaLabel: `Open Code Safety — ${gate.counts.warning} warnings`,
        };
    }
    return {
        state: "pass",
        count: "",
        title: `Pass (${gate.checkedFiles} files, 0 errors)`,
        ariaLabel: `Open Code Safety — pass (${gate.checkedFiles} files)`,
    };
}

function renderCardActions(
    ctx: Context,
    workspace: string,
    running: types.codeSafety.RunningGate | null,
    gate: types.codeSafety.GateResult | null,
    wasCancelled: boolean,
): string {
    const esc = (value: unknown): string => ctx.fns.w.escape({ text: value });
    const rowBase = "chat-row flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1 text-left text-xs text-muted hover:bg-base-200 hover:text-base-content";
    const status = describeCardStatus(running, gate, wasCancelled);
    const dashboardHref = workspace
        ? `/codeSafety?workspace=${encodeURIComponent(workspace)}`
        : "/codeSafety";

    let runRow: string;
    if (running) {
        const elapsedSec = Math.max(0, Math.floor((Date.now() - running.startedAt) / 1000));
        runRow = `<button type="button" class="${rowBase} cs-card-run" data-action="run-gate-card" disabled aria-busy="true" title="${esc(`${running.stage} (${elapsedSec}s)`)}"><progress class="cs-spinner shrink-0" aria-label="Scanning workspace"></progress><span class="min-w-0 truncate">Scanning…</span><span class="ml-auto shrink-0 font-mono text-3xs text-faint cs-tabular">${elapsedSec}s</span></button>`;
    } else {
        const runVals: Record<string, string> = workspace
            ? { surface: "card", workspace }
            : { surface: "card" };
        runRow = `<button type="button" class="${rowBase} cs-card-run" data-action="run-gate-card" title="Run Wingbox quality gate on this workspace" hx-post="/codeSafety/run" hx-vals="${esc(JSON.stringify(runVals))}" hx-target="#code-safety-card-actions" hx-swap="outerHTML" hx-trigger="click delay:250ms" hx-sync="this:drop" hx-disabled-elt="this" hx-indicator="this"><span class="cs-card-run-idle flex min-w-0 flex-1 items-center gap-2"><i class="ph ph-play shrink-0 text-sm" aria-hidden="true"></i><span class="min-w-0 truncate">Run gate</span></span><span class="cs-card-run-busy min-w-0 flex-1 items-center gap-2"><progress class="cs-spinner shrink-0" aria-label="Scanning workspace"></progress><span class="min-w-0 truncate">Scanning…</span></span></button>`;
    }

    const countHtml = status.count
        ? `<span class="cs-card-count font-mono text-3xs cs-tabular">${esc(status.count)}</span>`
        : "";
    const statusIndicator = `<span class="cs-card-status ml-auto shrink-0 inline-flex items-center gap-1" data-status="${esc(status.state)}" aria-hidden="true">${countHtml}<span class="cs-status-dot" data-state="${esc(status.state)}"></span></span>`;
    const openRow = `<a href="${esc(dashboardHref)}" class="${rowBase} cs-card-open" title="${esc(status.title)}" aria-label="${esc(status.ariaLabel)}"><i class="ph ph-shield-check shrink-0 text-sm" aria-hidden="true"></i><span class="min-w-0 flex-1 truncate">Open Code Safety</span>${statusIndicator}</a>`;

    if (running) {
        const pollWorkspace = running.workspace || workspace;
        const progressUrl = pollWorkspace
            ? `/codeSafety/progress?surface=card&workspace=${encodeURIComponent(pollWorkspace)}`
            : "/codeSafety/progress?surface=card";
        return `<div id="code-safety-card-actions" class="cs-card-actions flex flex-col" aria-busy="true" hx-get="${esc(progressUrl)}" hx-trigger="every 1s" hx-target="this" hx-swap="outerHTML" hx-sync="this:drop">${runRow}${openRow}</div>`;
    }

    return `<div id="code-safety-card-actions" class="cs-card-actions flex flex-col">${runRow}${openRow}</div>`;
}
