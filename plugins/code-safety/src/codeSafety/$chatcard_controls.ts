import { resolve } from "node:path";

// Chat panel card in the ⋯ menu: Wingbox Write Guard ON/OFF switch, Run Wingbox Gate action,
// and Code Safety dashboard link — all scoped to context.agent.workspaceDir.
// Never spawns Wingbox on render.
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
        const state = (ctx.state as { codeSafety?: types.codeSafety.State }).codeSafety;
        const rawWorkspace = String(context.agent.workspaceDir ?? "").trim();
        const workspace = rawWorkspace ? resolve(rawWorkspace) : "";

        const running = workspace ? (state?.runningByWorkspace?.[workspace] ?? null) : null;
        const fallback = state?.lastGate ?? null;
        const gate = workspace
            ? (state?.byWorkspace?.[workspace]
                ?? (fallback && (!fallback.workspace || resolve(fallback.workspace) === workspace) ? fallback : null))
            : fallback;

        let guardWrites = true;
        try {
            const raw = await ctx.fns.settings?.get?.({
                module: "codeSafety",
                scopeType: "global",
                key: "guardWrites",
            });
            if (typeof raw === "boolean") guardWrites = raw;
        } catch {
            // Best-effort settings read for chat panel toggle; default ON.
            guardWrites = true;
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
