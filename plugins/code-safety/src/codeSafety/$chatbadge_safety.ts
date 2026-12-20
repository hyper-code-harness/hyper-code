import { resolve } from "node:path";

// Chat header badge: per-workspace cached Wingbox gate status and active scan indicator
// from ctx.state.codeSafety.byWorkspace / runningByWorkspace (with lastGate fallback).
// Never spawns Wingbox on render.
export default {
    order: 55,
    render(
        ctx: Context,
        _session: Session | null,
        context: types.chat.RenderContext,
    ): types.chat.Item | null {
        const state = (ctx.state as { codeSafety?: types.codeSafety.State }).codeSafety;
        const rawWorkspace = String(context?.agent?.workspaceDir ?? "").trim();
        const workspace = rawWorkspace ? resolve(rawWorkspace) : "";
        const href = workspace
            ? `/codeSafety?workspace=${encodeURIComponent(workspace)}`
            : "/codeSafety";

        const running = workspace ? (state?.runningByWorkspace?.[workspace] ?? null) : null;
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

        const fallback = state?.lastGate ?? null;
        const gate = workspace
            ? (state?.byWorkspace?.[workspace]
                ?? (fallback && (!fallback.workspace || resolve(fallback.workspace) === workspace) ? fallback : null))
            : fallback;
        if (!gate || gate.status === "disabled") return null;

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
