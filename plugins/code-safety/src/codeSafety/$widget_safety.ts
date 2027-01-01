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

// Global Menu (⌘/) widget: cached Wingbox gate status and top findings.
// Cached read only from ctx.state.codeSafety.lastGate (hydrated from disk) — never runs Wingbox on render.
export default {
    title: "Code Safety",
    icon: "ph-shield-check",
    description: "Latest cached Wingbox quality gate status and findings",
    sizes: ["M", "S", "tall"],
    ttl: 60,
    render(
        ctx: Context,
        _session: Session | null,
        opts: { size: types.nav.Size; config: Record<string, unknown> },
    ): types.nav.WidgetOutput {
        const state = ((ctx.state.codeSafety ??= {}) as types.codeSafety.State);
        hydrateCache(ctx, state);
        const gate = state.lastGate ?? null;

        if (!gate || isCancelledLike(gate)) {
            return {
                items: [
                    {
                        id: "codeSafety:empty",
                        label: isCancelledLike(gate)
                            ? "Last scan cancelled — open Code Safety"
                            : "Open Code Safety to inspect workspace",
                        href: "/codeSafety",
                        icon: "ph-shield-check",
                        hint: "Run Gate",
                    },
                ],
            };
        }

        const summaryIcon = gate.status === "pass"
            ? "ph-shield-check"
            : gate.status === "unavailable"
                ? "ph-shield-slash"
                : "ph-shield-warning";

        const summaryLabel = gate.status === "pass"
            ? `Gate passed (${gate.counts.warning} warn)`
            : gate.status === "warn"
                ? `Gate warnings: ${gate.counts.warning}`
                : gate.status === "fail"
                    ? `Gate failed: ${gate.counts.error} err, ${gate.counts.warning} warn`
                    : gate.status === "unavailable"
                        ? `Wingbox unavailable${gate.error ? `: ${gate.error.slice(0, 60)}` : ""}`
                        : "Code Safety disabled";

        const maxFindings = opts.size === "S" ? 2 : opts.size === "tall" ? 12 : 5;
        const findingItems: types.nav.Item[] = gate.findings.slice(0, maxFindings).map((finding, index) => ({
            id: `codeSafety:finding:${index}`,
            label: `${finding.ruleId}: ${finding.message.slice(0, 80)}`,
            href: "/codeSafety",
            icon: finding.severity === "error"
                ? "ph-x-circle"
                : finding.severity === "warning"
                    ? "ph-warning"
                    : "ph-info",
            hint: `${finding.file}:${finding.line}`,
        }));

        return {
            items: [
                {
                    id: "codeSafety:summary",
                    label: summaryLabel,
                    href: "/codeSafety",
                    icon: summaryIcon,
                    hint: `${gate.checkedFiles} files`,
                },
                ...findingItems,
            ],
        };
    },
} satisfies types.nav.Widget;
