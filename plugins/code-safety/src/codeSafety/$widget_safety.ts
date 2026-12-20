// Global Menu (⌘/) widget: cached Wingbox gate status and top findings.
// Cached read only from ctx.state.codeSafety.lastGate — never runs Wingbox on render.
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
        const state = (ctx.state as { codeSafety?: types.codeSafety.State }).codeSafety;
        const gate = state?.lastGate ?? null;

        if (!gate) {
            return {
                items: [
                    {
                        id: "codeSafety:empty",
                        label: "No gate run yet — open Code Safety",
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
