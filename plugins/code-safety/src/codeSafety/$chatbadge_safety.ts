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

// Chat header badge: per-workspace cached/persisted Wingbox gate status and active scan indicator
// from ctx.state.codeSafety.byWorkspace / runningByWorkspace (with lastGate fallback).
// When Write guard is ON and Wingbox is available, kicks off a non-blocking deduplicated startGate
// for unscanned workspaces so the chat header transitions smoothly into Scanning… -> Pass/Findings.
export default {
    order: 55,
    render(
        ctx: Context,
        _session: Session | null,
        context: types.chat.RenderContext,
    ): types.chat.Item | null {
        const state = ((ctx.state.codeSafety ??= {}) as types.codeSafety.State);
        hydrateCache(ctx, state);
        const rawWorkspace = String(context?.agent?.workspaceDir ?? "").trim();
        const workspace = rawWorkspace ? resolve(rawWorkspace) : "";
        const href = workspace
            ? `/codeSafety?workspace=${encodeURIComponent(workspace)}`
            : "/codeSafety";

        const running = workspace ? (state.runningByWorkspace?.[workspace] ?? null) : null;
        if (running) {
            const elapsedSec = Math.max(0, Math.floor((Date.now() - running.startedAt) / 1000));
            return {
                icon: "ph-spinner",
                label: "Scanning…",
                title: `${running.stage} (${elapsedSec}s)`,
                href,
                tone: "primary",
            };
        }

        const fallback = state.lastGate ?? null;
        const gate = workspace
            ? (state.byWorkspace?.[workspace]
                ?? (fallback && (!fallback.workspace || resolve(fallback.workspace) === workspace) ? fallback : null))
            : fallback;

        if (!gate) {
            if (workspace && !state.cancelledByWorkspace?.[workspace]) {
                const enabled = state.lastMeta?.enabled
                    ?? (ctx.env?.CODE_SAFETY_ENABLED === undefined
                        ? true
                        : ctx.env.CODE_SAFETY_ENABLED !== "false" && ctx.env.CODE_SAFETY_ENABLED !== "0");
                const guardWrites = state.guardWrites
                    ?? (ctx.env?.CODE_SAFETY_GUARD_WRITES === undefined
                        ? false
                        : ctx.env.CODE_SAFETY_GUARD_WRITES !== "false" && ctx.env.CODE_SAFETY_GUARD_WRITES !== "0");
                const startGateFn = (ctx.fns.codeSafety as {
                    startGate?: (o: { workspace?: string }) => Promise<{ started: boolean; running: types.codeSafety.RunningGate }>;
                    resolveBin?: (o: Record<string, never>) => Promise<{ available: boolean; version: string | null; source: "setting" | "path" | "venv" | "none" }>;
                })?.startGate;
                const resolveBinFn = (ctx.fns.codeSafety as {
                    resolveBin?: (o: Record<string, never>) => Promise<{ available: boolean; version: string | null; source: "setting" | "path" | "venv" | "none" }>;
                })?.resolveBin;

                if (enabled && guardWrites && typeof startGateFn === "function") {
                    if (state.lastBin?.available === true) {
                        void Promise.resolve(startGateFn({ workspace })).catch(() => {
                            // Best-effort background gate start from chat badge when Write guard is ON.
                        });
                        const startedRun = state.runningByWorkspace?.[workspace] ?? null;
                        return {
                            icon: "ph-spinner",
                            label: "Scanning…",
                            title: startedRun ? `${startedRun.stage} (0s)` : "Running Wingbox quality gate...",
                            href,
                            tone: "primary",
                        };
                    }
                    if (state.lastBin === undefined && !state.probeInFlight && typeof resolveBinFn === "function") {
                        state.probeInFlight = true;
                        void (async () => {
                            try {
                                const settingsGet = (ctx.fns as {
                                    settings?: { get?: (o: { module: string; scopeType: string; key: string }) => Promise<unknown> };
                                })?.settings?.get;
                                let resolvedEnabled = enabled;
                                let resolvedGuard = guardWrites;
                                if (typeof settingsGet === "function") {
                                    try {
                                        const rawEn = await settingsGet({ module: "codeSafety", scopeType: "global", key: "enabled" });
                                        if (typeof rawEn === "boolean") resolvedEnabled = rawEn;
                                        const rawGw = await settingsGet({ module: "codeSafety", scopeType: "global", key: "guardWrites" });
                                        if (typeof rawGw === "boolean") resolvedGuard = rawGw;
                                        // Best-effort settings read for auto-start probe; fallback to defaults.
                                    } catch {
                                        // ignore
                                    }
                                }
                                state.guardWrites = resolvedGuard;
                                const bin = await resolveBinFn({});
                                state.lastBin = {
                                    available: bin.available,
                                    version: bin.version,
                                    binSource: bin.source,
                                };
                                if (
                                    resolvedEnabled
                                    && resolvedGuard
                                    && bin.available
                                    && !state.byWorkspace?.[workspace]
                                    && !state.runningByWorkspace?.[workspace]
                                    && !state.cancelledByWorkspace?.[workspace]
                                ) {
                                    await startGateFn({ workspace });
                                }
                                // Best-effort cold-boot binary probe from chat badge; never throw.
                            } catch {
                                // ignore
                            } finally {
                                state.probeInFlight = false;
                            }
                        })();
                    }
                }
            }
            return null;
        }

        if (gate.status === "disabled" || isCancelledLike(gate)) return null;

        if (gate.status === "unavailable") {
            return {
                icon: "ph-shield-slash",
                label: "Safety N/A",
                title: gate.error ? `Wingbox unavailable: ${gate.error}` : "Wingbox unavailable",
                href,
                tone: "warning",
            };
        }

        if (gate.status === "fail" || gate.counts.error > 0) {
            return {
                icon: "ph-shield-warning",
                label: `${gate.counts.error} err`,
                title: `Wingbox gate failed: ${gate.counts.error} errors, ${gate.counts.warning} warnings`,
                href,
                tone: "danger",
            };
        }

        if (gate.status === "warn" || gate.counts.warning > 0) {
            return {
                icon: "ph-shield-warning",
                label: `${gate.counts.warning} warn`,
                title: `Wingbox gate passed with ${gate.counts.warning} warnings`,
                href,
                tone: "warning",
            };
        }

        return {
            icon: "ph-shield-check",
            label: "Pass",
            title: `Wingbox gate passed (${gate.checkedFiles} files, 0 errors)`,
            href,
            tone: "default",
        };
    },
} satisfies types.chat.Badge;
